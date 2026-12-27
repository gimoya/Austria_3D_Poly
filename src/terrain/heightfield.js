import * as THREE from "three";
import { yieldIfDue } from "../ui/yieldUi.js";

export function extentX(hf) {
  return (hf.nx - 1) * hf.cellM;
}

export function extentZ(hf) {
  return (hf.ny - 1) * hf.cellM;
}

export function sampleHeight(hf, x, z) {
  const fx = (x + extentX(hf) / 2) / hf.cellM;
  const fz = (z + extentZ(hf) / 2) / hf.cellM;
  if (fx < 0 || fz < 0 || fx > hf.nx - 1 || fz > hf.ny - 1) return null;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const i1 = Math.min(hf.nx - 1, i0 + 1);
  const j1 = Math.min(hf.ny - 1, j0 + 1);
  const tx = fx - i0;
  const tz = fz - j0;
  const h00 = hf.heights[j0 * hf.nx + i0];
  const h10 = hf.heights[j0 * hf.nx + i1];
  const h01 = hf.heights[j1 * hf.nx + i0];
  const h11 = hf.heights[j1 * hf.nx + i1];
  return (
    h00 * (1 - tx) * (1 - tz) +
    h10 * tx * (1 - tz) +
    h01 * (1 - tx) * tz +
    h11 * tx * tz
  );
}

export async function buildTerrainGeometry(hf) {
  const { nx, ny, cellM, heights, zmin } = hf;
  const halfX = extentX(hf) / 2;
  const halfZ = extentZ(hf) / 2;
  const positions = new Float32Array(nx * ny * 3);
  const uvs = new Float32Array(nx * ny * 2);

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      const x = -halfX + i * cellM;
      const z = -halfZ + j * cellM;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = heights[idx] - zmin;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = (x + halfX) / extentX(hf);
      uvs[idx * 2 + 1] = (z + halfZ) / extentZ(hf);
    }
    await yieldIfDue();
  }

  const indices = [];
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    await yieldIfDue();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  await yieldIfDue();
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
