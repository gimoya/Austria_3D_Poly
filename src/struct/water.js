import * as THREE from "three";
import {
  clipPolygonToTerrain,
  openRing,
  pointInPolygon,
  polygonBounds,
  shapeFromPolygon,
} from "../geom/polygon.js";
import { extentX, extentZ, sampleHeight } from "../terrain/heightfield.js";
import { yieldIfDue } from "../ui/yieldUi.js";

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function planeHeight(hf, rings) {
  const bounds = polygonBounds(rings);
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;
  const i0 = Math.max(0, Math.floor((bounds.minX + halfX) / hf.cellM));
  const i1 = Math.min(hf.nx - 1, Math.ceil((bounds.maxX + halfX) / hf.cellM));
  const j0 = Math.max(0, Math.floor((bounds.minZ + halfZ) / hf.cellM));
  const j1 = Math.min(hf.ny - 1, Math.ceil((bounds.maxZ + halfZ) / hf.cellM));
  const heights = [];
  for (let j = j0; j <= j1; j++) {
    const z = -halfZ + j * hf.cellM;
    for (let i = i0; i <= i1; i++) {
      const x = -halfX + i * hf.cellM;
      if (!pointInPolygon(x, z, rings)) continue;
      heights.push(hf.heights[j * hf.nx + i]);
    }
  }
  if (heights.length) return median(heights);

  let x = 0;
  let z = 0;
  const outer = openRing(rings[0]);
  for (const p of outer) {
    x += p.x;
    z += p.z;
  }
  return sampleHeight(hf, x / outer.length, z / outer.length);
}

export async function buildWater(hf, waters) {
  const group = new THREE.Group();
  group.name = "water";
  const material = new THREE.MeshStandardMaterial({
    color: 0x2f6f9a,
    roughness: 0.18,
    metalness: 0.08,
    transparent: true,
    opacity: 0.82,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;

  for (const water of waters) {
    for (const rings of water.polygons) {
      if (!rings.length || rings[0].length < 4) {
        throw new Error(`Water ${water.id} has a degenerate ring.`);
      }
      const clipped = clipPolygonToTerrain(rings, halfX, halfZ);
      if (!clipped) continue;
      const height = planeHeight(hf, clipped);
      if (height == null) continue;
      const geometry = new THREE.ShapeGeometry(shapeFromPolygon(clipped).shape);
      geometry.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.y = height - hf.zmin + 0.05;
      mesh.receiveShadow = true;
      group.add(mesh);
      await yieldIfDue();
    }
  }

  return group;
}
