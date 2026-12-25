import * as THREE from "three";
import { sampleHeight } from "../terrain/heightfield.js";

const EVERGREEN_H = 5.1;
const DECIDUOUS_H = 3.85;
const SHRUB_H = 1.95;
const SHRUB_DIAM = 0.7;
const ALPINE_CROWN = 0.6;
const ALPINE_MIN_M = 1700;

function makeEvergreen() {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.18, 1.6, 5),
    new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.95 }),
  );
  trunk.position.y = 0.8;
  group.add(trunk);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0x3f5a3c,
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
    color: 0x6a7a45,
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
    color: 0x6a7a45,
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

export function buildTrees(hf, detections) {
  const group = new THREE.Group();
  group.name = "trees";
  const evergreen = bakeParts(makeEvergreen());
  const deciduous = bakeParts(makeDeciduous());
  const shrub = bakeParts(makeShrub());
  const instances = { evergreen: [], deciduous: [], shrub: [] };
  const crownXZ = hf.zmin > ALPINE_MIN_M ? ALPINE_CROWN : 1;

  for (const tree of detections) {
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
    });
  }

  const dummy = new THREE.Object3D();
  const partsByKind = { evergreen, deciduous, shrub };
  for (const [kind, list] of Object.entries(instances)) {
    if (!list.length) continue;
    const parts = partsByKind[kind];
    for (const part of parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      list.forEach((item, i) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(0, item.yaw, 0);
        const xz = part.crown ? item.scale * crownXZ : item.scale;
        dummy.scale.set(xz, item.scale, xz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  return group;
}
