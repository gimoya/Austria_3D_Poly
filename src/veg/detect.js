import { debugDetail } from "../ui/debug.js";
import { yieldIfDue } from "../ui/yieldUi.js";

function idx(hf, i, j) {
  return j * hf.nx + i;
}

export async function buildNdom(dtm, dsm) {
  const raw = new Float32Array(dtm.heights.length);
  for (let i = 0; i < raw.length; i++) {
    raw[i] = Math.max(0, dsm.heights[i] - dtm.heights[i]);
  }

  const smooth = new Float32Array(raw.length);
  for (let j = 0; j < dtm.ny; j++) {
    for (let i = 0; i < dtm.nx; i++) {
      let sum = 0;
      let n = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= dtm.nx || jj >= dtm.ny) continue;
          sum += raw[idx(dtm, ii, jj)];
          n++;
        }
      }
      smooth[idx(dtm, i, j)] = sum / n;
    }
    await yieldIfDue();
  }
  let maxH = 0;
  let over = 0;
  let rawMax = 0;
  for (let i = 0; i < smooth.length; i++) {
    if (raw[i] > rawMax) rawMax = raw[i];
    if (smooth[i] > maxH) maxH = smooth[i];
    if (smooth[i] >= 2.5) over++;
  }
  debugDetail(`raw max ${rawMax.toFixed(2)} m`);
  debugDetail(`smooth max ${maxH.toFixed(2)} m`);
  debugDetail(`cells ≥2.5 m ${over}/${smooth.length}`);
  return smooth;
}

function ringMean(ndom, hf, i, j) {
  let sum = 0;
  let n = 0;
  for (let dj = -2; dj <= 2; dj++) {
    for (let di = -2; di <= 2; di++) {
      if (di === 0 && dj === 0) continue;
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= hf.nx || jj >= hf.ny) continue;
      sum += ndom[idx(hf, ii, jj)];
      n++;
    }
  }
  return n ? sum / n : 0;
}

function isLocalMax(ndom, hf, i, j, radius) {
  const h = ndom[idx(hf, i, j)];
  for (let dj = -radius; dj <= radius; dj++) {
    for (let di = -radius; di <= radius; di++) {
      if (di === 0 && dj === 0) continue;
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= hf.nx || jj >= hf.ny) continue;
      const other = ndom[idx(hf, ii, jj)];
      if (other > h) return false;
      if (other === h && (jj < j || (jj === j && ii < i))) return false;
    }
  }
  return true;
}

export async function detectTrees(hf, ndom, forestMask) {
  if (hf.cellM !== 1) {
    throw new Error("Tree detection requires a 1 m grid.");
  }
  const trees = [];
  const radius = 3;
  let forestCells = 0;
  let heightPass = 0;
  let tooTall = 0;
  let notPeak = 0;
  let pointedN = 0;
  for (let j = radius; j < hf.ny - radius; j++) {
    for (let i = radius; i < hf.nx - radius; i++) {
      const id = idx(hf, i, j);
      if (!forestMask[id]) continue;
      forestCells++;
      const heightM = ndom[id];
      if (heightM < 2.5) continue;
      if (heightM > 50) {
        tooTall++;
        continue;
      }
      heightPass++;
      if (!isLocalMax(ndom, hf, i, j, radius)) {
        notPeak++;
        continue;
      }
      const rise = heightM - ringMean(ndom, hf, i, j);
      const pointed = rise > 1.2;
      if (heightM > 4 && pointed) pointedN++;
      const kind =
        heightM <= 4 ? "shrub" : pointed ? "evergreen" : "deciduous";
      trees.push({
        x: -((hf.nx - 1) * hf.cellM) / 2 + i * hf.cellM,
        z: -((hf.ny - 1) * hf.cellM) / 2 + j * hf.cellM,
        heightM,
        kind,
        yaw: ((i * 12.9898 + j * 78.233) % 1) * Math.PI * 2,
      });
    }
    await yieldIfDue();
  }
  const counts = { shrub: 0, evergreen: 0, deciduous: 0 };
  let minH = Infinity;
  let maxH = -Infinity;
  for (const tree of trees) {
    counts[tree.kind]++;
    if (tree.heightM < minH) minH = tree.heightM;
    if (tree.heightM > maxH) maxH = tree.heightM;
  }
  debugDetail(`forest ${forestCells}`);
  debugDetail(`≥2.5 m ${heightPass}`);
  debugDetail(`>50 m ${tooTall}`);
  debugDetail(`not peak ${notPeak}`);
  debugDetail(`peaks ${trees.length}`);
  debugDetail(`pointed>4 m ${pointedN}`);
  debugDetail(`shrub ${counts.shrub}`);
  debugDetail(`evergreen ${counts.evergreen}`);
  debugDetail(`deciduous ${counts.deciduous}`);
  debugDetail(
    `h ${trees.length ? `${minH.toFixed(2)}-${maxH.toFixed(2)}` : "none"} m`,
  );
  return trees;
}
