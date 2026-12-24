import * as THREE from "three";
import { createRockTexture, ROCK_TILE_M } from "./rockTexture.js";

export function createTerrainMaterial(slopeDeg) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
  });
  material.userData.slopeMinRad = THREE.MathUtils.degToRad(slopeDeg);
  material.userData.rockMap = createRockTexture();
  material.customProgramCacheKey = () => "terrain-rock-slope";
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSlopeMinRad = { value: material.userData.slopeMinRad };
    shader.uniforms.uRockMap = { value: material.userData.rockMap };
    shader.uniforms.uRockTileM = { value: ROCK_TILE_M };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        "#include <worldpos_vertex>",
        `#include <worldpos_vertex>
vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uSlopeMinRad;
uniform sampler2D uRockMap;
uniform float uRockTileM;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec3 rockN = normalize(vTerrainWorldNormal);
  float slope = acos(clamp(rockN.y, -1.0, 1.0));
  if (slope >= uSlopeMinRad) {
    vec3 blend = abs(rockN);
    blend = pow(blend, vec3(4.0));
    blend /= blend.x + blend.y + blend.z;
    vec3 p = vTerrainWorldPos / uRockTileM;
    vec3 rock =
      texture2D(uRockMap, p.yz).rgb * blend.x +
      texture2D(uRockMap, p.xz).rgb * blend.y +
      texture2D(uRockMap, p.xy).rgb * blend.z;
    diffuseColor.rgb = rock;
  }
}`,
      );
    material.userData.shader = shader;
  };
  return material;
}

export function setTerrainSlope(material, slopeDeg) {
  const slopeMinRad = THREE.MathUtils.degToRad(slopeDeg);
  material.userData.slopeMinRad = slopeMinRad;
  if (material.userData.shader) {
    material.userData.shader.uniforms.uSlopeMinRad.value = slopeMinRad;
  }
}

export function disposeTerrainMaterial(material) {
  if (material.userData.rockMap) material.userData.rockMap.dispose();
  material.dispose();
}
