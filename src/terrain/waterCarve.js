import {
  distanceToPolygonBoundary,
  pointInPolygon,
  polygonBounds,
} from "../geom/polygon.js";
import { yieldIfDue } from "../ui/yieldUi.js";
import { extentX, extentZ } from "./heightfield.js";

const BOWL_DEPTH_M = 2;

export async function carveWaterBowls(hf, waters) {
  const carved = {
    ...hf,
    heights: hf.heights.slice(),
  };
  const bodies = [];
  for (const water of waters) {
    for (const rings of water.polygons) {
      if (!rings.length || rings[0].length < 4) {
        throw new Error(`Water ${water.id} has a degenerate ring.`);
      }
      bodies.push({ rings, bounds: polygonBounds(rings) });
    }
  }
  if (!bodies.length) return carved;

  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;
  for (let j = 0; j < hf.ny; j++) {
    const z = -halfZ + j * hf.cellM;
    for (let i = 0; i < hf.nx; i++) {
      const x = -halfX + i * hf.cellM;
      let drop = 0;
      for (const body of bodies) {
        const { minX, maxX, minZ, maxZ } = body.bounds;
        if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
        if (!pointInPolygon(x, z, body.rings)) continue;
        const dist = distanceToPolygonBoundary(x, z, body.rings);
        drop = Math.max(drop, Math.min(BOWL_DEPTH_M, dist));
      }
      if (drop > 0) carved.heights[j * hf.nx + i] -= drop;
    }
    await yieldIfDue();
  }
  return carved;
}
