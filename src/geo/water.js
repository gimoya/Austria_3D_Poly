import {
  gkBounds,
  openGpkg,
  parseGpkgGeometry,
  queryRtreeIds,
  ringToLocalGk,
  rowsFromExec,
  withGpkgProgress,
} from "./gpkg.js";
import { debugLog } from "../ui/debug.js";

const GPKG_URL =
  "https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_5000_BODENBEDECKUNG_20260323.gpkg";
const WATER_CODES = new Set([5301, 5302, 5311]);

let dbPromise = null;

function openWaterDb() {
  if (!dbPromise) dbPromise = openGpkg(GPKG_URL);
  return dbPromise;
}

export async function loadWaterPolygons(hf, onProgress = () => {}) {
  const label = "Loading BEV DLM water…";
  onProgress(`${label} 1%`);
  const { db } = await openWaterDb();
  return withGpkgProgress(label, onProgress, async () => {
    const ids = await queryRtreeIds(
      db,
      "rtree_BOD_5300_WASSER_F_geom_node",
      gkBounds(hf),
    );
    debugLog(`Water RTree  ids ${ids.length}`);
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const result = await db.exec(
      `SELECT id, geom, F_CODE
     FROM BOD_5300_WASSER_F
     WHERE id IN (${placeholders})`,
      ids,
    );

    const waters = [];
    let skipped = 0;
    for (const row of rowsFromExec(result)) {
      if (!WATER_CODES.has(row.F_CODE)) {
        skipped++;
        continue;
      }
      const polygons = parseGpkgGeometry(row.geom, "Water").map((rings) =>
        rings.map((ring) => ringToLocalGk(ring, hf)),
      );
      if (!polygons.length) {
        throw new Error(`Water ${row.id} has empty geometry.`);
      }
      waters.push({ id: row.id, polygons });
    }
    debugLog(`Water kept  ${waters.length}  skipped F_CODE ${skipped}`);
    return waters;
  });
}
