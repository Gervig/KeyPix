import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { boosterConfig } from "./boosterConfig";
import { loadPackArt, updatePackArt } from "./boosterPackArt";
import { applyTearShader, createTearUniforms, type TearUniforms } from "./boosterPackTear";
import type { PackInterior } from "./boosterPoses";

export type BoosterPackHandle = {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  topCrimpsGroup: THREE.Group;
  isCustomModel: boolean;
  hasClips: boolean;
  mixer: THREE.AnimationMixer | null;
  playClips: () => void;
  /** Advances animated custom pack artwork (GIF) */
  update: (deltaMs: number) => void;
  dispose: () => void;
  /** Height (root space) where the top of the pack tears off */
  tearY: number;
  /** Room inside the pack, so the cards can be stacked in it */
  interior: PackInterior;
  /** Cuts the wrapper along the tear line: call when the top rips off (the top piece is `topCrimpsGroup`) */
  tearOff: () => void;
  /** Glow along the tear line (0 = off) */
  setTearGlow: (v: number) => void;
};

let cachedPackTemplate: { scene: THREE.Group; animations: THREE.AnimationClip[]; isCustom: boolean } | null = null;
let loadingPromise: Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[]; isCustom: boolean }> | null = null;

function createFoilWrapperTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 768;
  const ctx = canvas.getContext("2d")!;

  const bg = ctx.createLinearGradient(0, 0, 512, 768);
  bg.addColorStop(0, "#101310");
  bg.addColorStop(0.5, "#1b211a");
  bg.addColorStop(1, "#0d0f0d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 768);

  ctx.strokeStyle = "rgba(214, 242, 93, 0.14)";
  ctx.lineWidth = 6;
  for (let i = -768; i < 1280; i += 36) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 768, 768);
    ctx.stroke();
  }

  ctx.fillStyle = "#252c23";
  ctx.fillRect(0, 0, 512, 54);
  ctx.fillRect(0, 714, 512, 54);

  ctx.strokeStyle = "#d6f25d";
  ctx.lineWidth = 3;
  for (let x = 8; x < 512; x += 14) {
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x, 48);
    ctx.moveTo(x, 720);
    ctx.lineTo(x, 762);
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(256, 360);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#111411";
  ctx.strokeStyle = "#d6f25d";
  ctx.lineWidth = 8;
  ctx.fillRect(-105, -105, 210, 210);
  ctx.strokeRect(-105, -105, 210, 210);
  ctx.restore();

  ctx.fillStyle = "#d6f25d";
  ctx.font = '700 84px "Space Grotesk", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("K", 256, 355);

  ctx.fillStyle = "#e9e8e5";
  ctx.font = '700 32px "Space Grotesk", sans-serif';
  ctx.fillText("KEYPIX", 256, 535);

  ctx.fillStyle = "#d6f25d";
  ctx.font = '500 16px "DM Mono", monospace';
  ctx.fillText("BOOSTER PACK · 5 CARDS", 256, 575);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildProceduralPackScene(customArt: THREE.Texture | null): THREE.Group {
  const group = new THREE.Group();
  const foilTex = customArt ?? createFoilWrapperTexture();

  const foilMat = new THREE.MeshPhysicalMaterial({
    map: foilTex,
    color: 0xffffff,
    metalness: 0.78,
    roughness: 0.22,
    iridescence: 0.85,
    iridescenceIOR: 1.4,
    clearcoat: 0.6,
    clearcoatRoughness: 0.18,
  });

  const crimpMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1f19,
    emissive: 0xd6f25d,
    emissiveIntensity: 0.12,
    metalness: 0.9,
    roughness: 0.25,
    iridescence: 0.9,
  });

  const bodyGeo = new THREE.BoxGeometry(1.75, 2.55, 0.24, 8, 12, 2);
  const pos = bodyGeo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = x / 0.875;
    const ny = y / 1.275;
    const bulge = Math.max(0, 1 - nx * nx) * Math.max(0, 1 - ny * ny) * 0.08;
    pos.setZ(i, z + Math.sign(z || 1) * bulge);
  }
  bodyGeo.computeVertexNormals();

  const bodyMesh = new THREE.Mesh(bodyGeo, foilMat);
  bodyMesh.name = "BoosterBody";
  group.add(bodyMesh);

  const topCrimpGeo = new THREE.BoxGeometry(1.78, 0.26, 0.06);
  const topCrimp = new THREE.Mesh(topCrimpGeo, crimpMat);
  topCrimp.position.set(0, 1.38, 0);
  topCrimp.name = "TopCrimp";
  group.add(topCrimp);

  const bottomCrimp = new THREE.Mesh(topCrimpGeo, crimpMat);
  bottomCrimp.position.set(0, -1.38, 0);
  bottomCrimp.name = "BottomCrimp";
  group.add(bottomCrimp);

  return group;
}

