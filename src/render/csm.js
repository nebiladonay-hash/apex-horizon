// APEX HORIZON — cascaded shadow maps (3 cascades, PCF 3x3, camera-following, texel-snapped)
// Implemented by patching the directional-light shadow lookup used by all lit materials.
// The world's sun DirectionalLight stays the only shadow-casting light; its own tiny
// shadow map is only used to switch three.js into its USE_SHADOWMAP code path.

import * as THREE from 'three';

export const CSM_CASCADES = 3;

export const csmUniforms = {
  uCsmMap0: { value: null },
  uCsmMap1: { value: null },
  uCsmMap2: { value: null },
  uCsmMatrix0: { value: new THREE.Matrix4() },
  uCsmMatrix1: { value: new THREE.Matrix4() },
  uCsmMatrix2: { value: new THREE.Matrix4() },
  uCsmSplits: { value: new THREE.Vector4(20, 58, 160, 0) },
  uCsmBias: { value: new THREE.Vector3(0.0002, 0.0002, 0.0002) },
  uCsmTexel: { value: new THREE.Vector3(1 / 1024, 1 / 1024, 1 / 512) },
  uCsmInfo: { value: new THREE.Vector3(0.85, 0, 0) }, // x = intensity
  uCsmOn: { value: 0 }
};

const CSM_PARS = /* glsl */ `
varying vec3 vCsmWPos;
uniform sampler2D uCsmMap0;
uniform sampler2D uCsmMap1;
uniform sampler2D uCsmMap2;
uniform mat4 uCsmMatrix0;
uniform mat4 uCsmMatrix1;
uniform mat4 uCsmMatrix2;
uniform vec4 uCsmSplits;
uniform vec3 uCsmBias;
uniform vec3 uCsmTexel;
uniform vec3 uCsmInfo;
uniform float uCsmOn;
`;

// placed after shadowmap_pars_fragment so the stock getShadow() is in scope as fallback
const CSM_FUNCS = /* glsl */ `
#ifdef USE_SHADOWMAP
float apexUnpackDepth( const in vec4 v ) {
  return dot( v, vec4( 1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0 ) );
}
float apexCsmPcf( sampler2D sm, vec3 sc, vec2 texel ) {
  float sum = 0.0;
  for ( int y = -1; y <= 1; y ++ ) {
    for ( int x = -1; x <= 1; x ++ ) {
      float d = apexUnpackDepth( texture2D( sm, sc.xy + vec2( float( x ), float( y ) ) * texel * 1.15 ) );
      sum += step( sc.z, d );
    }
  }
  return sum / 9.0;
}
float apexCsmSample( sampler2D sm, mat4 m, vec2 texel, float bias, vec3 wp ) {
  vec4 sc = m * vec4( wp, 1.0 );
  sc.xyz /= sc.w;
  sc.z += bias;
  if ( sc.x < 0.004 || sc.x > 0.996 || sc.y < 0.004 || sc.y > 0.996 || sc.z > 1.0 || sc.z < 0.0 ) return 1.0;
  return apexCsmPcf( sm, sc.xyz, texel );
}
float apexCsmShadow( sampler2D stdMap, vec2 stdSize, float stdIntensity, float stdBias, float stdRadius, vec4 stdCoord ) {
  if ( uCsmOn < 0.5 ) {
    return getShadow( stdMap, stdSize, stdIntensity, stdBias, stdRadius, stdCoord );
  }
  float d = distance( vCsmWPos, cameraPosition );
  float s0 = uCsmSplits.x;
  float s1 = uCsmSplits.y;
  float s2 = uCsmSplits.z;
  float sh;
  if ( d < s0 * 0.86 ) {
    sh = apexCsmSample( uCsmMap0, uCsmMatrix0, uCsmTexel.xx, uCsmBias.x, vCsmWPos );
  } else if ( d < s0 ) {
    float k = smoothstep( s0 * 0.86, s0, d );
    sh = mix(
      apexCsmSample( uCsmMap0, uCsmMatrix0, uCsmTexel.xx, uCsmBias.x, vCsmWPos ),
      apexCsmSample( uCsmMap1, uCsmMatrix1, uCsmTexel.yy, uCsmBias.y, vCsmWPos ), k );
  } else if ( d < s1 * 0.86 ) {
    sh = apexCsmSample( uCsmMap1, uCsmMatrix1, uCsmTexel.yy, uCsmBias.y, vCsmWPos );
  } else if ( d < s1 ) {
    float k = smoothstep( s1 * 0.86, s1, d );
    sh = mix(
      apexCsmSample( uCsmMap1, uCsmMatrix1, uCsmTexel.yy, uCsmBias.y, vCsmWPos ),
      apexCsmSample( uCsmMap2, uCsmMatrix2, uCsmTexel.zz, uCsmBias.z, vCsmWPos ), k );
  } else if ( d < s2 ) {
    sh = apexCsmSample( uCsmMap2, uCsmMatrix2, uCsmTexel.zz, uCsmBias.z, vCsmWPos );
  } else {
    sh = 1.0;
  }
  return mix( 1.0, sh, uCsmInfo.x );
}
#endif
`;

