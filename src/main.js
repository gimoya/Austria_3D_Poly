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
import { createOrthoTexture } from "./terrain/drape.js";
import {
  createTerrainMaterial,
  disposeTerrainMaterial,
  setTerrainSlope,
} from "./terrain/material.js";
import { buildSidewallMesh } from "./terrain/sidewalls.js";
import { carveWaterBowls } from "./terrain/waterCarve.js";
import { buildTrees } from "./veg/trees.js";
import { buildNdom, detectTrees } from "./veg/detect.js";
import { buildBuildings } from "./struct/buildings.js";
import { buildWater } from "./struct/water.js";
import { createViewer } from "./scene/viewer.js";
import {
  exportSceneGlb,
  packProject,
  sceneFilename,
} from "./scene/glb.js";
import { bindClippedFogObject } from "./scene/fog.js";
import { mountPanel } from "./ui/panel.js";
import { openLocationPicker } from "./ui/picker.js";
import { yieldToUi } from "./ui/yieldUi.js";
import {
  readView,
  viewHasTerrain,
  viewIsComplete,
  viewKey,
  writeView,
} from "./geo/stash.js";
import {
  debugBreak,
  debugClear,
  debugDetail,
  debugLoadSize,
  debugLoadSizeReset,
  debugLog,
  debugMemory,
  debugTimed,
  watchDebugHash,
} from "./ui/debug.js";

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
  showFog: false,
  sunTime: "midday",
};

viewer.setFogEnabled(state.showFog);

let terrainMesh = null;
let sidewallMesh = null;
let waterMesh = null;
let scenery = null;
let loadedHf = null;
let loadedView = null;

const LOAD_DOTS = [".", "..", "..."];
let loadLayer = "";
let loadDot = 0;
let loadTimer = 0;

function renderLoading() {
  statusEl.hidden = panelBody.hidden;
  statusEl.textContent = `loading [data-layer ${loadLayer}]${LOAD_DOTS[loadDot]}`;
}