function loadTemplate(): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[]; isCustom: boolean }> {
  if (cachedPackTemplate) return Promise.resolve(cachedPackTemplate);
  if (loadingPromise) return loadingPromise;

  const draco = new DRACOLoader();
  draco.setDecoderPath("/draco/");
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  loadingPromise = loadPackArt().then((art) => new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[]; isCustom: boolean }>((resolve) => {
    loader.load(
      boosterConfig.packModelUrl,
      (gltf) => {
        const foilTex = createFoilWrapperTexture();
        const windowName = boosterConfig.packWindowMaterial;
        gltf.scene.traverse((child) => {
          if ((child as THREE.Light).isLight || (child as THREE.Camera).isCamera) {
            child.visible = false;
          }
          if (!(child as THREE.Mesh).isMesh) return;
          const mesh = child as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const mats = ([] as THREE.Material[]).concat(mesh.material);
          mats.forEach((m) => {
            const std = m as THREE.MeshPhysicalMaterial;
            // The custom image only replaces the pack's inner window; the wrapper keeps the generated foil.
            const customWindow = !!art && std.name === windowName;
            if ("ior" in std) std.ior = 1.5;
            if (customWindow) {
              std.map = art!.texture;
              std.color.setHex(0xffffff);
            } else if (!std.map) {
              std.map = foilTex;
              std.color.setHex(0xffffff);
            }
            if ("metalness" in std) std.metalness = customWindow ? 0.3 : Math.max(std.metalness ?? 0, 0.72);
            if ("roughness" in std) std.roughness = customWindow ? 0.3 : Math.min(std.roughness ?? 0.5, 0.26);
            if ("iridescence" in std) {
              std.iridescence = customWindow ? 0.3 : 0.85;
              std.iridescenceIOR = 1.45;
            }
            std.needsUpdate = true;
          });
        });

        cachedPackTemplate = {
          scene: gltf.scene,
          animations: gltf.animations || [],
          isCustom: true,
        };
        resolve(cachedPackTemplate);
      },
      undefined,
      () => {
        cachedPackTemplate = {
          scene: buildProceduralPackScene(art?.texture ?? null),
          animations: [],
          isCustom: false,
        };
        resolve(cachedPackTemplate);
      },
    );
  }));

  return loadingPromise;
}

type PackTearSetup = {
  tearY: number;
  interior: PackInterior;
  uniforms: TearUniforms[];
  materials: THREE.Material[];
  topRoot: THREE.Object3D;
};

/**
 * Splits the custom pack's wrapper into the pack and the strip that rips off. The wrapper mesh is drawn twice (the strip
 * is a clone of the whole model sharing geometry); a shader cuts both along the same jagged line, so nothing is
 * modelled or edited, and any pack model works.
 */
function setupGlbTear(
  normalizedGroup: THREE.Group,
  packSize: THREE.Vector3,
  normScale: number,
): PackTearSetup {
  const windowName = boosterConfig.packWindowMaterial;
  const cfg = boosterConfig.opening;
  const topRoot = normalizedGroup.clone(true);

  const bodyMeshes: THREE.Mesh[] = [];
  const topMeshes: THREE.Mesh[] = [];
  normalizedGroup.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) bodyMeshes.push(o as THREE.Mesh);
  });
  topRoot.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) topMeshes.push(o as THREE.Mesh);
  });

  const inverse = normalizedGroup.matrixWorld.clone().invert();
  const tearYPack = (cfg.tearHeight - 0.5) * packSize.y;
  const amp = cfg.tearJaggedness * packSize.y;
  const freq = 3.3 / Math.max(0.01, packSize.x / 4.07);
  const tearColor = new THREE.Color(0xd6f25d);

  const uniforms: TearUniforms[] = [];
  const materials: THREE.Material[] = [];
  const v = new THREE.Vector3();
  let zMin = Infinity;
  let zMax = -Infinity;
  let xMin = Infinity;
  let xMax = -Infinity;

  bodyMeshes.forEach((bodyMesh, idx) => {
    const topMesh = topMeshes[idx];
    const baseMat = (Array.isArray(bodyMesh.material) ? bodyMesh.material[0] : bodyMesh.material) as THREE.Material;
    if (baseMat.name === windowName) {
      // The printed window sits below the tear and stays on the pack.
      topMesh.visible = false;
      return;
    }

    const rel = inverse.clone().multiply(bodyMesh.matrixWorld);
    const bodyUniforms = createTearUniforms(rel, tearYPack, amp, freq, 1, tearColor);
    const topUniforms = createTearUniforms(rel, tearYPack, amp, freq, -1, tearColor);
    const bodyMat = baseMat.clone();
    const topMat = baseMat.clone();
    applyTearShader(bodyMat, bodyUniforms);
    applyTearShader(topMat, topUniforms);
    bodyMesh.material = bodyMat;
    topMesh.material = topMat;
    uniforms.push(bodyUniforms, topUniforms);
    materials.push(bodyMat, topMat);

    // Measure the inside of the pack from the vertices around its middle.
    const pos = bodyMesh.geometry.attributes.position;
    const band = packSize.y * 0.15;
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      if (Math.abs(v.y) > band) continue;
      zMin = Math.min(zMin, v.z);
      zMax = Math.max(zMax, v.z);
      xMin = Math.min(xMin, v.x);
      xMax = Math.max(xMax, v.x);
    }
  });

  const hasBand = Number.isFinite(zMin);
  return {
    tearY: tearYPack * normScale,
    interior: {
      centerZ: hasBand ? ((zMin + zMax) / 2) * normScale : 0,
      thickness: hasBand ? (zMax - zMin) * normScale : 0.08,
      width: hasBand ? (xMax - xMin) * normScale : packSize.x * normScale,
      height: packSize.y * normScale,
    },
    uniforms,
    materials,
    topRoot,
  };
}

