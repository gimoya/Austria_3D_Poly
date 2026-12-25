import "./style.css";
import * as THREE from "three";
import {
  EXTENTS_M,
  cropHeightfield,
  dtmCoverageBounds,
  loadBevHeightfield,
  loadBevSurfacefield,
} from "./geo/bev.js";
import { loadForestMask } from "./geo/forest.js";
import { loadBuildings } from "./geo/buildings.js";
import { loadWaterPolygons } from "./geo/water.js";
import { loadOrtho, orthoFromImage } from "./geo/ortho.js";
import { buildTerrainGeometry, extentX, extentZ, sampleHeight } from "./terrain/heightfield.js";
import { orthoColors } from "./terrain/drape.js";
import {
  createTerrainMaterial,
  disposeTerrainMaterial,
  setTerrainSlope,
} from "./terrain/material.js";
import { buildSidewallMesh } from "./terrain/sidewalls.js";
import { buildTrees } from "./veg/trees.js";
import { buildNdom, detectTrees } from "./veg/detect.js";
import { buildBuildings } from "./struct/buildings.js";
import { buildWater } from "./struct/water.js";
import { createViewer } from "./scene/viewer.js";
import { mountPanel } from "./ui/panel.js";
import { openLocationPicker } from "./ui/picker.js";
import { readView, viewKey, writeView } from "./geo/stash.js";
import { debugLog, watchDebugHash } from "./ui/debug.js";

const statusEl = document.getElementById("status");
const canvas = document.getElementById("view");
const viewer = createViewer(canvas);

const state = {
  lat: 47.245083,
  lon: 11.418067,
  sizeM: 500,
  cellM: 1,
  slopeDeg: 50,
  showTrees: true,
  showBuildings: true,
};

let terrainMesh = null;
let sidewallMesh = null;
let waterMesh = null;
let scenery = null;
let loadedHf = null;

let lastDebugStatus = "";

function setStatus(text) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
  const key = text.replace(/\s+\d+%$/, "");
  if (text && key !== lastDebugStatus) {
    lastDebugStatus = key;
    debugLog(text);
  }
}

function keepStartCameraAboveTerrain() {
  if (!loadedHf) return;
  const cam = viewer.camera;
  const height = sampleHeight(loadedHf, cam.position.x, cam.position.z);
  if (height == null) {
    throw new Error("Start camera is not above the terrain mesh.");
  }
  const minY = height - loadedHf.zmin + 50;
  if (cam.position.y < minY) cam.position.y = minY;
  viewer.controls.update();
}

function applySceneryVisibility() {
  if (!scenery) return;
  const trees = scenery.getObjectByName("trees");
  const buildings = scenery.getObjectByName("buildings");
  if (trees) trees.visible = state.showTrees;
  if (buildings) buildings.visible = state.showBuildings;
}

function disposeObject(obj) {
  if (!obj) return;
  viewer.root.remove(obj);
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material];
      for (const material of materials) {
        if (material === terrainMesh?.material) {
          disposeTerrainMaterial(material);
          continue;
        }
        if (material.map) material.map.dispose();
        material.dispose();
      }
    }
  });
}

function applyLoadedView({
  natural,
  ortho,
  buildings,
  waters,
  treeDetections,
}) {
  disposeObject(terrainMesh);
  disposeObject(sidewallMesh);
  disposeObject(waterMesh);
  disposeObject(scenery);

  debugLog("Building terrain mesh");
  terrainMesh = new THREE.Mesh(
    buildTerrainGeometry(natural, orthoColors(natural, ortho)),
    createTerrainMaterial(state.slopeDeg),
  );
  terrainMesh.receiveShadow = true;
  viewer.root.add(terrainMesh);

  debugLog("Building sidewalls");
  sidewallMesh = buildSidewallMesh(natural);
  viewer.root.add(sidewallMesh);

  debugLog(`Building water mesh (${waters.length})`);
  waterMesh = buildWater(natural, waters);
  viewer.root.add(waterMesh);

  scenery = new THREE.Group();
  debugLog(`Building trees (${treeDetections.length})`);
  scenery.add(buildTrees(natural, treeDetections));
  debugLog(`Building buildings (${buildings.length})`);
  scenery.add(buildBuildings(natural, buildings, ortho));
  viewer.root.add(scenery);
  applySceneryVisibility();

  loadedHf = natural;
  const centerH = sampleHeight(natural, 0, 0);
  if (centerH == null) {
    throw new Error("Terrain mesh has no height at the view center.");
  }
  viewer.controls.target.set(0, centerH - natural.zmin, 0);
  viewer.setCameraMode("iso");
  keepStartCameraAboveTerrain();

  setStatus(
    `Terrain ${extentX(natural)}×${extentZ(natural)} m · ${natural.cellM} m · elevation ${natural.zmin.toFixed(0)}–${natural.zmax.toFixed(0)} m`,
  );
  setTimeout(() => setStatus(""), 3500);
}

