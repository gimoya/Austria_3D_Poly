import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export function createViewer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8eacc4);
  scene.fog = new THREE.Fog(0x8eacc4, 1400, 3200);

  const camera = new THREE.PerspectiveCamera(
    55,
    canvas.clientWidth / canvas.clientHeight,
    0.2,
    4000,
  );
  camera.position.set(90, 70, 110);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 8, 0);
  controls.maxPolarAngle = Math.PI * 0.49;

  const hemi = new THREE.HemisphereLight(0xdde7f2, 0x3d4630, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d0, 1.15);
  sun.position.set(80, 140, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -220;
  sun.shadow.camera.right = 220;
  sun.shadow.camera.top = 220;
  sun.shadow.camera.bottom = -220;
  scene.add(sun);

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

  function setCameraMode(mode) {
    const t = controls.target;
    if (mode === "top") {
      camera.position.set(t.x, t.y + 280, t.z + 0.01);
    } else if (mode === "iso") {
      camera.position.set(t.x + 160, t.y + 150, t.z + 160);
    } else {
      camera.position.set(t.x + 110, t.y + 85, t.z + 140);
    }
    controls.update();
  }

  function frame() {
    controls.update();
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
    resize,
  };
}
