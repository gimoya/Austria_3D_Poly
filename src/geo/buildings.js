import {
  gkBounds,
  openGpkg,
  parseGpkgGeometry,
  queryRtreeIds,
  ringToLocalGk,
  rowsFromExec,
} from "./gpkg.js";
import { debugAddLoadBytes, debugDetail, debugMb } from "../ui/debug.js";

const GPKG_URL =
  "https://data.bev.gv.at/download/DLM/DLM_20260323/DLM_8000_BAUWERK_20260323.gpkg";

let dbPromise = null;

function openBuildingsDb() {
  if (!dbPromise) dbPromise = openGpkg(GPKG_URL);
  return dbPromise;
}

export async function loadBuildings(hf) {
  debugDetail(GPKG_URL);
  const before = dbPromise ? await (await dbPromise).worker.bytesRead : 0;
  const vfs = await openBuildingsDb();
  const { db } = vfs;
  debugDetail(`bytesRead ${debugMb(await vfs.worker.bytesRead)}`);
  const ids = await queryRtreeIds(
    db,
    "rtree_BWK_8100_BAUWERK_F_geom_node",
    gkBounds(hf),
  );
  if (!ids.length) {
    debugDetail("rtree 0");
    debugDetail("kept 0");
    debugAddLoadBytes((await vfs.worker.bytesRead) - before);
    return [];
  }
  const placeholders = ids.map(() => "?").join(",");
  const result = await db.exec(
    `SELECT id, geom, HOEHE_OBJEKT_MEDIAN, HOEHE_OBJEKT_MAX
     FROM BWK_8100_BAUWERK_F
     WHERE id IN (${placeholders})`,
    ids,
  );

  const buildings = [];
  for (const row of rowsFromExec(result)) {
    const heightM = row.HOEHE_OBJEKT_MEDIAN;
    let maxM = row.HOEHE_OBJEKT_MAX;
    if (!Number.isFinite(heightM) || heightM <= 0) {
      throw new Error(`Building ${row.id} has no object height.`);
    }
    if (!Number.isFinite(maxM) || maxM <= 0 || maxM < heightM) {
      maxM = heightM;
    }
    const polygons = parseGpkgGeometry(row.geom, "Building").map((rings) =>
      rings.map((ring) => ringToLocalGk(ring, hf)),
    );
    if (!polygons.length) {
      throw new Error(`Building ${row.id} has empty geometry.`);
    }
    buildings.push({ id: row.id, heightM, maxM, polygons });
  }
  debugDetail(`rtree ${ids.length}`);
  debugDetail(`kept ${buildings.length}`);
  debugDetail(`bytesRead ${debugMb(await vfs.worker.bytesRead)}`);
  debugAddLoadBytes((await vfs.worker.bytesRead) - before);
  return buildings;
}
