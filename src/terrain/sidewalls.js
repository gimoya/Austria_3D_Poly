import * as THREE from "three";
import { yieldIfDue } from "../ui/yieldUi.js";

const BASE_UNDER_MIN_M = 50;
const OUT_M = 0.05;
const TEXTURE_DEPTH_M = 220;
const TEXTURE_TILE_M = 160;
const TEX_W = 1024;
const TOP_SOIL_M = 2.9;
const ROCK_V_TOP = 0.28;
const ROCK_V_BOTTOM = 0.02;
const TOP_SOIL_RGB = [156, 128, 92];
const UNDER_LAYERS = [
  { thickM: 16.8, rgb: [186, 168, 140] },
  { thickM: 26.4, rgb: [112, 110, 106] },
  { thickM: 42.0, rgb: [132, 138, 142] },
  { thickM: 146.1, rgb: [168, 176, 180] },
];

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function wrap(i, period) {
  return ((i % period) + period) % period;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y, period) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const v00 = hash(wrap(x0, period), y0);
  const v10 = hash(wrap(x0 + 1, period), y0);
  const v01 = hash(wrap(x0, period), y0 + 1);
  const v11 = hash(wrap(x0 + 1, period), y0 + 1);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

function islandNoise(x, y, layer) {
  const n1 = valueNoise(x / 128 + layer * 3.1, y / 128 + layer * 1.7, TEX_W / 128);
  const n2 = valueNoise(x / 64 + 8.4, y / 64 + layer * 2.2, TEX_W / 64);
  const n3 = valueNoise(x / 256 + layer * 5.4, y / 128 + 2.8, TEX_W / 256);
  return n1 * 0.46 + n2 * 0.24 + n3 * 0.3;
}

function undulation(x, layer) {
  const n1 = valueNoise(x / 128 + layer * 2.3, layer * 4.1, TEX_W / 128);
  const n2 = valueNoise(x / 64 + 5.5, layer * 1.7 + 3.3, TEX_W / 64);
  return (n1 * 0.68 + n2 * 0.32) * 2 - 1;
}

function thicknessScale(x, layer) {
  return 1 + 0.2 * undulation(x, layer);
}

function stoneShade(x, y, layer) {
  const cell = hash(layer + 1.3, 4.8) > 0.45 ? 32 : 64;
  const period = TEX_W / cell;
  const warpX = (valueNoise(x / 64 + layer, y / 64, TEX_W / 64) - 0.5) * 22;
  const warpY = (valueNoise(x / 64 + 6.2, y / 64 + layer, TEX_W / 64) - 0.5) * 22;
  const ox0 = hash(layer + 2.2, 7.1) * cell;
  const oy0 = hash(layer + 5.5, 3.4) * cell;
  const sx = x + ox0 + warpX;
  const sy = y + oy0 + warpY;
  const cx = Math.floor(sx / cell);
  const cy = Math.floor(sy / cell);
  let best = Infinity;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const ix = wrap(cx + ox, period);
      const iy = cy + oy;
      const px = (cx + ox + hash(ix, iy + 4.2 + layer)) * cell;
      const py = (cy + oy + hash(ix + 8.1, iy + 1.7 + layer)) * cell;
      const dx = sx - px;
      const dy = sy - py;
      const d = dx * dx + dy * dy;
      if (d < best) {
        best = d;
        id = hash(ix + 2.4, iy + 6.6 + layer);
      }
    }
  }
  const edge = Math.sqrt(best) / cell;
  const tone = (id - 0.5) * 70;
  const crack = edge > 0.4 ? -22 : 0;
  return tone + crack;
}

function layerColor(depthM, x, y, n) {
  let rgb = UNDER_LAYERS[UNDER_LAYERS.length - 1].rgb;
  let stony = true;
  let layer = UNDER_LAYERS.length;
  const soilUntil = TOP_SOIL_M + undulation(x, 0) * 0.35;
  if (depthM <= soilUntil) {
    rgb = TOP_SOIL_RGB;
    stony = false;
  } else {
    let until = soilUntil;
    for (let i = 0; i < UNDER_LAYERS.length; i++) {
      until += UNDER_LAYERS[i].thickM * thicknessScale(x, i + 1);
      if (depthM <= until) {
        rgb = UNDER_LAYERS[i].rgb;
        stony = true;
        layer = i + 1;
        break;
      }
    }
  }
  const grain = (n - 0.5) * (stony ? 8 : 16);
  const islandCut = 0.46 + valueNoise(x / 128 + layer * 1.9, y / 96 + 4.4, TEX_W / 128) * 0.22;
  const island = stony && islandNoise(x, y, layer) < islandCut;
  const rock = stony && !island ? stoneShade(x, y, layer) : island ? (islandNoise(x, y, layer) - 0.4) * 18 : 0;
  return [
    Math.max(0, Math.min(255, rgb[0] + grain + rock)),
    Math.max(0, Math.min(255, rgb[1] + grain + rock)),
    Math.max(0, Math.min(255, rgb[2] + grain + rock)),
  ];
}

async function soilTexture() {
  const w = TEX_W;
  const h = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const depthM = (y / (h - 1)) * TEXTURE_DEPTH_M;
    for (let x = 0; x < w; x++) {
      const n = hash(x, y);
      const [r, g, b] = layerColor(depthM, x, y, n);
      const i = (y * w + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
    await yieldIfDue();
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function minMeshY(hf) {
  let minH = Infinity;
  for (let i = 0; i < hf.heights.length; i++) {
    if (hf.heights[i] < minH) minH = hf.heights[i];
  }
  return minH - hf.zmin;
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
  return pts;
}

async function buildSidewallGeometry(hf) {
  const baseY = minMeshY(hf) - BASE_UNDER_MIN_M;
  const positions = [];
  const uvs = [];
  const indices = [];
  const edges = ["north", "east", "south", "west"];

  for (const edge of edges) {
    const pts = edgePoints(hf, edge);
    const start = positions.length / 3;
    for (let k = 0; k < pts.length; k++) {
      const { i, j } = pts[k];
      let x = -((hf.nx - 1) * hf.cellM) / 2 + i * hf.cellM;
      let z = -((hf.ny - 1) * hf.cellM) / 2 + j * hf.cellM;
      if (i === 0) x -= OUT_M;
      if (i === hf.nx - 1) x += OUT_M;
      if (j === 0) z -= OUT_M;
      if (j === hf.ny - 1) z += OUT_M;
      const topY = hf.heights[j * hf.nx + i] - hf.zmin;
      const u = (k * hf.cellM) / TEXTURE_TILE_M;
      const soilY = Math.max(baseY, topY - TEXTURE_DEPTH_M);
      positions.push(x, topY, z, x, soilY, z, x, soilY, z, x, baseY, z);
      uvs.push(u, 1, u, 0, u, ROCK_V_TOP, u, ROCK_V_BOTTOM);
      await yieldIfDue();
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const a = start + k * 4;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      const e = a + 4;
      const f = a + 5;
      const g = a + 6;
      const h = a + 7;
      indices.push(a, e, b, e, f, b);
      indices.push(c, g, d, g, h, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  await yieldIfDue();
  geo.computeVertexNormals();
  return geo;
}

export async function buildSidewallMesh(hf) {
  const mesh = new THREE.Mesh(
    await buildSidewallGeometry(hf),
    new THREE.MeshStandardMaterial({
      map: await soilTexture(),
      roughness: 0.96,
      metalness: 0.0,
    }),
  );
  mesh.name = "sidewalls";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
