import * as THREE from "three";
import {
  clipPolygonToTerrain,
  openRing,
  pointInPolygon,
  shapeFromPolygon,
} from "../geom/polygon.js";
import { extentX, extentZ, sampleHeight } from "../terrain/heightfield.js";
import { yieldIfDue } from "../ui/yieldUi.js";

const WATER_LIFT_M = -0.2;
const WATER_CUT_OPACITY = 0.4;

function onSameClipEdge(a, b, halfX, halfZ) {
  const eps = 1e-6;
  const onX =
    Math.abs(a.x - b.x) < eps &&
    (Math.abs(a.x + halfX) < eps || Math.abs(a.x - halfX) < eps);
  const onZ =
    Math.abs(a.z - b.z) < eps &&
    (Math.abs(a.z + halfZ) < eps || Math.abs(a.z - halfZ) < eps);
  return onX || onZ;
}

function densifyClipRing(ring, halfX, halfZ, cellM) {
  const pts = openRing(ring);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push(a);
    if (!onSameClipEdge(a, b, halfX, halfZ)) continue;
    if (Math.abs(a.x - b.x) < 1e-6) {
      const z0 = Math.min(a.z, b.z);
      const z1 = Math.max(a.z, b.z);
      const step = b.z > a.z ? cellM : -cellM;
      let z = -halfZ + Math.ceil((z0 + halfZ) / cellM) * cellM;
      const samples = [];
      for (; z < z1 - 1e-6; z += cellM) {
        if (z > z0 + 1e-6) samples.push({ x: a.x, z });
      }
      if (step < 0) samples.reverse();
      out.push(...samples);
    } else {
      const x0 = Math.min(a.x, b.x);
      const x1 = Math.max(a.x, b.x);
      const step = b.x > a.x ? cellM : -cellM;
      let x = -halfX + Math.ceil((x0 + halfX) / cellM) * cellM;
      const samples = [];
      for (; x < x1 - 1e-6; x += cellM) {
        if (x > x0 + 1e-6) samples.push({ x, z: a.z });
      }
      if (step < 0) samples.reverse();
      out.push(...samples);
    }
  }
  return out;
}

function densifyClippedWater(rings, halfX, halfZ, cellM) {
  return rings.map((ring) => densifyClipRing(ring, halfX, halfZ, cellM));
}

function drapeWaterGeometry(hf, geometry) {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const height = sampleHeight(hf, pos.getX(i), pos.getZ(i));
    if (height == null) {
      throw new Error("Water vertex is outside the terrain.");
    }
    pos.setY(i, height - hf.zmin + WATER_LIFT_M);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
}

function waterMaterial(opacity) {
  return new THREE.MeshStandardMaterial({
    color: 0x2f6f9a,
    roughness: 0.18,
    metalness: 0.08,
    transparent: true,
    opacity,
  });
}

function inAnyWater(x, z, waters) {
  for (const water of waters) {
    for (const rings of water.polygons) {
      if (pointInPolygon(x, z, rings)) return true;
    }
  }
  return false;
}

function segmentHitT(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const qx = cx - ax;
  const qz = cz - az;
  const t = (qx * sz - qz * sx) / denom;
  const u = (qx * rz - qz * rx) / denom;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return Math.max(0, Math.min(1, t));
}

function edgePoints(hf, edge) {
  const pts = [];
  if (edge === "north") {
    for (let i = 0; i < hf.nx; i++) pts.push({ i, j: 0 });
  } else if (edge === "east") {
    for (let j = 0; j < hf.ny; j++) pts.push({ i: hf.nx - 1, j });
  } else if (edge === "south") {
    for (let i = hf.nx - 1; i >= 0; i--) pts.push({ i, j: hf.ny - 1 });
  } else {
    for (let j = hf.ny - 1; j >= 0; j--) pts.push({ i: 0, j });
  }
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;
  return pts.map(({ i, j }) => ({
    x: -halfX + i * hf.cellM,
    z: -halfZ + j * hf.cellM,
  }));
}

