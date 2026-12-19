import { Chess, type Square } from "chess.js";
import { useEffect, useRef } from "preact/hooks";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { makeMaterials, pieceGeometry, type PieceType } from "./pieces3d";

export type ViewPreset = "side" | "white" | "black";

export interface Board3DProps {
  fen: string;
  lastMove: string | null;              // uci
  selected: Square | null;
  targets: Map<string, boolean>;        // square -> is capture
  checkSquare: string | null;
  view: ViewPreset;
  viewNonce: number;                    // bump to re-apply the preset
  onSquare: (sq: Square) => void;
}

const FILES = "abcdefgh";
const PIECE_SCALE = 1.08;
const PIECE_STRETCH = 1.2; // taller, slender proportions
const sqPos = (sq: string) => new THREE.Vector3(FILES.indexOf(sq[0]) - 3.5, 0, 4.5 - Number(sq[1]));
const CAMERA: Record<ViewPreset, THREE.Vector3> = {
  side: new THREE.Vector3(12.2, 9.2, 0.001), // White on the left, Black on the right
  white: new THREE.Vector3(0, 9.6, 9.8),
  black: new THREE.Vector3(0, 9.6, -9.8),
};

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  pieces: Map<string, THREE.Group>;        // square -> piece
  squares: THREE.Mesh[];
  overlay: THREE.Group;
  mats: ReturnType<typeof makeMaterials>;
  render: () => void;
  anim: number | null;
  prevFen: string | null;
}

