import { fromUrl } from "geotiff";
import proj4 from "proj4";
import { debugLog } from "../ui/debug.js";
import { withFetchProgress } from "./fetchProgress.js";

const EPSG_3035 =
  "+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";
const EPSG_31255 =
  "+proj=tmerc +lat_0=0 +lon_0=13.3333333333333 +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs";

proj4.defs("EPSG:3035", EPSG_3035);
proj4.defs("EPSG:31255", EPSG_31255);

const TILE_M = 50000;
export const GRID_M = 500;
export const EXTENTS_M = [500, 1000, 1500, 2000];
const DATASET = "20250915";
const TILE_URL = (kind, n, e) =>
  `https://data.bev.gv.at/download/ALS/${kind}/${DATASET}/ALS_${kind}_CRS3035RES50000mN${n}E${e}.tif`;

const tiffCache = new Map();

export function wgs84ToLaea(lon, lat) {
  return proj4("WGS84", "EPSG:3035", [lon, lat]);
}

export function laeaToGkCentral(east, north) {
  return proj4("EPSG:3035", "EPSG:31255", [east, north]);
}

export function gkCentralToLaea(east, north) {
  return proj4("EPSG:31255", "EPSG:3035", [east, north]);
}

function tileOrigin(value) {
  return Math.floor(value / TILE_M) * TILE_M;
}

function tilesForBounds(kind, minX, minY, maxX, maxY) {
  const tiles = [];
  for (let n = tileOrigin(minY); n <= tileOrigin(maxY); n += TILE_M) {
    for (let e = tileOrigin(minX); e <= tileOrigin(maxX); e += TILE_M) {
      tiles.push({ n, e, url: TILE_URL(kind, n, e) });
    }
  }
  return tiles;
}

export function hitCell(lat, lon) {
  const [east, north] = wgs84ToLaea(lon, lat);
  return {
    hitE: Math.floor(east / GRID_M) * GRID_M,
    hitN: Math.floor(north / GRID_M) * GRID_M,
  };
}

export function bevExtent(lat, lon, sizeM) {
  if (!EXTENTS_M.includes(sizeM)) {
    throw new Error("Extent must be 500, 1000, 1500 or 2000 m.");
  }
  const { hitE, hitN } = hitCell(lat, lon);
  const cells = sizeM / GRID_M;
  const before = Math.floor((cells - 1) / 2);
  const minX = hitE - before * GRID_M;
  const minY = hitN - before * GRID_M;
  const maxX = minX + sizeM;
  const maxY = minY + sizeM;
  return {
    hitE,
    hitN,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    minX,
    maxX,
    minY,
    maxY,
  };
}

async function openTiff(url) {
  if (!tiffCache.has(url)) {
    tiffCache.set(url, fromUrl(url));
  }
  return tiffCache.get(url);
}

function isNoData(value, noData) {
  if (!Number.isFinite(value)) return true;
  if (noData != null && value === noData) return true;
  return value < -1000 || value > 5000;
}

function sampleRaster(data, width, height, px, py) {
  if (px < 0 || py < 0 || px > width - 1 || py > height - 1) return NaN;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = px - x0;
  const ty = py - y0;
  const v00 = data[y0 * width + x0];
  const v10 = data[y0 * width + x1];
  const v01 = data[y1 * width + x0];
  const v11 = data[y1 * width + x1];
  if (![v00, v10, v01, v11].every(Number.isFinite)) return NaN;
  return (
    v00 * (1 - tx) * (1 - ty) +
    v10 * tx * (1 - ty) +
    v01 * (1 - tx) * ty +
    v11 * tx * ty
  );
}

async function readTileWindow(tile, minX, minY, maxX, maxY) {
  const tiff = await openTiff(tile.url);
  const image = await tiff.getImage();
  const [bx0, by0, bx1, by1] = image.getBoundingBox();
  const width = image.getWidth();
  const height = image.getHeight();
  const resX = (bx1 - bx0) / width;
  const resY = (by1 - by0) / height;

  const x0 = Math.max(bx0, minX);
  const y0 = Math.max(by0, minY);
  const x1 = Math.min(bx1, maxX);
  const y1 = Math.min(by1, maxY);
  if (x1 <= x0 || y1 <= y0) return null;

  const px0 = Math.max(0, Math.floor((x0 - bx0) / resX) - 1);
  const py0 = Math.max(0, Math.floor((by1 - y1) / resY) - 1);
  const px1 = Math.min(width, Math.ceil((x1 - bx0) / resX) + 1);
  const py1 = Math.min(height, Math.ceil((by1 - y0) / resY) + 1);

  const rasters = await image.readRasters({ window: [px0, py0, px1, py1] });
  const data = rasters[0];
  const noData = image.getGDALNoData();
  const cleaned = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) {
    cleaned[i] = isNoData(data[i], noData) ? NaN : data[i];
  }

  return {
    data: cleaned,
    width: px1 - px0,
    height: py1 - py0,
    originX: bx0 + px0 * resX,
    originY: by1 - py0 * resY,
    resX,
    resY,
  };
}