function cutHits(ax, az, bx, bz, waters) {
  const hits = [0, 1];
  for (const water of waters) {
    for (const rings of water.polygons) {
      for (const ring of rings) {
        const pts = openRing(ring);
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const t = segmentHitT(
            ax,
            az,
            bx,
            bz,
            pts[j].x,
            pts[j].z,
            pts[i].x,
            pts[i].z,
          );
          if (t != null) hits.push(t);
        }
      }
    }
  }
  hits.sort((a, b) => a - b);
  const unique = [];
  for (const t of hits) {
    if (!unique.length || t - unique[unique.length - 1] > 1e-8) unique.push(t);
  }
  return unique;
}

function waterY(hf, x, z) {
  const height = sampleHeight(hf, x, z);
  if (height == null) {
    throw new Error("Water cut vertex is outside the terrain.");
  }
  return height - hf.zmin + WATER_LIFT_M;
}

function bedY(hf, x, z) {
  const height = sampleHeight(hf, x, z);
  if (height == null) {
    throw new Error("Water cut bed is outside the terrain.");
  }
  return height - hf.zmin;
}

async function buildWaterCutGeometry(natural, carved, waters) {
  const positions = [];
  const indices = [];
  const edges = ["north", "east", "south", "west"];

  for (const edge of edges) {
    const pts = edgePoints(natural, edge);
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k];
      const b = pts[k + 1];
      const hits = cutHits(a.x, a.z, b.x, b.z, waters);
      for (let h = 0; h < hits.length - 1; h++) {
        const t0 = hits[h];
        const t1 = hits[h + 1];
        if (t1 - t0 < 1e-8) continue;
        const tm = (t0 + t1) / 2;
        const mx = a.x + (b.x - a.x) * tm;
        const mz = a.z + (b.z - a.z) * tm;
        if (!inAnyWater(mx, mz, waters)) continue;
        const x0 = a.x + (b.x - a.x) * t0;
        const z0 = a.z + (b.z - a.z) * t0;
        const x1 = a.x + (b.x - a.x) * t1;
        const z1 = a.z + (b.z - a.z) * t1;
        const top0 = waterY(natural, x0, z0);
        const top1 = waterY(natural, x1, z1);
        const bot0 = bedY(carved, x0, z0);
        const bot1 = bedY(carved, x1, z1);
        const d0 = top0 - bot0;
        const d1 = top1 - bot1;
        if (d0 <= 0 && d1 <= 0) continue;
        let u0 = 0;
        let u1 = 1;
        if (d0 <= 0) u0 = d0 / (d0 - d1);
        if (d1 <= 0) u1 = d0 / (d0 - d1);
        const xa = x0 + (x1 - x0) * u0;
        const za = z0 + (z1 - z0) * u0;
        const xb = x0 + (x1 - x0) * u1;
        const zb = z0 + (z1 - z0) * u1;
        const topA = top0 + (top1 - top0) * u0;
        const topB = top0 + (top1 - top0) * u1;
        const botA = bot0 + (bot1 - bot0) * u0;
        const botB = bot0 + (bot1 - bot0) * u1;
        const start = positions.length / 3;
        positions.push(xa, topA, za, xa, botA, za, xb, topB, zb, xb, botB, zb);
        indices.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
      }
      await yieldIfDue();
    }
  }

  if (!indices.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export async function buildWater(hf, waters, carved) {
  const group = new THREE.Group();
  group.name = "water";
  const material = waterMaterial(0.82);
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;

  for (const water of waters) {
    for (const rings of water.polygons) {
      if (!rings.length || rings[0].length < 4) {
        throw new Error(`Water ${water.id} has a degenerate ring.`);
      }
      const clipped = clipPolygonToTerrain(rings, halfX, halfZ);
      if (!clipped) continue;
      const densified = densifyClippedWater(clipped, halfX, halfZ, hf.cellM);
      const geometry = new THREE.ShapeGeometry(shapeFromPolygon(densified).shape);
      geometry.rotateX(-Math.PI / 2);
      drapeWaterGeometry(hf, geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      group.add(mesh);
      await yieldIfDue();
    }
  }

  const cutGeo = await buildWaterCutGeometry(hf, carved, waters);
  if (cutGeo) {
    const cutMesh = new THREE.Mesh(cutGeo, waterMaterial(WATER_CUT_OPACITY));
    cutMesh.receiveShadow = true;
    group.add(cutMesh);
  }

  return group;
}
