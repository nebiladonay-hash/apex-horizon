import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Post pipeline (linear HDR, before OutputPass tone mapping):
//   camera motion blur (FOE forward flow + rotation flow + radial zoom)
//   chromatic aberration, volumetric sun scattering / god rays, in-scatter haze,
//   split-tone colour grade, vignette, film grain.
const ApexShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSpeed: { value: 0 },
    uVignette: { value: 0.28 },
    uTime: { value: 0 },
    uAspect: { value: 1.7 },
    uFoe: { value: new THREE.Vector2(0.5, 0.5) },
    uFwdBlur: { value: 0 },
    uRotBlur: { value: new THREE.Vector2(0, 0) },
    uSunUv: { value: new THREE.Vector2(0.5, 0.6) },
    uSunColor: { value: new THREE.Color(1, 0.8, 0.55) },
    uRayStrength: { value: 0 },
    uRayThreshold: { value: 0.82 },
    uHazeColor: { value: new THREE.Color(1, 0.7, 0.45) },
    uHazeStrength: { value: 0 },
    uShadowTint: { value: new THREE.Color(1, 1, 1) },
    uHighTint: { value: new THREE.Color(1, 1, 1) },
    uSat: { value: 1.0 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSpeed;
    uniform float uVignette;
    uniform float uTime;
    uniform vec2 uFoe;
    uniform float uFwdBlur;
    uniform vec2 uRotBlur;
    uniform vec2 uSunUv;
    uniform vec3 uSunColor;
    uniform float uRayStrength;
    uniform float uRayThreshold;
    uniform vec3 uHazeColor;
    uniform float uHazeStrength;
    uniform vec3 uShadowTint;
    uniform vec3 uHighTint;
    uniform float uSat;
    varying vec2 vUv;

    float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

    void main() {
      vec2 uv = vUv;
      vec2 dir = uv - 0.5;
      vec2 dirA = dir * vec2(1.0, 0.82);
      float dCenter = length(dir);

      // ---- camera motion blur: forward flow (FOE) + rotation flow + radial speed zoom
      vec2 flow = (uv - uFoe) * uFwdBlur;
      flow += uRotBlur * (0.42 + dCenter * 1.9);
      flow += dir * (uSpeed * 0.12 * smoothstep(0.08, 0.62, length(dirA)));
      // clamp to keep sanity on fast turns
      float fl = length(flow);
      if (fl > 0.06) flow *= 0.06 / fl;
      flow *= mix(0.2, 1.0, smoothstep(0.14, 0.72, dCenter));

      float jitter = fract(sin(dot(uv * vec2(1234.5, 987.6) + uTime, vec2(12.9898, 78.233))) * 43758.5453);
      const int MB = 8;
      vec3 col = vec3(0.0);
      for (int i = 0; i < MB; i++) {
        float t = (float(i) + jitter) / float(MB) - 0.5;
        vec2 suv = clamp(uv + flow * t, vec2(0.0008), vec2(0.9992));
        col += texture2D(tDiffuse, suv).rgb;
      }
      col /= float(MB);

      // chromatic aberration from speed + distance to centre
      vec2 ca = dir * (0.00025 + uSpeed * 0.0011) * dCenter;
      vec3 cr = texture2D(tDiffuse, clamp(uv + ca, 0.001, 0.999)).rgb;
      vec3 cb = texture2D(tDiffuse, clamp(uv - ca, 0.001, 0.999)).rgb;
      col.r = mix(col.r, cr.r, 0.5);
      col.b = mix(col.b, cb.b, 0.5);

      // ---- volumetric sun scattering (god rays) + glare
      if (uRayStrength > 0.001) {
        vec2 toSun = uSunUv - uv;
        float sdist = length(toSun);
        vec2 stepv = toSun * (0.62 / 10.0);
        vec2 p = uv + stepv * (0.35 + 0.65 * jitter);
        vec3 acc = vec3(0.0);
        float w = 1.0;
        float wsum = 0.0;
        for (int i = 0; i < 10; i++) {
          p += stepv;
          vec3 s = texture2D(tDiffuse, clamp(p, 0.002, 0.998)).rgb;
          float l = luma(s);
          float b = max(0.0, l - uRayThreshold);
          acc += s * b * w;
          wsum += w;
          w *= 0.9;
        }
        acc /= max(wsum, 0.001);
        float fall = 1.0 / (1.0 + sdist * 1.35);
        col += acc * uSunColor * (uRayStrength * (1.7 * fall + 0.16));
        float glare = exp(-sdist * 4.5) * 0.22 + exp(-sdist * 14.0) * 0.4;
        col += uSunColor * (glare * uRayStrength * 0.6);
      }

      // ---- in-scatter haze (aerial perspective veil: lifts shadows / darks slightly)
      float lum = luma(col);
      col += uHazeColor * (uHazeStrength * (0.2 + 0.8 * exp(-lum * 2.0)));

      // ---- colour grade: split tone + saturation
      float l = luma(col);
      vec3 tint = mix(uShadowTint, uHighTint, smoothstep(0.02, 0.72, l));
      col *= tint;
      col = mix(vec3(luma(col)), col, uSat);

      // ---- cinematic vignette
      float vig = smoothstep(0.98, 0.3, length(dirA));
      col *= mix(1.0 - uVignette - uSpeed * 0.1, 1.0, vig);

      // ---- film grain to break banding
      col += (jitter - 0.5) * 0.0045;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `
};

function setColor(target, v) {
  if (Array.isArray(v)) target.setRGB(v[0], v[1], v[2]);
  else if (v && v.isColor) target.copy(v);
  else if (v !== undefined && v !== null) target.set(v);
}

export class ApexRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dprScale = 1;
    this.width = 1;
    this.height = 1;

    const size = this.getViewport();
    this.renderer.setPixelRatio(this.baseDpr * this.dprScale);
    this.renderer.setSize(size.w, size.h, false);

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.w, size.h), 0.5, 0.62, 0.85);
    this.apexPass = new ShaderPass(ApexShader);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.apexPass);
    this.composer.addPass(this.outputPass);

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', () => setTimeout(this._onResize, 120));
    this.resize();
  }

  getViewport() {
    return {
      w: Math.max(1, window.innerWidth || document.documentElement.clientWidth),
      h: Math.max(1, window.innerHeight || document.documentElement.clientHeight)
    };
  }

  resize() {
    const { w, h } = this.getViewport();
    this.width = w;
    this.height = h;
    const pr = this.baseDpr * this.dprScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w * pr * 0.5, h * pr * 0.5);
  }

  setQuality(quality) {
    const map = { low: 0.62, medium: 0.85, auto: 1, high: 1 };
    this.dprScale = map[quality] ?? 1;
    this.resize();
  }

  setAutoDpr(scale) {
    const s = Math.max(0.55, Math.min(1, scale));
    if (Math.abs(s - this.dprScale) < 0.02) return;
    this.dprScale = s;
    this.resize();
  }

  render(scene, camera, fx = {}) {
    const u = this.apexPass.uniforms;
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.renderer.toneMappingExposure = fx.exposure ?? 1.0;
    this.bloomPass.strength = fx.bloomStrength ?? 0.5;
    this.bloomPass.threshold = fx.bloomThreshold ?? 0.85;
    this.bloomPass.radius = fx.bloomRadius ?? 0.62;

    u.uSpeed.value = fx.speedBlur ?? 0;
    u.uVignette.value = fx.vignette ?? 0.26;
    u.uTime.value = fx.time ?? 0;
    u.uAspect.value = fx.aspect ?? camera.aspect ?? 1.7;
    if (fx.foe) u.uFoe.value.set(fx.foe[0], fx.foe[1]); else u.uFoe.value.set(0.5, 0.5);
    u.uFwdBlur.value = fx.fwdBlur ?? 0;
    if (fx.rotBlur) u.uRotBlur.value.set(fx.rotBlur[0], fx.rotBlur[1]); else u.uRotBlur.value.set(0, 0);
    if (fx.sunUv) u.uSunUv.value.set(fx.sunUv[0], fx.sunUv[1]);
    if (fx.sunColor) setColor(u.uSunColor.value, fx.sunColor);
    u.uRayStrength.value = fx.rayStrength ?? 0;
    u.uRayThreshold.value = fx.rayThreshold ?? 0.82;
    if (fx.hazeColor) setColor(u.uHazeColor.value, fx.hazeColor);
    u.uHazeStrength.value = fx.hazeStrength ?? 0;
    if (fx.shadowTint) setColor(u.uShadowTint.value, fx.shadowTint);
    if (fx.highTint) setColor(u.uHighTint.value, fx.highTint);
    u.uSat.value = fx.sat ?? 1.0;

    this.composer.render(fx.delta ?? 0.016);
    this.lastFx = fx;
  }
}