async function loadTerrain() {
  setStatus(`Loading BEV ${state.cellM} m terrain…`);
  try {
    if (!Number.isInteger(state.cellM) || state.cellM < 1 || state.cellM > 10) {
      throw new Error("Resolution must be an integer from 1 to 10 m.");
    }
    if (!EXTENTS_M.includes(state.sizeM)) {
      throw new Error("Extent must be 500, 1000, 1500 or 2000 m.");
    }
    if (state.sizeM % state.cellM !== 0) {
      throw new Error("Extent must be divisible by resolution.");
    }

    const key = viewKey(state);
    setStatus("Checking local stash…");
    const stashed = await readView(key);
    if (stashed) {
      debugLog(`Stash hit ${key}`);
      const natural = stashed.natural ?? stashed.fineDtm;
      const image = new ImageData(
        stashed.orthoImage.data,
        stashed.orthoImage.width,
        stashed.orthoImage.height,
      );
      applyLoadedView({
        natural,
        ortho: orthoFromImage(natural, image),
        buildings: stashed.buildings,
        waters: stashed.waters,
        treeDetections: stashed.treeDetections,
      });
      return;
    }
    debugLog(`Stash miss ${key}`);

    const loadOpts = {
      lat: state.lat,
      lon: state.lon,
      sizeM: state.sizeM,
      onProgress: setStatus,
    };
    const fineDtmRaw = await loadBevHeightfield({ ...loadOpts, cellM: 1 });
    const fineDsmRaw = await loadBevSurfacefield({ ...loadOpts, cellM: 1 });
    const bounds = dtmCoverageBounds(fineDtmRaw);
    const fineDtm = cropHeightfield(fineDtmRaw, bounds);
    const fineDsm = cropHeightfield(fineDsmRaw, bounds);
    const natural =
      state.cellM === 1
        ? fineDtm
        : cropHeightfield(
            await loadBevHeightfield({ ...loadOpts, cellM: state.cellM }),
            bounds,
          );
    const forest = await loadForestMask(fineDtm, setStatus);
    const ortho = await loadOrtho(natural, setStatus);
    const buildings = await loadBuildings(natural, setStatus);
    const waters = await loadWaterPolygons(natural, setStatus);
    debugLog("Building nDOM");
    const ndom = buildNdom(fineDtm, fineDsm);
    debugLog("Detecting trees");
    const treeDetections = detectTrees(fineDtm, ndom, forest.mask);
    debugLog(`Detected ${treeDetections.length} trees`);

    debugLog("Writing local stash");
    await writeView({
      key,
      fineDtm,
      fineDsm,
      natural: state.cellM === 1 ? null : natural,
      forestMask: forest.mask,
      orthoImage: {
        width: ortho.image.width,
        height: ortho.image.height,
        data: ortho.image.data,
      },
      buildings,
      waters,
      treeDetections,
    });

    applyLoadedView({
      natural,
      ortho,
      buildings,
      waters,
      treeDetections,
    });
  } catch (err) {
    console.error(err);
    setStatus(err.stack || err.message || "Load failed");
  }
}

const panel = mountPanel(document.getElementById("panel-body"), state, {
  onCamera: (mode) => {
    viewer.setCameraMode(mode);
    keepStartCameraAboveTerrain();
  },
  onPick: () => {
    openLocationPicker({
      lat: state.lat,
      lon: state.lon,
      onConfirm: (lat, lon) => {
        state.lat = lat;
        state.lon = lon;
        panel.refresh();
      },
    });
  },
  onReload: (next) => {
    Object.assign(state, next);
    loadTerrain();
  },
  onSlope: (slopeDeg) => {
    state.slopeDeg = slopeDeg;
    if (terrainMesh) setTerrainSlope(terrainMesh.material, slopeDeg);
  },
  onShowTrees: (showTrees) => {
    state.showTrees = showTrees;
    applySceneryVisibility();
  },
  onShowBuildings: (showBuildings) => {
    state.showBuildings = showBuildings;
    applySceneryVisibility();
  },
});

const panelEl = document.getElementById("panel");
const panelToggle = document.getElementById("panel-toggle");
panelToggle.addEventListener("click", () => {
  const hidden = panelEl.hidden;
  panelEl.hidden = !hidden;
  panelToggle.setAttribute("aria-pressed", hidden ? "true" : "false");
  panelToggle.textContent = hidden ? "Panel on" : "Panel off";
});

watchDebugHash(viewer);
