import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { getRetainedImage } from "./imageStore";
import { terrainBarTop, terrainColour, terrainRange } from "./terrainMath";

export type TerrainPath = { positions: number[]; colour: string };
export type TerrainPin = { position: number; colour: string };

type Scene3d = { scene: THREE.Scene; redraw: () => void; tops: (number | null)[]; overlay: THREE.Group; risen: boolean; pictures: THREE.MeshBasicMaterial[] };

/** The same teardrop pin as the board's pin tool, painted once per colour. */
function pinTexture(colour: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!;
  context.scale(128 / 24, 128 / 24);
  const head = new Path2D("M12 2a6.2 6.2 0 0 0-6.2 6.2c0 4.6 6.2 11.8 6.2 11.8s6.2-7.2 6.2-11.8A6.2 6.2 0 0 0 12 2z");
  context.fillStyle = colour;
  context.strokeStyle = "#111";
  context.lineWidth = 1.1;
  context.lineJoin = "round";
  context.fill(head);
  context.stroke(head);
  context.fillStyle = "#111";
  context.beginPath();
  context.arc(12, 8.2, 2.3, 0, Math.PI * 2);
  context.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Raised 3D bar grid of the maze board. It starts as the square board tilted down so the heights show, and can be turned
 * by dragging with the left mouse button (double click puts it back). Every card is a bar whose height and colour follow
 * its points and whose top shows the card's picture, faded by `imageOpacity`. Attempt paths run over the tops of the bars
 * and pins stand on them. `cells` holds each card's points row by row (null = no card).
 * It is drawn once and again when hovering or resizing, so it costs nothing while idle.
 */
export function MazeTerrain({ cells, names, images, originals, columns, rows, start, paths, pins, imageOpacity, onBarClick }: {
  cells: readonly (number | null)[]; names: readonly string[]; images: readonly string[]; originals?: readonly string[]; columns: number; rows: number; start: number;
  paths: readonly TerrainPath[]; pins: readonly TerrainPin[]; imageOpacity: number; onBarClick?: (position: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const opacityRef = useRef(imageOpacity);
  opacityRef.current = imageOpacity;
  const clickRef = useRef(onBarClick);
  clickRef.current = onBarClick;
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [api, setApi] = useState<Scene3d | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.appendChild(renderer.domElement);
    renderer.domElement.className = "maze-terrain-canvas";

    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-5, 10, 8);
    scene.add(sun);

    const { min, max } = terrainRange(cells);
    const group = new THREE.Group();
    scene.add(group);
    const overlay = new THREE.Group();
    overlay.visible = false;
    scene.add(overlay);
    const tops: (number | null)[] = [];
    const bars: { mesh: THREE.Mesh; target: number; index: number; body: THREE.MeshLambertMaterial; picture?: THREE.Mesh }[] = [];
    const pictures: THREE.MeshBasicMaterial[] = [];
    const pictureGeometry = new THREE.PlaneGeometry(0.94, 0.94);
    pictureGeometry.rotateX(-Math.PI / 2);
    const geometry = new THREE.BoxGeometry(0.94, 1, 0.94);
    geometry.translate(0, 0.5, 0); // grow upwards from y = 0
    const disposables: { dispose: () => void }[] = [geometry, pictureGeometry];
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    let disposed = false;
    const retryTimers: number[] = [];
    let frame = 0;
    const draw = () => { frame = 0; renderer.render(scene, camera); };
    const redraw = () => { if (!frame) frame = requestAnimationFrame(draw); };

    for (let index = 0; index < columns * rows; index += 1) {
      const top = terrainBarTop(cells, index, start, min, max);
      tops.push(top);
      if (top === null) continue;
      const isStart = index === start;
      const colour = isStart ? "#f2f2f2" : terrainColour(cells[index] as number, min, max);
      const body = new THREE.MeshLambertMaterial({ color: colour });
      disposables.push(body);
      const mesh = new THREE.Mesh(geometry, body);
      mesh.position.set((index % columns) - (columns - 1) / 2, 0, Math.floor(index / columns) - (rows - 1) / 2);
      mesh.scale.y = 0.001;
      group.add(mesh);
      const bar: (typeof bars)[number] = { mesh, target: top, index, body };
      bars.push(bar);
      if (!isStart && images[index]) {
        // The picture is a separate sheet on top of the bar, so fading it shows the points colour underneath.
        const show = (texture: THREE.Texture) => {
          if (disposed) { texture.dispose(); return; }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 4;
          const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: opacityRef.current, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
          disposables.push(texture, material);
          pictures.push(material);
          const sheet = new THREE.Mesh(pictureGeometry, material);
          sheet.position.set(mesh.position.x, mesh.scale.y, mesh.position.z);
          bar.picture = sheet;
          group.add(sheet);
          redraw();
        };
        // The board's cards already loaded this very picture, so use that element and nothing is downloaded or decoded again.
        const held = getRetainedImage(images[index]);
        let attempts = 0;
        const download = () => loader.load(images[index], show, undefined, () => {
          // A failed download is tried again a couple of times before the top is left with its points colour.
          if (disposed) return;
          if (attempts < 2) { attempts += 1; retryTimers.push(window.setTimeout(download, 800 * attempts)); return; }
          // The server could not make a small copy. The original works as a texture only if its host allows it (CORS).
          const original = originals?.[index];
          if (original && original !== images[index]) loader.load(original, show, undefined, () => console.warn("3D bars: no picture for", names[index], original));
          else console.warn("3D bars: no picture for", names[index], images[index]);
        });
        if (held) {
          try { const texture = new THREE.Texture(held); texture.needsUpdate = true; show(texture); } catch { download(); }
        } else download();
      }
    }
    const base = new THREE.Mesh(new THREE.BoxGeometry(columns + 0.3, 0.2, rows + 0.3), new THREE.MeshLambertMaterial({ color: "#1d201c" }));
    base.position.y = -0.1;
    group.add(base);
    disposables.push(base.geometry, base.material as THREE.Material);

    // Square board tilted down so the heights show; dragging turns it.
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);
    const target = new THREE.Vector3(0, 0.4, 0);
    const reach = columns / 2 + 1.7;
    const fit = (aspect: number) => reach / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, aspect);
    const place = (distance: number) => {
      const tilt = (62 * Math.PI) / 180;
      camera.position.set(0, target.y + distance * Math.sin(tilt), distance * Math.cos(tilt));
      camera.lookAt(target);
    };
    place(fit(1));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();
    controls.addEventListener("change", redraw);
    const resize = () => {
      const width = host.clientWidth, height = host.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      const distance = fit(camera.aspect);
      camera.position.sub(controls.target).setLength(distance).add(controls.target);
      camera.updateProjectionMatrix();
      controls.update();
      redraw();
    };
    const onDouble = () => { place(camera.position.distanceTo(controls.target)); controls.update(); redraw(); };
    renderer.domElement.addEventListener("dblclick", onDouble);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const handle: Scene3d = { scene, redraw, tops, overlay, risen: false, pictures };
    setApi(handle);

    // The bars rise into place once.
    const started = performance.now();
    let rising = 0;
    const rise = (now: number) => {
      const progress = Math.min(1, (now - started) / 500);
      const eased = 1 - (1 - progress) ** 3;
      for (const bar of bars) { bar.mesh.scale.y = Math.max(0.001, bar.target * eased); if (bar.picture) bar.picture.position.y = bar.mesh.scale.y; }
      if (progress >= 1) { handle.risen = true; overlay.visible = true; }
      renderer.render(scene, camera);
      if (progress < 1) rising = requestAnimationFrame(rise);
    };
    rising = requestAnimationFrame(rise);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const meshes = bars.map((bar) => bar.mesh);
    const pick = (event: PointerEvent | MouseEvent) => {
      const box = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -(((event.clientY - box.top) / box.height) * 2 - 1));
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(meshes, false)[0];
      return { bar: hit ? bars.find((bar) => bar.mesh === hit.object) ?? null : null, box };
    };
    let hovered: (typeof bars)[number] | null = null;
    const setHover = (bar: (typeof bars)[number] | null) => {
      if (hovered) hovered.body.emissive.set("#000000");
      if (bar) bar.body.emissive.set("#404040");
      hovered = bar;
      redraw();
    };
    const onMove = (event: PointerEvent) => {
      const { bar, box } = pick(event);
      if (bar !== hovered) setHover(bar);
      if (bar) {
        const value = cells[bar.index];
        setTip({ x: event.clientX - box.left, y: event.clientY - box.top, text: bar.index === start ? "Start" : `${names[bar.index] || "Card"} · ${value} pts` });
      } else setTip(null);
    };
    const onLeave = () => { setHover(null); setTip(null); };
    let downAt = { x: 0, y: 0 };
    const onDown = (event: PointerEvent) => { downAt = { x: event.clientX, y: event.clientY }; };
    const onClick = (event: MouseEvent) => {
      if (Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 4) return; // that was a drag, not a click
      const { bar } = pick(event);
      if (bar) clickRef.current?.(bar.index);
    };
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerleave", onLeave);
    renderer.domElement.addEventListener("click", onClick);
    renderer.domElement.addEventListener("pointerdown", onDown);

    return () => {
      disposed = true;
      retryTimers.forEach((timer) => window.clearTimeout(timer));
      setApi(null);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(rising);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      renderer.domElement.removeEventListener("click", onClick);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("dblclick", onDouble);
      controls.dispose();
      disposables.forEach((item) => item.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
    // The picture urls are part of the key so the tops are reloaded if they change; paths and pins update separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, names, images.join("|"), originals?.join("|"), columns, rows, start]);

  useEffect(() => {
    if (!api) return;
    for (const material of api.pictures) material.opacity = imageOpacity;
    api.redraw();
  }, [api, imageOpacity]);

  // Attempt paths and pins sit on the tops of the bars. They are rebuilt without touching the bars when they change.
  useEffect(() => {
    if (!api) return;
    const { overlay, tops, redraw } = api;
    const owned: { dispose: () => void }[] = [];
    const point = (position: number, lift: number) => new THREE.Vector3((position % columns) - (columns - 1) / 2, (tops[position] ?? 0) + lift, Math.floor(position / columns) - (rows - 1) / 2);
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, 10);
    const ball = new THREE.SphereGeometry(1, 12, 8);
    owned.push(cylinder, ball);
    const up = new THREE.Vector3(0, 1, 0);
    for (const path of paths) {
      const material = new THREE.MeshBasicMaterial({ color: path.colour });
      owned.push(material);
      const radius = 0.06;
      path.positions.forEach((position, step) => {
        const here = point(position, 0.05);
        const joint = new THREE.Mesh(ball, material);
        joint.position.copy(here);
        joint.scale.setScalar(radius);
        overlay.add(joint);
        if (step === 0) return;
        const from = point(path.positions[step - 1], 0.05);
        const direction = here.clone().sub(from);
        const length = direction.length();
        if (length === 0) return;
        const segment = new THREE.Mesh(cylinder, material);
        segment.position.copy(from).add(here).multiplyScalar(0.5);
        segment.quaternion.setFromUnitVectors(up, direction.normalize());
        segment.scale.set(radius, length, radius);
        overlay.add(segment);
      });
    }
    const textures = new Map<string, THREE.CanvasTexture>();
    for (const pin of pins) {
      let texture = textures.get(pin.colour);
      if (!texture) { texture = pinTexture(pin.colour); textures.set(pin.colour, texture); owned.push(texture); }
      const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
      owned.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.center.set(0.5, 0.04);
      sprite.scale.set(0.7, 0.7, 1);
      sprite.position.copy(point(pin.position, 0.1));
      sprite.renderOrder = 10;
      overlay.add(sprite);
    }
    redraw();
    return () => {
      overlay.clear();
      owned.forEach((item) => item.dispose());
      redraw();
    };
  }, [api, paths, pins, columns, rows]);

  return <div className="maze-terrain" ref={hostRef} aria-label="3D bar grid of the points" role="img">
    <span className="maze-terrain-hint">Drag to turn · double-click to reset</span>
    {tip && <div className="maze-terrain-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
  </div>;
}
