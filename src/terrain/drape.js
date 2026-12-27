import * as THREE from "three";

export function createOrthoTexture(ortho) {
  const texture = new THREE.DataTexture(
    ortho.image.data,
    ortho.image.width,
    ortho.image.height,
  );
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
