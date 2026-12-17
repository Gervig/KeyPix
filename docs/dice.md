# KeyPix 3D D&D Dice Implementation Spec (`frontend/`)

## Context & Goal
Integrate the custom 3D D&D dice model (`dice_neon_green_web.glb`) into the existing **React + Vite (`frontend/`)** application. The dice must render with a **matte black body (`#0B0B0B`)** and **glowing neon green (`#39FF14`) emissive bloom**, matching the Sketchfab aesthetic, and stay lightweight so `npm run build` and dev performance remain fast.

---

## 1. Asset & Decoder Placement (`frontend/public/`)
1. **Model File:** Place `dice_neon_green_web.glb` at `frontend/public/models/dice_neon_green_web.glb`.
   * *Contents:* 6 polyhedral dice meshes (`d10`, `d20`, `d12`, `d8`, `d6`, and `Cone` for the d4).
   * *Materials:* `Dice` (matte black body) and `Numbers` (emissive neon green `#39FF14`).
2. **Draco Compression:** The `.glb` is Draco-compressed. Copy the decoder files from `frontend/node_modules/three/examples/jsm/libs/draco/gltf/` into `frontend/public/draco/` so the app works offline and during local dev without external CDN dependencies.

---

## 2. Dependencies (`frontend/package.json`)
Check `frontend/package.json` first to verify the installed React version (`React 18` vs `React 19`), then install the matching Three.js packages inside `frontend/`:

* **If React 18:**
  ```bash
  cd frontend
  npm install three @types/three @react-three/fiber@^8 @react-three/drei@^9 @react-three/postprocessing@^2 postprocessing
  ```
* **If React 19 (or if peer dependency conflicts occur):**
  Use vanilla `three` + `@types/three` directly in a `useRef` / `useEffect` canvas wrapper to avoid React 19 peer dependency conflicts with `@react-three/postprocessing`:
  ```bash
  cd frontend
  npm install three @types/three
  ```

---

## 3. Visual & Shader Requirements (Critical)
Regardless of whether React Three Fiber or vanilla Three.js is used, enforce these exact rendering rules when loading `/models/dice_neon_green_web.glb`:

1. **Hide Embedded Lights/Cameras:** Traverse `gltf.scene` and hide/remove any `Light` or `Camera` nodes left over from the original scene.
2. **`Numbers` Material (`#39FF14` Neon Glow):**
   * `color`: `0x000000`
   * `emissive`: `0x39ff14`
   * `emissiveIntensity`: `3.0`
   * `toneMapped`: `false` *(Required so brightness exceeds `1.0` and triggers selective bloom)*
3. **`Dice` Material (Matte Black):**
   * `color`: `0x0b0b0b`
   * `roughness`: `0.35`
   * `metalness`: `0.15`
   * `transparent`: `false`, `opacity`: `1.0`
4. **Environment Reflections:** Add a subtle studio environment map (`RoomEnvironment` via `PMREMGenerator` with `scene.environmentIntensity = 0.6`, or `<Environment preset="city" environmentIntensity={0.6} />`) so light catches the beveled edges of the black dice.
5. **Selective Bloom Post-Processing:**
   * Configure `UnrealBloomPass` (or `<Bloom mipmapBlur luminanceThreshold={1.0} intensity={0.8} />`) with **threshold = `1.0`**.
   * Keeping threshold at `1.0` guarantees **only** the `toneMapped = false` neon green numbers glow, while the black dice bodies and any transparent canvas background stay clean.
   * Include `OutputPass` after `UnrealBloomPass` in vanilla Three.js so color space/tone mapping isn't washed out.

---

## 4. Reference Component (`frontend/src/components/NeonDiceCanvas.tsx`)
Use this self-contained TypeScript component (works with both React 18 and React 19 with zero peer-dependency issues and supports a transparent background for overlaying or embedding near the **Roll selection** / **Random cells** controls):

```tsx
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

interface NeonDiceCanvasProps {
  className?: string;
  autoRotate?: boolean;
}

export function NeonDiceCanvas({ className = 'w-full h-64', autoRotate = true }: NeonDiceCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070709);

    const camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / container.clientHeight,
      0.1,
      100
    );
    camera.position.set(0, 3.8, 5.8);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(renderer.domElement);

    // Subtle reflections so matte black bevels remain visible
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.5;

    // Post-processing for neon green bloom
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(container.clientWidth, container.clientHeight),
      0.85, // strength
      0.4,  // radius
      1.0   // threshold (only emissive > 1.0 glows)
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    // Draco + GLTF Loader
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('/draco/');

    const loader = new GLTFLoader();
    loader.setDRACOLoader(dracoLoader);

    loader.load('/models/dice_neon_green_web.glb', (gltf) => {
      const model = gltf.scene;

      model.traverse((child) => {
        if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) {
          child.visible = false;
        }
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          const mat = mesh.material as THREE.MeshStandardMaterial;

          if (mat.name.includes('Numbers')) {
            mat.color.setHex(0x000000);
            mat.emissive.setHex(0x39ff14);
            mat.emissiveIntensity = 3.0;
            mat.toneMapped = false;
          } else if (mat.name.includes('Dice')) {
            mat.color.setHex(0x0b0b0b);
            mat.roughness = 0.35;
            mat.metalness = 0.15;
            mat.transparent = false;
            mat.opacity = 1.0;
          }
        }
      });

      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.sub(center);

      scene.add(model);
    });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let frameId: number;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      composer.render();
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
      composer.dispose();
      pmremGenerator.dispose();
      dracoLoader.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [autoRotate]);

  return <div ref={containerRef} className={className} />;
}
```

---

## 5. Verification Checklist for Agent
- [ ] Place `dice_neon_green_web.glb` in `frontend/public/models/`.
- [ ] Copy Draco decoder files (`draco_decoder.js`, `draco_decoder.wasm`, `draco_wasm_wrapper.js`) from `frontend/node_modules/three/examples/jsm/libs/draco/gltf/` to `frontend/public/draco/`.
- [ ] Render `<NeonDiceCanvas />` in the target view (e.g., alongside the Grid board's **Roll selection** UI or as a modal/header widget).
- [ ] Run `cd frontend && npm run build` to verify TypeScript compilation and Vite bundling pass cleanly.
