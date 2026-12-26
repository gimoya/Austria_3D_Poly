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
import {
  readView,
  viewHasTerrain,
  viewIsComplete,
  viewKey,
  writeView,
} from "./geo/stash.js";
import { debugLog, debugTimed, watchDebugHash } from "./ui/debug.js";

const statusEl = document.getElementById("status");
const canvas = document.getElementById("view");
const viewer = createViewer(canvas);

const state = {
  lat: 47.245083,
  lon: 11.418067,
  sizeM: 500,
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

  const terrainDone = debugTimed("Building terrain mesh");
  terrainMesh = new THREE.Mesh(
    buildTerrainGeometry(natural, orthoColors(natural, ortho)),
    createTerrainMaterial(state.slopeDeg),
  );
  terrainMesh.receiveShadow = true;
  viewer.root.add(terrainMesh);
  terrainDone(
    `${natural.nx}×${natural.ny}  ${extentX(natural)}×${extentZ(natural)} m  z ${natural.zmin.toFixed(1)}–${natural.zmax.toFixed(1)}`,
  );

  const sidewallDone = debugTimed("Building sidewalls");
  sidewallMesh = buildSidewallMesh(natural);
  viewer.root.add(sidewallMesh);
  sidewallDone();

  const waterDone = debugTimed(`Building water mesh (${waters.length})`);
  waterMesh = buildWater(natural, waters);
  viewer.root.add(waterMesh);
  waterDone(`planes ${waterMesh.children.length}`);

  scenery = new THREE.Group();
  const treesDone = debugTimed(`Building trees (${treeDetections.length})`);
  scenery.add(buildTrees(natural, treeDetections));
  treesDone();
  const buildingsDone = debugTimed(`Building buildings (${buildings.length})`);
  scenery.add(buildBuildings(natural, buildings, ortho));
  buildingsDone();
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
  const loadDone = debugTimed("Load terrain");
  setStatus("Loading BEV 1 m terrain…");
  try {
    if (!EXTENTS_M.includes(state.sizeM)) {
      throw new Error("Extent must be 500, 1000, 1500 or 2000 m.");
    }

    const key = viewKey(state);
    debugLog(
      `Load  lat ${state.lat.toFixed(6)} lon ${state.lon.toFixed(6)}  extent ${state.sizeM} m  key ${key}`,
    );
    setStatus("Checking local stash…");
    const stashed = await readView(key);
    if (viewIsComplete(stashed)) {
      const natural = stashed.fineDtm;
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
      loadDone("stash complete");
      return;
    }

    let fineDtm;
    let fineDsm;
    if (viewHasTerrain(stashed)) {
      fineDtm = stashed.fineDtm;
      fineDsm = stashed.fineDsm;
      debugLog(
        `Reuse stashed DTM/DSM  ${fineDtm.nx}×${fineDtm.ny}  z ${fineDtm.zmin.toFixed(1)}–${fineDtm.zmax.toFixed(1)}`,
      );
    } else {
      const loadOpts = {
        lat: state.lat,
        lon: state.lon,
        sizeM: state.sizeM,
        cellM: 1,
        onProgress: setStatus,
      };
      const dtmDone = debugTimed("Load BEV DTM 1 m");
      const fineDtmRaw = await loadBevHeightfield(loadOpts);
      dtmDone();
      const dsmDone = debugTimed("Load BEV DSM 1 m");
      const fineDsmRaw = await loadBevSurfacefield(loadOpts);
      dsmDone();
      const cropDone = debugTimed("Crop DTM/DSM to coverage");
      const bounds = dtmCoverageBounds(fineDtmRaw);
      debugLog(
        `Coverage bounds  E ${bounds.minEast.toFixed(1)}–${bounds.maxEast.toFixed(1)}  N ${bounds.minNorth.toFixed(1)}–${bounds.maxNorth.toFixed(1)}`,
      );
      fineDtm = cropHeightfield(fineDtmRaw, bounds);
      fineDsm = cropHeightfield(fineDsmRaw, bounds);
      cropDone();
      const stashDone = debugTimed("Stash DTM/DSM");
      await writeView({
        key,
        fineDtm,
        fineDsm,
        natural: null,
      });
      stashDone();
    }

    const forestDone = debugTimed("Load forest mask");
    const forest = await loadForestMask(fineDtm, setStatus);
    forestDone();
    const orthoDone = debugTimed("Load orthophoto");
    const ortho = await loadOrtho(fineDtm, setStatus);
    orthoDone();
    const buildingsDone = debugTimed("Load buildings");
    const buildings = await loadBuildings(fineDtm, setStatus);
    buildingsDone(`${buildings.length}`);
    const watersDone = debugTimed("Load water");
    const waters = await loadWaterPolygons(fineDtm, setStatus);
    watersDone(`${waters.length}`);
    const ndomDone = debugTimed("Building nDOM");
    const ndom = buildNdom(fineDtm, fineDsm);
    ndomDone();
    const detectDone = debugTimed("Detecting trees");
    const treeDetections = detectTrees(fineDtm, ndom, forest.mask);
    detectDone(`${treeDetections.length}`);

    const fullStashDone = debugTimed("Stash complete view");
    await writeView({
      key,
      fineDtm,
      fineDsm,
      natural: null,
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
    fullStashDone();

    applyLoadedView({
      natural: fineDtm,
      ortho,
      buildings,
      waters,
      treeDetections,
    });
    loadDone("fresh");
  } catch (err) {
    console.error(err);
    debugLog(`Load failed  ${err.message || err}`);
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
