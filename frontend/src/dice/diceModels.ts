import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { DIE_NODE, centerOf, type DieKey } from "./diceFaces";

const MODEL_URL = "/models/dice_neon_green_web.glb";
let cached: Promise<GLTF> | null = null;

/** Loads the GLB once (Draco decoder lives in /draco/) and applies the neon materials. */
export function loadDiceModel(): Promise<GLTF> {
  if (cached) return cached;
  const draco = new DRACOLoader();
  draco.setDecoderPath("/draco/");
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  cached = new Promise<GLTF>((resolve, reject) => {
    loader.load(MODEL_URL, (gltf) => {
      gltf.scene.traverse((child) => {
        if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) child.visible = false;
        if (!(child as THREE.Mesh).isMesh) return;
        const materials = ([] as THREE.Material[]).concat((child as THREE.Mesh).material);
        materials.forEach((material) => {
          const standard = material as THREE.MeshPhysicalMaterial;
          // The GLB ships KHR_materials_ior = 1000, which makes the body a perfect mirror (blown-out white).
          if ("ior" in standard) standard.ior = 1.5;
          if (material.name.includes("Numbers")) {
            standard.color.setHex(0x000000);
            standard.emissive.setHex(0x39ff14);
            standard.emissiveIntensity = 2.4;
            standard.toneMapped = false;
          } else if (material.name.includes("Dice")) {
            standard.color.setHex(0x0b0b0b);
            standard.roughness = 0.35;
            standard.metalness = 0.15;
            standard.transparent = false;
            standard.opacity = 1;
          }
        });
      });
      resolve(gltf);
    }, undefined, reject);
  });
  cached.catch(() => { cached = null; });
  return cached;
}

/**
 * Pulls one die out of the scene as a free-standing group: node rotation/translation reset (scale kept, so face
 * normals in diceFaces.json match), centered on its bounding box and normalized to a radius of about 1.
 */
export function buildDie(gltf: GLTF, die: DieKey): THREE.Group {
  const source = gltf.scene.getObjectByName(DIE_NODE[die]);
  if (!source) throw new Error(`Die node "${DIE_NODE[die]}" not found in the model`);
  const node = source.clone(true);
  node.position.set(0, 0, 0);
  node.quaternion.identity();
  node.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(node);
  const center = centerOf(die) ?? box.getCenter(new THREE.Vector3());
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius || 1;
  node.position.sub(center);
  const inner = new THREE.Group();
  inner.add(node);
  inner.scale.setScalar((die === "d4" ? 0.85 : 1.15) / radius);
  const pivot = new THREE.Group();
  pivot.add(inner);
  return pivot;
}
