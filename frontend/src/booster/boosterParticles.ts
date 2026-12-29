import * as THREE from "three";
import { GLOW_OUT_GLSL, applyGlowBlending } from "./boosterTierFx";

export type ParticleSpawn = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** seconds */
  life: number;
  /** world units */
  size: number;
  /** colour channels 0-1, shown as written on screen */
  r: number;
  g: number;
  b: number;
  /** velocity lost per second (fraction) */
  drag?: number;
  /** acceleration along y (negative = falling) */
  gravity?: number;
  /** pulls the particle towards a point like a spring, so energy can gather on a card */
  attract?: { x: number; y: number; z: number; k: number };
};

export type ParticleSystem = {
  points: THREE.Points;
  spawn: (p: ParticleSpawn) => void;
  update: (dt: number) => void;
  /** Needed to turn world-unit sizes into pixels */
  setViewport: (heightPx: number, fovDeg: number) => void;
  alive: () => number;
  clear: () => void;
  dispose: () => void;
};

const vertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixelScale / max(0.1, -mv.z);
  }
`;

const fragmentShader = /* glsl */ `
  ${GLOW_OUT_GLSL}
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float soft = smoothstep(1.0, 0.0, d);
    float hot = smoothstep(0.4, 0.0, d);
    vec3 col = mix(vColor, vec3(1.0), hot * 0.55);
    gl_FragColor = glowOut(col * soft * soft * vAlpha);
  }
`;

/** A pool of soft additive sprites, simulated on the CPU (a few hundred at most). */
export function createParticleSystem(capacity: number): ParticleSystem {
  const pos = new Float32Array(capacity * 3);
  const col = new Float32Array(capacity * 3);
  const size = new Float32Array(capacity);
  const alpha = new Float32Array(capacity);

  const vel = new Float32Array(capacity * 3);
  const age = new Float32Array(capacity);
  const life = new Float32Array(capacity).fill(0);
  const baseSize = new Float32Array(capacity);
  const drag = new Float32Array(capacity);
  const gravity = new Float32Array(capacity);
  const att = new Float32Array(capacity * 4);
  let cursor = 0;
  let aliveCount = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geometry.setAttribute("aAlpha", new THREE.BufferAttribute(alpha, 1));

  const material = applyGlowBlending(
    new THREE.ShaderMaterial({
      uniforms: { uPixelScale: { value: 600 } },
      vertexShader,
      fragmentShader,
    }),
  );

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;

  return {
    points,
    spawn: (p) => {
      const i = cursor;
      cursor = (cursor + 1) % capacity;
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      vel[i * 3] = p.vx;
      vel[i * 3 + 1] = p.vy;
      vel[i * 3 + 2] = p.vz;
      col[i * 3] = p.r;
      col[i * 3 + 1] = p.g;
      col[i * 3 + 2] = p.b;
      age[i] = 0;
      life[i] = Math.max(0.05, p.life);
      baseSize[i] = p.size;
      drag[i] = p.drag ?? 0;
      gravity[i] = p.gravity ?? 0;
      att[i * 4] = p.attract?.x ?? 0;
      att[i * 4 + 1] = p.attract?.y ?? 0;
      att[i * 4 + 2] = p.attract?.z ?? 0;
      att[i * 4 + 3] = p.attract?.k ?? 0;
    },
    update: (dt) => {
      let alive = 0;
      for (let i = 0; i < capacity; i += 1) {
        if (life[i] <= 0) {
          alpha[i] = 0;
          continue;
        }
        age[i] += dt;
        if (age[i] >= life[i]) {
          life[i] = 0;
          alpha[i] = 0;
          continue;
        }
        alive += 1;
        const k = att[i * 4 + 3];
        if (k > 0) {
          vel[i * 3] += (att[i * 4] - pos[i * 3]) * k * dt;
          vel[i * 3 + 1] += (att[i * 4 + 1] - pos[i * 3 + 1]) * k * dt;
          vel[i * 3 + 2] += (att[i * 4 + 2] - pos[i * 3 + 2]) * k * dt;
        }
        vel[i * 3 + 1] += gravity[i] * dt;
        const damp = Math.max(0, 1 - drag[i] * dt);
        vel[i * 3] *= damp;
        vel[i * 3 + 1] *= damp;
        vel[i * 3 + 2] *= damp;
        pos[i * 3] += vel[i * 3] * dt;
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt;

        const u = age[i] / life[i];
        const fadeIn = Math.min(1, age[i] / 0.08);
        alpha[i] = fadeIn * Math.pow(1 - u, 1.3);
        size[i] = baseSize[i] * (0.55 + 0.45 * (1 - u));
      }
      aliveCount = alive;
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.aColor.needsUpdate = true;
      geometry.attributes.aSize.needsUpdate = true;
      geometry.attributes.aAlpha.needsUpdate = true;
    },
    setViewport: (heightPx, fovDeg) => {
      material.uniforms.uPixelScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    },
    alive: () => aliveCount,
    clear: () => {
      life.fill(0);
      alpha.fill(0);
      aliveCount = 0;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
