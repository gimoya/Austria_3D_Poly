import "./style.css";
import * as THREE from "three";
import { loadBevHeightfield, loadBevSurfacefield } from "./geo/bev.js";
import { loadForestMask } from "./geo/forest.js";
import { loadBuildings } from "./geo/buildings.js";
import { loadWaterPolygons } from "./geo/water.js";
import { loadOrtho, orthoFromImage } from "./geo/ortho.js";
import { buildTerrainGeometry } from "./terrain/heightfield.js";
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

const statusEl = document.getElementById("status");
const canvas = document.getElementById("view");
const viewer = createViewer(canvas);

const state = {
  lat: 47.245083,
  lon: 11.418067,
  sizeM: 400,
  cellM: 1,
  slopeDeg: 50,
  showTrees: true,
  showBuildings: true,
};

let terrainMesh = null;
let sidewallMesh = null;
let waterMesh = null;
let scenery = null;

function setStatus(text) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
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

  terrainMesh = new THREE.Mesh(
    buildTerrainGeometry(natural, orthoColors(natural, ortho)),
    createTerrainMaterial(state.slopeDeg),
  );
  terrainMesh.receiveShadow = true;
  viewer.root.add(terrainMesh);

  sidewallMesh = buildSidewallMesh(natural);
  viewer.root.add(sidewallMesh);

  waterMesh = buildWater(natural, waters);
  viewer.root.add(waterMesh);

  scenery = new THREE.Group();
  scenery.add(buildTrees(natural, treeDetections));
  scenery.add(buildBuildings(natural, buildings, ortho));
  viewer.root.add(scenery);
  applySceneryVisibility();

  viewer.controls.target.set(0, 20, 0);
  viewer.setCameraMode("iso");

  setStatus(
    `Terrain ${natural.sizeM} m · ${natural.cellM} m · elevation ${natural.zmin.toFixed(0)}–${natural.zmax.toFixed(0)} m`,
  );
  setTimeout(() => setStatus(""), 3500);
}

async function loadTerrain() {
  setStatus(`Loading BEV ${state.cellM} m terrain…`);
  try {
    if (!Number.isInteger(state.cellM) || state.cellM < 1 || state.cellM > 10) {
      throw new Error("Resolution must be an integer from 1 to 10 m.");
    }
    if (!Number.isInteger(state.sizeM) || state.sizeM < 50 || state.sizeM > 2000) {
      throw new Error("Extent must be an integer from 50 to 2000 m.");
    }
    if (state.sizeM % state.cellM !== 0) {
      throw new Error("Extent must be divisible by resolution.");
    }

    const key = viewKey(state);
    setStatus("Checking local stash…");
    const stashed = await readView(key);
    if (stashed) {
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

    const loadOpts = {
      lat: state.lat,
      lon: state.lon,
      sizeM: state.sizeM,
      onProgress: setStatus,
    };
    const fineDtm = await loadBevHeightfield({ ...loadOpts, cellM: 1 });
    const fineDsm = await loadBevSurfacefield({ ...loadOpts, cellM: 1 });
    const natural =
      state.cellM === 1
        ? fineDtm
        : await loadBevHeightfield({ ...loadOpts, cellM: state.cellM });
    const forest = await loadForestMask(fineDtm, setStatus);
    const ortho = await loadOrtho(natural, setStatus);
    const buildings = await loadBuildings(natural, setStatus);
    const waters = await loadWaterPolygons(natural, setStatus);
    const treeDetections = detectTrees(
      fineDtm,
      buildNdom(fineDtm, fineDsm),
      forest.mask,
    );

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

const panel = mountPanel(document.getElementById("panel"), state, {
  onCamera: (mode) => viewer.setCameraMode(mode),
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
