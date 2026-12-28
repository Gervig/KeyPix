import { isLooping, play, playCue, playRevealSounds, startLoop, stopLoop } from "./boosterAudio";
import { ripCues } from "./boosterSoundPlan";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { boosterConfig, type BoosterCardData } from "./boosterConfig";
import { createCardAura, type CardAura } from "./boosterAura";
import { buildBoosterCardMesh, type BoosterCardMeshHandle } from "./boosterCardMesh";
import type { FlowPhase } from "./boosterFlow";
import { acquirePackSkin } from "./boosterPackArt";
import { createBoosterPackInstance, type BoosterPackHandle } from "./boosterPackModel";
import type { PackSkinRequest } from "./boosterPacks";
import { createParticleSystem } from "./boosterParticles";
import {
  BROWSE_POSE,
  CAMERA_POS,
  OPEN_TIMELINE,
  clamp01,
  easeOutCubic,
  emergeGeometry,
  emergePose,
  focusPose,
  lineupPose,
  openingDuration,
  stackPose,
  type EmergeGeometry,
  type Pose,
} from "./boosterPoses";
import { createRevealFx, type RevealFrame, type RevealFx } from "./boosterRevealFx";
import { mysteryIndices } from "./boosterMystery";
import { makeRevealPlan } from "./boosterRevealPlan";
import { tierRarity } from "./boosterTierFx";

export type PackPhase = FlowPhase;

type Props = {
  packId: number;
  cards: BoosterCardData[];
  /** What is printed on the sealed pack (read when the pack is created) */
  packSkin: PackSkinRequest;
  phase: PackPhase;
  /** Index of the front card of the stack while browsing */
  browseIndex: number;
  focusedIndex: number | null;
  /** Special (face-down) cards that have already been turned face-up */
  revealed: number[];
  /** The card whose reveal should play when `revealToken` changes */
  revealingIndex: number | null;
  /** Changes whenever a reveal animation should start */
  revealToken: number;
  /** The sealed pack was clicked */
  onOpenRequest: () => void;
  /** The cards finished rising out of the pack and sit in the browse stack */
  onEmergeComplete: () => void;
  onSelectCard: (index: number | null) => void;
  /** A face-down card was clicked while browsing */
  onRequestReveal: (index: number) => void;
  /** A card in the browse stack was clicked: the simulator steps to the next card (or the line-up after the last) */
  onBrowseAdvance: () => void;
  /** A card's reveal animation finished */
  onRevealed: (index: number) => void;
  onPackModelStatus?: (isCustom: boolean) => void;
};

const BROWSE_CARD_HALF_W = 0.75;
const BROWSE_CARD_HALF_H = 1.05;
const zeroPose = (): Pose => ({ x: 0, y: 0, z: 0, s: 1, rx: 0, ry: 0, rz: 0 });

