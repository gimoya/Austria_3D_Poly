import { wgs84ToLaea } from "./bev.js";
import { extentX, extentZ } from "../terrain/heightfield.js";
import { debugDetail } from "../ui/debug.js";
import { yieldIfDue } from "../ui/yieldUi.js";

const WFS =
  "https://haleconnect.com/ows/services/org.1037.63590ee1-ed40-4c0d-b3ab-50e60af80522_wfs";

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

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const denom = yj - yi || 1e-12;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / denom + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(x, y, polygon) {
  if (!polygon.length || !pointInRing(x, y, polygon[0])) return false;
  for (let h = 1; h < polygon.length; h++) {
    if (pointInRing(x, y, polygon[h])) return false;
  }
  return true;
}

export async function loadForestMask(hf) {
  const minX = hf.originEast;
  const maxX = hf.originEast + extentX(hf);
  const maxY = hf.originNorth;
  const minY = hf.originNorth - extentZ(hf);
  const url =
    `${WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature` +
    `&typeNames=elu:ExistingLandUseObject` +
    `&bbox=${minX},${minY},${maxX},${maxY},EPSG:3035` +
    `&srsName=EPSG:4326` +
    `&outputFormat=application/geo%2Bjson` +
    `&count=1000`;

  debugDetail(url);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Forest WFS failed (${res.status}).`);
  }
  const geojson = await res.json();
  const polygons = [];
  let forestry = 0;
  for (const feature of geojson.features) {
    if (!isForestry(feature)) continue;
    forestry++;
    polygons.push(...polygonsFromGeometry(feature.geometry));
  }

  const mask = new Uint8Array(hf.nx * hf.ny);
  for (let j = 0; j < hf.ny; j++) {
    const north = hf.originNorth - j * hf.cellM;
    for (let i = 0; i < hf.nx; i++) {
      const east = hf.originEast + i * hf.cellM;
      let hit = 0;
      for (const polygon of polygons) {
        if (pointInPolygon(east, north, polygon)) {
          hit = 1;
          break;
        }
      }
      mask[j * hf.nx + i] = hit;
    }
    await yieldIfDue();
  }

  let forestCells = 0;
  for (let i = 0; i < mask.length; i++) forestCells += mask[i];
  debugDetail(`features ${geojson.features.length}`);
  debugDetail(`forestry ${forestry}`);
  debugDetail(`polygons ${polygons.length}`);
  debugDetail(`mask ${forestCells}/${mask.length}`);

  return { mask };
}
