import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  installClippedFog,
  setFogBlockBounds,
  setFogEnabled,
  updateClippedFog,
} from "./fog.js";
import { sampleHeight } from "../terrain/heightfield.js";

const CAMERA_CLEARANCE_M = 2;

function makeSunGlowTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  g.addColorStop(0, "rgba(255, 250, 228, 0.88)");
  g.addColorStop(0.06, "rgba(255, 236, 176, 0.62)");
  g.addColorStop(0.16, "rgba(255, 214, 120, 0.32)");
  g.addColorStop(0.32, "rgba(255, 190, 90, 0.14)");
  g.addColorStop(0.55, "rgba(255, 176, 78, 0.05)");
  g.addColorStop(0.78, "rgba(255, 168, 70, 0.015)");
  g.addColorStop(1, "rgba(255, 160, 64, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createViewer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    logarithmicDepthBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8eacc4);
  installClippedFog(scene);

  const camera = new THREE.PerspectiveCamera(
    55,
    canvas.clientWidth / canvas.clientHeight,
    0.2,
    16000,
  );
  camera.position.set(90, 70, 110);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 8, 0);
  controls.maxPolarAngle = Math.PI * 0.49;

  const hemi = new THREE.HemisphereLight(0xdde7f2, 0x5a6348, 0.82);
  scene.add(hemi);
  const sunDist = 5000;
  const sun = new THREE.DirectionalLight(0xfff1d0, 1.75);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(8192, 8192);
  sun.shadow.camera.left = -400;
  sun.shadow.camera.right = 400;
  sun.shadow.camera.top = 400;
  sun.shadow.camera.bottom = -400;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = sunDist + 4000;
  sun.shadow.bias = -0.00015;
  sun.shadow.radius = 0;
  sun.shadow.intensity = 1;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);
  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeSunGlowTexture(),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: false,
    }),
  );
  const sunGlowM = 420 * (sunDist / 980);
  sunGlow.scale.set(sunGlowM, sunGlowM, 1);
  scene.add(sunGlow);

  const sunDirs = {
    morning: new THREE.Vector3(1, 0.42, 0),
    midday: new THREE.Vector3(0, 0.35, 0.55),
    evening: new THREE.Vector3(-1, 0.42, 0),
  };

  function setSun(time) {
    const dir = sunDirs[time].clone().normalize();
    sun.position.copy(dir).multiplyScalar(sunDist);
    sunGlow.position.copy(sun.position);
  }
  setSun("midday");

  const root = new THREE.Group();
  scene.add(root);

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  window.addEventListener("resize", resize);

  let terrainHf = null;

  function setTerrainHeightfield(hf) {
    terrainHf = hf;
  }

  function keepCameraAboveTerrain(strict) {
    if (!terrainHf) return;
    root.updateMatrixWorld();
    const local = root.worldToLocal(camera.position.clone());
    const height = sampleHeight(terrainHf, local.x, local.z);
    if (height == null && strict) {
      throw new Error("Start camera is not above the terrain mesh.");
    }
    const minY =
      height == null ? -50 : height - terrainHf.zmin + CAMERA_CLEARANCE_M;
    if (local.y < minY) {
      local.y = minY;
      camera.position.copy(root.localToWorld(local));
      controls.update();
    }
  }

  function setTerrainBlock(halfX, halfZ, minY, maxY) {
    setFogBlockBounds(halfX, halfZ, maxY);
    const radius = Math.ceil(Math.hypot(halfX, halfZ) + 40);
    sun.shadow.camera.left = -radius;
    sun.shadow.camera.right = radius;
    sun.shadow.camera.top = radius;
    sun.shadow.camera.bottom = -radius;
    sun.shadow.camera.updateProjectionMatrix();
  }

  function setCameraMode(mode) {
    const t = controls.target;
    if (mode === "top") {
      camera.position.set(t.x, t.y + 280, t.z + 0.01);
    } else {
      camera.position.set(t.x, t.y + 85, t.z + 180);
    }
    controls.update();
  }

  function frame() {
    updateClippedFog(root, camera);
    controls.update();
    keepCameraAboveTerrain(false);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  frame();

  return {
    renderer,
    scene,
    root,
    camera,
    controls,
    setCameraMode,
    setTerrainBlock,
    setTerrainHeightfield,
    keepCameraAboveTerrain,
    setSun,
    setFogEnabled,
    resize,
  };
}
