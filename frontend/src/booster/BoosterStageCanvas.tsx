import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { BoosterCardData } from "./boosterConfig";
import { buildBoosterCardMesh, type BoosterCardMeshHandle } from "./boosterCardMesh";
import { createBoosterPackInstance, type BoosterPackHandle } from "./boosterPackModel";

export type PackPhase = "sealed" | "ripping" | "revealed";

type Props = {
  packId: number;
  cards: BoosterCardData[];
  phase: PackPhase;
  focusedIndex: number | null;
  onRipComplete: () => void;
  onSelectCard: (index: number | null) => void;
  onPackModelStatus?: (isCustom: boolean) => void;
};

export function BoosterStageCanvas({
  packId,
  cards,
  phase,
  focusedIndex,
  onRipComplete,
  onSelectCard,
  onPackModelStatus,
}: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<PackPhase>(phase);
  const focusedRef = useRef<number | null>(focusedIndex);
  const onRipCompleteRef = useRef(onRipComplete);
  const onSelectCardRef = useRef(onSelectCard);

  phaseRef.current = phase;
  focusedRef.current = focusedIndex;
  onRipCompleteRef.current = onRipComplete;
  onSelectCardRef.current = onSelectCard;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      60,
    );
    camera.position.set(0, 0.15, 6.4);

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

    const cardHandles: BoosterCardMeshHandle[] = cards.map((c) => buildBoosterCardMesh(c));
    cardHandles.forEach((h, idx) => {
      h.group.visible = false;
      h.group.scale.setScalar(0.1);
      h.group.userData.cardIndex = idx;
      scene.add(h.group);
    });

    const burstGeo = new THREE.RingGeometry(0.15, 0.35, 36);
    const burstMat = new THREE.MeshBasicMaterial({
      color: 0xd6f25d,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const burstRing = new THREE.Mesh(burstGeo, burstMat);
    scene.add(burstRing);

    let packHandle: BoosterPackHandle | null = null;
    createBoosterPackInstance().then((handle) => {
      if (disposed) {
        handle.dispose();
        return;
      }
      packHandle = handle;
      scene.add(handle.root);
      onPackModelStatus?.(handle.isCustomModel);
    });

    const pointerNDC = new THREE.Vector2(0, 0);
    const raycaster = new THREE.Raycaster();
    let pointerDownPos = { x: 0, y: 0 };
    let isDragging = false;
    let dragPrev = { x: 0, y: 0 };
    let inspectRotY = 0;
    let inspectRotX = 0;
    let lastFocused: number | null = null;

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
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      dragPrev = { x: e.clientX, y: e.clientY };
      if (focusedRef.current !== null) {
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

      if (phaseRef.current === "sealed" && packHandle) {
        const hits = raycaster.intersectObject(packHandle.root, true);
        if (hits.length > 0) {
          onRipCompleteRef.current();
        }
        return;
      }

      if (phaseRef.current === "revealed") {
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

    const onResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointerup", onPointerUp);
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let lastTime = performance.now();
    let ripElapsed = 0;
    let clipStarted = false;
    let revealProgress = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const deltaMs = Math.min(100, now - lastTime);
      const dt = deltaMs / 1000;
      lastTime = now;

      cardHandles.forEach((h) => h.update(deltaMs));
      packHandle?.update(deltaMs);

      if (focusedRef.current !== lastFocused) {
        lastFocused = focusedRef.current;
        inspectRotY = 0;
        inspectRotX = 0;
      }

      const currentPhase = phaseRef.current;

      if (packHandle) {
        if (packHandle.mixer) {
          packHandle.mixer.update(dt);
        }

        if (currentPhase === "sealed") {
          const t = now * 0.002;
          packHandle.root.visible = true;
          packHandle.root.position.y = Math.sin(t) * 0.08;
          const targetRotY = pointerNDC.x * 0.35 + Math.sin(t * 0.7) * 0.08;
          const targetRotX = -pointerNDC.y * 0.22;
          packHandle.root.rotation.y += (targetRotY - packHandle.root.rotation.y) * 0.1;
          packHandle.root.rotation.x += (targetRotX - packHandle.root.rotation.x) * 0.1;
        } else if (currentPhase === "ripping") {
          ripElapsed += dt;
          if (packHandle.hasClips && !clipStarted) {
            clipStarted = true;
            packHandle.playClips();
          }

          const shake = Math.max(0, 1 - ripElapsed * 1.4) * 0.14;
          packHandle.root.position.x = Math.sin(ripElapsed * 55) * shake;
          packHandle.topCrimpsGroup.position.y += dt * 3.8;
          packHandle.topCrimpsGroup.rotation.z += dt * 4.5;
          packHandle.topCrimpsGroup.position.x += dt * 1.6;

          if (ripElapsed > 0.35) {
            packHandle.bodyGroup.position.y -= dt * 5.2;
            packHandle.bodyGroup.rotation.x += dt * 1.8;
          }

          const ringT = Math.min(1, ripElapsed / 0.65);
          burstRing.scale.setScalar(1 + ringT * 14);
          burstMat.opacity = (1 - ringT) * 0.85;

          if (ripElapsed >= 0.75) {
            packHandle.root.visible = false;
            burstMat.opacity = 0;
          }
        } else {
          packHandle.root.visible = false;
        }
      }

      if (currentPhase === "revealed" || (currentPhase === "ripping" && ripElapsed > 0.35)) {
        revealProgress = Math.min(1, revealProgress + dt * 2.6);
        const eased = 1 - Math.pow(1 - revealProgress, 3);
        const count = cardHandles.length;
        const spreadX = Math.min(1.55, 6.2 / Math.max(1, count));

        cardHandles.forEach((h, idx) => {
          h.group.visible = true;
          const isFocused = focusedRef.current === idx;
          const offsetFromCenter = idx - (count - 1) / 2;

          let targetX = offsetFromCenter * spreadX * eased;
          let targetY = -Math.abs(offsetFromCenter) * 0.06 * eased + Math.sin(now * 0.0022 + idx) * 0.03;
          let targetZ = idx * 0.04;
          let targetScale = 0.88 * eased + 0.12;
          let targetRotZ = -offsetFromCenter * 0.055 * eased;
          let targetRotY = 0;
          let targetRotX = 0;

          if (isFocused) {
            // Centered and a little lower/closer-in than before, so the whole card (incl. the stats box) is on screen;
            // the status bar sits at the top of the stage while inspecting.
            targetX = 0;
            targetY = 0.22; // lifted so the status pill / Next pack row at the bottom never covers the card
            targetZ = 2.2;
            targetScale = 1.0;
            targetRotZ = 0;
            targetRotY = inspectRotY;
            targetRotX = inspectRotX;
          } else if (focusedRef.current !== null) {
            targetZ = -0.6 + idx * 0.03;
            targetScale = 0.78;
          }

          h.group.position.x += (targetX - h.group.position.x) * 0.14;
          h.group.position.y += (targetY - h.group.position.y) * 0.14;
          h.group.position.z += (targetZ - h.group.position.z) * 0.14;

          const nextScale = h.group.scale.x + (targetScale - h.group.scale.x) * 0.14;
          h.group.scale.setScalar(nextScale);

          h.group.rotation.z += (targetRotZ - h.group.rotation.z) * 0.14;
          h.group.rotation.y += (targetRotY - h.group.rotation.y) * 0.16;
          h.group.rotation.x += (targetRotX - h.group.rotation.x) * 0.16;
        });
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", onResize);
      packHandle?.dispose();
      cardHandles.forEach((h) => h.dispose());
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
