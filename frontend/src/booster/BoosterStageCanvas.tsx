import { isLooping, play, playCue, playRevealSounds, startLoop, stopLoop } from "./boosterAudio";
import { ripCues } from "./boosterSoundPlan";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { boosterConfig, type BoosterCardData } from "./boosterConfig";
import { createCardAura } from "./boosterAura";
import { buildBoosterCardMesh, type BoosterCardMeshHandle } from "./boosterCardMesh";
import type { FlowPhase } from "./boosterFlow";
import { createBoosterPackInstance, type BoosterPackHandle } from "./boosterPackModel";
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
import { createRevealFx, type RevealFrame } from "./boosterRevealFx";
import { makeRevealPlan } from "./boosterRevealPlan";
import { tierRarity } from "./boosterTierFx";

export type PackPhase = FlowPhase;

type Props = {
  packId: number;
  cards: BoosterCardData[];
  phase: PackPhase;
  /** Index of the front card of the stack while browsing */
  browseIndex: number;
  focusedIndex: number | null;
  /** The last (highest tier) card is face-up */
  finalRevealed: boolean;
  /** Changes whenever the final card's reveal animation should start */
  revealToken: number;
  /** The sealed pack was clicked */
  onOpenRequest: () => void;
  /** The cards finished rising out of the pack and sit in the browse stack */
  onEmergeComplete: () => void;
  onSelectCard: (index: number | null) => void;
  /** The face-down final card was clicked while browsing */
  onRequestReveal: () => void;
  /** The final card's reveal animation finished */
  onFinalRevealed: () => void;
  onPackModelStatus?: (isCustom: boolean) => void;
};

const zeroPose = (): Pose => ({ x: 0, y: 0, z: 0, s: 1, rx: 0, ry: 0, rz: 0 });

