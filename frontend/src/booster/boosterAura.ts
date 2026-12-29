import * as THREE from "three";
import { CARD_H, CARD_W, behindCard } from "./boosterPoses";
import { createParticleSystem, type ParticleSystem } from "./boosterParticles";
import { GLOW_OUT_GLSL, applyGlowBlending, gradientColor } from "./boosterTierFx";
import { gradientRgbAt } from "./boosterConfig";

const MARGIN = 0.85;
/** The narrowest the glow gets while the card is edge-on (fraction of the card's width) */
const MIN_WIDTH = 0.08;

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Soft glow hugging the card's rounded silhouette. The colour flows around the edge between the card's tier colour and
// lower colours of the tier gradient, so a rare card glows in a living gradient rather than one flat colour.
const fragmentShader = /* glsl */ `
  ${GLOW_OUT_GLSL}
  uniform float uTime;
  uniform float uStrength;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform vec2 uHalf;
  uniform vec2 uSize;
  uniform float uMargin;
  varying vec2 vUv;

  float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    float sd = sdRoundBox(p, uHalf, min(0.08, uHalf.x));
    float outside = max(sd, 0.0);
    float ang = atan(p.y, p.x);
    float flow = 0.5 + 0.5 * sin(ang * 2.0 - uTime * 1.4 + outside * 3.0);
    vec3 col = mix(uColA, uColB, flow * 0.85);

    float tight = exp(-outside * 8.0);
    float wide = exp(-outside * 2.7) * 0.5;
    float rim = smoothstep(0.05, 0.0, outside) * 0.7;
    float pulse = 0.88 + 0.12 * sin(uTime * 2.3);
    float fade = 1.0 - smoothstep(uMargin * 0.4, uMargin, outside);
    // Behind the card itself nothing is lit, so a turning card never uncovers a glowing rectangle.
    float body = smoothstep(-0.14, 0.0, sd);

    float a = (tight + wide + rim) * pulse * fade * body * uStrength;
    // The very core burns white-hot when the glow is pushed past 1 (during the reveal).
    vec3 hot = mix(col, vec3(1.0), clamp((uStrength - 1.0) * 0.5, 0.0, 0.5) * tight);
    gl_FragColor = glowOut(hot * a);
  }
`;

export type CardAuraPose = {
  x: number;
  y: number;
  z: number;
  s: number;
  /** turn around the vertical axis: the glow narrows with the card while it flips */
  ry: number;
  rz: number;
};

export type CardAura = {
  object: THREE.Group;
  /** Glow strength the aura fades towards (0 = off, 1 = full) */
  setTarget: (v: number) => void;
  /** Extra multiplier (the reveal animation pushes the glow past 1) */
  setBoost: (v: number) => void;
  /** Smoothed strength currently shown, 0-1 */
  strength: () => number;
  update: (dt: number, now: number, pose: CardAuraPose) => void;
  setViewport: (heightPx: number, fovDeg: number) => void;
  dispose: () => void;
};

/**
 * Glow (and optional rising embers) behind a card. It lives in the scene, not in the card, so it stays behind the
 * card when the card is turned around.
 */