export function BoosterStageCanvas({
  packId,
  cards,
  packSkin,
  phase,
  browseIndex,
  focusedIndex,
  revealed,
  revealingIndex,
  revealToken,
  onOpenRequest,
  onEmergeComplete,
  onSelectCard,
  onRequestReveal,
  onBrowseAdvance,
  onRevealed,
  onPackModelStatus,
}: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const packSkinRef = useRef(packSkin);
  const phaseRef = useRef(phase);
  const browseRef = useRef(browseIndex);
  const focusedRef = useRef(focusedIndex);
  const revealedRef = useRef(revealed);
  const revealingIndexRef = useRef(revealingIndex);
  const revealTokenRef = useRef(revealToken);
  const onOpenRequestRef = useRef(onOpenRequest);
  const onEmergeCompleteRef = useRef(onEmergeComplete);
  const onSelectCardRef = useRef(onSelectCard);
  const onRequestRevealRef = useRef(onRequestReveal);
  const onBrowseAdvanceRef = useRef(onBrowseAdvance);
  const onRevealedRef = useRef(onRevealed);

  packSkinRef.current = packSkin;
  phaseRef.current = phase;
  browseRef.current = browseIndex;
  focusedRef.current = focusedIndex;
  revealedRef.current = revealed;
  revealingIndexRef.current = revealingIndex;
  revealTokenRef.current = revealToken;
  onOpenRequestRef.current = onOpenRequest;
  onEmergeCompleteRef.current = onEmergeComplete;
  onSelectCardRef.current = onSelectCard;
  onRequestRevealRef.current = onRequestReveal;
  onBrowseAdvanceRef.current = onBrowseAdvance;
  onRevealedRef.current = onRevealed;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    const count = cards.length;
    // The rare cards start face-down and each gets its own glow and reveal.
    const mysteryList = mysteryIndices(cards, boosterConfig.reveal.maxTier);
    const rarityOf = (i: number) => tierRarity(cards[i].tier, cards[i].maxTier);
    const T = OPEN_TIMELINE;
    const peek = boosterConfig.opening.stackPeek;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      60,
    );
    const CAMERA_BASE = new THREE.Vector3(CAMERA_POS.x, CAMERA_POS.y, CAMERA_POS.z);
    camera.position.copy(CAMERA_BASE);
    scene.add(camera); // the reveal's full-screen flash is a child of the camera

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

    // Soft studio reflections so the metallic foil pack reads as foil instead of black (cards are unlit and unaffected).
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    scene.environmentIntensity = 0.55;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; // softened: lower exposure, and the unlit card faces opt out of tone mapping (toneMapped: false)
    renderer.toneMappingExposure = 0.9;
    container.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    keyLight.position.set(3, 4.5, 5);
    scene.add(keyLight);

    const neonRim = new THREE.PointLight(0xd6f25d, 2.4, 14);
    neonRim.position.set(-2.6, 1.8, 2.5);
    scene.add(neonRim);

    const coolFill = new THREE.PointLight(0x26cad9, 1.5, 14);
    coolFill.position.set(2.8, -1.6, 2.2);
    scene.add(coolFill);

    // ---- cards -------------------------------------------------------------------------------------------------
    const cardHandles: BoosterCardMeshHandle[] = cards.map((c) => buildBoosterCardMesh(c));
    const poses: Pose[] = cards.map(() => zeroPose());
    cardHandles.forEach((h, idx) => {
      h.group.visible = false;
      h.group.userData.cardIndex = idx;
      scene.add(h.group);
    });

    // ---- effects -----------------------------------------------------------------------------------------------
    const glowCfg = boosterConfig.finalGlow;
    const auras = new Map<number, CardAura>();
    const fxs = new Map<number, RevealFx>();
    mysteryList.forEach((i) => {
      if (glowCfg.enabled) {
        const aura = createCardAura(rarityOf(i), glowCfg.embers);
        scene.add(aura.object);
        auras.set(i, aura);
      }
      if (boosterConfig.reveal.enabled) fxs.set(i, createRevealFx(scene, camera, rarityOf(i)));
    });

    const tearSparks = createParticleSystem(160);
    scene.add(tearSparks.points);

    // A thin shock ring that expands from the tear.
    const burstGeo = new THREE.RingGeometry(0.93, 1, 72);
    const burstMat = new THREE.MeshBasicMaterial({
      color: 0xd6f25d,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const burstRing = new THREE.Mesh(burstGeo, burstMat);
    burstRing.visible = false;
    scene.add(burstRing);

    const applyViewport = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      const px = h * renderer.getPixelRatio();
      fxs.forEach((f) => f.setViewport(px, camera.fov, camera.aspect));
      auras.forEach((a) => a.setViewport(px, camera.fov));
      tearSparks.setViewport(px, camera.fov);
    };
    applyViewport();

    // ---- pack --------------------------------------------------------------------------------------------------
    let packHandle: BoosterPackHandle | null = null;
    let geo: EmergeGeometry = emergeGeometry(1.2, { centerZ: 0, thickness: 0.08, width: 1.8, height: 2.9 }, count);
    const topBase = new THREE.Vector3();
    acquirePackSkin(packSkinRef.current, "stage")
      .then((skin) => {
        if (disposed) {
          skin.release();
          return null;
        }
        return createBoosterPackInstance(skin);
      })
      .then((handle) => {
      if (!handle) return;
      if (disposed) {
        handle.dispose();
        return;
      }
      packHandle = handle;
      geo = emergeGeometry(handle.tearY, handle.interior, count);
      topBase.copy(handle.topCrimpsGroup.position);
      scene.add(handle.root);
      onPackModelStatus?.(handle.isCustomModel);
    });

    // ---- input -------------------------------------------------------------------------------------------------
    const pointerNDC = new THREE.Vector2(0, 0);
    const raycaster = new THREE.Raycaster();
    let pointerDownPos = { x: 0, y: 0 };
    let isDragging = false;
    let dragPrev = { x: 0, y: 0 };
    let inspectRotY = 0;
    let inspectRotX = 0;
    let lastFocused: number | null = null;

    // ---- animation state ---------------------------------------------------------------------------------------
    let openT = 0; // seconds since the rip started (only runs once the pack model is ready)
    let tornOff = false;
    let packGone = false;
    let emergeReported = false;
    let clipsStarted = false;
    const shown = new Set<number>(revealedRef.current); // special cards that are face-up
    const isFaceDown = (i: number) => mysteryList.includes(i) && !shown.has(i);
    let revealingIdx: number | null = null;
    let hoverIdx: number | null = null; // face-down card under the mouse in the line-up
    let wasHoverIdx: number | null = null;
    const ripList = ripCues();
    let ripCueIdx = 0;
    let lastRevealToken = revealTokenRef.current;
    let revealT = 0; // seconds since the reveal started
    let revealTilt = 0; // the pointer tilt the card had when the reveal started, eased out so nothing snaps
    let lastPhase: PackPhase = phaseRef.current;
    // Created in the middle of a flow (e.g. the cards were rebuilt): start from the final poses, with the pack gone.
    let snapNext = phaseRef.current === "browsing" || phaseRef.current === "revealed";
    if (snapNext) {
      packGone = true;
      tornOff = true;
      emergeReported = true;
      ripCueIdx = ripList.length;
    }
    let tiltX = 0;
    let tiltY = 0;
    let pendingFlip: number | null = null;

    const updateHover = () => {
      hoverIdx = null;
      if (phaseRef.current !== "revealed" || revealingIdx !== null || count === 0) return;
      const down = mysteryList.filter((i) => !shown.has(i));
      if (down.length === 0) return;
      raycaster.setFromCamera(pointerNDC, camera);
      const hit = raycaster.intersectObjects(down.map((i) => cardHandles[i].group), true)[0];
      if (!hit) return;
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj.userData.cardIndex === undefined) obj = obj.parent;
      if (obj && typeof obj.userData.cardIndex === "number") hoverIdx = obj.userData.cardIndex;
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (isDragging && focusedRef.current !== null) {
        const dx = e.clientX - dragPrev.x;
        const dy = e.clientY - dragPrev.y;
        dragPrev = { x: e.clientX, y: e.clientY };
        inspectRotY += dx * 0.014;
        inspectRotX = Math.max(-0.55, Math.min(0.55, inspectRotX + dy * 0.01));
      }
      updateHover();
    };

    const onPointerLeave = () => {
      hoverIdx = null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      dragPrev = { x: e.clientX, y: e.clientY };
      const focused = focusedRef.current;
      // A face-down card can't be spun; it is revealed instead.
      if (focused !== null && revealingIdx === null && !isFaceDown(focused)) {
        isDragging = true;
        renderer.domElement.setPointerCapture(e.pointerId);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (isDragging && renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
      isDragging = false;

      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNDC, camera);

      const currentPhase = phaseRef.current;

      if (currentPhase === "sealed" && packHandle) {
        const hits = raycaster.intersectObject(packHandle.root, true);
        if (hits.length > 0) {
          onOpenRequestRef.current();
        }
        return;
      }

      if (currentPhase === "browsing") {
        // The glowing, face-down card can be clicked as well as stepped past with the arrow.
        const front = browseRef.current;
        if (revealingIdx !== null || count <= 0) return;
        if (isFaceDown(front)) {
          if (raycaster.intersectObject(cardHandles[front].group, true).length > 0) {
            onRequestRevealRef.current(front);
          }
          return;
        }
        // Any card still in the stack: go to the next one, or to the full line-up after the last.
        const stack = cardHandles.slice(front).map((h) => h.group);
        if (raycaster.intersectObjects(stack, true).length > 0) onBrowseAdvanceRef.current();
        return;
      }

      if (currentPhase === "revealed") {
        if (revealingIdx !== null) return;
        const cardGroups = cardHandles.map((h) => h.group);
        const hits = raycaster.intersectObjects(cardGroups, true);
        if (hits.length > 0) {
          let obj: THREE.Object3D | null = hits[0].object;
          while (obj && obj.userData.cardIndex === undefined) {
            obj = obj.parent;
          }
          if (obj && typeof obj.userData.cardIndex === "number") {
            const clickedIdx = obj.userData.cardIndex;
            onSelectCardRef.current(focusedRef.current === clickedIdx ? null : clickedIdx);
            return;
          }
        }
        if (focusedRef.current !== null) {
          onSelectCardRef.current(null);
        }
      }
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerleave", onPointerLeave);
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointerup", onPointerUp);
    window.addEventListener("resize", applyViewport);

    // ---- helpers -----------------------------------------------------------------------------------------------
    const approach = (pose: Pose, target: Pose, kPos: number, kRot: number) => {
      pose.x += (target.x - pose.x) * kPos;
      pose.y += (target.y - pose.y) * kPos;
      pose.z += (target.z - pose.z) * kPos;
      pose.s += (target.s - pose.s) * kPos;
      pose.rx += (target.rx - pose.rx) * kRot;
      pose.ry += (target.ry - pose.ry) * kRot;
      pose.rz += (target.rz - pose.rz) * kRot;
    };

    const spawnTearBurst = (tearY: number) => {
      burstRing.position.set(0, tearY, 0.4);
      burstRing.visible = true;
      for (let n = 0; n < 54; n += 1) {
        const white = Math.random() < 0.3;
        tearSparks.spawn({
          x: (Math.random() - 0.5) * 1.7,
          y: tearY + (Math.random() - 0.3) * 0.12,
          z: 0.25 + Math.random() * 0.25,
          vx: (Math.random() - 0.5) * 2.6,
          vy: 1.0 + Math.random() * 2.8,
          vz: Math.random() * 1.4,
          life: 0.5 + Math.random() * 0.7,
          size: 0.04 + Math.random() * 0.08,
          r: white ? 1 : 0.84,
          g: white ? 1 : 0.95,
          b: white ? 0.9 : 0.36,
          drag: 0.9,
          gravity: -2.2,
        });
      }
    };

    // ---- main loop ---------------------------------------------------------------------------------------------
    let rafId = 0;
    let lastTime = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const deltaMs = Math.min(100, now - lastTime);
      const dt = deltaMs / 1000;
      lastTime = now;

      const phase = phaseRef.current;
      const focused = focusedRef.current;
      const cursor = browseRef.current;
      const kPos = 1 - Math.exp(-9 * dt);
      const kRot = 1 - Math.exp(-10.5 * dt);

      cardHandles.forEach((h) => h.update(deltaMs));
      packHandle?.update(deltaMs);

      if (focused !== lastFocused) {
        lastFocused = focused;
        inspectRotY = 0;
        inspectRotX = 0;
      }

      // A face-down card's reveal was requested (arrow past it, click, or Space).
      if (revealTokenRef.current !== lastRevealToken) {
        lastRevealToken = revealTokenRef.current;
        const idx = revealingIndexRef.current;
        if (idx !== null && isFaceDown(idx) && revealingIdx === null) {
          const fx = fxs.get(idx);
          if (fx) {
            revealingIdx = idx;
            revealT = 0;
            revealTilt = poses[idx].ry - Math.PI;
            const plan = makeRevealPlan(rarityOf(idx), boosterConfig.reveal);
            fx.start(plan);
            stopLoop(0.15);
            playRevealSounds(plan);
          } else {
            // Reveal effects are switched off: just turn the card over.
            shown.add(idx);
            pendingFlip = window.setTimeout(() => {
              pendingFlip = null;
              if (!disposed) onRevealedRef.current(idx);
            }, 450);
          }
        }
      }

      // Sounds of the scripted opening; a skip silences the cues that are left.
      if (phase === "ripping" && packHandle) {
        while (ripCueIdx < ripList.length && openT >= ripList[ripCueIdx].at) {
          playCue({ ...ripList[ripCueIdx], at: 0 });
          ripCueIdx += 1;
        }
      } else if (phase !== "sealed") {
        ripCueIdx = ripList.length;
      }

      // Skipping (or an earlier hand-over) leaves the scripted opening behind: the pack just drops away.
      if (phase !== "sealed" && phase !== "ripping" && openT < T.drop) openT = T.drop;
      if (phase !== "sealed" && packHandle) openT += dt; // after a skip this lets the torn pack finish dropping out of view

      // ---- the pack ----
      if (packHandle) {
        const p = packHandle;
        if (packGone) {
          p.root.visible = false;
        } else if (phase === "sealed") {
          const t = now * 0.002;
          p.root.visible = true;
          p.root.position.y = Math.sin(t) * 0.08;
          const targetRotY = pointerNDC.x * 0.35 + Math.sin(t * 0.7) * 0.08;
          const targetRotX = -pointerNDC.y * 0.22;
          p.root.rotation.y += (targetRotY - p.root.rotation.y) * 0.1;
          p.root.rotation.x += (targetRotX - p.root.rotation.x) * 0.1;
          p.setTearGlow(0);
        } else {
          p.root.visible = true;
          if (p.hasClips && !clipsStarted) {
            clipsStarted = true;
            p.playClips();
          }
          const t = openT;
          const pre = clamp01(t / T.tear);
          const ease = 1 - Math.exp(-14 * dt);
          p.root.rotation.y += (0 - p.root.rotation.y) * ease;
          p.root.rotation.x += (0 - p.root.rotation.x) * ease;

          // Tension builds, then the top rips off and the pack recoils.
          const shake = t < T.tear ? 0.01 + 0.05 * pre * pre : Math.max(0, 1 - (t - T.tear) * 4) * 0.045;
          const recoil = t >= T.tear ? Math.max(0, 1 - (t - T.tear) * 5) * 0.07 : 0;
          p.root.position.x = Math.sin(t * 61) * shake;
          p.root.position.y += (-recoil - p.root.position.y) * (1 - Math.exp(-20 * dt));
          p.root.rotation.z = Math.sin(t * 47) * shake * 0.25;
          p.setTearGlow(t < T.tear ? pre * 1.6 : Math.max(0, 1.6 * (1 - (t - T.tear) * 2.5)));

          if (!tornOff && t >= T.tear) {
            tornOff = true;
            p.tearOff();
            spawnTearBurst(p.tearY);
          }

          if (tornOff) {
            const u = t - T.tear;
            const top = p.topCrimpsGroup;
            top.position.set(topBase.x + 1.4 * u, topBase.y + 3.2 * u + 1.1 * u * u, topBase.z + 1.2 * u);
            top.rotation.set(0.5 * u, 0.4 * u, 3.0 * u);
            top.visible = u < 1.1;
            const ringT = clamp01(u / 0.6);
            burstRing.scale.setScalar(0.2 + easeOutCubic(ringT) * 1.6);
            burstMat.opacity = Math.pow(1 - ringT, 1.5) * 0.9;
            if (ringT >= 1) burstRing.visible = false;
          }

          if (t >= T.drop) {
            const u = t - T.drop;
            p.bodyGroup.position.set(0, -(1.5 * u + 6 * u * u), -0.2 * u);
            p.bodyGroup.rotation.set(0.9 * u, 0, 0.5 * u);
            if (p.bodyGroup.position.y < -4.6) {
              packGone = true;
              p.root.visible = false;
              p.topCrimpsGroup.visible = false;
            }
          }
        }
      }
      tearSparks.update(dt);

      // ---- the cards ----
      const finalFaceDown = isFaceDown;

      if (phase === "sealed") {
        cardHandles.forEach((h, i) => {
          h.group.visible = false;
          poses[i] = { ...emergePose(i, count, 0, geo, peek), ry: finalFaceDown(i) ? Math.PI : 0 };
        });
      } else if (phase === "ripping") {
        const ready = packHandle !== null;
        cardHandles.forEach((h, i) => {
          h.group.visible = ready && openT >= T.tear;
          poses[i] = { ...emergePose(i, count, openT, geo, peek), ry: finalFaceDown(i) ? Math.PI : 0 };
        });
        if (ready && !emergeReported && openT >= openingDuration(count)) {
          emergeReported = true;
          onEmergeCompleteRef.current();
        }
      } else {
        // Browsing or lined up: every card eases towards its target.
        if (phase !== lastPhase && phase === "revealed") {
          // Cards that were waiting off-screen on the left re-appear behind the front card, then fan out.
          poses.forEach((pose) => {
            if (pose.x < -3) Object.assign(pose, { x: 0, y: BROWSE_POSE.y, z: BROWSE_POSE.z - 0.35, s: 0.9, rx: 0, ry: 0, rz: 0 });
          });
        }
        const targetTiltY = pointerNDC.x * 0.22;
        const targetTiltX = -pointerNDC.y * 0.16;
        tiltY += (targetTiltY - tiltY) * kRot;
        tiltX += (targetTiltX - tiltX) * kRot;

        cardHandles.forEach((h, i) => {
          h.group.visible = true;
          let target: Pose;
          if (phase === "browsing") {
            const rel = i - cursor;
            target = stackPose(rel, peek);
            if (rel === 0) {
              target.rx += tiltX;
              target.ry += tiltY;
              // A tilted card swings its corners backwards; lift it by that much so they stay in front of the stack.
              target.z += BROWSE_CARD_HALF_W * Math.abs(Math.sin(tiltY)) + BROWSE_CARD_HALF_H * Math.abs(Math.sin(tiltX)) + 0.03;
            }
          } else if (focused === i) {
            target = focusPose();
            if (!finalFaceDown(i)) {
              target.rx = inspectRotX;
              target.ry = inspectRotY;
            }
          } else {
            target = lineupPose(i, count, focused !== null);
            if (focused === null) target.y += Math.sin(now * 0.0022 + i) * 0.03;
          }
          if (finalFaceDown(i)) target.ry += Math.PI;
          if (snapNext) Object.assign(poses[i], target);
          else approach(poses[i], target, kPos, kRot);
        });
        snapNext = false;
      }
      lastPhase = phase;

      // ---- the final card's reveal ----
      let frame: RevealFrame | null = null;
      let frameIdx = -1;
      fxs.forEach((fx, i) => {
        const fp = poses[i];
        const f = fx.update(dt, { x: fp.x, y: fp.y, z: fp.z });
        if (f) {
          frame = f;
          frameIdx = i;
          revealT += dt;
          // the flip is scripted, not eased
          fp.ry = f.pose.rotY + revealTilt * Math.max(0, 1 - revealT / 0.3);
          if (f.done) {
            revealingIdx = null;
            shown.add(i);
            onRevealedRef.current(i);
          }
        }
      });
      const activeFrame = frame as RevealFrame | null;

      // ---- write the poses to the meshes ----
      const placed = new Map<number, { x: number; y: number; z: number; s: number; ry: number; rz: number }>();
      cardHandles.forEach((h, i) => {
        const P = poses[i];
        let x = P.x;
        let y = P.y;
        let z = P.z;
        let s = P.s;
        let rz = P.rz;
        if (i === frameIdx && activeFrame && !activeFrame.done) {
          x += activeFrame.pose.dx;
          y += activeFrame.pose.dy;
          z += activeFrame.pose.dz;
          rz += activeFrame.pose.dr;
          s *= activeFrame.pose.scale;
        }
        h.group.position.set(x, y, z);
        h.group.scale.setScalar(Math.max(0.0001, s));
        h.group.rotation.set(P.rx, P.ry, rz);
        if (mysteryList.includes(i)) placed.set(i, { x, y, z, s, ry: P.ry, rz });
      });

      // ---- glow around the face-down cards ----
      let glowingRarity = -1;
      let hoverGlowIdx: number | null = null;
      auras.forEach((aura, i) => {
        let target = 0;
        if (activeFrame && frameIdx === i) {
          target = activeFrame.auraTarget;
        } else if (isFaceDown(i) && revealingIdx === null) {
          if (phase === "browsing") target = cursor === i ? 1 : 0;
          else if (phase === "revealed") target = hoverIdx === i ? 1 : glowCfg.idleGlow;
        }
        if (target > 0.05 && isFaceDown(i) && revealingIdx === null) {
          glowingRarity = Math.max(glowingRarity, rarityOf(i));
          if (hoverIdx === i) hoverGlowIdx = i;
        }
        const pl = placed.get(i);
        aura.setTarget(target);
        aura.setBoost(activeFrame && frameIdx === i ? activeFrame.auraBoost : 1);
        if (pl) aura.update(dt, now, pl);
      });
      if (glowingRarity >= 0 && !isLooping()) startLoop("final_glow", 0.3 + 0.4 * glowingRarity);
      else if (glowingRarity < 0 && isLooping()) stopLoop(0.3);
      if (hoverGlowIdx !== null && hoverGlowIdx !== wasHoverIdx) play("hover_shimmer", { gain: 0.5 + 0.4 * rarityOf(hoverGlowIdx) });
      wasHoverIdx = hoverGlowIdx;

      // ---- camera ----
      const shakeX = activeFrame && !activeFrame.done ? activeFrame.camShakeX : 0;
      const shakeY = activeFrame && !activeFrame.done ? activeFrame.camShakeY : 0;
      camera.position.set(CAMERA_BASE.x + shakeX, CAMERA_BASE.y + shakeY, CAMERA_BASE.z);

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (pendingFlip !== null) window.clearTimeout(pendingFlip);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerleave", onPointerLeave);
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", applyViewport);
      packHandle?.dispose();
      cardHandles.forEach((h) => h.dispose());
      stopLoop(0.1);
      auras.forEach((a) => a.dispose());
      fxs.forEach((f) => f.dispose());
      tearSparks.dispose();
      burstGeo.dispose();
      burstMat.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    };
  }, [packId, cards]);

  return <div ref={mountRef} className="booster-stage-canvas" />;
}