export function Board3D(props: Board3DProps) {
  const host = useRef<HTMLDivElement>(null);
  const refs = useRef<SceneRefs | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // ---- one-time scene setup
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.78;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2a211b);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.32; // low ambient glow, so shadows shape the carving
    const mats = makeMaterials();

    // Board
    const squares: THREE.Mesh[] = [];
    for (let f = 0; f < 8; f++) for (let r = 1; r <= 8; r++) {
      const sq = `${FILES[f]}${r}`;
      const light = (f + r) % 2 === 1;
      const v = (f * 3 + r * 5) % 4;
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 1), light ? mats.lightSquares[v] : mats.darkSquares[v]);
      m.position.copy(sqPos(sq)).setY(-0.04);
      m.receiveShadow = true;
      m.userData.square = sq;
      scene.add(m);
      squares.push(m);
    }
    const frame = new THREE.Mesh(new THREE.BoxGeometry(9.3, 0.2, 9.3), mats.frame);
    frame.position.y = -0.13;
    frame.receiveShadow = true;
    scene.add(frame);
    const inlay = new THREE.Mesh(new THREE.BoxGeometry(8.16, 0.06, 8.16), mats.brass);
    inlay.position.y = -0.055;
    scene.add(inlay);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.3 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.24;
    ground.receiveShadow = true;
    scene.add(ground);

    // Lights
    // A warm key light from low on one side casts longer shadows into the carving.
    const key = new THREE.DirectionalLight(0xffe9cc, 2.6);
    key.position.set(-8, 7.5, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 2;
    // A dim cool fill, and a back light that rims the silhouettes.
    const fill = new THREE.DirectionalLight(0xc8d4ff, 0.35);
    fill.position.set(7, 5, -3);
    const rim = new THREE.DirectionalLight(0xfff1dc, 1.1);
    rim.position.set(3, 6, -10);
    scene.add(key, fill, rim, new THREE.HemisphereLight(0xffffff, 0x221408, 0.18));

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.copy(CAMERA[propsRef.current.view]);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enablePan = false;
    controls.enableDamping = false;
    controls.minDistance = 5;
    controls.maxDistance = 22;
    controls.maxPolarAngle = Math.PI * 0.46; // never look from under the board
    controls.update();

    const overlay = new THREE.Group();
    scene.add(overlay);

    const r: SceneRefs = {
      renderer, scene, camera, controls, pieces: new Map(), squares, overlay, mats, anim: null, prevFen: null,
      render: () => renderer.render(scene, camera),
    };
    refs.current = r;
    controls.addEventListener("change", r.render);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      // Keep the whole board in view on tall/narrow screens.
      camera.fov = w / h < 1 ? 38 / Math.max(0.62, w / h) : 38;
      camera.updateProjectionMatrix();
      r.render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Tap (not drag) selects a square.
    let down: { x: number; y: number } | null = null;
    const ray = new THREE.Raycaster();
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { down = null; return; }
      down = null;
      const rect = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
      // Square on the board under the finger (ignoring pieces in front of it).
      const boardSq = ray.intersectObjects(squares, false)[0]?.object.userData.square as string | undefined;
      // Piece under the finger, if any.
      let o: THREE.Object3D | null = ray.intersectObjects([...r.pieces.values()], true)[0]?.object ?? null;
      while (o && !o.userData.square) o = o.parent;
      const pieceSq = o?.userData.square as string | undefined;
      // A tall piece in front can hide a destination square: a legal destination wins.
      const p = propsRef.current;
      const chosen = boardSq && p.targets.has(boardSq) ? boardSq : pieceSq ?? boardSq;
      if (chosen) p.onSquare(chosen as Square);
    };
    // Lets automated tests find where a square (or a point above it) is on screen.
    (el as unknown as { __project: (sq: string, h?: number) => { x: number; y: number } }).__project = (sq: string, h = 0) => {
      const v = sqPos(sq).setY(h).project(camera);
      const rect = renderer.domElement.getBoundingClientRect();
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    return () => {
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      renderer.dispose();
      pmrem.dispose();
      el.removeChild(renderer.domElement);
      refs.current = null;
    };
  }, []);

  // ---- camera presets
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    const from = r.camera.position.clone();
    const to = CAMERA[props.view].clone();
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 450);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      r.camera.position.lerpVectors(from, to, e);
      r.controls.update();
      r.render();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [props.view, props.viewNonce]);

  // ---- pieces (with a short animation for the last move)
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    const chess = new Chess(props.fen);
    const wanted = new Map<string, { type: PieceType; color: "w" | "b" }>();
    for (const row of chess.board()) for (const p of row) if (p) wanted.set(p.square, { type: p.type as PieceType, color: p.color });

    const makePiece = (type: PieceType, color: "w" | "b", sq: string) => {
      const geo = pieceGeometry(type);
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo.body, color === "w" ? r.mats.ivory : r.mats.rosewood);
      body.castShadow = true;
      body.receiveShadow = true;
      const trim = new THREE.Mesh(geo.trim, r.mats.brass);
      trim.castShadow = true;
      g.add(body, trim);
      g.scale.set(PIECE_SCALE, PIECE_SCALE * PIECE_STRETCH, PIECE_SCALE);
      g.rotation.y = color === "w" ? Math.PI / 2 : -Math.PI / 2;
      g.userData = { square: sq, type, color };
      g.position.copy(sqPos(sq));
      return g;
    };

    // Reuse a piece that moved (from -> to) so it can glide.
    const mv = props.lastMove;
    let moving: THREE.Group | null = null;
    const isNewPosition = r.prevFen !== props.fen;
    if (mv && isNewPosition && r.prevFen) {
      const from = mv.slice(0, 2), to = mv.slice(2, 4);
      const g = r.pieces.get(from);
      const w = wanted.get(to);
      if (g && w && g.userData.type === w.type && g.userData.color === w.color) {
        r.pieces.delete(from);
        const captured = r.pieces.get(to);
        if (captured) { r.scene.remove(captured); r.pieces.delete(to); }
        g.userData.square = to;
        r.pieces.set(to, g);
        moving = g;
      }
    }
    // Sync everything else to the position.
    for (const [sq, g] of [...r.pieces]) {
      const w = wanted.get(sq);
      if (!w || w.type !== g.userData.type || w.color !== g.userData.color) { r.scene.remove(g); r.pieces.delete(sq); }
    }
    for (const [sq, w] of wanted) {
      if (!r.pieces.has(sq)) { const g = makePiece(w.type, w.color, sq); r.scene.add(g); r.pieces.set(sq, g); }
      else if (r.pieces.get(sq) !== moving) r.pieces.get(sq)!.position.copy(sqPos(sq));
    }
    r.prevFen = props.fen;

    if (moving) {
      const g = moving;
      const from = g.position.clone();
      const to = sqPos(g.userData.square);
      const start = performance.now();
      if (r.anim) cancelAnimationFrame(r.anim);
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 320);
        const e = 1 - Math.pow(1 - t, 3);
        g.position.lerpVectors(from, to, e);
        g.position.y = Math.sin(Math.PI * t) * 0.35;
        r.render();
        r.anim = t < 1 ? requestAnimationFrame(step) : null;
      };
      r.anim = requestAnimationFrame(step);
    }
    r.render();
  }, [props.fen, props.lastMove]);

  // ---- highlights: last move, selection, legal targets, check
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    r.overlay.clear();
    const tile = (sq: string, color: number, opacity: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.98), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.copy(sqPos(sq)).setY(0.002);
      r.overlay.add(m);
    };
    if (props.lastMove) { tile(props.lastMove.slice(0, 2), 0xffd640, 0.35); tile(props.lastMove.slice(2, 4), 0xffd640, 0.45); }
    if (props.selected) tile(props.selected, 0x1f7a4d, 0.55);
    if (props.checkSquare) tile(props.checkSquare, 0xd62c1a, 0.6);
    for (const [sq, capture] of props.targets) {
      const geo = capture ? new THREE.RingGeometry(0.36, 0.46, 40) : new THREE.CircleGeometry(0.14, 32);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x1f5a35, transparent: true, opacity: 0.6, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.copy(sqPos(sq)).setY(0.004);
      r.overlay.add(m);
    }
    // Lift the selected piece slightly.
    for (const g of r.pieces.values()) if (!r.anim) g.position.y = g.userData.square === props.selected ? 0.12 : 0;
    r.render();
  }, [props.selected, props.targets, props.lastMove, props.checkSquare, props.fen]);

  return <div ref={host} class="board3d" aria-label="3D chess board. Drag to turn it, pinch to zoom, tap to move." />;
}