export function createCardAura(rarity: number, withEmbers: boolean): CardAura {
  const object = new THREE.Group();
  object.visible = false;

  const colA = gradientColor(rarity);
  const colB = gradientColor(rarity * 0.5);

  const geometry = new THREE.PlaneGeometry(CARD_W + MARGIN * 2, CARD_H + MARGIN * 2);
  const material = applyGlowBlending(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uStrength: { value: 0 },
        uColA: { value: colA },
        uColB: { value: colB },
        uHalf: { value: new THREE.Vector2(CARD_W / 2, CARD_H / 2) },
        uSize: { value: new THREE.Vector2(CARD_W + MARGIN * 2, CARD_H + MARGIN * 2) },
        uMargin: { value: MARGIN },
      },
      vertexShader,
      fragmentShader,
    }),
  );
  const halo = new THREE.Mesh(geometry, material);
  halo.renderOrder = 1;
  object.add(halo);

  let embers: ParticleSystem | null = null;
  if (withEmbers) {
    embers = createParticleSystem(110);
    object.add(embers.points);
  }

  let target = 0;
  let boost = 1;
  let current = 0;
  let emberDebt = 0;

  const emberColor = new THREE.Color();

  return {
    object,
    setTarget: (v) => {
      target = v;
    },
    setBoost: (v) => {
      boost = v;
    },
    strength: () => current,
    update: (dt, now, pose) => {
      current += (target - current) * (1 - Math.exp(-6 * dt));
      if (Math.abs(target - current) < 0.002) current = target;
      const shown = current * boost;
      object.visible = shown > 0.004 || (embers?.alive() ?? 0) > 0;

      // Follow the card (position, size, in-plane tilt) but stay facing the camera. The glow sits well behind the
      // card, so even a card that is turning around never dips behind it, and is scaled to look like it is right there.
      const behind = behindCard(pose, (CARD_W / 2 + 0.1) * pose.s);
      object.position.set(behind.x, behind.y, behind.z);
      object.scale.setScalar(1);
      halo.scale.setScalar(pose.s * behind.scale);
      halo.rotation.z = pose.rz;
      const width = Math.max(MIN_WIDTH, Math.abs(Math.cos(pose.ry)));
      material.uniforms.uHalf.value.set((CARD_W / 2) * width, CARD_H / 2);
      material.uniforms.uTime.value = now * 0.001;
      material.uniforms.uStrength.value = shown;
      halo.visible = shown > 0.004;

      if (embers) {
        // The particles are simulated in world space, so cancel the group's own offset.
        embers.points.position.set(-object.position.x, -object.position.y, -object.position.z);
        const rate = 26 * Math.min(1.6, shown);
        if (current > 0.05) {
          emberDebt += rate * dt;
          while (emberDebt >= 1) {
            emberDebt -= 1;
            // A random point just outside the card's edge.
            const along = Math.random();
            const side = Math.random() * 2 * (CARD_W + CARD_H);
            let lx: number;
            let ly: number;
            if (side < CARD_W) {
              lx = (side / CARD_W - 0.5) * CARD_W;
              ly = CARD_H / 2;
            } else if (side < CARD_W + CARD_H) {
              lx = CARD_W / 2;
              ly = ((side - CARD_W) / CARD_H - 0.5) * CARD_H;
            } else if (side < 2 * CARD_W + CARD_H) {
              lx = (0.5 - (side - CARD_W - CARD_H) / CARD_W) * CARD_W;
              ly = -CARD_H / 2;
            } else {
              lx = -CARD_W / 2;
              ly = (0.5 - (side - 2 * CARD_W - CARD_H) / CARD_H) * CARD_H;
            }
            lx = lx * width + (lx > 0 ? 1 : -1) * 0.04 * along;
            ly += (ly > 0 ? 1 : -1) * 0.04 * along;
            const cos = Math.cos(pose.rz);
            const sin = Math.sin(pose.rz);
            const wx = pose.x + (lx * cos - ly * sin) * pose.s;
            const wy = pose.y + (lx * sin + ly * cos) * pose.s;
            const [r, g, b] = gradientRgbAt(rarity * (0.35 + 0.65 * Math.random()));
            emberColor.setRGB(r / 255, g / 255, b / 255);
            embers.spawn({
              x: wx,
              y: wy,
              z: pose.z + (Math.random() - 0.35) * 0.3,
              vx: (Math.random() - 0.5) * 0.22 + (lx > 0 ? 0.08 : -0.08),
              vy: 0.28 + Math.random() * 0.45,
              vz: (Math.random() - 0.3) * 0.1,
              life: 1.3 + Math.random() * 1.3,
              size: (0.05 + Math.random() * 0.07) * pose.s,
              r: emberColor.r,
              g: emberColor.g,
              b: emberColor.b,
              drag: 0.15,
            });
          }
        } else {
          emberDebt = 0;
        }
        embers.update(dt);
      }
    },
    setViewport: (heightPx, fovDeg) => embers?.setViewport(heightPx, fovDeg),
    dispose: () => {
      geometry.dispose();
      material.dispose();
      embers?.dispose();
    },
  };
}