function sampleWindow(win, x, y) {
  const px = (x - win.originX) / win.resX;
  const py = (win.originY - y) / win.resY;
  return sampleRaster(win.data, win.width, win.height, px, py);
}

function fillHoles(heights, nx, ny) {
  for (let pass = 0; pass < 8; pass++) {
    let remaining = 0;
    const next = heights.slice();
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = j * nx + i;
        if (Number.isFinite(heights[idx])) continue;
        let sum = 0;
        let n = 0;
        for (const [di, dj] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const v = heights[jj * nx + ii];
          if (!Number.isFinite(v)) continue;
          sum += v;
          n++;
        }
        if (n >= 2) next[idx] = sum / n;
        else remaining++;
      }
    }
    heights.set(next);
    if (remaining === 0) break;
  }
}

async function loadBevGrid({
  kind,
  lat,
  lon,
  sizeM = 500,
  cellM = 1,
  onProgress = () => {},
}) {
  const { cx, cy, minX, maxX, minY, maxY } = bevExtent(lat, lon, sizeM);
  const pad = 4;

  onProgress(`Finding BEV ${kind} tiles…`);
  const tiles = tilesForBounds(kind, minX - pad, minY - pad, maxX + pad, maxY + pad);
  debugLog(
    `BEV ${kind} extent  E ${minX.toFixed(0)}–${maxX.toFixed(0)}  N ${minY.toFixed(0)}–${maxY.toFixed(0)}  tiles ${tiles.length}`,
  );
  for (const tile of tiles) {
    debugLog(`BEV ${kind} tile  N${tile.n} E${tile.e}`);
  }
  if (!tiles.length) {
    throw new Error(`No BEV ${kind} tile for this extent.`);
  }

  const windows = [];
  for (const tile of tiles) {
    const label = `Loading BEV ${kind} ${tile.n}/${tile.e}…`;
    onProgress(`${label} 1%`);
    const win = await withFetchProgress(
      (pct) => onProgress(`${label} ${pct}%`),
      () =>
        readTileWindow(
          tile,
          minX - pad,
          minY - pad,
          maxX + pad,
          maxY + pad,
        ),
    );
    if (win) {
      debugLog(
        `BEV ${kind} window  N${tile.n} E${tile.e}  ${win.width}×${win.height} px  origin ${win.originX.toFixed(1)},${win.originY.toFixed(1)}`,
      );
      windows.push(win);
    } else {
      debugLog(`BEV ${kind} window  N${tile.n} E${tile.e}  empty`);
    }
  }
  if (!windows.length) {
    throw new Error(`Could not read BEV ${kind} elevations.`);
  }

  const nx = Math.round(sizeM / cellM) + 1;
  const ny = nx;
  const heights = new Float32Array(nx * ny);
  let zmin = Infinity;
  let zmax = -Infinity;

  onProgress(`Building ${kind} grid… 1%`);
  for (let j = 0; j < ny; j++) {
    const north = maxY - j * cellM;
    for (let i = 0; i < nx; i++) {
      const east = minX + i * cellM;
      let z = NaN;
      for (const win of windows) {
        z = sampleWindow(win, east, north);
        if (Number.isFinite(z)) break;
      }
      heights[j * nx + i] = z;
    }
    const pct = Math.max(1, Math.min(100, Math.round((100 * (j + 1)) / ny)));
    onProgress(`Building ${kind} grid… ${pct}%`);
  }

  let holesBefore = 0;
  for (let i = 0; i < heights.length; i++) {
    if (!Number.isFinite(heights[i])) holesBefore++;
  }
  fillHoles(heights, nx, ny);
  let holesAfter = 0;
  for (let i = 0; i < heights.length; i++) {
    if (!Number.isFinite(heights[i])) holesAfter++;
  }
  debugLog(`BEV ${kind} holes  before ${holesBefore}  after fill ${holesAfter}`);

  let finite = 0;
  for (let i = 0; i < heights.length; i++) {
    const z = heights[i];
    if (!Number.isFinite(z)) continue;
    finite++;
    if (z < zmin) zmin = z;
    if (z > zmax) zmax = z;
  }
  if (!finite) {
    throw new Error(`No BEV ${kind} elevations in this extent.`);
  }

  debugLog(
    `BEV ${kind} grid  ${nx}×${ny}  cell ${cellM} m  finite ${finite}/${heights.length}  z ${zmin.toFixed(2)}–${zmax.toFixed(2)}`,
  );

  return {
    sizeM,
    cellM,
    nx,
    ny,
    heights,
    zmin,
    zmax,
    originEast: minX,
    originNorth: maxY,
    centerEast: cx,
    centerNorth: cy,
  };
}

