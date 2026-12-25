function hillshadeAt(hf, i, j) {
  const { nx, ny, cellM, heights } = hf;
  const iL = Math.max(0, i - 1);
  const iR = Math.min(nx - 1, i + 1);
  const jU = Math.max(0, j - 1);
  const jD = Math.min(ny - 1, j + 1);
  const dzdx = (heights[j * nx + iR] - heights[j * nx + iL]) / ((iR - iL) * cellM);
  const dzdz = (heights[jD * nx + i] - heights[jU * nx + i]) / ((jD - jU) * cellM);
  const nxv = -dzdx;
  const nyv = 1;
  const nzv = -dzdz;
  const len = Math.hypot(nxv, nyv, nzv) || 1;
  const lx = 0.45;
  const ly = 0.75;
  const lz = 0.35;
  const llen = Math.hypot(lx, ly, lz);
  const ndotl = Math.max(0.18, (nxv * lx + nyv * ly + nzv * lz) / (len * llen));
  return ndotl;
}

export function orthoColors(hf, ortho) {
  const colors = new Float32Array(hf.nx * hf.ny * 3);
  for (let j = 0; j < hf.ny; j++) {
    for (let i = 0; i < hf.nx; i++) {
      const idx = j * hf.nx + i;
      const x = -((hf.nx - 1) * hf.cellM) / 2 + i * hf.cellM;
      const z = -((hf.ny - 1) * hf.cellM) / 2 + j * hf.cellM;
      const [r, g, b] = ortho.sample(x, z);
      const shade = 0.55 + 0.45 * hillshadeAt(hf, i, j);
      colors[idx * 3] = r * shade;
      colors[idx * 3 + 1] = g * shade;
      colors[idx * 3 + 2] = b * shade;
    }
  }
  return colors;
}
