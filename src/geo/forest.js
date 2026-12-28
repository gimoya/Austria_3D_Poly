import { wgs84ToLaea } from "./bev.js";
import { extentX, extentZ } from "../terrain/heightfield.js";
import { debugAddLoadBytes, debugDetail } from "../ui/debug.js";
import { yieldIfDue } from "../ui/yieldUi.js";

const WFS =
  "https://haleconnect.com/ows/services/org.1037.63590ee1-ed40-4c0d-b3ab-50e60af80522_wfs";
const WFS_PAGE = 1000;

function isForestry(feature) {
  const props = feature.properties;
  const hrefs = [
    props.hilucsPresence.HILUCSPresence.orderedList.href,
    props.specificLandUse.href,
  ];
  return hrefs.some((href) => String(href).toLowerCase().includes("forestry"));
}

function ringToLaea(ring) {
  return ring.map(([lon, lat]) => wgs84ToLaea(lon, lat));
}

function polygonsFromGeometry(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") {
    return [geometry.coordinates.map(ringToLaea)];
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.map((poly) => poly.map(ringToLaea));
  }
  return [];
}

function wfsUrl(minX, minY, maxX, maxY, startIndex) {
  return (
    `${WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature` +
    `&typeNames=elu:ExistingLandUseObject` +
    `&bbox=${minX},${minY},${maxX},${maxY},EPSG:3035` +
    `&srsName=EPSG:4326` +
    `&outputFormat=application/geo%2Bjson` +
    `&count=${WFS_PAGE}` +
    `&startIndex=${startIndex}`
  );
}

async function fetchForestFeatures(minX, minY, maxX, maxY) {
  const features = [];
  let startIndex = 0;
  while (true) {
    const url = wfsUrl(minX, minY, maxX, maxY, startIndex);
    debugDetail(url);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Forest WFS failed (${res.status}).`);
    }
    const buf = await res.arrayBuffer();
    debugAddLoadBytes(buf.byteLength);
    const geojson = JSON.parse(new TextDecoder().decode(buf));
    if (!Array.isArray(geojson.features)) {
      throw new Error("Forest WFS returned no feature list.");
    }
    features.push(...geojson.features);
    if (geojson.features.length < WFS_PAGE) break;
    startIndex += WFS_PAGE;
  }
  return features;
}

async function rasterizeMask(hf, polygons) {
  const mask = new Uint8Array(hf.nx * hf.ny);
  for (let j = 0; j < hf.ny; j++) {
    const north = hf.originNorth - j * hf.cellM;
    for (const polygon of polygons) {
      const xs = [];
      for (const ring of polygon) {
        for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
          const x1 = ring[k][0];
          const y1 = ring[k][1];
          const x2 = ring[i][0];
          const y2 = ring[i][1];
          if ((y1 > north) === (y2 > north)) continue;
          xs.push(x1 + ((north - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const xL = xs[s];
        const xR = xs[s + 1];
        let i0 = Math.ceil((xL - hf.originEast) / hf.cellM);
        let i1 = Math.floor((xR - hf.originEast) / hf.cellM);
        if (i0 < 0) i0 = 0;
        if (i1 >= hf.nx) i1 = hf.nx - 1;
        for (let i = i0; i <= i1; i++) {
          const east = hf.originEast + i * hf.cellM;
          if (east >= xL && east <= xR) mask[j * hf.nx + i] = 1;
        }
      }
    }
    await yieldIfDue();
  }
  return mask;
}

export async function loadForestMask(hf) {
  const minX = hf.originEast;
  const maxX = hf.originEast + extentX(hf);
  const maxY = hf.originNorth;
  const minY = hf.originNorth - extentZ(hf);
  const features = await fetchForestFeatures(minX, minY, maxX, maxY);
  const polygons = [];
  let forestry = 0;
  for (const feature of features) {
    if (!isForestry(feature)) continue;
    forestry++;
    polygons.push(...polygonsFromGeometry(feature.geometry));
  }

  const mask = await rasterizeMask(hf, polygons);

  let forestCells = 0;
  for (let i = 0; i < mask.length; i++) forestCells += mask[i];
  debugDetail(`features ${features.length}`);
  debugDetail(`forestry ${forestry}`);
  debugDetail(`polygons ${polygons.length}`);
  debugDetail(`mask ${forestCells}/${mask.length}`);

  return { mask };
}