export async function createBoosterPackInstance(): Promise<BoosterPackHandle> {
  const template = await loadTemplate();
  const cloned = template.scene.clone(true);

  cloned.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(cloned);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const normScale = (2.9 / maxDim) * boosterConfig.packScale;

  cloned.position.sub(center);
  const normalizedGroup = new THREE.Group();
  normalizedGroup.add(cloned);
  normalizedGroup.scale.setScalar(normScale);
  normalizedGroup.rotation.set(...boosterConfig.packRotation);

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const topCrimpsGroup = new THREE.Group();

  bodyGroup.add(normalizedGroup);
  root.add(bodyGroup);
  root.add(topCrimpsGroup);
  root.updateMatrixWorld(true);

  let tearY = (size.y / 2) * normScale * 0.82;
  let interior: PackInterior = { centerZ: 0, thickness: 0.3, width: size.x * normScale, height: size.y * normScale };
  let tear: PackTearSetup | null = null;

  const topCrimpNode = cloned.getObjectByName("TopCrimp");
  if (topCrimpNode) {
    // Procedural pack: the crimp is its own mesh, which simply flies off.
    const crimpWorld = topCrimpNode.getWorldPosition(new THREE.Vector3());
    topCrimpNode.removeFromParent();
    topCrimpNode.position.set(0, 0, 0);
    topCrimpsGroup.add(topCrimpNode);
    topCrimpsGroup.scale.setScalar(normScale);
    topCrimpsGroup.position.copy(crimpWorld);
    tearY = crimpWorld.y - 0.13 * normScale;
    interior = { centerZ: 0, thickness: 0.36 * normScale, width: 1.75 * normScale, height: 2.55 * normScale };
  } else if (template.isCustom) {
    tear = setupGlbTear(normalizedGroup, size, normScale);
    tearY = tear.tearY;
    interior = tear.interior;
    tear.topRoot.position.set(0, -tearY, 0);
    topCrimpsGroup.position.set(0, tearY, 0);
    topCrimpsGroup.add(tear.topRoot);
    topCrimpsGroup.visible = false; // the sealed pack is drawn whole; the strip appears when it tears
  }

  let mixer: THREE.AnimationMixer | null = null;
  const actions: THREE.AnimationAction[] = [];
  if (template.animations.length > 0) {
    mixer = new THREE.AnimationMixer(cloned);
    template.animations.forEach((clip) => {
      const action = mixer!.clipAction(clip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      actions.push(action);
    });
  }

  return {
    root,
    bodyGroup,
    topCrimpsGroup,
    isCustomModel: template.isCustom,
    hasClips: actions.length > 0,
    mixer,
    update: updatePackArt,
    tearY,
    interior,
    tearOff: () => {
      tear?.uniforms.forEach((u) => {
        u.uTearOn.value = 1;
      });
      topCrimpsGroup.visible = true;
    },
    setTearGlow: (value: number) => {
      tear?.uniforms.forEach((u) => {
        u.uTearGlow.value = value;
      });
    },
    playClips: () => {
      actions.forEach((a) => {
        a.reset();
        a.play();
      });
    },
    dispose: () => {
      mixer?.stopAllAction();
      tear?.materials.forEach((m) => m.dispose());
    },
  };
}
