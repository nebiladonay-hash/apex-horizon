import * as THREE from 'three';
import {
  glowTexture,
  shadowBlobTexture,
  concreteTexture,
  puffsTexture,
  streakTexture
} from './textures.js';

export function makeEnvMap(renderer, canvas) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const rt = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return rt;
}

export class GameMaterials {
  constructor() {
    this.paintCache = new Map();

    this.tire = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.88, metalness: 0.0 });
    this.accent = new THREE.MeshStandardMaterial({ color: 0x0f1013, roughness: 0.52, metalness: 0.25 });
    this.glossBlack = new THREE.MeshPhysicalMaterial({
      color: 0x08090c, metalness: 0.5, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.4
    });
    this.carbon = new THREE.MeshPhysicalMaterial({
      color: 0x121419, metalness: 0.55, roughness: 0.34, clearcoat: 0.9, clearcoatRoughness: 0.08, envMapIntensity: 1.3
    });
    this.carbonGold = new THREE.MeshPhysicalMaterial({
      color: 0x17150f, metalness: 0.72, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.07, envMapIntensity: 1.4
    });
    this.gold = new THREE.MeshStandardMaterial({ color: 0xd8a642, metalness: 1.0, roughness: 0.22, envMapIntensity: 1.4 });
    this.chrome = new THREE.MeshStandardMaterial({ color: 0xdfe4ea, metalness: 1.0, roughness: 0.12, envMapIntensity: 1.5 });
    this.gunmetal = new THREE.MeshStandardMaterial({ color: 0x3d424b, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.2 });
    this.glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a1017, metalness: 0.35, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03,
      transparent: true, opacity: 0.9, envMapIntensity: 1.9
    });
    this.glassLens = new THREE.MeshPhysicalMaterial({
      color: 0xdfe9f2, metalness: 0.2, roughness: 0.06, clearcoat: 1, transparent: true, opacity: 0.35, envMapIntensity: 2
    });
    this.grille = new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.62, metalness: 0.5 });
    this.interiorDark = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.74, metalness: 0.08 });
    this.interiorSoft = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.92, metalness: 0.0 });
    this.silverTrim = new THREE.MeshStandardMaterial({ color: 0xb6bbc3, metalness: 0.88, roughness: 0.26, envMapIntensity: 1.2 });
    this.leather = new THREE.MeshStandardMaterial({ color: 0x0f1012, roughness: 0.68, metalness: 0.02 });
    this.seatFabric = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.95, metalness: 0.0 });
    this.redAccent = new THREE.MeshStandardMaterial({ color: 0xb3161f, roughness: 0.4, metalness: 0.3 });
    this.headlampOff = new THREE.MeshStandardMaterial({ color: 0xd7dee6, metalness: 0.6, roughness: 0.15, envMapIntensity: 1.5 });

    this.snow = new THREE.MeshStandardMaterial({ color: 0xe8eef3, roughness: 0.85, metalness: 0.0 });
    this.rock = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: true });
    this.darkMetal = new THREE.MeshStandardMaterial({ color: 0x1c1f24, metalness: 0.7, roughness: 0.45 });

    this.trafficGlass = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.12, metalness: 0.7, envMapIntensity: 1.3 });
    this.trafficTail = new THREE.MeshStandardMaterial({
      color: 0x2a0303, emissive: new THREE.Color('#ff2020'), emissiveIntensity: 2.4, roughness: 0.3, metalness: 0.1
    });
    this.trafficHead = new THREE.MeshStandardMaterial({
      color: 0xfff4e0, emissive: new THREE.Color('#fff0d0'), emissiveIntensity: 2.0, roughness: 0.2, metalness: 0.1
    });

    this.blobShadowMat = new THREE.MeshBasicMaterial({
      map: shadowBlobTexture(), transparent: true, depthWrite: false, opacity: 0.9, toneMapped: false, color: 0x000000
    });
    this.poolMatCache = new Map();
    this.streakMatCache = new Map();
    this.lampMatCache = new Map();
  }

  paint(hex) {
    if (!this.paintCache.has(hex)) {
      this.paintCache.set(
        hex,
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(hex),
          metalness: 0.85,
          roughness: 0.22,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          envMapIntensity: 1.25
        })
      );
    }
    return this.paintCache.get(hex);
  }

  trafficPaint(hex) {
    const key = `traffic_${hex}`;
    if (!this.paintCache.has(key)) {
      this.paintCache.set(
        key,
        new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(hex),
          metalness: 0.55,
          roughness: 0.34,
          clearcoat: 0.8,
          clearcoatRoughness: 0.1,
          envMapIntensity: 0.9
        })
      );
    }
    return this.paintCache.get(key);
  }

  // fresh materials per car so emissive intensity can be driven independently
  makeTail(color = 0xff1c1c, base = 0x2a0303) {
    return new THREE.MeshStandardMaterial({
      color: base, emissive: new THREE.Color(color), emissiveIntensity: 2.6, roughness: 0.25, metalness: 0.15, toneMapped: true
    });
  }

  makeHead(color = 0xfff2dc) {
    return new THREE.MeshStandardMaterial({
      color: 0xf2f4f6, emissive: new THREE.Color(color), emissiveIntensity: 2.2, roughness: 0.16, metalness: 0.2
    });
  }

  rim(color) {
    return new THREE.MeshStandardMaterial({ color: new THREE.Color(color), metalness: 0.92, roughness: 0.26, envMapIntensity: 1.35 });
  }

  lip(color) {
    return new THREE.MeshStandardMaterial({ color: new THREE.Color(color), metalness: 1.0, roughness: 0.13, envMapIntensity: 1.55 });
  }

  lamp(color, intensity = 1) {
    const key = `${color}_${intensity}`;
    if (!this.lampMatCache.has(key)) {
      const c = new THREE.Color(color).multiplyScalar(intensity);
      this.lampMatCache.set(key, new THREE.MeshBasicMaterial({ color: c, toneMapped: true, fog: false }));
    }
    return this.lampMatCache.get(key);
  }

  lightPool(color) {
    if (!this.poolMatCache.has(color)) {
      this.poolMatCache.set(
        color,
        new THREE.MeshBasicMaterial({
          map: glowTexture(), color: new THREE.Color(color), transparent: true, opacity: 0.5,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: true
        })
      );
    }
    return this.poolMatCache.get(color);
  }

  streak(color, opacity = 0.5) {
    const key = `${color}_${opacity}`;
    if (!this.streakMatCache.has(key)) {
      this.streakMatCache.set(
        key,
        new THREE.MeshBasicMaterial({
          map: streakTexture(), color: new THREE.Color(color), transparent: true, opacity,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
        })
      );
    }
    return this.streakMatCache.get(key);
  }

  concrete(base, seed = 1, repeat = [1, 1]) {
    const key = `mat_conc_${base}_${seed}_${repeat[0]}x${repeat[1]}`;
    if (!this.paintCache.has(key)) {
      const map = concreteTexture(base, seed).clone();
      map.repeat.set(repeat[0], repeat[1]);
      map.needsUpdate = true;
      this.paintCache.set(key, new THREE.MeshStandardMaterial({ map, roughness: 0.86, metalness: 0.04, color: 0xffffff }));
    }
    return this.paintCache.get(key);
  }

  puffsMaterial() {
    if (!this._puffMat) {
      this._puffMat = new THREE.MeshBasicMaterial({
        map: puffsTexture(), transparent: true, depthWrite: false, opacity: 0.85, color: 0xffffff, toneMapped: true
      });
    }
    return this._puffMat;
  }
}

export const materials = new GameMaterials();
