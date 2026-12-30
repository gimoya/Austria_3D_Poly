import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

export const PROJECT_APP = "Austria_3D_Poly";
export const PROJECT_VERSION = 1;

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function packHeightfield(hf) {
  return {
    sizeM: hf.sizeM,
    cellM: hf.cellM,
    nx: hf.nx,
    ny: hf.ny,
    zmin: hf.zmin,
    zmax: hf.zmax,
    originEast: hf.originEast,
    originNorth: hf.originNorth,
    centerEast: hf.centerEast,
    centerNorth: hf.centerNorth,
    heights: bytesToBase64(
      new Uint8Array(hf.heights.buffer, hf.heights.byteOffset, hf.heights.byteLength),
    ),
  };
}

function packOrtho(ortho) {
  return {
    width: ortho.image.width,
    height: ortho.image.height,
    data: bytesToBase64(ortho.image.data),
  };
}

export function packProject({ state, view }) {
  return {
    app: PROJECT_APP,
    version: PROJECT_VERSION,
    state: {
      lat: state.lat,
      lon: state.lon,
      sizeM: state.sizeM,
      slopeDeg: state.slopeDeg,
      showTrees: state.showTrees,
      showBuildings: state.showBuildings,
      showFog: state.showFog,
      sunTime: state.sunTime,
    },
    heightfield: packHeightfield(view.natural),
    ortho: packOrtho(view.ortho),
    buildings: view.buildings,
    waters: view.waters,
    treeDetections: view.treeDetections,
  };
}

function downloadGlb(buffer, filename) {
  const blob = new Blob([buffer], { type: "model/gltf-binary" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function sceneFilename(state) {
  return `austria-3d-poly_${state.lat.toFixed(5)}_${state.lon.toFixed(5)}_${state.sizeM}m.glb`;
}

export async function exportSceneGlb(root, project, filename) {
  const marker = new THREE.Object3D();
  marker.name = "project";
  marker.userData.project = project;
  root.add(marker);
  try {
    const exporter = new GLTFExporter();
    const buffer = await exporter.parseAsync(root, {
      binary: true,
      onlyVisible: false,
    });
    downloadGlb(buffer, filename);
  } finally {
    root.remove(marker);
  }
}
