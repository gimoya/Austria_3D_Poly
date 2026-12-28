import proj4 from "proj4";
import { extentX, extentZ } from "../terrain/heightfield.js";
import { debugAddLoadBytes, debugDetail } from "../ui/debug.js";
import { yieldIfDue, yieldToUi } from "../ui/yieldUi.js";

const EPSG_3035 =
  "+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";

proj4.defs("EPSG:3035", EPSG_3035);

const TILE_URL = (z, y, x) =>
  `https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/${z}/${y}/${x}.jpeg`;
const TILE_Z = 19;
const TILE_PX = 256;
const TILE_FETCH_CONCURRENCY = 32;
const ORTHO_M = 0.2;
const ORTHO_MAX_PX = 8192;

export function orthoPixelSize(hf) {
  const extent = Math.max(extentX(hf), extentZ(hf));
  return Math.min(ORTHO_MAX_PX, Math.round(extent / ORTHO_M));
}

function wgs84ToLaea(lon, lat) {
  return proj4("WGS84", "EPSG:3035", [lon, lat]);
}

function laeaToWgs84(east, north) {
  return proj4("EPSG:3035", "WGS84", [east, north]);
}

function lonLatToPixel(lon, lat) {
  const world = TILE_PX * 2 ** TILE_Z;
  const mx = ((lon + 180) / 360) * world;
  const latRad = (lat * Math.PI) / 180;
  const my = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * world;
  return [mx, my];
}

function pixelToLonLat(mx, my) {
  const world = TILE_PX * 2 ** TILE_Z;
  const lon = (mx / world) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * my) / world;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return [lon, lat];
}

function heightfieldCorners(hf) {
  const minE = hf.originEast;
  const maxE = hf.originEast + extentX(hf);
  const maxN = hf.originNorth;
  const minN = hf.originNorth - extentZ(hf);
  return [
    [minE, minN],
    [minE, maxN],
    [maxE, minN],
    [maxE, maxN],
  ];
}

function tileRange(hf) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [east, north] of heightfieldCorners(hf)) {
    const [lon, lat] = laeaToWgs84(east, north);
    const [mx, my] = lonLatToPixel(lon, lat);
    if (mx < minX) minX = mx;
    if (my < minY) minY = my;
    if (mx > maxX) maxX = mx;
    if (my > maxY) maxY = my;
  }
  return {
    x0: Math.floor(minX / TILE_PX) - 1,
    y0: Math.floor(minY / TILE_PX) - 1,
    x1: Math.floor(maxX / TILE_PX) + 1,
    y1: Math.floor(maxY / TILE_PX) + 1,
  };
}

function laeaToImage(hf, size, east, north) {
  return [
    ((east - hf.originEast) / extentX(hf)) * (size - 1),
    ((hf.originNorth - north) / extentZ(hf)) * (size - 1),
  ];
}

function tileCornerImage(hf, size, tileX, tileY, px, py) {
  const [lon, lat] = pixelToLonLat(tileX * TILE_PX + px, tileY * TILE_PX + py);
  const [east, north] = wgs84ToLaea(lon, lat);
  return laeaToImage(hf, size, east, north);
}

async function fetchTile(x, y) {
  const url = TILE_URL(TILE_Z, y, x);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Ortho tile failed (${res.status}) ${TILE_Z}/${y}/${x}.`);
  }
  const type = res.headers.get("content-type");
  if (!type.includes("image")) {
    throw new Error(`Ortho tile did not return an image ${TILE_Z}/${y}/${x}.`);
  }
  const blob = await res.blob();
  debugAddLoadBytes(blob.size);
  return blob;
}

async function fetchTiles(jobs) {
  const blobs = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const i = next;
      next += 1;
      const { x, y } = jobs[i];
      blobs[i] = { x, y, blob: await fetchTile(x, y) };
    }
  }
  const workers = [];
  const n = Math.min(TILE_FETCH_CONCURRENCY, jobs.length);
  for (let i = 0; i < n; i++) workers.push(worker());
  await Promise.all(workers);
  return blobs;
}

async function decodeTile(blob, x, y) {
  const bitmap = await createImageBitmap(blob);
  if (bitmap.width !== TILE_PX || bitmap.height !== TILE_PX) {
    const w = bitmap.width;
    const h = bitmap.height;
    bitmap.close();
    throw new Error(
      `Ortho tile ${TILE_Z}/${y}/${x} returned ${w}×${h}, expected ${TILE_PX}×${TILE_PX}.`,
    );
  }
  return bitmap;
}

function drawTile(ctx, hf, size, bitmap, tileX, tileY) {
  const [x00, y00] = tileCornerImage(hf, size, tileX, tileY, 0, 0);
  const [x10, y10] = tileCornerImage(hf, size, tileX, tileY, TILE_PX, 0);
  const [x01, y01] = tileCornerImage(hf, size, tileX, tileY, 0, TILE_PX);
  ctx.setTransform(
    (x10 - x00) / TILE_PX,
    (y10 - y00) / TILE_PX,
    (x01 - x00) / TILE_PX,
    (y01 - y00) / TILE_PX,
    x00,
    y00,
  );
  ctx.drawImage(bitmap, 0, 0);
}

export async function loadOrtho(hf) {
  const size = orthoPixelSize(hf);
  const range = tileRange(hf);
  const jobs = [];
  for (let y = range.y0; y <= range.y1; y++) {
    for (let x = range.x0; x <= range.x1; x++) {
      jobs.push({ x, y });
    }
  }
  debugDetail(
    `z${TILE_Z} tiles ${range.x0}–${range.x1} ${range.y0}–${range.y1}`,
  );
  debugDetail(`${jobs.length} tiles`);

  const blobs = await fetchTiles(jobs);
  await yieldToUi();

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  for (const { x, y, blob } of blobs) {
    const bitmap = await decodeTile(blob, x, y);
    drawTile(ctx, hf, size, bitmap, x, y);
    bitmap.close();
    await yieldIfDue();
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const image = ctx.getImageData(0, 0, size, size);
  debugDetail(`${image.width}×${image.height}`);
  return orthoFromImage(hf, image);
}

export function orthoFromImage(hf, image) {
  function sample(x, z) {
    const u = ((x + extentX(hf) / 2) / extentX(hf)) * (image.width - 1);
    const v = ((z + extentZ(hf) / 2) / extentZ(hf)) * (image.height - 1);
    const x0 = Math.max(0, Math.min(image.width - 1, Math.floor(u)));
    const y0 = Math.max(0, Math.min(image.height - 1, Math.floor(v)));
    const x1 = Math.min(image.width - 1, x0 + 1);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const tx = u - x0;
    const ty = v - y0;
    const i00 = (y0 * image.width + x0) * 4;
    const i10 = (y0 * image.width + x1) * 4;
    const i01 = (y1 * image.width + x0) * 4;
    const i11 = (y1 * image.width + x1) * 4;
    const mix = (a, b, c, d) =>
      a * (1 - tx) * (1 - ty) +
      b * tx * (1 - ty) +
      c * (1 - tx) * ty +
      d * tx * ty;
    return [
      mix(image.data[i00], image.data[i10], image.data[i01], image.data[i11]) / 255,
      mix(image.data[i00 + 1], image.data[i10 + 1], image.data[i01 + 1], image.data[i11 + 1]) / 255,
      mix(image.data[i00 + 2], image.data[i10 + 2], image.data[i01 + 2], image.data[i11 + 2]) / 255,
    ];
  }

  return { sample, image };
}
