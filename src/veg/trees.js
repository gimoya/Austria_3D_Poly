import * as THREE from "three";
import { extentX, extentZ, sampleHeight } from "../terrain/heightfield.js";
import { yieldIfDue } from "../ui/yieldUi.js";

const EDGE_INSET_M = 5;

const EVERGREEN_H = 5.1;
const DECIDUOUS_H = 3.85;
const SHRUB_H = 1.95;
const SHRUB_DIAM = 0.7;
const ALPINE_CROWN = 0.6;
const ALPINE_MIN_M = 1700;
const CROWN_GREEN = [0.55, 1.35, 0.45];
const DECIDUOUS_MIN_LUMA = 0.22;
const EVERGREEN_MAX_LUMA = 0.42;

function crownLuma(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function scaleCrown(rgb, target) {
  const luma = crownLuma(rgb);
  if (luma <= 0) return rgb;
  const scale = target / luma;
  return rgb.map((c) => Math.min(1, c * scale));
}

function clampCrown(kind, rgb) {
  const luma = crownLuma(rgb);
  if (kind === "deciduous" && luma < DECIDUOUS_MIN_LUMA) {
    return scaleCrown(rgb, DECIDUOUS_MIN_LUMA);
  }
  if (kind === "evergreen" && luma > EVERGREEN_MAX_LUMA) {
    return scaleCrown(rgb, EVERGREEN_MAX_LUMA);
  }
  return rgb;
}

function makeEvergreen() {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.18, 1.6, 5),
    new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.95 }),
  );
  trunk.position.y = 0.8;
  group.add(trunk);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
  });
  for (let i = 0; i < 4; i++) {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(1.35 - i * 0.22, 1.7, 6),
      crownMat,
    );
    cone.position.y = 1.7 + i * 0.85;
    group.add(cone);
  }
  return group;
}

function makeDeciduous() {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.2, 1.7, 5),
    new THREE.MeshStandardMaterial({ color: 0x5c4a3a, roughness: 0.95 }),
  );
  trunk.position.y = 0.85;
  group.add(trunk);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
  });
  const blobs = [
    [0, 2.6, 0, 1.5],
    [0.7, 2.3, 0.2, 1.1],
    [-0.6, 2.4, -0.3, 1.15],
    [0.1, 3.0, -0.5, 1.0],
  ];
  for (const [x, y, z, r] of blobs) {
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), crownMat);
    blob.position.set(x, y, z);
    blob.scale.y = 0.85;
    group.add(blob);
  }
  return group;
}

function makeShrub() {
  const group = new THREE.Group();
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
  });
  const blobs = [
    [0, 3.1, 0, 1.5],
    [0.7, 2.8, 0.2, 1.1],
    [-0.6, 2.9, -0.3, 1.15],
    [0.1, 3.5, -0.5, 1.0],
  ];
  let minY = Infinity;
  const meshes = [];
  for (const [x, y, z, r] of blobs) {
    const radius = r * SHRUB_DIAM;
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 0), crownMat);
    blob.position.set(x * SHRUB_DIAM, y, z * SHRUB_DIAM);
    blob.scale.y = 0.85;
    meshes.push(blob);
    const bottom = y - radius * 0.85;
    if (bottom < minY) minY = bottom;
  }
  for (const blob of meshes) {
    blob.position.y -= minY;
    group.add(blob);
  }
  return group;
}

function bakeParts(proto) {
  proto.updateMatrixWorld(true);
  const parts = [];
  proto.traverse((obj) => {
    if (!obj.isMesh) return;
    const geometry = obj.geometry.clone();
    geometry.applyMatrix4(obj.matrixWorld);
    parts.push({
      geometry,
      material: obj.material,
      crown: obj.geometry.type !== "CylinderGeometry",
    });
  });
  return parts;
}

export async function buildTrees(hf, detections, ortho) {
  const group = new THREE.Group();
  group.name = "trees";
  const evergreen = bakeParts(makeEvergreen());
  const deciduous = bakeParts(makeDeciduous());
  const shrub = bakeParts(makeShrub());
  const instances = { evergreen: [], deciduous: [], shrub: [] };
  const crownXZ = hf.zmin > ALPINE_MIN_M ? ALPINE_CROWN : 1;
  const maxX = extentX(hf) / 2 - EDGE_INSET_M;
  const maxZ = extentZ(hf) / 2 - EDGE_INSET_M;

  for (const tree of detections) {
    if (tree.heightM > 50) continue;
    if (Math.abs(tree.x) > maxX || Math.abs(tree.z) > maxZ) continue;
    const y = sampleHeight(hf, tree.x, tree.z);
    const protoH =
      tree.kind === "evergreen"
        ? EVERGREEN_H
        : tree.kind === "shrub"
          ? SHRUB_H
          : DECIDUOUS_H;
    instances[tree.kind].push({
      x: tree.x,
      y: y - hf.zmin,
      z: tree.z,
      scale: tree.heightM / protoH,
      yaw: tree.yaw,
      color: clampCrown(
        tree.kind,
        ortho.sample(tree.x, tree.z).map((c, i) =>
          Math.min(1, c * CROWN_GREEN[i]),
        ),
      ),
    });
    await yieldIfDue();
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const partsByKind = { evergreen, deciduous, shrub };
  for (const [kind, list] of Object.entries(instances)) {
    if (!list.length) continue;
    const parts = partsByKind[kind];
    for (const part of parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(0, item.yaw, 0);
        const xz = part.crown ? item.scale * crownXZ : item.scale;
        dummy.scale.set(xz, item.scale, xz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (part.crown) {
          tint.setRGB(
            item.color[0],
            item.color[1],
            item.color[2],
            THREE.SRGBColorSpace,
          );
          mesh.setColorAt(i, tint);
        }
        await yieldIfDue();
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (part.crown) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  return group;
}
