import { hitCell } from "./bev.js";

const DB_NAME = "austria-3d-poly";
const STORE = "views";
const MAX_BYTES = 150 * 1024 * 1024;

export function viewKey({ lat, lon, sizeM, cellM }) {
  const { hitE, hitN } = hitCell(lat, lon);
  return `${hitE},${hitN},${sizeM},${cellM}`;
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
  return {
    ...record,
    fineDtm: reviveHeightfield(record.fineDtm),
    fineDsm: reviveHeightfield(record.fineDsm),
    natural: record.natural ? reviveHeightfield(record.natural) : null,
    forestMask:
      record.forestMask instanceof Uint8Array
        ? record.forestMask
        : new Uint8Array(record.forestMask),
    orthoImage: {
      width: record.orthoImage.width,
      height: record.orthoImage.height,
      data:
        record.orthoImage.data instanceof Uint8ClampedArray
          ? record.orthoImage.data
          : new Uint8ClampedArray(record.orthoImage.data),
    },
  };
}

function payloadBytes(record) {
  let bytes = 0;
  bytes += record.fineDtm.heights.byteLength;
  bytes += record.fineDsm.heights.byteLength;
  if (record.natural) bytes += record.natural.heights.byteLength;
  bytes += record.forestMask.byteLength;
  bytes += record.orthoImage.data.byteLength;
  bytes += JSON.stringify(record.buildings).length;
  bytes += JSON.stringify(record.waters).length;
  bytes += JSON.stringify(record.treeDetections).length;
  return bytes;
}

export async function readView(key) {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const record = await requestToPromise(tx.objectStore(STORE).get(key));
    if (!record) return null;
    return reviveView(record);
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
  } finally {
    db.close();
  }
}
