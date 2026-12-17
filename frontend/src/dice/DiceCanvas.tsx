import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { orientationForValue, type DieKey } from "./diceFaces";
import { buildDie, loadDiceModel } from "./diceModels";

export type DiceHandle = {
  /** Animates the die and lands with `value` facing the camera. The result is decided by the caller. */
  roll: (value: number, ms?: number) => Promise<void>;
  /** Snaps to `value` with no animation. */
  show: (value: number) => void;
};

type Props = {
  die: DieKey;
  className?: string;
  /** Slowly tumble while idle (the die picker). */
  idle?: boolean;
  background?: number;
  /** Extra twist (radians) about the view axis when landing, on top of the per-face twist in diceFaces.json. */
  twist?: number;
  bloomStrength?: number;
};

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

export const DiceCanvas = forwardRef<DiceHandle, Props>(function DiceCanvas(
  { die, className, idle = false, background = 0x121412, twist = 0, bloomStrength = 0.10 },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const api = useRef<DiceHandle>({ roll: async () => undefined, show: () => undefined });
  const idleRef = useRef(idle);
  idleRef.current = idle;
  const twistRef = useRef(twist);
  twistRef.current = twist;
  useImperativeHandle(ref, () => ({ roll: (value, ms) => api.current.roll(value, ms), show: (value) => api.current.show(value) }), []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let frame = 0;
    let dirty = true; // render on demand: a resting die costs no GPU time

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(background);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0, 4.3);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), bloomStrength, 0.25, 1.0);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const resize = () => {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      composer.setSize(width, height);
      dirty = true;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let pivot: THREE.Group | null = null;
    type Anim = { start: number; ms: number; end: THREE.Quaternion; axis: THREE.Vector3; turns: number; resolve: () => void };
    let anim: Anim | null = null;
    const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0.7, 0.1));
    const tmp = new THREE.Quaternion();

    const landing = (value: number) => {
      const { direction, twist } = orientationForValue(die, value);
      const toCamera = new THREE.Quaternion().setFromUnitVectors(direction.normalize(), new THREE.Vector3(0, 0, 1));
      const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(twist) + twistRef.current);
      return spin.multiply(toCamera);
    };

    api.current = {
      show(value) {
        if (!pivot) return;
        anim?.resolve();
        anim = null;
        base.copy(landing(value));
        pivot.quaternion.copy(base);
        pivot.position.set(0, 0, 0);
        dirty = true;
      },
      roll(value, ms = 1200) {
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const end = landing(value);
        return new Promise<void>((resolve) => {
          if (!pivot) { resolve(); return; }
          anim?.resolve();
          anim = {
            start: performance.now(),
            ms: reduced ? 250 : ms,
            end,
            axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
            turns: 3 + Math.random() * 2,
            resolve,
          };
        });
      },
    };

    loadDiceModel().then((gltf) => {
      if (disposed) return;
      pivot = buildDie(gltf, die);
      pivot.quaternion.copy(base);
      scene.add(pivot);
      dirty = true;
    }).catch((error) => console.error("Could not load the dice model", error));

    let last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!anim && !idleRef.current && !dirty) return;
      dirty = false;
      if (pivot) {
        if (anim) {
          const t = Math.min(1, (now - anim.start) / anim.ms);
          const e = easeOut(t);
          tmp.setFromAxisAngle(anim.axis, (1 - e) * anim.turns * Math.PI * 2);
          pivot.quaternion.copy(tmp).multiply(anim.end);
          pivot.position.y = Math.abs(Math.sin(t * Math.PI * 3)) * 0.35 * (1 - t) ** 1.5;
          const scale = 1 + Math.sin(t * Math.PI) * 0.08;
          pivot.scale.setScalar(scale);
          if (t >= 1) {
            pivot.quaternion.copy(anim.end);
            pivot.position.set(0, 0, 0);
            pivot.scale.setScalar(1);
            base.copy(anim.end);
            const done = anim.resolve;
            anim = null;
            done();
          }
        } else if (idleRef.current) {
          tmp.setFromEuler(new THREE.Euler(dt * 0.35, dt * 0.55, 0));
          base.premultiply(tmp);
          pivot.quaternion.copy(base);
        }
      }
      composer.render();
    };
    frame = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      anim?.resolve();
      cancelAnimationFrame(frame);
      observer.disconnect();
      composer.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [die, background, bloomStrength]);

  return <div ref={containerRef} className={className} />;
});
