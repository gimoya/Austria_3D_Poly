import * as THREE from "three";

const FOG_DENSITY = 0.0025;

const fogUniforms = {
  uRootInv: { value: new THREE.Matrix4() },
  uCameraLocal: { value: new THREE.Vector3() },
  uFogMin: { value: new THREE.Vector3(-250, 0, -250) },
  uFogMax: { value: new THREE.Vector3(250, 160, 250) },
  uFogDensity: { value: FOG_DENSITY },
  uFogOn: { value: 1 },
};

export function installClippedFog(scene) {
  scene.fog = new THREE.Fog(0xd0d0d0, 560, 1200);

  THREE.ShaderChunk.fog_pars_vertex = `
#ifdef USE_FOG
	varying vec3 vFogWorldPos;
#endif
`;

  THREE.ShaderChunk.fog_vertex = `
#ifdef USE_FOG
	vec4 fogWorld = vec4(transformed, 1.0);
	#ifdef USE_INSTANCING
		fogWorld = instanceMatrix * fogWorld;
	#endif
	fogWorld = modelMatrix * fogWorld;
	vFogWorldPos = fogWorld.xyz;
#endif
`;

  THREE.ShaderChunk.fog_pars_fragment = `
#ifdef USE_FOG
	uniform vec3 fogColor;
	uniform mat4 uRootInv;
	uniform vec3 uCameraLocal;
	uniform vec3 uFogMin;
	uniform vec3 uFogMax;
	uniform float uFogDensity;
	uniform float uFogOn;
	varying vec3 vFogWorldPos;

	float rayBoxLength(vec3 origin, vec3 dest, vec3 bmin, vec3 bmax) {
		vec3 dir = dest - origin;
		vec3 invDir = vec3(
			abs(dir.x) > 1e-6 ? 1.0 / dir.x : 1e12,
			abs(dir.y) > 1e-6 ? 1.0 / dir.y : 1e12,
			abs(dir.z) > 1e-6 ? 1.0 / dir.z : 1e12
		);
		vec3 t0 = (bmin - origin) * invDir;
		vec3 t1 = (bmax - origin) * invDir;
		vec3 tmin = min(t0, t1);
		vec3 tmax = max(t0, t1);
		float tEnter = max(max(tmin.x, tmin.y), tmin.z);
		float tExit = min(min(tmax.x, tmax.y), tmax.z);
		float t0c = max(tEnter, 0.0);
		float t1c = min(tExit, 1.0);
		return max(0.0, t1c - t0c) * length(dir);
	}
#endif
`;

  THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
	vec3 fogLocal = (uRootInv * vec4(vFogWorldPos, 1.0)).xyz;
	float fogLen = rayBoxLength(uCameraLocal, fogLocal, uFogMin, uFogMax);
	float fogFactor = uFogOn * (1.0 - exp(-uFogDensity * fogLen));
	gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif
`;
}

export function bindClippedFog(material) {
  if (!material || material.userData.clippedFog) return;
  material.userData.clippedFog = true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(material, shader, renderer);
    shader.uniforms.uRootInv = fogUniforms.uRootInv;
    shader.uniforms.uCameraLocal = fogUniforms.uCameraLocal;
    shader.uniforms.uFogMin = fogUniforms.uFogMin;
    shader.uniforms.uFogMax = fogUniforms.uFogMax;
    shader.uniforms.uFogDensity = fogUniforms.uFogDensity;
    shader.uniforms.uFogOn = fogUniforms.uFogOn;
  };
  material.needsUpdate = true;
}

export function bindClippedFogObject(obj) {
  obj.traverse((child) => {
    if (!child.material) return;
    const materials = Array.isArray(child.material)
      ? child.material
      : [child.material];
    for (const material of materials) bindClippedFog(material);
  });
}

export function setFogBlockBounds(halfX, halfZ, fogTop) {
  fogUniforms.uFogMin.value.set(-halfX, 0, -halfZ);
  fogUniforms.uFogMax.value.set(halfX, fogTop, halfZ);
}

export function setFogEnabled(on) {
  fogUniforms.uFogOn.value = on ? 1 : 0;
}

export function updateClippedFog(root, camera) {
  root.updateMatrixWorld();
  fogUniforms.uRootInv.value.copy(root.matrixWorld).invert();
  fogUniforms.uCameraLocal.value
    .copy(camera.position)
    .applyMatrix4(fogUniforms.uRootInv.value);
}
