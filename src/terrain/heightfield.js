import * as THREE from "three";

export function sampleHeight(hf, x, z) {
  const fx = (x + hf.sizeM / 2) / hf.cellM;
  const fz = (z + hf.sizeM / 2) / hf.cellM;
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

export function buildTerrainGeometry(hf, colors) {
  const { nx, ny, cellM, sizeM, heights, zmin } = hf;
  const positions = new Float32Array(nx * ny * 3);
  const cols = colors;

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      const x = -sizeM / 2 + i * cellM;
      const z = -sizeM / 2 + j * cellM;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = heights[idx] - zmin;
      positions[idx * 3 + 2] = z;
    }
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
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
