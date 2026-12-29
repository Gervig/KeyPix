import * as THREE from "three";
import type { BoosterCardData } from "./boosterConfig";
import { buildHoloOverlay, cardHasHolo, type HoloOverlayHandle } from "./boosterHolo";
import { createCardFrontTexture, getCardBackTexture } from "./boosterTextures";

export type BoosterCardMeshHandle = {
  group: THREE.Group;
  update: (deltaMs: number) => void;
  dispose: () => void;
};

let sharedCardGeometry: THREE.BufferGeometry | null = null;

function getCardGeometry(): THREE.BufferGeometry {
  if (sharedCardGeometry) return sharedCardGeometry;

  const width = 1.4;
  const height = 2.1;
  const radius = 0.08;
  const depth = 0.018;

  const x = -width / 2;
  const y = -height / 2;

  const shape = new THREE.Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.006,
    bevelThickness: 0.006,
  });

  extrude.translate(0, 0, -depth / 2);

  const pos = extrude.attributes.position;
  const norm = extrude.attributes.normal;
  const uv = extrude.attributes.uv;

  const minX = -width / 2 - 0.006;
  const totalW = width + 0.012;
  const minY = -height / 2 - 0.006;
  const totalH = height + 0.012;

  for (let i = 0; i < pos.count; i += 1) {
    const nz = norm.getZ(i);
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const u = (vx - minX) / totalW;
    const v = (vy - minY) / totalH;
    if (nz > 0.5) {
      uv.setXY(i, u, v);
    } else if (nz < -0.5) {
      uv.setXY(i, 1 - u, v);
    } else {
      uv.setXY(i, 0, 0);
    }
  }
  uv.needsUpdate = true;

  const index = extrude.index;
  const nonIndexed = index ? extrude.toNonIndexed() : extrude;
  const nPos = nonIndexed.attributes.position;
  const nNorm = nonIndexed.attributes.normal;

  nonIndexed.clearGroups();
  const triCount = nPos.count / 3;
  for (let t = 0; t < triCount; t += 1) {
    const vIdx = t * 3;
    const nz = nNorm.getZ(vIdx);
    const matIndex = nz > 0.5 ? 0 : nz < -0.5 ? 2 : 1;
    nonIndexed.addGroup(vIdx, 3, matIndex);
  }

  sharedCardGeometry = nonIndexed;
  return nonIndexed;
}

export function buildBoosterCardMesh(card: BoosterCardData): BoosterCardMeshHandle {
  const geometry = getCardGeometry();
  const frontHandle = createCardFrontTexture(card);
  const backTexture = getCardBackTexture();

  // Unlit faces: the card art is shown in its true sRGB colours, whatever the scene lights and tone mapping do.
  const frontMaterial = new THREE.MeshBasicMaterial({ map: frontHandle.texture, toneMapped: false });

  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(card.tierColor),
    emissive: new THREE.Color(card.tierColor),
    emissiveIntensity: 0.18,
    roughness: 0.3,
    metalness: 0.7,
  });

  const backMaterial = new THREE.MeshBasicMaterial({ map: backTexture, toneMapped: false });

  const mesh = new THREE.Mesh(geometry, [frontMaterial, edgeMaterial, backMaterial]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.add(mesh);

  let holo: HoloOverlayHandle | null = null;
  if (!card.isTodo && cardHasHolo(card.tier)) {
    holo = buildHoloOverlay(0.018);
    group.add(holo.mesh);
  }

  return {
    group,
    update: (deltaMs: number) => {
      frontHandle.update(deltaMs);
      holo?.update(deltaMs);
    },
    dispose: () => {
      frontHandle.dispose();
      holo?.dispose();
      frontMaterial.dispose();
      edgeMaterial.dispose();
      backMaterial.dispose();
    },
  };
}