function rowHasGap(heights, nx, j, i0, i1) {
  for (let i = i0; i <= i1; i++) {
    if (!Number.isFinite(heights[j * nx + i])) return true;
  }
  return false;
}

function colHasGap(heights, nx, i, j0, j1) {
  for (let j = j0; j <= j1; j++) {
    if (!Number.isFinite(heights[j * nx + i])) return true;
  }
  return false;
}

export function dtmCoverageBounds(dtm) {
  const { nx, ny, heights, originEast, originNorth, cellM } = dtm;
  let i0 = 0;
  let i1 = nx - 1;
  let j0 = 0;
  let j1 = ny - 1;

  while (j0 <= j1 && rowHasGap(heights, nx, j0, i0, i1)) j0++;
  while (j1 >= j0 && rowHasGap(heights, nx, j1, i0, i1)) j1--;
  while (i0 <= i1 && colHasGap(heights, nx, i0, j0, j1)) i0++;
  while (i1 >= i0 && colHasGap(heights, nx, i1, j0, j1)) i1--;

  if (i0 > i1 || j0 > j1) {
    throw new Error("No BEV DTM coverage in this extent.");
  }

  debugLog(
    `DTM coverage  i ${i0}–${i1}/${nx - 1}  j ${j0}–${j1}/${ny - 1}  trim W${i0} E${nx - 1 - i1} N${j0} S${ny - 1 - j1}`,
  );

  for (let j = j0; j <= j1; j++) {
    if (rowHasGap(heights, nx, j, i0, i1)) {
      throw new Error("Gaps in the BEV DTM grid, choose another extent.");
    }
  }

  return {
    minEast: originEast + i0 * cellM,
    maxEast: originEast + i1 * cellM,
    maxNorth: originNorth - j0 * cellM,
    minNorth: originNorth - j1 * cellM,
  };
}

export function cropHeightfield(hf, bounds) {
  const i0 = Math.ceil((bounds.minEast - hf.originEast) / hf.cellM - 1e-6);
  const i1 = Math.floor((bounds.maxEast - hf.originEast) / hf.cellM + 1e-6);
  const j0 = Math.ceil((hf.originNorth - bounds.maxNorth) / hf.cellM - 1e-6);
  const j1 = Math.floor((hf.originNorth - bounds.minNorth) / hf.cellM + 1e-6);
  if (i0 < 0 || j0 < 0 || i1 >= hf.nx || j1 >= hf.ny || i0 > i1 || j0 > j1) {
    throw new Error("Cropped BEV bounds fall outside the loaded grid.");
  }

  const nx = i1 - i0 + 1;
  const ny = j1 - j0 + 1;
  const heights = new Float32Array(nx * ny);
  let zmin = Infinity;
  let zmax = -Infinity;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const z = hf.heights[(j0 + j) * hf.nx + (i0 + i)];
      if (!Number.isFinite(z)) {
        throw new Error("Gaps in the cropped BEV grid, choose another extent.");
      }
      heights[j * nx + i] = z;
      if (z < zmin) zmin = z;
      if (z > zmax) zmax = z;
    }
  }

  const originEast = hf.originEast + i0 * hf.cellM;
  const originNorth = hf.originNorth - j0 * hf.cellM;
  debugLog(
    `Crop grid  ${hf.nx}×${hf.ny} → ${nx}×${ny}  origin E ${originEast.toFixed(1)} N ${originNorth.toFixed(1)}  z ${zmin.toFixed(2)}–${zmax.toFixed(2)}`,
  );
  return {
    sizeM: hf.sizeM,
    cellM: hf.cellM,
    nx,
    ny,
    heights,
    zmin,
    zmax,
    originEast,
    originNorth,
    centerEast: originEast + ((nx - 1) * hf.cellM) / 2,
    centerNorth: originNorth - ((ny - 1) * hf.cellM) / 2,
  };
}

export async function loadBevHeightfield(options) {
  return loadBevGrid({ ...options, kind: "DTM" });
}

export async function loadBevSurfacefield(options) {
  return loadBevGrid({ ...options, kind: "DSM" });
}
