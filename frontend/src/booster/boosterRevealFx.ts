import * as THREE from "three";
import { gradientRgbAt } from "./boosterConfig";
import { createParticleSystem, type ParticleSystem } from "./boosterParticles";
import { behindCard, easeOutCubic, clamp01 } from "./boosterPoses";
import { revealPose, type RevealPlan, type RevealPose } from "./boosterRevealPlan";
import { GLOW_OUT_GLSL, applyGlowBlending, gradientColor, paletteSteps } from "./boosterTierFx";

export type RevealFrame = {
  pose: RevealPose;
  /** push the card's glow past 1 */
  auraBoost: number;
  /** 1 while the glow should stay on, 0 once it should fade away */
  auraTarget: number;
  camShakeX: number;
  camShakeY: number;
  /** true on the single frame the reveal finishes */
  done: boolean;
};

export type RevealFx = {
  start: (plan: RevealPlan) => void;
  active: () => boolean;
  update: (dt: number, anchor: { x: number; y: number; z: number }) => RevealFrame | null;
  setViewport: (heightPx: number, fovDeg: number, aspect: number) => void;
  dispose: () => void;
};

const MAX_RINGS = 4;
const FX_PLANE = 12;
/** The light rays sit this far behind the card, clear of it even while it is turning around */
const RAYS_DEPTH = 1.2;

const planeVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ringFragment = /* glsl */ `
  ${GLOW_OUT_GLSL}
  uniform vec3 uCol;
  uniform float uRadius;
  uniform float uWidth;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = abs(length(p) - uRadius);
    float ring = smoothstep(uWidth, 0.0, d);
    float glow = exp(-d * 11.0) * 0.4;
    gl_FragColor = glowOut(uCol * (ring + glow) * uAlpha);
  }
`;

const rayFragment = /* glsl */ `
  ${GLOW_OUT_GLSL}
  uniform float uTime;
  uniform float uStrength;
  uniform float uRays;
  uniform float uBeam;
  uniform vec3 uInner;
  uniform vec3 uOuter;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    float rays = pow(0.5 + 0.5 * sin(a * uRays + uTime * 0.9), 5.0) * 0.75
               + pow(0.5 + 0.5 * sin(a * uRays * 0.5 - uTime * 0.6 + 1.3), 7.0) * 0.55;
    float fall = smoothstep(1.0, 0.04, r);
    float core = exp(-r * 4.0);
    float beam = exp(-abs(p.x) * 10.0) * smoothstep(1.0, 0.0, abs(p.y)) * uBeam;
    vec3 col = mix(uInner, uOuter, smoothstep(0.0, 0.85, r));
    float v = (rays * fall * 0.85 + core * 0.7 + beam * 0.9) * uStrength;
    gl_FragColor = glowOut(col * v);
  }
`;

/**
 * The reveal of the final card: charge-up (tremble, energy gathering), the flip, and a burst of rings, rays and sparks.
 * Colours come from the tier gradient (blue -> gold) up to the card's own tier, and every count / brightness / length
 * is scaled by the plan, which is scaled by the card's rarity.
 */
