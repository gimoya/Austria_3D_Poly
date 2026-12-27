import * as THREE from "three";
import { yieldIfDue } from "../ui/yieldUi.js";

export const ROCK_TILE_M = 12;

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrap(i, period) {
  return ((i % period) + period) % period;
}

function valueNoise(x, y, period) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const v00 = hash(wrap(x0, period), wrap(y0, period));
  const v10 = hash(wrap(x0 + 1, period), wrap(y0, period));
  const v01 = hash(wrap(x0, period), wrap(y0 + 1, period));
  const v11 = hash(wrap(x0 + 1, period), wrap(y0 + 1, period));
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

function fbm(x, y, period, octaves) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, period * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export async function createRockTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const warp = fbm(u * 4, v * 4, 4, 4);
      const body = fbm(u * 6 + warp, v * 6 - warp, 6, 5);
      const grain = fbm(u * 28, v * 28, 28, 3);
      const ridge = 1 - Math.abs(2 * fbm(u * 5 + 2.7, v * 5 - 1.3, 5, 4) - 1);
      const crack = ridge > 0.78 ? (ridge - 0.78) / 0.22 : 0;
      const strata = 0.5 + 0.5 * Math.sin((v * 9 + body * 1.8) * Math.PI * 2);
      const shade =
        0.42 +
        body * 0.38 +
        grain * 0.12 +
        strata * 0.08 -
        crack * 0.34;
      const warm = 8 + body * 10;
      const i = (y * size + x) * 4;
      image.data[i] = Math.max(0, Math.min(255, shade * 255 + warm));
      image.data[i + 1] = Math.max(0, Math.min(255, shade * 248 + warm * 0.4));
      image.data[i + 2] = Math.max(0, Math.min(255, shade * 236));
      image.data[i + 3] = 255;
    }
    await yieldIfDue();
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
