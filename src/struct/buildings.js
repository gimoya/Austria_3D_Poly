import * as THREE from "three";
import {
  clipPolygonToTerrain,
  openRing,
  shapeFromPolygon,
} from "../geom/polygon.js";
import { extentX, extentZ, sampleHeight } from "../terrain/heightfield.js";
import { debugDetail, debugLog } from "../ui/debug.js";
import { yieldIfDue } from "../ui/yieldUi.js";

function centroid(ring) {
  const pts = openRing(ring);
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p.x;
    z += p.z;
  }
  return { x: x / pts.length, z: z / pts.length };
}

function minAreaObb(ring) {
  const pts = openRing(ring);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    let ux = b.x - a.x;
    let uz = b.z - a.z;
    const len = Math.hypot(ux, uz);
    if (len < 1e-9) continue;
    ux /= len;
    uz /= len;
    const vx = -uz;
    const vz = ux;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of pts) {
      const u = p.x * ux + p.z * uz;
      const v = p.x * vx + p.z * vz;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      const longIsU = maxU - minU >= maxV - minV;
      best = {
        area,
        ux: longIsU ? ux : vx,
        uz: longIsU ? uz : vz,
        cx: ((minU + maxU) / 2) * ux + ((minV + maxV) / 2) * vx,
        cz: ((minU + maxU) / 2) * uz + ((minV + maxV) / 2) * vz,
        halfWidth: longIsU ? (maxV - minV) / 2 : (maxU - minU) / 2,
      };
    }
  }
  if (!best || best.halfWidth <= 1e-6) {
    throw new Error("Building footprint has no usable long axis.");
  }
  const n = Math.hypot(best.ux, best.uz);
  best.ux /= n;
  best.uz /= n;
  return best;
}

function ridgeHits(ring, mid, ux, uz) {
  const pts = openRing(ring);
  const hits = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const sx = b.x - a.x;
    const sz = b.z - a.z;
    const den = ux * sz - uz * sx;
    if (Math.abs(den) < 1e-12) {
      const cross = ux * (a.z - mid.z) - uz * (a.x - mid.x);
      if (Math.abs(cross) < 1e-8) {
        hits.push({
          x: a.x,
          z: a.z,
          t: (a.x - mid.x) * ux + (a.z - mid.z) * uz,
        });
        hits.push({
          x: b.x,
          z: b.z,
          t: (b.x - mid.x) * ux + (b.z - mid.z) * uz,
        });
      }
      continue;
    }
    const t = ((a.x - mid.x) * sz - (a.z - mid.z) * sx) / den;
    const s = ((a.x - mid.x) * uz - (a.z - mid.z) * ux) / den;
    if (s < -1e-8 || s > 1 + 1e-8) continue;
    const ss = Math.max(0, Math.min(1, s));
    hits.push({
      x: a.x + ss * sx,
      z: a.z + ss * sz,
      t,
    });
  }
  hits.sort((p, q) => p.t - q.t);
  const uniq = [];
  for (const hit of hits) {
    const prev = uniq[uniq.length - 1];
    if (!prev || Math.hypot(hit.x - prev.x, hit.z - prev.z) > 1e-6) {
      uniq.push(hit);
    }
  }
  if (uniq.length < 2) {
    throw new Error("Building ridge does not cross the footprint twice.");
  }
  return [uniq[0], uniq[uniq.length - 1]];
}

function insertPoint(pts, point) {
  for (let i = 0; i < pts.length; i++) {
    if (Math.hypot(pts[i].x - point.x, pts[i].z - point.z) <= 1e-6) return i;
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const sx = b.x - a.x;
    const sz = b.z - a.z;
    const len2 = sx * sx + sz * sz;
    if (len2 < 1e-16) continue;
    const s = ((point.x - a.x) * sx + (point.z - a.z) * sz) / len2;
    if (s <= 1e-8 || s >= 1 - 1e-8) continue;
    const px = a.x + s * sx;
    const pz = a.z + s * sz;
    if (Math.hypot(px - point.x, pz - point.z) <= 1e-5) {
      pts.splice(i + 1, 0, { x: point.x, z: point.z });
      return i + 1;
    }
  }
  throw new Error("Ridge endpoint is not on the building footprint.");
}

function chain(pts, i0, i1) {
  const out = [];
  let i = i0;
  out.push(pts[i]);
  while (i !== i1) {
    i = (i + 1) % pts.length;
    out.push(pts[i]);
  }
  return out;
}

function prismHeight(p, obb, eavesM, maxM) {
  const vx = -obb.uz;
  const vz = obb.ux;
  const dist = Math.abs((p.x - obb.cx) * vx + (p.z - obb.cz) * vz);
  const t = Math.min(1, dist / obb.halfWidth);
  return maxM - (maxM - eavesM) * t;
}

function triangulateSide(side, eavesM, maxM, obb) {
  const contour = side.map((p) => new THREE.Vector2(p.x, -p.z));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const positions = [];
  for (const [ia, ib, ic] of faces) {
    for (const idx of [ia, ib, ic]) {
      const p = side[idx];
      positions.push(p.x, prismHeight(p, obb, eavesM, maxM), p.z);
    }
  }
  return positions;
}