export function createRevealFx(scene: THREE.Scene, camera: THREE.PerspectiveCamera, rarity: number): RevealFx {
  const particles: ParticleSystem = createParticleSystem(1000);
  scene.add(particles.points);

  const tierCol = gradientColor(rarity);
  const innerCol = gradientColor(rarity);
  const outerCol = gradientColor(rarity * 0.45);

  // Light rays + pillar behind the card.
  const rayGeo = new THREE.PlaneGeometry(FX_PLANE, FX_PLANE);
  const rayMat = applyGlowBlending(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uStrength: { value: 0 },
        uRays: { value: 8 },
        uBeam: { value: 0 },
        uInner: { value: innerCol },
        uOuter: { value: outerCol },
      },
      vertexShader: planeVertex,
      fragmentShader: rayFragment,
    }),
  );
  const rays = new THREE.Mesh(rayGeo, rayMat);
  rays.visible = false;
  rays.renderOrder = 1;
  scene.add(rays);

  // Shock rings.
  const ringGeo = new THREE.PlaneGeometry(FX_PLANE, FX_PLANE);
  const ringMats: THREE.ShaderMaterial[] = [];
  const ringMeshes: THREE.Mesh[] = [];
  for (let k = 0; k < MAX_RINGS; k += 1) {
    const m = applyGlowBlending(
      new THREE.ShaderMaterial({
        uniforms: {
          uCol: { value: new THREE.Color() },
          uRadius: { value: 0 },
          uWidth: { value: 0.04 },
          uAlpha: { value: 0 },
        },
        vertexShader: planeVertex,
        fragmentShader: ringFragment,
      }),
    );
    const mesh = new THREE.Mesh(ringGeo, m);
    mesh.visible = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    ringMats.push(m);
    ringMeshes.push(mesh);
  }

  // Full-screen flash, parented to the camera so it always covers the view.
  const flashMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(1, 1, 1),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flashMat);
  flash.position.set(0, 0, -0.5);
  flash.renderOrder = 1000;
  flash.visible = false;
  camera.add(flash);

  let plan: RevealPlan | null = null;
  let t = 0;
  let burstDone = false;
  let secondDone = false;
  let chargeDebt = 0;
  let anchorSeen = { x: 0, y: 0, z: 0 };
  let ringColors: THREE.Color[] = [];
  const tmp = new THREE.Color();

  const gradientAt = (g: number) => {
    const [r, gg, b] = gradientRgbAt(g);
    return tmp.setRGB(r / 255, gg / 255, b / 255);
  };

  const burst = (p: RevealPlan, count: number, speedScale: number, sizeScale: number, whiteBias: number) => {
    for (let n = 0; n < count; n += 1) {
      const theta = Math.random() * Math.PI * 2;
      const speed = (1.1 + Math.pow(Math.random(), 0.6) * 4.6) * (0.6 + 0.8 * p.intensity) * speedScale;
      const g = Math.random() < 0.45 ? p.rarity : p.rarity * (0.2 + 0.8 * Math.random());
      const c = gradientAt(g);
      const mixW = Math.random() < whiteBias ? 0.6 : 0;
      particles.spawn({
        x: anchorSeen.x + Math.cos(theta) * 0.2,
        y: anchorSeen.y + Math.sin(theta) * 0.3,
        z: anchorSeen.z + 0.12,
        vx: Math.cos(theta) * speed,
        vy: Math.sin(theta) * speed * 0.9 + 0.3,
        vz: 0.4 + Math.random() * 2.2,
        life: 0.8 + Math.random() * 0.95,
        size: (0.06 + Math.random() * 0.11) * sizeScale,
        r: c.r + (1 - c.r) * mixW,
        g: c.g + (1 - c.g) * mixW,
        b: c.b + (1 - c.b) * mixW,
        drag: 1.3,
        gravity: -0.9,
      });
    }
  };

  return {
    start: (next) => {
      plan = next;
      t = 0;
      burstDone = false;
      secondDone = false;
      chargeDebt = 0;
      ringColors = paletteSteps(next.rarity, next.ringCount).map((g) => gradientColor(g));
      rayMat.uniforms.uRays.value = next.rayCount;
      rayMat.uniforms.uBeam.value = next.beam ? 1 : 0;
      flashMat.color.setRGB(
        tierCol.r + (1 - tierCol.r) * 0.55,
        tierCol.g + (1 - tierCol.g) * 0.55,
        tierCol.b + (1 - tierCol.b) * 0.55,
      );
    },
    active: () => plan !== null,
    update: (dt, anchor) => {
      anchorSeen = anchor;
      particles.update(dt);
      if (!plan) return null;
      const p = plan;
      t += dt;
      const i = p.intensity;

      // Rays + pillar follow the card and sit well behind it, so the card never turns into them.
      const behind = behindCard(anchor, RAYS_DEPTH);
      rays.position.set(behind.x, behind.y, behind.z);
      rays.scale.setScalar(behind.scale);
      const raysIn = clamp01((t - (p.burstAt - 0.12)) / 0.35);
      const raysOut = 1 - clamp01((t - (p.burstAt + 0.35)) / (p.total - p.burstAt - 0.1));
      const chargeGlow = clamp01(t / p.charge);
      const rayStrength = (raysIn * raysOut * (0.45 + 0.75 * i) + chargeGlow * chargeGlow * 0.12 * (1 - raysIn)) * (t < p.total ? 1 : 0);
      rayMat.uniforms.uTime.value = t;
      rayMat.uniforms.uStrength.value = rayStrength;
      rays.visible = rayStrength > 0.004;

      // Energy gathers on the card during the charge.
      if (t < p.charge) {
        chargeDebt += (p.chargeCount / p.charge) * dt;
        while (chargeDebt >= 1) {
          chargeDebt -= 1;
          const theta = Math.random() * Math.PI * 2;
          const radius = 2.2 + Math.random() * 1.5;
          const c = gradientAt(p.rarity * (0.2 + 0.8 * Math.random()));
          particles.spawn({
            x: anchor.x + Math.cos(theta) * radius,
            y: anchor.y + Math.sin(theta) * radius * 1.15,
            z: anchor.z + Math.random() * 0.5,
            vx: -Math.sin(theta) * 1.3,
            vy: Math.cos(theta) * 1.3,
            vz: 0.2,
            life: 0.85 + Math.random() * 0.45,
            size: 0.05 + Math.random() * 0.06,
            r: c.r,
            g: c.g,
            b: c.b,
            drag: 1.7,
            attract: { x: anchor.x, y: anchor.y, z: anchor.z + 0.15, k: 10 },
          });
        }
      }

      if (!burstDone && t >= p.burstAt) {
        burstDone = true;
        burst(p, p.burstCount, 1, 1, 0.25);
      }
      if (p.secondBurst && !secondDone && t >= p.burstAt + 0.3) {
        secondDone = true;
        burst(p, Math.round(p.burstCount * 0.45), 0.55, 1.5, 0.55);
      }

      // Rings, each one a step further along the gradient; the last one is the card's own tier colour.
      for (let k = 0; k < MAX_RINGS; k += 1) {
        const mesh = ringMeshes[k];
        if (k >= p.ringCount) {
          mesh.visible = false;
          continue;
        }
        const u = (t - (p.burstAt + k * 0.09)) / (0.95 + 0.35 * i);
        if (u < 0 || u > 1) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;
        mesh.position.set(anchor.x, anchor.y, anchor.z + 0.12);
        const m = ringMats[k];
        m.uniforms.uCol.value.copy(ringColors[k]);
        m.uniforms.uRadius.value = 0.06 + easeOutCubic(u) * 0.9;
        m.uniforms.uWidth.value = 0.05 - 0.032 * u;
        m.uniforms.uAlpha.value = Math.pow(1 - u, 1.4) * (0.6 + 0.5 * i);
      }

      // Flash: a short spike when the card is edge-on, with a faint build-up before it.
      const build = clamp01((t - p.charge * 0.6) / (p.burstAt - p.charge * 0.6)) * 0.07 * i;
      const spike = t >= p.burstAt ? p.flash * Math.exp(-(t - p.burstAt) * 9) : 0;
      const flashAlpha = Math.min(0.95, build + spike);
      flashMat.opacity = flashAlpha;
      flash.visible = flashAlpha > 0.004;

      // Camera shake: a faint tremor while charging, a hard kick on the burst.
      let shakeAmp = p.shake * 0.12 * chargeGlow * chargeGlow;
      if (t >= p.burstAt) shakeAmp = p.shake * Math.exp(-(t - p.burstAt) * 4.5);
      const camShakeX = Math.sin(t * 83) * shakeAmp;
      const camShakeY = Math.sin(t * 71 + 1) * shakeAmp * 0.8;

      const pose = revealPose(p, t);
      const sinceBurst = t - p.burstAt;
      const auraBoost = t < p.burstAt ? 1 + 0.9 * chargeGlow * chargeGlow : 1 + 0.9 * Math.exp(-sinceBurst * 2.4);
      const auraTarget = sinceBurst < 0.12 ? 1 : 0;

      let done = false;
      if (t >= p.total) {
        done = true;
        plan = null;
        flash.visible = false;
        rays.visible = false;
        ringMeshes.forEach((m) => {
          m.visible = false;
        });
      }
      return { pose, auraBoost, auraTarget, camShakeX: done ? 0 : camShakeX, camShakeY: done ? 0 : camShakeY, done };
    },
    setViewport: (heightPx, fovDeg, aspect) => {
      particles.setViewport(heightPx, fovDeg);
      const h = 2 * 0.5 * Math.tan((fovDeg * Math.PI) / 360);
      flash.scale.set(h * aspect * 1.2, h * 1.2, 1);
    },
    dispose: () => {
      scene.remove(particles.points, rays, ...ringMeshes);
      camera.remove(flash);
      particles.dispose();
      rayGeo.dispose();
      rayMat.dispose();
      ringGeo.dispose();
      ringMats.forEach((m) => m.dispose());
      flash.geometry.dispose();
      flashMat.dispose();
    },
  };
}
