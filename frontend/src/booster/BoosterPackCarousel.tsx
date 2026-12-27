import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  clamp01,
  easeToward,
  indexAt,
  isNearFront,
  retarget,
  ringLayout,
  ringSlot,
  transitionSlot,
  wrapRel,
  type RingLayout,
} from "./boosterCarousel";
import { acquirePackSkin } from "./boosterPackArt";
import { createBoosterPackInstance, type BoosterPackHandle } from "./boosterPackModel";
import { boosterPacksConfig } from "./boosterPacksConfig";
import type { PackSkinRequest } from "./boosterPacks";
import { CAMERA_POS } from "./boosterPoses";

export type CarouselPack = { id: string; skin: PackSkinRequest };

type Props = {
  packs: CarouselPack[];
  /** The pack in front (the ring turns to it) */
  index: number;
  /** The front pack was picked: the other packs shrink away and the camera settles, then `onSelectDone` is called */
  selecting: boolean;
  /** The ring was turned with the mouse (a click on a pack at the side, the wheel or dragging); arrow keys are the page's job */
  onIndexChange: (index: number) => void;
  /** The pack in front was clicked */
  onSelect: () => void;
  onSelectDone: () => void;
};

type CarouselApi = {
  setPacks: (packs: CarouselPack[]) => void;
  setIndex: (index: number) => void;
  startSelect: () => void;
};

type Slot = {
  id: string;
  index: number;
  key: string;
  skin: PackSkinRequest;
  group: THREE.Group;
  handle: BoosterPackHandle | null;
  loadedKey: string | null;
  loadingKey: string | null;
  failedKey: string | null;
  /** 0-1: a pack grows into place when its textures are ready */
  appearT: number;
  /** Brightness last applied to the pack */
  dim: number;
  phase: number;
  hover: number;
};

const MAX_LOADS_AT_ONCE = 3;
const INTRO_SECONDS = 0.8;
const SELECT_SECONDS = 0.5;
const APPEAR_SECONDS = 0.35;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

