import * as THREE from "three";
import type { BoosterCardData } from "./boosterConfig";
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

  const frontMaterial = new THREE.MeshStandardMaterial({
    map: frontHandle.texture,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: frontHandle.texture,
    emissiveIntensity: 0.65,
    roughness: 0.45,
    metalness: 0.05,
  });

  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(card.tierColor),
    emissive: new THREE.Color(card.tierColor),
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.75,
  });

  const backMaterial = new THREE.MeshStandardMaterial({
    map: backTexture,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: backTexture,
    emissiveIntensity: 0.5,
    roughness: 0.45,
    metalness: 0.05,
  });

  const mesh = new THREE.Mesh(geometry, [frontMaterial, edgeMaterial, backMaterial]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.add(mesh);

  return {
    group,
    update: (deltaMs: number) => {
      frontHandle.update(deltaMs);
    },
    dispose: () => {
      frontHandle.dispose();
      frontMaterial.dispose();
      edgeMaterial.dispose();
      backMaterial.dispose();
    },
  };
}
