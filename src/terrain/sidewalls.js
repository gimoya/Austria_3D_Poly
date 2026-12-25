import * as THREE from "three";

const BASE_UNDER_MIN_M = 50;
const TEXTURE_DEPTH_M = 80;
const TEXTURE_TILE_M = 10;
const ROCK_V_TOP = 0.28;
const ROCK_V_BOTTOM = 0.02;

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function layerColor(depthM, n) {
  const layers = [
    { until: 2.9, rgb: [92, 68, 46] },
    { until: 8.5, rgb: [186, 168, 140] },
    { until: 17.3, rgb: [112, 110, 106] },
    { until: 31.3, rgb: [132, 138, 142] },
    { until: TEXTURE_DEPTH_M, rgb: [168, 176, 180] },
  ];
  let rgb = layers[layers.length - 1].rgb;
  for (const layer of layers) {
    if (depthM <= layer.until) {
      rgb = layer.rgb;
      break;
    }
  }
  const speck = (n - 0.5) * 26;
  const pebble =
    depthM > 2.9 && depthM < 17.3 && n > 0.88
      ? 18
      : depthM > 17.3 && n > 0.84
        ? 20
        : depthM > 17.3 && n < 0.16
          ? -22
          : 0;
  return [
    Math.max(0, Math.min(255, rgb[0] + speck + pebble)),
    Math.max(0, Math.min(255, rgb[1] + speck + pebble)),
    Math.max(0, Math.min(255, rgb[2] + speck + pebble)),
  ];
}

function soilTexture() {
  const w = 256;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const depthM = (y / (h - 1)) * TEXTURE_DEPTH_M;
    for (let x = 0; x < w; x++) {
      const n = hash(x, y);
      const wave = (hash(x * 0.12, 2.2) - 0.5) * 0.4;
      const [r, g, b] = layerColor(Math.max(0, depthM + wave), n);
      const i = (y * w + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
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

function buildSidewallGeometry(hf) {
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
      const x = -((hf.nx - 1) * hf.cellM) / 2 + i * hf.cellM;
      const z = -((hf.ny - 1) * hf.cellM) / 2 + j * hf.cellM;
      const topY = hf.heights[j * hf.nx + i] - hf.zmin;
      const u = (k * hf.cellM) / TEXTURE_TILE_M;
      const soilY = Math.max(baseY, topY - TEXTURE_DEPTH_M);
      positions.push(x, topY, z, x, soilY, z, x, soilY, z, x, baseY, z);
      uvs.push(u, 1, u, 0, u, ROCK_V_TOP, u, ROCK_V_BOTTOM);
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
  geo.computeVertexNormals();
  return geo;
}

export function buildSidewallMesh(hf) {
  const mesh = new THREE.Mesh(
    buildSidewallGeometry(hf),
    new THREE.MeshStandardMaterial({
      map: soilTexture(),
      roughness: 0.96,
      metalness: 0.0,
    }),
  );
  mesh.name = "sidewalls";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}
