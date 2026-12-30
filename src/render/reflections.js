// APEX HORIZON — planar reflections (mirrored camera -> HDR target) + reflective material hook

import * as THREE from 'three';
import { applyCSM } from './csm.js';

const BIAS = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1
);

export class PlanarReflection {
  constructor(rawRenderer, { y = 0, scale = 0.5 } = {}) {
    this.raw = rawRenderer;
    this.y = y;
    this.scale = scale;
    this.rt = new THREE.WebGLRenderTarget(256, 128, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false
    });
    this.rt.texture.generateMipmaps = false;
    this.cam = new THREE.PerspectiveCamera();
    this.textureMatrix = new THREE.Matrix4();
    this._dir = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this.enabled = true;
  }

  setSize(w, h) {
    const rw = Math.max(2, Math.round(w * this.scale));
    const rh = Math.max(2, Math.round(h * this.scale));
    if (this.rt.width !== rw || this.rt.height !== rh) this.rt.setSize(rw, rh);
  }

  render(scene, camera, hide = []) {
    if (!this.enabled) return;
    const y = this.y;
    camera.getWorldDirection(this._dir);
    this._camPos.copy(camera.position);
    const d = this._dir;
    const p = this._camPos;
    const tx = p.x + d.x * 12;
    const ty = p.y + d.y * 12;
    const tz = p.z + d.z * 12;
    const vc = this.cam;
    vc.position.set(p.x, 2 * y - p.y, p.z);
    this._up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    this._up.y = -this._up.y;
    vc.up.copy(this._up);
    vc.lookAt(tx, 2 * y - ty, tz);
    vc.near = camera.near;
    vc.far = camera.far;
    vc.fov = camera.fov;
    vc.aspect = camera.aspect;
    vc.zoom = camera.zoom;
    vc.layers.mask = camera.layers.mask;
    vc.updateProjectionMatrix();
    vc.updateMatrixWorld();

    this.textureMatrix.copy(BIAS).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);

    const prevVis = hide.map((o) => o && o.visible);
    for (const o of hide) if (o) o.visible = false;
    const raw = this.raw;
    const prevRT = raw.getRenderTarget();
    const prevAuto = raw.shadowMap.autoUpdate;
    raw.shadowMap.autoUpdate = false;
    raw.setRenderTarget(this.rt);
    raw.clear();
    raw.render(scene, vc);
    raw.shadowMap.autoUpdate = prevAuto;
    raw.setRenderTarget(prevRT);
    for (let i = 0; i < hide.length; i++) if (hide[i]) hide[i].visible = prevVis[i];
  }

  dispose() {
    this.rt.dispose();
  }
}

// Adds a projective planar-reflection blend to a lit material. Returns shared uniforms.
export function makeReflectiveMaterial(mat, { strength = 0.5, tint = [1, 1, 1] } = {}) {
  const uniforms = {
    uReflMap: { value: null },
    uReflMatrix: { value: new THREE.Matrix4() },
    uReflStrength: { value: strength },
    uReflTint: { value: new THREE.Vector3(tint[0], tint[1], tint[2]) }
  };
  mat.userData.refl = uniforms;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (shader, renderer) {
    applyCSM(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vReflWPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n\tvReflWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;'
    );
    const decl = /* glsl */ `
varying vec3 vReflWPos;
uniform sampler2D uReflMap;
uniform mat4 uReflMatrix;
uniform float uReflStrength;
uniform vec3 uReflTint;
`;
    const code = /* glsl */ `
{
  vec4 _rc = uReflMatrix * vec4( vReflWPos, 1.0 );
  if ( _rc.w > 0.0001 ) {
    vec2 _ruv = _rc.xy / _rc.w;
    if ( _ruv.x > 0.002 && _ruv.x < 0.998 && _ruv.y > 0.002 && _ruv.y < 0.998 ) {
      vec3 _vd = normalize( cameraPosition - vReflWPos );
      float _ndv = clamp( _vd.y, 0.0, 1.0 );
      float _fres = 0.05 + 0.95 * pow( 1.0 - _ndv, 3.2 );
      vec3 _refl = texture2D( uReflMap, _ruv ).rgb;
      float _k = clamp( _fres * uReflStrength, 0.0, 0.88 );
      outgoingLight = mix( outgoingLight, _refl * uReflTint + outgoingLight * 0.22, _k );
    }
  }
}
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + decl)
      .replace('#include <opaque_fragment>', code + '\n#include <opaque_fragment>');
    if (prev) prev.call(this, shader, renderer);
  };
  mat.customProgramCacheKey = () => 'apex-reflective';
  mat.needsUpdate = true;
  return uniforms;
}

export function bindReflection(materialOrUniforms, reflection, { strength = null } = {}) {
  const u = materialOrUniforms?.userData?.refl || materialOrUniforms;
  if (!u) return;
  u.uReflMap.value = reflection.rt.texture;
  u.uReflMatrix.value.copy(reflection.textureMatrix);
  if (strength !== null) u.uReflStrength.value = strength;
}
