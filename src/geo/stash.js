import { hitCell } from "./bev.js";
import { orthoPixelSize } from "./ortho.js";
import { debugDetail, debugMb } from "../ui/debug.js";

const DB_NAME = "austria-3d-poly";
const STORE = "views";
const MAX_BYTES = 512 * 1024 * 1024;
const CELL_M = 1;

export function viewKey({ lat, lon, sizeM }) {
  const { hitE, hitN } = hitCell(lat, lon, sizeM);
  return `${hitE},${hitN},${sizeM},${CELL_M}`;
}

export function viewHasTerrain(record) {
  return Boolean(record?.fineDtm && record?.fineDsm);
}

export function viewIsComplete(record) {
  return Boolean(
    viewHasTerrain(record) &&
      record.forestMask &&
      record.orthoImage &&
      record.orthoImage.width >= orthoPixelSize(record.fineDtm) &&
      Array.isArray(record.buildings) &&
      Array.isArray(record.waters) &&
      Array.isArray(record.treeDetections),
  );
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function requestToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function reviveHeightfield(hf) {
  return {
    ...hf,
    heights: hf.heights instanceof Float32Array ? hf.heights : new Float32Array(hf.heights),
  };
}

function reviveView(record) {
  const view = {
    ...record,
    fineDtm: reviveHeightfield(record.fineDtm),
    fineDsm: reviveHeightfield(record.fineDsm),
    natural: record.natural ? reviveHeightfield(record.natural) : null,
  };
  if (record.forestMask) {
    view.forestMask =
      record.forestMask instanceof Uint8Array
        ? record.forestMask
        : new Uint8Array(record.forestMask);
  }
  if (record.orthoImage) {
    view.orthoImage = {
      width: record.orthoImage.width,
      height: record.orthoImage.height,
      data:
        record.orthoImage.data instanceof Uint8ClampedArray
          ? record.orthoImage.data
          : new Uint8ClampedArray(record.orthoImage.data),
    };
  }
  return view;
}

function payloadBytes(record) {
  let bytes = 0;
  bytes += record.fineDtm.heights.byteLength;
  bytes += record.fineDsm.heights.byteLength;
  if (record.natural) bytes += record.natural.heights.byteLength;
  if (record.forestMask) bytes += record.forestMask.byteLength;
  if (record.orthoImage) bytes += record.orthoImage.data.byteLength;
  if (record.buildings) bytes += JSON.stringify(record.buildings).length;
  if (record.waters) bytes += JSON.stringify(record.waters).length;
  if (record.treeDetections) bytes += JSON.stringify(record.treeDetections).length;
  return bytes;
}

export async function readView(key) {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const record = await requestToPromise(tx.objectStore(STORE).get(key));
    if (!record) {
      debugDetail("miss");
      debugDetail(key);
      return null;
    }
    const view = reviveView(record);
    debugDetail("hit");
    debugDetail(key);
    debugDetail(debugMb(record.bytes));
    debugDetail(viewIsComplete(view) ? "complete" : "DTM/DSM only");
    return view;
  } finally {
    db.close();
  }
}

async function evictIfNeeded(db, incomingKey, incomingBytes) {
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const records = await requestToPromise(store.getAll());
  records.sort((a, b) => a.savedAt - b.savedAt);
  let total = records.reduce((sum, record) => sum + record.bytes, 0);
  const existing = records.find((record) => record.key === incomingKey);
  if (existing) total -= existing.bytes;
  total += incomingBytes;
  for (const record of records) {
    if (total <= MAX_BYTES) break;
    debugDetail(`evict ${record.key}  ${debugMb(record.bytes)}`);
    store.delete(record.key);
    total -= record.bytes;
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function writeView(record) {
  const stored = {
    ...record,
    savedAt: Date.now(),
    bytes: payloadBytes(record),
  };
  const db = await openDb();
  try {
    await evictIfNeeded(db, stored.key, stored.bytes);
    const tx = db.transaction(STORE, "readwrite");
    await requestToPromise(tx.objectStore(STORE).put(stored));
    debugDetail(stored.key);
    debugDetail(debugMb(stored.bytes));
    debugDetail(viewIsComplete(stored) ? "complete" : "DTM/DSM");
  } finally {
    db.close();
  }
}