const SHADOW_LINE = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
const SHADOW_LINE_PATCHED = 'directLight.color *= ( directLight.visible && receiveShadow ) ? ( ( UNROLLED_LOOP_INDEX == 0 ) ? apexCsmShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) ) : 1.0;';

let patchedLightsChunk = null;
function getPatchedLightsChunk() {
  if (patchedLightsChunk !== null) return patchedLightsChunk;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  patchedLightsChunk = src.includes(SHADOW_LINE) ? src.replace(SHADOW_LINE, SHADOW_LINE_PATCHED) : null;
  if (!patchedLightsChunk) console.warn('[CSM] directional shadow line not found in lights_fragment_begin');
  return patchedLightsChunk;
}

// Patch a compiled shader description (onBeforeCompile argument) to use cascaded shadows.
export function applyCSM(shader) {
  if (!shader || !shader.fragmentShader || !shader.vertexShader) return;
  if (shader.fragmentShader.includes('vCsmWPos')) return;
  if (!shader.fragmentShader.includes('#include <lights_fragment_begin>')) return;
  if (!shader.vertexShader.includes('#include <project_vertex>')) return;
  const chunk = getPatchedLightsChunk();
  if (!chunk) return;

  for (const k of Object.keys(csmUniforms)) shader.uniforms[k] = csmUniforms[k];

  shader.vertexShader =
    'varying vec3 vCsmWPos;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n\tvCsmWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;'
    );

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + CSM_PARS)
    .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + CSM_FUNCS)
    .replace('#include <lights_fragment_begin>', chunk);
}

let hookInstalled = false;
// Hook all built-in lit materials. Materials with a custom onBeforeCompile must call applyCSM(shader) themselves.
export function installCSMHook() {
  if (hookInstalled) return;
  hookInstalled = true;
  const proto = THREE.Material.prototype;
  const prev = proto.onBeforeCompile;
  proto.onBeforeCompile = function (shader, renderer) {
    if (this.isMeshStandardMaterial || this.isMeshPhysicalMaterial || this.isMeshLambertMaterial || this.isMeshPhongMaterial) {
      applyCSM(shader);
    }
    if (prev) prev.call(this, shader, renderer);
  };
}

const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _center = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const BIAS_MAT = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1
);