export function BoosterPackCarousel({ packs, index, selecting, onIndexChange, onSelect, onSelectDone }: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<CarouselApi | null>(null);
  const callbacks = useRef({ onIndexChange, onSelect, onSelectDone });
  callbacks.current = { onIndexChange, onSelect, onSelectDone };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const cfg = boosterPacksConfig.ring;
    let disposed = false;

    // ---- scene (the same camera and lighting as the stage, so the picked pack hands over seamlessly) ------------
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      80,
    );
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    scene.environmentIntensity = 0.55;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;
    const dom = renderer.domElement;
    container.appendChild(dom);

    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    keyLight.position.set(3, 4.5, 5);
    scene.add(keyLight);
    const neonRim = new THREE.PointLight(0xd6f25d, 2.4, 14);
    neonRim.position.set(-2.6, 1.8, 2.5);
    scene.add(neonRim);
    const coolFill = new THREE.PointLight(0x26cad9, 1.5, 14);
    coolFill.position.set(2.8, -1.6, 2.2);
    scene.add(coolFill);

    // A narrow screen sees less of the sides: the ring is drawn tighter (and from a little further away) so the packs
    // next to the front one stay in view
    let squeeze = 1;
    let layoutChanged: () => void = () => undefined;
    const applyViewport = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      const next = Math.max(0.45, Math.min(1, camera.aspect / 1.5));
      if (Math.abs(next - squeeze) > 0.005) {
        squeeze = next;
        layoutChanged();
      }
    };

    // ---- the ring ----------------------------------------------------------------------------------------------
    const slots = new Map<string, Slot>();
    let order: Slot[] = [];
    let count = 0;
    const makeLayout = () => ringLayout(count, { ...cfg, spacing: cfg.spacing * squeeze, minRadius: cfg.minRadius * squeeze });
    let layout: RingLayout = makeLayout();
    layoutChanged = () => {
      layout = makeLayout();
    };
    applyViewport();
    const resizeObserver = new ResizeObserver(applyViewport);
    resizeObserver.observe(container);
    let pos = 0; // where the ring stands now (a fraction while it turns, not wrapped)
    let targetPos = 0;
    let introT = 0;
    let selectT = 0;
    let isSelecting = false;
    let selectDoneSent = false;
    let loads = 0;
    let placed = false; // the ring has been put on its starting pack
    let dragging = false;

    const frontIndex = () => indexAt(targetPos, count);

    const disposeHandle = (slot: Slot) => {
      if (!slot.handle) return;
      slot.group.remove(slot.handle.root);
      slot.handle.dispose();
      slot.handle = null;
      slot.loadedKey = null;
    };

    const startLoad = (slot: Slot) => {
      const key = slot.key;
      slot.loadingKey = key;
      loads += 1;
      acquirePackSkin(slot.skin, "carousel")
        .then(async (skin) => {
          if (disposed || slots.get(slot.id) !== slot || slot.key !== key) {
            skin.release();
            return null;
          }
          try {
            return await createBoosterPackInstance(skin, { display: true });
          } catch {
            skin.release();
            return null;
          }
        })
        .then((handle) => {
          loads -= 1;
          if (slot.loadingKey === key) slot.loadingKey = null;
          if (!handle) {
            slot.failedKey = key;
            return;
          }
          if (disposed || slots.get(slot.id) !== slot || slot.key !== key) {
            handle.dispose();
            return;
          }
          if (slot.handle) {
            // new artwork for a pack that is already standing there: swap without growing again
            slot.group.remove(slot.handle.root);
            slot.handle.dispose();
          } else {
            slot.appearT = 0;
          }
          slot.handle = handle;
          slot.loadedKey = key;
          slot.dim = -1;
          slot.group.add(handle.root);
        });
    };

    /** Loads the packs the ring needs (nearest to the front first, a few at a time) and frees the ones far round the back. */
    const pump = () => {
      if (loads < MAX_LOADS_AT_ONCE) {
        const wanted = order
          .filter(
            (s) =>
              s.loadedKey !== s.key &&
              s.loadingKey !== s.key &&
              s.failedKey !== s.key &&
              isNearFront(s.index, targetPos, layout, 1),
          )
          .sort((a, b) => Math.abs(wrapRel(a.index - targetPos, count)) - Math.abs(wrapRel(b.index - targetPos, count)));
        for (const s of wanted) {
          if (loads >= MAX_LOADS_AT_ONCE) break;
          startLoad(s);
        }
      }
      if (layout.overflows) {
        for (const s of order) if (s.handle && !isNearFront(s.index, targetPos, layout, 3)) disposeHandle(s);
      }
    };

    const removeSlot = (slot: Slot) => {
      disposeHandle(slot);
      scene.remove(slot.group);
      slots.delete(slot.id);
    };

    const api: CarouselApi = {
      setPacks: (list) => {
        const focusId = order[frontIndex()]?.id ?? null;
        const before = order.map((s) => s.id).join("\n");
        const seen = new Set<string>();
        order = [];
        list.forEach((p, i) => {
          seen.add(p.id);
          const key = JSON.stringify(p.skin);
          let slot = slots.get(p.id);
          if (!slot) {
            const group = new THREE.Group();
            group.visible = false;
            scene.add(group);
            slot = {
              id: p.id,
              index: i,
              key,
              skin: p.skin,
              group,
              handle: null,
              loadedKey: null,
              loadingKey: null,
              failedKey: null,
              appearT: 0,
              dim: -1,
              phase: i * 0.9,
              hover: 0,
            };
            group.userData.packId = p.id;
            slots.set(p.id, slot);
          }
          slot.index = i;
          slot.skin = p.skin;
          slot.key = key;
          order.push(slot);
        });
        [...slots.values()].filter((s) => !seen.has(s.id)).forEach(removeSlot);
        count = order.length;
        layout = makeLayout();
        // The list changed under the ring (cards and their artwork are still arriving): keep the same pack in front
        const kept = focusId ? order.findIndex((s) => s.id === focusId) : -1;
        const to = kept >= 0 ? kept : Math.min(frontIndex(), Math.max(0, count - 1));
        targetPos = retarget(targetPos, to, count);
        // Only a different set or order of packs needs the ring to jump; new artwork must not interrupt a turn
        if (order.map((s) => s.id).join("\n") !== before) pos = targetPos;
      },
      setIndex: (i) => {
        if (count === 0 || dragging) return;
        const wanted = Math.max(0, Math.min(count - 1, i));
        if (!placed) {
          // The first pack to show: start there instead of turning the ring to it
          placed = true;
          targetPos = retarget(targetPos, wanted, count);
          pos = targetPos;
          return;
        }
        if (frontIndex() === wanted) return;
        targetPos = retarget(targetPos, wanted, count);
      },
      startSelect: () => {
        if (isSelecting) return;
        isSelecting = true;
        selectT = 0;
      },
    };
    apiRef.current = api;

    // ---- input -------------------------------------------------------------------------------------------------
    const pointerNDC = new THREE.Vector2(0, 0);
    const raycaster = new THREE.Raycaster();
    let pointerInside = false;
    let hoverIndex: number | null = null;
    let needsHover = false;
    let down: { x: number; y: number; target: number } | null = null;
    let wheelAccum = 0;
    let lastWheelStep = 0;
    let lastWheelEvent = 0;

    const pointerToNdc = (e: PointerEvent | WheelEvent) => {
      const rect = dom.getBoundingClientRect();
      pointerNDC.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    };

    /** The pack under the pointer, as an index into the list */
    const pick = (): number | null => {
      const groups = order.filter((s) => s.handle && s.group.visible).map((s) => s.group);
      if (groups.length === 0) return null;
      camera.updateMatrixWorld();
      raycaster.setFromCamera(pointerNDC, camera);
      const hit = raycaster.intersectObjects(groups, true)[0];
      if (!hit) return null;
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj.userData.packId === undefined) obj = obj.parent;
      const slot = obj ? slots.get(obj.userData.packId as string) : undefined;
      return slot ? slot.index : null;
    };

    const turnTo = (newTarget: number) => {
      if (count === 0) return;
      targetPos = newTarget;
    };

    const onPointerMove = (e: PointerEvent) => {
      pointerToNdc(e);
      pointerInside = true;
      needsHover = true;
      if (!down || isSelecting) return;
      const dx = e.clientX - down.x;
      if (!dragging && Math.abs(dx) > 8) dragging = true;
      if (dragging) {
        const perPack = Math.max(110, dom.clientWidth * 0.2);
        turnTo(down.target - dx / perPack);
      }
    };

    const onPointerLeave = () => {
      pointerInside = false;
      hoverIndex = null;
      dom.style.cursor = "default";
    };

    const onPointerDown = (e: PointerEvent) => {
      if (isSelecting) return;
      pointerToNdc(e);
      down = { x: e.clientX, y: e.clientY, target: targetPos };
      dragging = false;
      dom.setPointerCapture(e.pointerId);
    };

    /** The browser took the pointer away (a touch turned into a scroll, say): settle the ring where it is */
    const onPointerCancel = () => {
      onPointerLeave();
      const wasDragging = dragging;
      down = null;
      dragging = false;
      if (wasDragging && count > 0) {
        targetPos = Math.round(targetPos);
        callbacks.current.onIndexChange(frontIndex());
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
      const start = down;
      down = null;
      if (!start || isSelecting || count === 0) return;
      pointerToNdc(e);
      if (dragging) {
        dragging = false;
        targetPos = Math.round(targetPos);
        const landed = frontIndex();
        callbacks.current.onIndexChange(landed);
        return;
      }
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
      const hit = pick();
      if (hit === null) return;
      if (hit === frontIndex()) callbacks.current.onSelect();
      else callbacks.current.onIndexChange(hit);
    };

    const onWheel = (e: WheelEvent) => {
      if (isSelecting || count < 2) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelEvent > 250) wheelAccum = 0; // a new scroll gesture starts from nothing
      lastWheelEvent = now;
      wheelAccum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(wheelAccum) < 40 || now - lastWheelStep < 110) return;
      const step = wheelAccum > 0 ? 1 : -1;
      wheelAccum = 0;
      lastWheelStep = now;
      targetPos = Math.round(targetPos) + step;
      callbacks.current.onIndexChange(frontIndex());
    };

    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerleave", onPointerLeave);
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerCancel);
    dom.addEventListener("wheel", onWheel, { passive: false });

    // ---- main loop ---------------------------------------------------------------------------------------------
    const cameraRing = new THREE.Vector3();
    const lookRing = new THREE.Vector3();
    const lookNow = new THREE.Vector3();
    let rafId = 0;
    let lastTime = performance.now();
    let readyReported = false;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const deltaMs = Math.min(100, now - lastTime);
      const dt = deltaMs / 1000;
      lastTime = now;

      introT = Math.min(1, introT + dt / INTRO_SECONDS);
      if (isSelecting) selectT = Math.min(1, selectT + dt / SELECT_SECONDS);
      pos = easeToward(pos, targetPos, dt, cfg.turnSpeed);
      pump();

      const front = frontIndex();
      const collapse = easeInOut(selectT);
      const intro = introT;
      const kTilt = 1 - Math.exp(-10 * dt);

      if (needsHover && pointerInside && !down && !isSelecting) {
        needsHover = false;
        hoverIndex = pick();
        dom.style.cursor = hoverIndex !== null ? "pointer" : "default";
      }

      for (const s of order) {
        const handle = s.handle;
        if (!handle) {
          s.group.visible = false;
          continue;
        }
        s.appearT = Math.min(1, s.appearT + dt / APPEAR_SECONDS);
        const rel = wrapRel(s.index - pos, count);
        const place = transitionSlot(ringSlot(rel, layout, cfg), s.index === front, collapse, intro);
        s.hover += ((hoverIndex === s.index && !isSelecting ? 1 : 0) - s.hover) * kTilt;
        const emphasis = clamp01(1 - Math.abs(rel));
        const focusBoost = 1 + (cfg.focusScale - 1) * emphasis * (1 - collapse);
        const scale = place.scale * easeOutCubic(s.appearT) * focusBoost * (1 + 0.045 * s.hover);
        s.group.visible = scale > 0.003;
        if (!s.group.visible) continue;
        s.group.position.set(place.x, place.y, place.z);
        s.group.rotation.y = place.yaw;
        s.group.scale.setScalar(scale);
        if (Math.abs(place.dim - s.dim) > 0.008) {
          handle.setDim(place.dim);
          s.dim = place.dim;
        }
        handle.update(deltaMs);

        // Idle motion: the front pack moves like the sealed pack on the stage, the others a little less
        const near = clamp01(1 - Math.abs(rel));
        const t = now * 0.002 + s.phase * (1 - near);
        handle.root.position.y = Math.sin(t) * (0.04 + 0.04 * near);
        const aim = pointerInside ? near : 0;
        const targetRotY = aim * pointerNDC.x * 0.35 + Math.sin(t * 0.7) * 0.08 * (0.4 + 0.6 * near);
        const targetRotX = aim * -pointerNDC.y * 0.22;
        handle.root.rotation.y += (targetRotY - handle.root.rotation.y) * 0.1;
        handle.root.rotation.x += (targetRotX - handle.root.rotation.x) * 0.1;
      }

      // The camera looks at the ring from above and glides to the normal view as a pack is picked.
      const view = easeInOut(introT) * (1 - collapse);
      cameraRing.set(0, CAMERA_POS.y + cfg.view.height, CAMERA_POS.z + cfg.view.distance + (1 - squeeze) * 3.5);
      lookRing.set(0, cfg.view.lookAtY, cfg.view.lookAtZ);
      camera.position.set(
        CAMERA_POS.x + (cameraRing.x - CAMERA_POS.x) * view,
        CAMERA_POS.y + (cameraRing.y - CAMERA_POS.y) * view,
        CAMERA_POS.z + (cameraRing.z - CAMERA_POS.z) * view,
      );
      lookNow.set(0, CAMERA_POS.y + (lookRing.y - CAMERA_POS.y) * view, lookRing.z * view);
      camera.lookAt(lookNow);

      renderer.render(scene, camera);

      if (!readyReported && order[front]?.handle) {
        readyReported = true;
        container.dataset.ready = "1";
      }
      if (isSelecting && selectT >= 1 && !selectDoneSent) {
        selectDoneSent = true;
        callbacks.current.onSelectDone();
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      apiRef.current = null;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerleave", onPointerLeave);
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerCancel);
      dom.removeEventListener("wheel", onWheel);
      [...slots.values()].forEach((s) => disposeHandle(s));
      slots.clear();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      delete container.dataset.ready;
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, []);

  // The effects below run after the one above has created the scene (effects run in the order they are written).
  useEffect(() => {
    apiRef.current?.setPacks(packs);
  }, [packs]);

  useEffect(() => {
    apiRef.current?.setIndex(index);
  }, [index, packs]);

  useEffect(() => {
    if (selecting) apiRef.current?.startSelect();
  }, [selecting]);

  return <div ref={mountRef} className="booster-carousel-canvas" />;
}
