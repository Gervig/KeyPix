import * as THREE from "three";
import { boosterConfig } from "./boosterConfig";
import { CARD_ART_RECT } from "./boosterTextures";

const CARD_W = 1.4;
const CARD_H = 2.1;

export function cardHasHolo(tier: number): boolean {
  const cfg = boosterConfig.holo;
  return cfg.enabled && tier <= cfg.maxTier;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vViewDirLocal;
  void main() {
    vUv = uv;
    vec3 camLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vViewDirLocal = normalize(camLocal - position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSparkle;
  uniform float uGlare;
  varying vec2 vUv;
  varying vec3 vViewDirLocal;

  vec3 hsv2rgb(vec3 c) {
    vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
    return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
  }
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 tilt = vViewDirLocal.xy;

    // Rainbow foil: diagonal bands whose hue slides as the card tilts.
    float hue = fract(vUv.x * 0.7 + vUv.y * 0.9 + tilt.x * 1.6 + tilt.y * 1.1 + uTime * 0.04);
    vec3 rainbow = hsv2rgb(vec3(hue, 0.75, 1.0));
    float bands = 0.55 + 0.45 * sin((vUv.x - vUv.y) * 18.0 + tilt.x * 14.0 + tilt.y * 8.0);
    vec3 foil = rainbow * bands * uIntensity;

    // Soft white glare band that sweeps across the art with the tilt.
    float d = (vUv.x + vUv.y) * 0.5 - (0.5 + tilt.x * 0.9 - tilt.y * 0.5);
    float glare = exp(-d * d * 28.0) * uGlare;

    // Glitter: a coarse grid of points that twinkle with time and viewing angle.
    vec2 cell = floor(vUv * 70.0);
    vec2 f = fract(vUv * 70.0) - 0.5;
    float r = hash(cell);
    float twinkle = pow(max(0.0, sin(uTime * 2.5 + r * 40.0 + (tilt.x + tilt.y) * 9.0)), 12.0);
    float dot_ = smoothstep(0.22, 0.0, length(f)) * step(0.82, r);
    float sparkle = dot_ * twinkle * uSparkle;

    // Fade slightly toward the art's edge so the frame stays crisp.
    vec2 e = min(vUv, 1.0 - vUv);
    float edge = smoothstep(0.0, 0.03, min(e.x, e.y));

    vec3 col = (foil + vec3(glare) + vec3(sparkle)) * edge;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export type HoloOverlayHandle = {
  mesh: THREE.Mesh;
  update: (deltaMs: number) => void;
  dispose: () => void;
};

/** Additive holographic plane laid over the artwork window of a card face. */
export function buildHoloOverlay(cardDepth: number): HoloOverlayHandle {
  const cfg = boosterConfig.holo;
  const a = CARD_ART_RECT;
  const w = (a.size / a.canvasWidth) * CARD_W;
  const h = (a.size / a.canvasHeight) * CARD_H;
  const cx = ((a.x + a.size / 2) / a.canvasWidth - 0.5) * CARD_W;
  const cy = (0.5 - (a.y + a.size / 2) / a.canvasHeight) * CARD_H;

  const geometry = new THREE.PlaneGeometry(w, h);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: cfg.intensity },
      uSparkle: { value: cfg.sparkle },
      uGlare: { value: cfg.glare },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(cx, cy, cardDepth / 2 + 0.0085);
  mesh.renderOrder = 2;

  let time = 0;
  return {
    mesh,
    update: (deltaMs: number) => {
      time += deltaMs / 1000;
      material.uniforms.uTime.value = time;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
