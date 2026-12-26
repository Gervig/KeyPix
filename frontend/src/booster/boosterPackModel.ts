import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { boosterConfig } from "./boosterConfig";
import { loadPackArt, updatePackArt } from "./boosterPackArt";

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

  const topCrimpNode = cloned.getObjectByName("TopCrimp");
  if (topCrimpNode) {
    topCrimpNode.removeFromParent();
    topCrimpsGroup.add(topCrimpNode);
    topCrimpsGroup.scale.setScalar(normScale);
  }

  bodyGroup.add(normalizedGroup);
  root.add(bodyGroup);
  root.add(topCrimpsGroup);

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
    playClips: () => {
      actions.forEach((a) => {
        a.reset();
        a.play();
      });
    },
    dispose: () => {
      mixer?.stopAllAction();
    },
  };
}