function gableRoofGeometry(ring, eavesM, maxM) {
  const obb = minAreaObb(ring);
  const [hitA, hitB] = ridgeHits(ring, { x: obb.cx, z: obb.cz }, obb.ux, obb.uz);
  const pts = openRing(ring);
  const iA = insertPoint(pts, hitA);
  const iB = insertPoint(pts, hitB);
  if (iA === iB) {
    throw new Error("Building ridge endpoints collapsed.");
  }
  const sideA = chain(pts, iA, iB);
  const sideB = chain(pts, iB, iA);
  const positions = [
    ...triangulateSide(sideA, eavesM, maxM, obb),
    ...triangulateSide(sideB, eavesM, maxM, obb),
    ...gableEndFaces(pts, eavesM, maxM, obb),
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.computeVertexNormals();
  return geometry;
}

function wallGeometry(shape, heightM) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: heightM,
    bevelEnabled: false,
  });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function footprintMinHeight(hf, rings) {
  let minH = Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      const h = sampleHeight(hf, p.x, p.z);
      if (h != null && h < minH) minH = h;
    }
  }
  return minH === Infinity ? null : minH;
}

function gableEndFaces(pts, eavesM, maxM, obb) {
  const positions = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const yp = prismHeight(p, obb, eavesM, maxM);
    const yq = prismHeight(q, obb, eavesM, maxM);
    if (yp <= eavesM + 1e-4 && yq <= eavesM + 1e-4) continue;
    if (yp > eavesM + 1e-4) {
      positions.push(p.x, eavesM, p.z, p.x, yp, p.z, q.x, yq, q.z);
    }
    if (yq > eavesM + 1e-4) {
      positions.push(p.x, eavesM, p.z, q.x, yq, q.z, q.x, eavesM, q.z);
    }
  }
  return positions;
}

export async function buildBuildings(hf, buildings, ortho) {
  const group = new THREE.Group();
  group.name = "buildings";
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;
  let footprints = 0;
  let skipped = 0;
  let gables = 0;
  let flats = 0;

  for (const building of buildings) {
    for (const rings of building.polygons) {
      footprints++;
      if (!rings.length || rings[0].length < 4) {
        throw new Error(`Building ${building.id} has a degenerate ring.`);
      }
      const clipped = clipPolygonToTerrain(rings, halfX, halfZ);
      if (!clipped) {
        skipped++;
        debugLog(`Building ${building.id}`);
        debugDetail("skipped clip");
        continue;
      }
      const { shape, outer } = shapeFromPolygon(clipped);
      const mid = centroid(outer);
      const ground = footprintMinHeight(hf, clipped);
      if (ground == null) {
        throw new Error(`Building ${building.id} clipped footprint has no terrain height.`);
      }

      const rise = building.maxM - building.heightM;
      const eavesGableM = 2 * building.heightM - building.maxM;
      const gable = rise > 1 && eavesGableM > 0;
      const eavesM = gable ? eavesGableM : building.heightM;
      const y = ground - hf.zmin;
      debugLog(`Building ${building.id}  ${gable ? "gable" : "flat"}`);
      debugDetail(`median ${building.heightM.toFixed(2)}`);
      debugDetail(`max ${building.maxM.toFixed(2)}`);
      debugDetail(`eaves ${eavesM.toFixed(2)}`);
      debugDetail(`rise ${rise.toFixed(2)}`);
      debugDetail(`ground ${ground.toFixed(2)}`);
      debugDetail(`y ${y.toFixed(2)}`);
      debugDetail(`ring ${outer.length}`);
      if (gable) {
        const obb = minAreaObb(outer);
        debugDetail(`roof axis ${obb.ux.toFixed(3)},${obb.uz.toFixed(3)}`);
        debugDetail(`halfWidth ${obb.halfWidth.toFixed(2)}`);
        debugDetail(`centre ${obb.cx.toFixed(1)},${obb.cz.toFixed(1)}`);
        gables++;
      } else {
        flats++;
      }

      const [r, g, b] = ortho.sample(mid.x, mid.z);
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(r, g, b),
        roughness: 0.88,
        metalness: 0.02,
      });

      const walls = new THREE.Mesh(wallGeometry(shape, eavesM), material);
      walls.position.y = y;
      walls.castShadow = true;
      walls.receiveShadow = true;
      group.add(walls);

      if (gable) {
        const roof = new THREE.Mesh(
          gableRoofGeometry(outer, eavesM, building.maxM),
          material,
        );
        roof.position.y = y;
        roof.castShadow = true;
        roof.receiveShadow = true;
        group.add(roof);
      }
      await yieldIfDue();
    }
  }

  debugDetail(`footprints ${footprints}`);
  debugDetail(`built ${gables + flats}`);
  debugDetail(`gable ${gables}`);
  debugDetail(`flat ${flats}`);
  debugDetail(`skipped ${skipped}`);
  return group;
}
