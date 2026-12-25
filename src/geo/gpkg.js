import { createDbWorker } from "sql.js-httpvfs";
import workerUrl from "sql.js-httpvfs/dist/sqlite.worker.js?url";
import wasmUrl from "sql.js-httpvfs/dist/sql-wasm.wasm?url";
import { gkCentralToLaea, laeaToGkCentral } from "./bev.js";
import { extentX, extentZ } from "../terrain/heightfield.js";

let gpkgReceived = 0;
let gpkgProgressHandler = null;

function createTrackedWorker(url, options) {
  const worker = new OrigWorker(url, options);
  worker.addEventListener("message", (event) => {
    if (!event.data || !event.data.gpkgProgress) return;
    event.stopImmediatePropagation();
    gpkgReceived = event.data.received;
    if (gpkgProgressHandler) gpkgProgressHandler(gpkgReceived);
  });
  return worker;
}

const OrigWorker = window.Worker;

export function openGpkg(url) {
  const wrapped = new URL("./gpkgWorker.js", import.meta.url);
  wrapped.searchParams.set("src", workerUrl);
  window.Worker = createTrackedWorker;
  try {
    return createDbWorker(
      [
        {
          from: "inline",
          config: {
            serverMode: "full",
            url,
            requestChunkSize: 4096,
          },
        },
      ],
      wrapped.href,
      wasmUrl,
    );
  } finally {
    window.Worker = OrigWorker;
  }
}

export async function withGpkgProgress(label, onProgress, work) {
  const start = gpkgReceived;
  let lastPct = 0;
  gpkgProgressHandler = (received) => {
    const delta = received - start;
    const pct = Math.max(
      lastPct,
      Math.max(1, Math.min(99, Math.round((100 * delta) / (delta + 131072)))),
    );
    if (pct === lastPct) return;
    lastPct = pct;
    onProgress(`${label} ${pct}%`);
  };
  try {
    const result = await work();
    onProgress(`${label} 100%`);
    return result;
  } finally {
    gpkgProgressHandler = null;
  }
}

function envelopeSize(flags) {
  const type = (flags >> 1) & 7;
  if (type === 0) return 0;
  if (type === 1) return 32;
  if (type === 2 || type === 3) return 48;
  if (type === 4) return 64;
  throw new Error(`Unsupported GeoPackage envelope type ${type}.`);
}

function readWkb(view, offset) {
  const little = view.getUint8(offset) === 1;
  offset += 1;
  const rawType = view.getUint32(offset, little);
  offset += 4;
  let type = rawType & 0xffff;
  let hasZ = (rawType & 0x80000000) !== 0;
  if (type >= 1000 && type < 2000) {
    hasZ = true;
    type -= 1000;
  } else if (type >= 2000 && type < 3000) {
    type -= 2000;
  } else if (type >= 3000 && type < 4000) {
    hasZ = true;
    type -= 3000;
  }
  const stride = hasZ ? 24 : 16;

  if (type === 3) {
    const ringCount = view.getUint32(offset, little);
    offset += 4;
    const rings = [];
    for (let r = 0; r < ringCount; r++) {
      const n = view.getUint32(offset, little);
      offset += 4;
      const ring = [];
      for (let i = 0; i < n; i++) {
        ring.push([
          view.getFloat64(offset, little),
          view.getFloat64(offset + 8, little),
        ]);
        offset += stride;
      }
      rings.push(ring);
    }
    return { polygons: [rings], offset };
  }

  if (type === 6) {
    const count = view.getUint32(offset, little);
    offset += 4;
    const polygons = [];
    for (let i = 0; i < count; i++) {
      const part = readWkb(view, offset);
      polygons.push(...part.polygons);
      offset = part.offset;
    }
    return { polygons, offset };
  }

  throw new Error(`Unsupported WKB geometry type ${rawType}.`);
}

export function parseGpkgGeometry(blob, label) {
  if (!(blob instanceof Uint8Array)) {
    throw new Error(`${label} geometry is not a blob.`);
  }
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) {
    throw new Error(`${label} geometry is not GeoPackage binary.`);
  }
  const flags = blob[3];
  if ((flags >> 4) & 1) return [];
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  return readWkb(view, 8 + envelopeSize(flags)).polygons;
}

export function ringToLocalGk(ring, hf) {
  return ring.map(([eastGk, northGk]) => {
    const [east, north] = gkCentralToLaea(eastGk, northGk);
    return {
      x: east - hf.centerEast,
      z: hf.centerNorth - north,
    };
  });
}

export function gkBounds(hf) {
  const corners = [
    [hf.originEast, hf.originNorth],
    [hf.originEast + extentX(hf), hf.originNorth],
    [hf.originEast, hf.originNorth - extentZ(hf)],
    [hf.originEast + extentX(hf), hf.originNorth - extentZ(hf)],
  ].map(([east, north]) => laeaToGkCentral(east, north));
  return {
    minX: Math.min(...corners.map((c) => c[0])),
    maxX: Math.max(...corners.map((c) => c[0])),
    minY: Math.min(...corners.map((c) => c[1])),
    maxY: Math.max(...corners.map((c) => c[1])),
  };
}

export function rowsFromExec(result) {
  if (!result.length) return [];
  const { columns, values } = result[0];
  return values.map((row) => {
    const obj = {};
    columns.forEach((name, i) => {
      obj[name] = row[i];
    });
    return obj;
  });
}

function asBytes(blob) {
  if (!(blob instanceof Uint8Array)) {
    throw new Error("RTree node data is not a blob.");
  }
  return blob;
}

function overlaps(cell, bounds) {
  return (
    cell.maxX >= bounds.minX &&
    cell.minX <= bounds.maxX &&
    cell.maxY >= bounds.minY &&
    cell.minY <= bounds.maxY
  );
}

async function loadRtreeNode(db, nodeTable, nodeno) {
  const rows = rowsFromExec(
    await db.exec(`SELECT data FROM ${nodeTable} WHERE nodeno = ?`, [nodeno]),
  );
  if (rows.length !== 1) {
    throw new Error(`RTree node ${nodeno} is missing.`);
  }
  return asBytes(rows[0].data);
}

async function collectRtreeIds(db, nodeTable, nodeno, depth, bounds, ids) {
  const bytes = await loadRtreeNode(db, nodeTable, nodeno);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ncell = view.getUint16(2, false);
  for (let i = 0; i < ncell; i++) {
    const offset = 4 + i * 24;
    const cell = {
      id: Number(view.getBigInt64(offset, false)),
      minX: view.getFloat32(offset + 8, false),
      maxX: view.getFloat32(offset + 12, false),
      minY: view.getFloat32(offset + 16, false),
      maxY: view.getFloat32(offset + 20, false),
    };
    if (!overlaps(cell, bounds)) continue;
    if (depth === 0) ids.push(cell.id);
    else {
      await collectRtreeIds(db, nodeTable, cell.id, depth - 1, bounds, ids);
    }
  }
}

export async function queryRtreeIds(db, nodeTable, bounds) {
  const root = await loadRtreeNode(db, nodeTable, 1);
  const depth = new DataView(
    root.buffer,
    root.byteOffset,
    root.byteLength,
  ).getUint16(0, false);
  const ids = [];
  await collectRtreeIds(db, nodeTable, 1, depth, bounds, ids);
  return ids;
}