export function BoosterStageCanvas({
  packId,
  cards,
  phase,
  browseIndex,
  focusedIndex,
  finalRevealed,
  revealToken,
  onOpenRequest,
  onEmergeComplete,
  onSelectCard,
  onRequestReveal,
  onFinalRevealed,
  onPackModelStatus,
}: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef(phase);
  const browseRef = useRef(browseIndex);
  const focusedRef = useRef(focusedIndex);
  const finalRevealedRef = useRef(finalRevealed);
  const revealTokenRef = useRef(revealToken);
  const onOpenRequestRef = useRef(onOpenRequest);
  const onEmergeCompleteRef = useRef(onEmergeComplete);
  const onSelectCardRef = useRef(onSelectCard);
  const onRequestRevealRef = useRef(onRequestReveal);
  const onFinalRevealedRef = useRef(onFinalRevealed);

  phaseRef.current = phase;
  browseRef.current = browseIndex;
  focusedRef.current = focusedIndex;
  finalRevealedRef.current = finalRevealed;
  revealTokenRef.current = revealToken;
  onOpenRequestRef.current = onOpenRequest;
  onEmergeCompleteRef.current = onEmergeComplete;
  onSelectCardRef.current = onSelectCard;
  onRequestRevealRef.current = onRequestReveal;
  onFinalRevealedRef.current = onFinalRevealed;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    const count = cards.length;
    const last = count - 1;
    const finalCard = cards[last];
    const rarity = finalCard ? tierRarity(finalCard.tier, finalCard.maxTier) : 0;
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
    const aura = count > 0 && glowCfg.enabled ? createCardAura(rarity, glowCfg.embers) : null;
    if (aura) scene.add(aura.object);
    const fx = count > 0 && boosterConfig.reveal.enabled ? createRevealFx(scene, camera, rarity) : null;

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
      fx?.setViewport(px, camera.fov, camera.aspect);
      aura?.setViewport(px, camera.fov);
      tearSparks.setViewport(px, camera.fov);
    };
    applyViewport();

    // ---- pack --------------------------------------------------------------------------------------------------
    let packHandle: BoosterPackHandle | null = null;
    let geo: EmergeGeometry = emergeGeometry(1.2, { centerZ: 0, thickness: 0.08, width: 1.8, height: 2.9 }, count);
    const topBase = new THREE.Vector3();
    createBoosterPackInstance().then((handle) => {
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
    let finalShown = finalRevealedRef.current; // the last card is face-up
    let revealing = false;
    let hoverFinal = false;
    let wasHoverFinal = false;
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
      if (phaseRef.current !== "revealed" || finalShown || revealing || count === 0) {
        hoverFinal = false;
        return;
      }
      raycaster.setFromCamera(pointerNDC, camera);
      hoverFinal = raycaster.intersectObject(cardHandles[last].group, true).length > 0;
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
      hoverFinal = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      dragPrev = { x: e.clientX, y: e.clientY };
      const focused = focusedRef.current;
      // The face-down card can't be spun; it is revealed instead.
      if (focused !== null && !revealing && (focused !== last || finalShown)) {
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
        // The glowing, face-down final card can be clicked as well as stepped past with the arrow.
        if (browseRef.current === last && !finalShown && !revealing && count > 0) {
          if (raycaster.intersectObject(cardHandles[last].group, true).length > 0) {
            onRequestRevealRef.current();
          }
        }
        return;
      }

      if (currentPhase === "revealed") {
        if (revealing) return;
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

      // The final card's reveal was requested (arrow past it, click, or Space).
      if (revealTokenRef.current !== lastRevealToken) {
        lastRevealToken = revealTokenRef.current;
        if (finalCard && !finalShown && !revealing) {
          if (fx) {
            revealing = true;
            revealT = 0;
            revealTilt = poses[last].ry - Math.PI;
            const plan = makeRevealPlan(rarity, boosterConfig.reveal);
            fx.start(plan);
            stopLoop(0.15);
            playRevealSounds(plan);
          } else {
            // Reveal effects are switched off: just turn the card over.
            finalShown = true;
            pendingFlip = window.setTimeout(() => {
              pendingFlip = null;
              if (!disposed) onFinalRevealedRef.current();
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
      const finalFaceDown = (idx: number) => idx === last && !finalShown;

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
      if (fx && count > 0) {
        const fp = poses[last];
        frame = fx.update(dt, { x: fp.x, y: fp.y, z: fp.z });
        if (frame) {
          revealT += dt;
          // the flip is scripted, not eased
          fp.ry = frame.pose.rotY + revealTilt * Math.max(0, 1 - revealT / 0.3);
          if (frame.done) {
            revealing = false;
            finalShown = true;
            onFinalRevealedRef.current();
          }
        }
      }

      // ---- write the poses to the meshes ----
      let finalX = 0;
      let finalY = 0;
      let finalZ = 0;
      let finalS = 1;
      let finalRy = 0;
      let finalRz = 0;
      cardHandles.forEach((h, i) => {
        const P = poses[i];
        let x = P.x;
        let y = P.y;
        let z = P.z;
        let s = P.s;
        let rz = P.rz;
        if (i === last && frame && !frame.done) {
          x += frame.pose.dx;
          y += frame.pose.dy;
          z += frame.pose.dz;
          rz += frame.pose.dr;
          s *= frame.pose.scale;
        }
        h.group.position.set(x, y, z);
        h.group.scale.setScalar(Math.max(0.0001, s));
        h.group.rotation.set(P.rx, P.ry, rz);
        if (i === last) {
          finalX = x;
          finalY = y;
          finalZ = z;
          finalS = s;
          finalRy = P.ry;
          finalRz = rz;
        }
      });

      // ---- glow around the face-down final card ----
      if (aura && count > 0) {
        let target = 0;
        if (frame) {
          target = frame.auraTarget;
        } else if (!finalShown) {
          if (phase === "browsing") target = cursor === last ? 1 : 0;
          else if (phase === "revealed") target = hoverFinal ? 1 : glowCfg.idleGlow;
        }
        const glowing = target > 0.05 && !finalShown && !revealing;
        if (glowing && !isLooping()) startLoop("final_glow", 0.3 + 0.4 * rarity);
        else if (!glowing && isLooping()) stopLoop(0.3);
        const hoverNow = hoverFinal && glowing;
        if (hoverNow && !wasHoverFinal) play("hover_shimmer", { gain: 0.5 + 0.4 * rarity });
        wasHoverFinal = hoverNow;
        aura.setTarget(target);
        aura.setBoost(frame ? frame.auraBoost : 1);
        aura.update(dt, now, { x: finalX, y: finalY, z: finalZ, s: finalS, ry: finalRy, rz: finalRz });
      }

      // ---- camera ----
      const shakeX = frame && !frame.done ? frame.camShakeX : 0;
      const shakeY = frame && !frame.done ? frame.camShakeY : 0;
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
      aura?.dispose();
      fx?.dispose();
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