export class CSM {
  constructor(rawRenderer, { sunDir = new THREE.Vector3(-0.42, 0.165, -1), splits = [20, 58, 160], sizes = [1024, 1024, 512], intensity = 0.86 } = {}) {
    this.raw = rawRenderer;
    this.sunDir = sunDir.clone().normalize();
    this.splits = splits.slice();
    this.sizes = sizes.slice();
    this.intensity = intensity;
    this.enabled = true;

    this.targets = sizes.map((s) => {
      const rt = new THREE.WebGLRenderTarget(s, s, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false
      });
      rt.texture.generateMipmaps = false;
      return rt;
    });
    this.cams = splits.map(() => {
      const c = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 100);
      c.layers.set(2);
      return c;
    });
    this.depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.depthMat.side = THREE.DoubleSide;

    csmUniforms.uCsmMap0.value = this.targets[0].texture;
    csmUniforms.uCsmMap1.value = this.targets[1].texture;
    csmUniforms.uCsmMap2.value = this.targets[2].texture;
    for (let i = 0; i < 3; i++) csmUniforms.uCsmTexel.value.setComponent(i, 1 / sizes[i]);
    csmUniforms.uCsmSplits.value.set(splits[0], splits[1], splits[2], 0);
    csmUniforms.uCsmInfo.value.x = intensity;
  }

  setSun(sunDir, intensity = null) {
    if (sunDir) this.sunDir.copy(sunDir).normalize();
    if (intensity !== null) {
      this.intensity = intensity;
      csmUniforms.uCsmInfo.value.x = intensity;
    }
  }

  _configure(o) {
    o.userData.csm = 1;
    const m = o.material;
    if (!m || Array.isArray(m) || !m.isMaterial) return;
    const lit = m.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial;
    if (!lit || m.transparent || o.userData.noShadow) {
      o.castShadow = false;
      o.receiveShadow = false;
      return;
    }
    const noCast = !!o.userData.noShadowCast;
    o.castShadow = !noCast;
    o.receiveShadow = true;
    if (noCast) o.layers.disable(2);
    else o.layers.enable(2);
  }

  update(scene, camera, opts = {}) {
    if (!this.enabled) {
      csmUniforms.uCsmOn.value = 0;
      return;
    }
    // classify new meshes once
    scene.traverse((o) => {
      if (o.isMesh && !o.userData.csm) this._configure(o);
    });

    csmUniforms.uCsmOn.value = 1;
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1);
    _fwd.normalize();
    const camPos = camera.position;

    const prevRT = this.raw.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    scene.overrideMaterial = this.depthMat;
    scene.background = null;
    const prevAutoClear = this.raw.autoClear;
    this.raw.autoClear = false;
    const prevClearColor = new THREE.Color();
    this.raw.getClearColor(prevClearColor);
    const prevClearAlpha = this.raw.getClearAlpha();
    this.raw.setClearColor(0x000000, 1);

    for (let i = 0; i < this.cams.length; i++) {
      const near = i === 0 ? 0 : this.splits[i - 1];
      const far = this.splits[i];
      const lightCam = this.cams[i];
      const mid = (near + far) * 0.5;
      _center.set(camPos.x + _fwd.x * mid, 1.0, camPos.z + _fwd.z * mid);
      const radius = Math.max((far - near) * 0.62, 6) + (i === 0 ? 4 : 7);
      const dist = 80 + radius * 2;

      lightCam.position.copy(_center).addScaledVector(this.sunDir, dist);
      lightCam.up.set(0, 1, 0);
      if (Math.abs(this.sunDir.y) > 0.975) lightCam.up.set(0, 0, -1);
      lightCam.lookAt(_center);
      lightCam.left = -radius;
      lightCam.right = radius;
      lightCam.top = radius;
      lightCam.bottom = -radius;
      lightCam.near = 1;
      lightCam.far = dist * 2 + 80;
      lightCam.updateMatrixWorld();

      const size = this.sizes[i];
      const texel = (radius * 2) / size;
      _right.setFromMatrixColumn(lightCam.matrixWorld, 0);
      _up.setFromMatrixColumn(lightCam.matrixWorld, 1);
      const cr = _center.dot(_right);
      const cu = _center.dot(_up);
      const dr = Math.round(cr / texel) * texel - cr;
      const du = Math.round(cu / texel) * texel - cu;
      lightCam.position.addScaledVector(_right, dr).addScaledVector(_up, du);
      lightCam.updateMatrixWorld();
      lightCam.updateProjectionMatrix();

      this.raw.setRenderTarget(this.targets[i]);
      this.raw.clear(true, true, false);
      this.raw.render(scene, lightCam);

      const m = csmUniforms['uCsmMatrix' + i].value;
      m.copy(BIAS_MAT).multiply(lightCam.projectionMatrix).multiply(lightCam.matrixWorldInverse);

      const worldBias = 0.045 + texel * 0.8;
      csmUniforms.uCsmBias.value.setComponent(i, worldBias / (lightCam.far - lightCam.near));
    }

    this.raw.autoClear = prevAutoClear;
    this.raw.setClearColor(prevClearColor, prevClearAlpha);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    this.raw.setRenderTarget(prevRT);
    csmUniforms.uCsmSplits.value.set(this.splits[0], this.splits[1], this.splits[2], 0);
    csmUniforms.uCsmInfo.value.x = this.intensity * (opts.intensity ?? 1);
  }

  dispose() {
    for (const t of this.targets) t.dispose();
    this.depthMat.dispose();
    csmUniforms.uCsmOn.value = 0;
  }
}
