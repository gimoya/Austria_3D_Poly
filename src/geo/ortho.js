import { extentX, extentZ } from "../terrain/heightfield.js";
import { debugLog } from "../ui/debug.js";

const WMS = "https://kataster.bev.gv.at/ortho/ows";

export async function loadOrtho(hf, onProgress = () => {}) {
  onProgress("Loading BEV orthophoto…");
  const minX = hf.originEast;
  const maxX = hf.originEast + extentX(hf);
  const maxY = hf.originNorth;
  const minY = hf.originNorth - extentZ(hf);
  const size = 1024;
  const url =
    `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap` +
    `&LAYERS=bev:RGB&CRS=EPSG:3035` +
    `&BBOX=${minY},${minX},${maxY},${maxX}` +
    `&WIDTH=${size}&HEIGHT=${size}` +
    `&FORMAT=image/jpeg&STYLES=`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Ortho WMS failed (${res.status}).`);
  }
  const type = res.headers.get("content-type");
  if (!type.includes("image")) {
    throw new Error("Ortho WMS did not return an image.");
  }

  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  debugLog(
    `Ortho WMS  ${image.width}×${image.height}  bbox E ${minX.toFixed(0)}–${maxX.toFixed(0)} N ${minY.toFixed(0)}–${maxY.toFixed(0)}`,
  );
  return orthoFromImage(hf, image);
}

export function orthoFromImage(hf, image) {
  function sample(x, z) {
    const u = ((x + extentX(hf) / 2) / extentX(hf)) * (image.width - 1);
    const v = ((z + extentZ(hf) / 2) / extentZ(hf)) * (image.height - 1);
    const x0 = Math.max(0, Math.min(image.width - 1, Math.floor(u)));
    const y0 = Math.max(0, Math.min(image.height - 1, Math.floor(v)));
    const x1 = Math.min(image.width - 1, x0 + 1);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const tx = u - x0;
    const ty = v - y0;
    const i00 = (y0 * image.width + x0) * 4;
    const i10 = (y0 * image.width + x1) * 4;
    const i01 = (y1 * image.width + x0) * 4;
    const i11 = (y1 * image.width + x1) * 4;
    const mix = (a, b, c, d) =>
      a * (1 - tx) * (1 - ty) +
      b * tx * (1 - ty) +
      c * (1 - tx) * ty +
      d * tx * ty;
    return [
      mix(image.data[i00], image.data[i10], image.data[i01], image.data[i11]) / 255,
      mix(image.data[i00 + 1], image.data[i10 + 1], image.data[i01 + 1], image.data[i11 + 1]) / 255,
      mix(image.data[i00 + 2], image.data[i10 + 2], image.data[i01 + 2], image.data[i11 + 2]) / 255,
    ];
  }

  return { sample, image };
}