function setLoading(layer) {
  loadLayer = layer;
  loadDot = 0;
  renderLoading();
  if (!loadTimer) {
    loadTimer = window.setInterval(() => {
      loadDot = (loadDot + 1) % LOAD_DOTS.length;
      renderLoading();
    }, 400);
  }
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

function clearStatus() {
  if (loadTimer) {
    window.clearInterval(loadTimer);
    loadTimer = 0;
  }
  loadLayer = "";
  statusEl.textContent = "";
  statusEl.hidden = true;
}

function errorLabel(err) {
  const message = err && err.message ? err.message : "load failed";
  if (message.startsWith("Extent must")) return ["Extent", "extent must be 500, 1000, 1500 or 2000 m"];
  if (message.startsWith("No BEV") && message.includes("tile")) return ["ALS", "no ALS tile for this extent"];
  if (message.startsWith("Could not read BEV")) return ["ALS", "could not read ALS elevations"];
  if (message.startsWith("No BEV") && message.includes("elevations")) return ["ALS", "no ALS elevations in this extent"];
  if (message.startsWith("No BEV DTM coverage")) return ["Coverage", "no DTM coverage in this extent"];
  if (message.startsWith("Gaps in the BEV")) return ["Coverage", "gaps in the DTM grid"];
  if (message.startsWith("Cropped BEV bounds")) return ["Coverage", "cropped bounds fall outside the loaded grid"];
  if (message.startsWith("Gaps in the cropped")) return ["Coverage", "gaps in the cropped DTM grid"];
  if (message.startsWith("Forest WFS failed")) return ["Forest", "forest WFS request failed"];
  if (message.startsWith("Ortho tile failed")) return ["Ortho", "orthophoto tile request failed"];
  if (message.startsWith("Ortho tile did not return")) return ["Ortho", "orthophoto tile response was not an image"];
  if (message.startsWith("Ortho tile")) return ["Ortho", "orthophoto tile was invalid"];
  if (message.includes("has no object height")) return ["Buildings", "building has no object height"];
  if (message.includes("has empty geometry")) return ["Geometry", "feature has empty geometry"];
  if (message.includes("degenerate ring")) return ["Geometry", "feature ring is degenerate"];
  if (message.startsWith("TIFF response")) return ["ALS", "ALS download was incomplete"];
  if (message.startsWith("GPKG ")) return ["GPKG", message];
  if (message.startsWith("Start camera is not above")) return ["Camera", "start camera is not above the terrain"];
  if (message.startsWith("Terrain mesh has no height")) return ["Mesh", "terrain mesh has no height at the view center"];
  if (message.startsWith("Tree detection requires")) return ["Detect", "tree detection requires a 1 m grid"];
  return [err && err.name ? err.name : "Error", message];
}

function setError(err) {
  if (loadTimer) {
    window.clearInterval(loadTimer);
    loadTimer = 0;
  }
  const [type, label] = errorLabel(err);
  statusEl.hidden = panelBody.hidden;
  statusEl.textContent = `Error: ${type} (${label})`;
}

function keepStartCameraAboveTerrain() {
  if (!loadedHf) return;
  viewer.keepCameraAboveTerrain(true);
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

async function applyLoadedView({
  natural,
  ortho,
  buildings,
  waters,
  treeDetections,
}) {
  loadedView = {
    natural,
    ortho,
    buildings,
    waters,
    treeDetections,
  };
  disposeObject(terrainMesh);
  disposeObject(sidewallMesh);
  disposeObject(waterMesh);
  disposeObject(scenery);

  await setLoading("mesh");
  debugBreak();
  const carveDone = debugTimed("Water bowls");
  const carved = await carveWaterBowls(natural, waters);
  carveDone();
  await yieldToUi();

  debugBreak();
  const terrainDone = debugTimed("Terrain mesh");
  terrainMesh = new THREE.Mesh(
    await buildTerrainGeometry(carved),
    await createTerrainMaterial(state.slopeDeg, createOrthoTexture(ortho)),
  );
  terrainMesh.receiveShadow = true;
  viewer.root.add(terrainMesh);
  bindClippedFogObject(terrainMesh);
  terrainDone(
    `${carved.nx}×${carved.ny}\n${extentX(carved)}×${extentZ(carved)} m\nz ${carved.zmin.toFixed(1)}–${carved.zmax.toFixed(1)}`,
  );
  await yieldToUi();

  debugBreak();
  const sidewallDone = debugTimed("Sidewalls");
  sidewallMesh = await buildSidewallMesh(carved);
  viewer.root.add(sidewallMesh);
  bindClippedFogObject(sidewallMesh);
  sidewallDone();
  await yieldToUi();

  debugBreak();
  const waterDone = debugTimed("Water mesh");
  waterMesh = await buildWater(natural, waters, carved);
  viewer.root.add(waterMesh);
  bindClippedFogObject(waterMesh);
  waterDone(`features ${waters.length}\nsurfaces ${waterMesh.children.length}`);
  await yieldToUi();

  scenery = new THREE.Group();
  debugBreak();
  const treesDone = debugTimed("Tree mesh");
  scenery.add(await buildTrees(carved, treeDetections, ortho));
  treesDone(`${treeDetections.length}`);
  await yieldToUi();
  debugBreak();
  const buildingsDone = debugTimed("Building mesh");
  scenery.add(await buildBuildings(carved, buildings, ortho));
  buildingsDone();
  viewer.root.add(scenery);
  bindClippedFogObject(scenery);
  applySceneryVisibility();

  viewer.setTerrainBlock(
    extentX(carved) / 2,
    extentZ(carved) / 2,
    -50,
    carved.zmax - carved.zmin + 55,
  );
  viewer.setTerrainHeightfield(natural);

  loadedHf = natural;
  loadedView.natural = carved;
  const centerH = sampleHeight(natural, 0, 0);
  if (centerH == null) {
    throw new Error("Terrain mesh has no height at the view center.");
  }
  viewer.controls.target.set(0, centerH - natural.zmin, 0);
  viewer.setCameraMode("north");
  keepStartCameraAboveTerrain();

  debugBreak();
  debugLog("View");
  debugDetail(`${extentX(natural)}×${extentZ(natural)} m`);
  debugDetail(`z ${natural.zmin.toFixed(0)}–${natural.zmax.toFixed(0)}`);
  panel.setSceneryVisible(true);
  clearStatus();
}

async function loadTerrain() {
  debugClear();
  debugLoadSizeReset();
  const t0 = performance.now();
  try {
    if (!EXTENTS_M.includes(state.sizeM)) {
      throw new Error("Extent must be 500, 1000, 1500 or 2000 m.");
    }

    const key = viewKey(state);
    debugLog("Load");
    debugDetail(`lat ${state.lat.toFixed(6)}`);
    debugDetail(`lon ${state.lon.toFixed(6)}`);
    debugDetail(`extent ${state.sizeM} m`);
    debugDetail(`key ${key}`);
    debugDetail(`ua ${navigator.userAgent}`);
    debugDetail(`origin ${location.origin}`);
    debugMemory("load start");
    await setLoading("stash");
    debugBreak();
    debugLog("Stash");
    const stashed = await readView(key);
    if (viewIsComplete(stashed)) {
      const natural = stashed.fineDtm;
      const image = new ImageData(
        stashed.orthoImage.data,
        stashed.orthoImage.width,
        stashed.orthoImage.height,
      );
      await applyLoadedView({
        natural,
        ortho: orthoFromImage(natural, image),
        buildings: stashed.buildings,
        waters: stashed.waters,
        treeDetections: stashed.treeDetections,
      });
      debugBreak();
      debugLog("Load");
      debugDetail("stash complete");
      debugDetail("gpkg skipped");
      debugMemory("stash hit");
      debugDetail(`size ${debugLoadSize()}`);
      debugDetail(`${Math.ceil((performance.now() - t0) / 1000)} s`);
      return;
    }

    let fineDtm;
    let fineDsm;
    if (viewHasTerrain(stashed)) {
      fineDtm = stashed.fineDtm;
      fineDsm = stashed.fineDsm;
      debugBreak();
      debugLog("Reuse DTM/DSM");
      debugDetail(`${fineDtm.nx}×${fineDtm.ny}`);
      debugDetail(`z ${fineDtm.zmin.toFixed(1)}–${fineDtm.zmax.toFixed(1)}`);
    } else {
      const loadOpts = {
        lat: state.lat,
        lon: state.lon,
        sizeM: state.sizeM,
        cellM: 1,
      };
      await setLoading("DTM");
      debugBreak();
      const dtmDone = debugTimed("DTM");
      const fineDtmRaw = await loadBevHeightfield(loadOpts);
      dtmDone();
      await setLoading("DSM");
      debugBreak();
      const dsmDone = debugTimed("DSM");
      const fineDsmRaw = await loadBevSurfacefield(loadOpts);
      dsmDone();
      await setLoading("crop");
      debugBreak();
      const cropDone = debugTimed("Crop");
      const bounds = dtmCoverageBounds(fineDtmRaw);
      fineDtm = await cropHeightfield(fineDtmRaw, bounds);
      fineDsm = await cropHeightfield(fineDsmRaw, bounds);
      cropDone(
        `${fineDtm.nx}×${fineDtm.ny}\nE ${bounds.minEast.toFixed(0)}–${bounds.maxEast.toFixed(0)}\nN ${bounds.minNorth.toFixed(0)}–${bounds.maxNorth.toFixed(0)}`,
      );
      await setLoading("stash");
      debugBreak();
      const stashDone = debugTimed("Stash DTM/DSM");
      await writeView({
        key,
        fineDtm,
        fineDsm,
        natural: null,
      });
      stashDone();
    }

    await setLoading("sources");
    debugBreak();
    debugMemory("sources start");
    const forestDone = debugTimed("Forest");
    const orthoDone = debugTimed("Ortho");
    const buildingsDone = debugTimed("Buildings");
    const watersDone = debugTimed("Water");
    const ndomDone = debugTimed("nDOM");
    const [forest, ortho, buildings, waters, ndom] = await Promise.all([
      loadForestMask(fineDtm).then((value) => {
        forestDone();
        debugMemory("forest done");
        return value;
      }),
      loadOrtho(fineDtm).then((value) => {
        orthoDone();
        debugMemory("ortho done");
        return value;
      }),
      loadBuildings(fineDtm).then((value) => {
        buildingsDone();
        debugMemory("buildings done");
        return value;
      }),
      loadWaterPolygons(fineDtm).then((value) => {
        watersDone();
        debugMemory("water done");
        return value;
      }),
      buildNdom(fineDtm, fineDsm).then((value) => {
        ndomDone();
        debugMemory("nDOM done");
        return value;
      }),
    ]);
    debugMemory("sources done");
    await setLoading("trees");
    debugBreak();
    const detectDone = debugTimed("Detect");
    const treeDetections = await detectTrees(fineDtm, ndom, forest.mask);
    detectDone();

    await setLoading("stash");
    debugBreak();
    const fullStashDone = debugTimed("Stash complete");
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

    await applyLoadedView({
      natural: fineDtm,
      ortho,
      buildings,
      waters,
      treeDetections,
    });
    debugBreak();
    debugLog("Load");
    debugDetail("fresh");
    debugDetail(`size ${debugLoadSize()}`);
    debugDetail(`${Math.ceil((performance.now() - t0) / 1000)} s`);
  } catch (err) {
    console.error(err);
    debugBreak();
    debugLog("Load failed");
    debugDetail(err.message || String(err));
    debugMemory("load failed");
    setError(err);
  }
}

const panel = mountPanel(document.getElementById("panel-body"), state, {
  onCamera: (mode) => {
    viewer.setCameraMode(mode);
    keepStartCameraAboveTerrain();
  },
  onPick: () => {
    const sizeEl = document.getElementById("sizeM");
    openLocationPicker({
      lat: state.lat,
      lon: state.lon,
      sizeM: sizeEl ? Number(sizeEl.value) : state.sizeM,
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
  onShowFog: (showFog) => {
    state.showFog = showFog;
    viewer.setFogEnabled(showFog);
  },
  onSun: (sunTime) => {
    state.sunTime = sunTime;
    viewer.setSun(sunTime);
  },
  onExport: () => {
    exportScene();
  },
});

async function exportScene() {
  try {
    if (!loadedView || !terrainMesh) {
      throw new Error("Load terrain before exporting a GLB.");
    }
    await setLoading("export");
    await exportSceneGlb(
      viewer.root,
      packProject({ state, view: loadedView }),
      sceneFilename(state),
    );
    clearStatus();
  } catch (err) {
    console.error(err);
    setError(err);
  }
}

const panelBody = document.getElementById("panel-body");
const panelToggle = document.getElementById("panel-toggle");
panelToggle.addEventListener("click", () => {
  const collapsed = !panelBody.hidden;
  panelBody.hidden = collapsed;
  statusEl.hidden = collapsed || !statusEl.textContent;
  panelToggle.setAttribute("aria-pressed", collapsed ? "false" : "true");
  panelToggle.textContent = collapsed ? "Panel off" : "Panel on";
});

watchDebugHash(viewer);
