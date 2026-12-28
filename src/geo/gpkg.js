import { createDbWorker } from "sql.js-httpvfs";
import workerUrl from "sql.js-httpvfs/dist/sqlite.worker.js?url";
import wasmUrl from "sql.js-httpvfs/dist/sql-wasm.wasm?url";
import { gkCentralToLaea, laeaToGkCentral } from "./bev.js";
import { extentX, extentZ } from "../terrain/heightfield.js";
import { debugDetail } from "../ui/debug.js";

export function openGpkg(url) {
  const wrapped = new URL("./gpkgWorker.js", import.meta.url);
  wrapped.searchParams.set("src", workerUrl);
  if (location.hash === "#debug") wrapped.searchParams.set("debug", "1");
  return createDbWorker(
    [
      {
        from: "inline",
        config: {
          serverMode: "full",
          url,
          requestChunkSize: 65536,
        },
      },
    ],
    wrapped.href,
    wasmUrl,
  );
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

function parseRtreeNode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ncell = view.getUint16(2, false);
  const cells = [];
  for (let i = 0; i < ncell; i++) {
    const offset = 4 + i * 24;
    cells.push({
      id: Number(view.getBigInt64(offset, false)),
      minX: view.getFloat32(offset + 8, false),
      maxX: view.getFloat32(offset + 12, false),
      minY: view.getFloat32(offset + 16, false),
      maxY: view.getFloat32(offset + 20, false),
    });
  }
  return cells;
}

async function loadRtreeNodes(db, nodeTable, nodenos) {
  const placeholders = nodenos.map(() => "?").join(",");
  const rows = rowsFromExec(
    await db.exec(
      `SELECT nodeno, data FROM ${nodeTable} WHERE nodeno IN (${placeholders})`,
      nodenos,
    ),
  );
  if (rows.length !== nodenos.length) {
    throw new Error(`RTree nodes missing in ${nodeTable}.`);
  }
  return rows.map((row) => asBytes(row.data));
}

export async function queryRtreeIds(db, nodeTable, bounds) {
  let nodes = await loadRtreeNodes(db, nodeTable, [1]);
  let depth = new DataView(
    nodes[0].buffer,
    nodes[0].byteOffset,
    nodes[0].byteLength,
  ).getUint16(0, false);
  const ids = [];
  debugDetail(`rtree depth ${depth}`);
  while (true) {
    const next = [];
    for (const bytes of nodes) {
      for (const cell of parseRtreeNode(bytes)) {
        if (!overlaps(cell, bounds)) continue;
        if (depth === 0) ids.push(cell.id);
        else next.push(cell.id);
      }
    }
    debugDetail(`rtree level nodes ${nodes.length} next ${depth === 0 ? ids.length : next.length}`);
    if (depth === 0) return ids;
    depth--;
    if (!next.length) return ids;
    nodes = await loadRtreeNodes(db, nodeTable, next);
  }
}
