/**
 * Original 3D chess pieces inspired by Indian temple sculpture.
 * Everything is generated in code (no model files), so it works offline and stays small.
 *
 *  King    - temple-tower (shikhara) crown with ribbed amalaka stone and kalasha finial
 *  Queen   - jewelled lotus crown with a lotus-bud finial
 *  Bishop  - elephant (haathi) with an ornamented headdress and a canopied howdah
 *  Knight  - horse with jewelled harness and carved mane
 *  Rook    - stepped temple-gateway (gopuram) tower
 *  Pawn    - lotus bud on a fluted pillar
 *
 * Each piece has two parts: the carved body (ivory or rosewood) and brass trim.
 * Pieces face +x before placement; the board rotates them to face the opponent.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export interface PieceGeometry { body: THREE.BufferGeometry; trim: THREE.BufferGeometry }

type G = THREE.BufferGeometry;
const V = (x: number, y: number) => new THREE.Vector2(x, y);
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ building blocks

/** Lathe with optional vertical fluting between y0 and y1 (smoothly faded at the ends). */
function lathe(pts: [number, number][], flutes?: { n: number; amp: number; y0: number; y1: number }): G {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => V(r, y)), 96);
  if (flutes) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (y < flutes.y0 || y > flutes.y1) continue;
      const t = (y - flutes.y0) / (flutes.y1 - flutes.y0);
      const w = Math.sin(Math.PI * t); // fade in and out
      const a = Math.atan2(x, z);
      const s = 1 + flutes.amp * w * Math.cos(flutes.n * a);
      pos.setXYZ(i, x * s, y, z * s);
    }
    g.computeVertexNormals();
  }
  return g;
}

const sphere = (r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1): G => {
  const g = new THREE.SphereGeometry(r, 28, 18);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
};
const torus = (r: number, t: number, y: number): G => {
  const g = new THREE.TorusGeometry(r, t, 14, 96);
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return g;
};
const cyl = (rt: number, rb: number, h: number, y: number, seg = 48): G => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(0, y + h / 2, 0);
  return g;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number): G => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
};

/** A ring of small pearls. */
function pearls(r: number, y: number, n: number, size: number): G[] {
  const out: G[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    out.push(sphere(size, Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return out;
}

/** A ring of lotus petals around the y axis. tilt: 0 = flat outward, PI/2 = upright. */
function petals(r: number, y: number, n: number, len: number, wid: number, tilt: number, offset = 0): G[] {
  const out: G[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + offset) / n) * TAU;
    const g = new THREE.SphereGeometry(1, 20, 12);
    g.scale(len / 2, wid * 0.32, wid / 2); // long along x, thin, wide along z
    g.translate(len / 2, 0, 0);          // hinge at the inner end
    g.rotateZ(tilt);                      // lift the petal
    g.rotateY(-a);
    g.translate(Math.cos(a) * r, y, Math.sin(a) * r);
    out.push(g);
  }
  return out;
}

/** Lotus throne (padmapitha): stepped plinth, two rows of petals and a beaded rim. */
function lotusBase(scale = 1): { body: G[]; trim: G[] } {
  const s = scale;
  const body = [
    lathe([[0, 0], [0.37 * s, 0], [0.385 * s, 0.025], [0.375 * s, 0.05], [0.33 * s, 0.065], [0.335 * s, 0.085], [0.3 * s, 0.1], [0, 0.1]]),
    ...petals(0.17 * s, 0.1, 16, 0.15 * s, 0.075 * s, 0.35),
    ...petals(0.14 * s, 0.115, 16, 0.12 * s, 0.065 * s, 0.75, 0.5),
  ];
  const trim = [torus(0.36 * s, 0.012, 0.055), ...pearls(0.325 * s, 0.087, 28, 0.012)];
  return { body, trim };
}

/** Ribbed crowning stone (amalaka). */
function amalaka(r: number, y: number): G {
  const g = new THREE.SphereGeometry(r, 64, 20);
  g.scale(1, 0.42, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), yy = pos.getY(i), z = pos.getZ(i);
    const s = 1 + 0.07 * Math.cos(24 * Math.atan2(x, z));
    pos.setXYZ(i, x * s, yy, z * s);
  }
  g.computeVertexNormals();
  g.translate(0, y, 0);
  return g;
}

/** Sacred pot finial (kalasha). */
function kalasha(y: number, s = 1): G[] {
  const pot = lathe([[0, 0], [0.035 * s, 0], [0.06 * s, 0.03 * s], [0.055 * s, 0.065 * s], [0.025 * s, 0.085 * s],
    [0.035 * s, 0.1 * s], [0.018 * s, 0.115 * s], [0.012 * s, 0.15 * s], [0, 0.17 * s]]);
  pot.translate(0, y, 0);
  return [pot];
}

/** Lotus bud: a pointed bud wrapped by upright petals. */
function lotusBud(y: number, s = 1): G[] {
  const bud = lathe([[0, 0], [0.07 * s, 0.03 * s], [0.1 * s, 0.09 * s], [0.085 * s, 0.16 * s], [0.04 * s, 0.22 * s], [0, 0.26 * s]]);
  bud.translate(0, y, 0);
  return [bud, ...petals(0.03 * s, y + 0.03 * s, 6, 0.17 * s, 0.09 * s, 1.15)];
}

// ------------------------------------------------------------------ pieces

function pawn(): { body: G[]; trim: G[] } {
  const base = lotusBase(0.92);
  const body = [
    ...base.body,
    lathe([[0, 0.1], [0.2, 0.1], [0.19, 0.14], [0.14, 0.2], [0.12, 0.38], [0.15, 0.42], [0.17, 0.44], [0.12, 0.47], [0, 0.47]],
      { n: 12, amp: 0.06, y0: 0.15, y1: 0.4 }),
    ...lotusBud(0.47, 1.05),
  ];
  const trim = [...base.trim, torus(0.16, 0.016, 0.435), ...pearls(0.125, 0.47, 14, 0.012)];
  return { body, trim };
}

function rook(): { body: G[]; trim: G[] } {
  const base = lotusBase();
  const body: G[] = [
    ...base.body,
    lathe([[0, 0.1], [0.27, 0.1], [0.255, 0.16], [0.235, 0.46], [0.27, 0.49], [0, 0.49]], { n: 16, amp: 0.05, y0: 0.16, y1: 0.46 }),
  ];
  // Stepped gateway tiers, each with small niches.
  let y = 0.49;
  const tiers = [[0.42, 0.11], [0.36, 0.1], [0.3, 0.09], [0.24, 0.08]];
  const trim: G[] = [...base.trim, torus(0.262, 0.015, 0.475)];
  for (const [w, h] of tiers) {
    body.push(box(w, h, w * 0.86, 0, y + h / 2, 0));
    for (const side of [-1, 1]) {
      trim.push(box(0.035, h * 0.55, 0.02, w * 0.25, y + h / 2, side * (w * 0.43 + 0.006)));
      trim.push(box(0.035, h * 0.55, 0.02, -w * 0.25, y + h / 2, side * (w * 0.43 + 0.006)));
      trim.push(box(0.02, h * 0.55, 0.035, side * (w / 2 + 0.006), y + h / 2, 0));
    }
    trim.push(box(w + 0.02, 0.014, w * 0.86 + 0.02, 0, y + h, 0));
    y += h;
  }
  // Barrel-vaulted top with three finials.
  const vault = new THREE.CylinderGeometry(0.09, 0.09, 0.2, 32, 1, false, 0, Math.PI);
  vault.rotateZ(Math.PI / 2);
  vault.rotateY(Math.PI / 2);
  vault.translate(0, y, 0);
  body.push(vault);
  for (const z of [-0.07, 0, 0.07]) trim.push(...kalasha(y + 0.07 - Math.abs(z) * 0.3, 0.55).map((g) => { g.translate(0, 0, z); return g; }));
  return { body, trim };
}

/** Extrudes a side-profile shape (x forward, y up) to a given thickness, centred on z = 0. */
function profile(shape: THREE.Shape, depth: number, bevel: number): G {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 10, curveSegments: 48,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Narrows an extruded part along z using a function of (x, y), for a sculpted rather than slab-like form. */
function taperZ(g: G, k: (x: number, y: number) => number): G {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * k(p.getX(i), p.getY(i)));
  g.computeVertexNormals();
  return g;
}

/** A thin brass strap following a curve. */
function strap(points: [number, number, number][], r = 0.011): G {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z))), 32, r, 8, false);
}

/**
 * Stylised Indian horse: arched neck, slim head with cheeks and a rounded muzzle,
 * carved flame-like mane, brass bridle, jewelled necklace and a curved plume (kalgi).
 * Built facing +x on a lotus throne; heights are measured from the pedestal top.
 */
function knight(): { body: G[]; trim: G[] } {
  const base = lotusBase();
  const Y = 0.2; // pedestal top
  const body: G[] = [...base.body, lathe([[0, 0.1], [0.25, 0.1], [0.24, 0.17], [0.2, 0.2], [0, 0.2]])];
  const trim: G[] = [...base.trim, torus(0.245, 0.016, 0.17)];
  const up = (g: G) => { g.translate(0, Y, 0); return g; };
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  // Neck: slim and muscular, arching from the chest up to the poll.
  const neck = new THREE.Shape();
  neck.moveTo(-0.13, 0);
  neck.lineTo(0.12, 0);
  neck.bezierCurveTo(0.16, 0.12, 0.12, 0.25, 0.08, 0.36);
  neck.lineTo(0.0, 0.5);
  neck.lineTo(-0.08, 0.63);
  neck.bezierCurveTo(-0.15, 0.53, -0.19, 0.3, -0.17, 0.15);
  neck.bezierCurveTo(-0.16, 0.07, -0.14, 0.03, -0.13, 0);
  body.push(up(taperZ(profile(neck, 0.14, 0.045), (_x, y) => 1 - 0.42 * clamp(y / 0.63))));

  // Head: lowered and thrust forward, with an open, snarling mouth.
  const head = new THREE.Shape();
  head.moveTo(-0.07, 0.67);                                   // poll
  head.bezierCurveTo(0.08, 0.66, 0.22, 0.54, 0.33, 0.43);     // forehead and nose, sloping down
  head.bezierCurveTo(0.37, 0.4, 0.38, 0.36, 0.35, 0.34);      // upper lip
  head.lineTo(0.22, 0.355);                                   // into the open mouth
  head.lineTo(0.31, 0.3);                                     // lower jaw, dropped open
  head.bezierCurveTo(0.27, 0.27, 0.17, 0.31, 0.1, 0.35);      // underside of the jaw
  head.bezierCurveTo(0.0, 0.35, -0.08, 0.44, -0.08, 0.56);    // jowl
  head.lineTo(-0.07, 0.67);
  const headK = (x: number) => 1 - 0.4 * clamp((x - 0.05) / 0.3);
  body.push(up(taperZ(profile(head, 0.12, 0.03), headK)));
  const halfW = (x: number) => 0.06 * headK(x) + 0.03;      // half-width of the head at x

  for (const z of [-1, 1]) {
    const side = (x: number, d = 0) => z * (halfW(x) + d);
    body.push(up(sphere(0.085, 0.01, 0.46, side(0.01, -0.04), 1.1, 1, 0.45)));     // jowl/cheek
    body.push(up(sphere(0.03, 0.34, 0.395, side(0.34, -0.006), 1.1, 0.9, 0.8)));   // flared nostril
    // Angry brow: a ridge slanting down toward the nose, over the eye.
    const brow = new THREE.SphereGeometry(1, 16, 10);
    brow.scale(0.05, 0.014, 0.02);
    brow.rotateZ(-0.45);
    brow.translate(0.13, 0.575, side(0.13, -0.002));
    body.push(up(brow));
    // Muscle line down the side of the neck.
    body.push(up(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.02, 0.56, z * 0.055), new THREE.Vector3(0.0, 0.4, z * 0.075), new THREE.Vector3(0.06, 0.18, z * 0.095),
    ]), 24, 0.012, 8, false)));
    // Ears pinned back.
    const ear = new THREE.ConeGeometry(0.032, 0.14, 14);
    ear.scale(1, 1, 0.55);
    ear.rotateZ(0.95);
    ear.rotateX(z * 0.25);
    ear.translate(-0.08, 0.7, z * 0.04);
    body.push(up(ear));
  }
  body.push(up(sphere(0.045, 0.03, 0.665, 0, 1.6, 0.45, 0.65)));   // forelock

  // Mane: sharp, flame-like spikes swept back along the crest.
  const crest = new THREE.CubicBezierCurve(V(-0.08, 0.64), V(-0.15, 0.54), V(-0.195, 0.3), V(-0.175, 0.14));
  const locks = 11;
  for (let i = 0; i < locks; i++) {
    const t = i / (locks - 1);
    const pt = crest.getPoint(t);
    const tan = crest.getTangent(t);
    const g = new THREE.ConeGeometry(0.026, 0.12 - t * 0.03, 10);
    g.scale(1, 1, 0.7);
    g.rotateZ(Math.atan2(tan.y, tan.x) + Math.PI / 2 + 0.75);
    g.translate(pt.x - 0.035, pt.y + 0.01, (i % 2 ? 1 : -1) * 0.022);
    body.push(up(g));
  }

  // Brass bridle: noseband, cheek straps and a brow band, sitting on the surface.
  const nose = new THREE.TorusGeometry(1, 0.11, 10, 48);
  nose.rotateY(Math.PI / 2);
  nose.scale(0.14, 0.075, halfW(0.27) + 0.006); // thin strap, not a cuff
  nose.translate(0.27, 0.42, 0);
  trim.push(up(nose));
  for (const z of [-1, 1]) {
    const w = (x: number) => z * (halfW(x) + 0.008);
    trim.push(up(strap([[-0.03, 0.64, w(-0.03)], [0.05, 0.54, w(0.05)], [0.16, 0.46, w(0.16)], [0.27, 0.42, w(0.27)]])));
    trim.push(up(sphere(0.018, 0.145, 0.545, w(0.145) - z * 0.008)));    // eye, set under the brow
    trim.push(up(sphere(0.019, 0.05, 0.54, w(0.05) + z * 0.006)));      // rosette
  }
  trim.push(up(strap([[0.0, 0.66, -halfW(0) - 0.006], [0.03, 0.69, 0], [0.0, 0.66, halfW(0) + 0.006]], 0.011)));

  // Plume (kalgi): a jewelled mount with a feather curving back.
  trim.push(up(sphere(0.026, -0.01, 0.705, 0)));
  trim.push(up(strap([[-0.01, 0.7, 0], [-0.03, 0.78, 0], [-0.08, 0.83, 0], [-0.14, 0.84, 0]], 0.019)));
  trim.push(up(sphere(1, -0.15, 0.84, 0, 0.035, 0.022, 0.022)));

  // Jewelled necklace around the base of the neck, with a pendant on the chest.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * TAU;
    trim.push(up(sphere(0.015, Math.cos(a) * 0.17, 0.06 + Math.max(0, Math.cos(a)) * 0.06, Math.sin(a) * 0.13)));
  }
  trim.push(up(sphere(0.03, 0.185, 0.09, 0, 0.7, 1.1, 1)));
  return { body, trim };
}

function bishop(): { body: G[]; trim: G[] } {
  // A ceremonial elephant on a fluted pedestal, facing +x: slim, tall and richly dressed.
  const base = lotusBase();
  const P = 0.3; // top of the pedestal
  const body: G[] = [
    ...base.body,
    lathe([[0, 0.1], [0.24, 0.1], [0.22, 0.14], [0.17, 0.17], [0.15, 0.26], [0.2, 0.28], [0.21, P], [0, P]],
      { n: 14, amp: 0.07, y0: 0.15, y1: 0.27 }),
  ];
  const trim: G[] = [...base.trim, torus(0.205, 0.012, P - 0.012), ...pearls(0.165, 0.17, 16, 0.011)];
  const at = (g: G, x: number, y: number, z: number) => { g.translate(x, y, z); return g; };

  // Legs with anklets and toenails
  for (const [x, z] of [[0.085, 0.055], [0.085, -0.055], [-0.1, 0.055], [-0.1, -0.055]]) {
    body.push(at(cyl(0.04, 0.046, 0.21, P), x, 0, z));
    trim.push(at(torus(0.048, 0.01, P + 0.035), x, 0, z), at(torus(0.044, 0.008, P + 0.06), x, 0, z));
    for (const dz of [-0.022, 0, 0.022]) trim.push(sphere(0.009, x + 0.04, P + 0.012, z + dz));
  }

  // Body: slim and high
  body.push(sphere(1, -0.01, 0.6, 0, 0.2, 0.135, 0.12));
  // Head, domed forehead and cheeks
  body.push(sphere(0.095, 0.165, 0.67, 0, 1, 1.12, 0.85));
  body.push(sphere(0.055, 0.19, 0.765, 0, 1.1, 0.9, 1.1));
  // Fan-shaped ears swept back against the head, edged with pearls
  for (const z of [-1, 1]) {
    const ear = new THREE.SphereGeometry(1, 24, 16);
    ear.scale(0.068, 0.098, 0.018);
    ear.translate(-0.02, -0.01, 0);           // hinge near the front edge
    ear.rotateY(z * 0.42);
    body.push(at(ear, 0.14, 0.665, z * 0.088));
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI * 0.2 + (i / 8) * Math.PI * 1.25;          // around the back and bottom of the ear
      const lx = -0.02 - Math.cos(a) * 0.066, ly = -0.01 - Math.sin(a) * 0.095;
      const g = sphere(0.008, lx, ly, z * 0.014);
      g.rotateY(z * 0.42);
      trim.push(at(g, 0.14, 0.665, z * 0.088));
    }
    trim.push(sphere(0.013, 0.215, 0.7, z * 0.07));                   // eye
  }
  // Trunk: curling down then raised forward, tapering, with brass bands
  const trunkPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.235, 0.7, 0), new THREE.Vector3(0.29, 0.6, 0), new THREE.Vector3(0.305, 0.48, 0),
    new THREE.Vector3(0.33, 0.39, 0), new THREE.Vector3(0.38, 0.38, 0), new THREE.Vector3(0.41, 0.44, 0),
  ]);
  const trunk = new THREE.TubeGeometry(trunkPath, 64, 0.04, 16, false);
  const tp = trunk.attributes.position as THREE.BufferAttribute;
  const centres = trunkPath.getSpacedPoints(64);
  for (let i = 0; i < tp.count; i++) {
    const seg = Math.min(64, Math.floor(i / 17));
    const c = centres[seg], k = 1 - (seg / 64) * 0.6;
    tp.setXYZ(i, c.x + (tp.getX(i) - c.x) * k, c.y + (tp.getY(i) - c.y) * k, c.z + (tp.getZ(i) - c.z) * k);
  }
  trunk.computeVertexNormals();
  body.push(trunk);
  for (const t of [0.22, 0.38, 0.54, 0.7]) {
    const p = trunkPath.getPointAt(t), tan = trunkPath.getTangentAt(t);
    const band = new THREE.TorusGeometry(0.04 * (1 - t * 0.6) + 0.004, 0.006, 8, 28);
    band.lookAt(tan);
    trim.push(at(band, p.x, p.y, p.z));
  }
  // Curved brass tusks
  for (const z of [-1, 1]) {
    trim.push(strap([[0.235, 0.63, z * 0.045], [0.28, 0.585, z * 0.058], [0.315, 0.59, z * 0.062]], 0.012));
  }
  // Jewelled forehead ornament with a hanging pearl chain
  trim.push(sphere(1, 0.255, 0.75, 0, 0.012, 0.075, 0.055));
  trim.push(sphere(0.016, 0.262, 0.79, 0));
  for (let i = 0; i < 5; i++) trim.push(sphere(0.009, 0.268 + i * 0.004, 0.71 - i * 0.022, 0));

  // Ceremonial blanket: border, scalloped pearl fringe and a side medallion
  body.push(sphere(1, -0.03, 0.635, 0, 0.165, 0.11, 0.132));
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * TAU;
    const x = -0.03 + Math.cos(a) * 0.16, z = Math.sin(a) * 0.128;
    trim.push(sphere(0.008, x, 0.575, z));
    if (i % 2 === 0) trim.push(sphere(0.011, x * 1.02, 0.555 - 0.012, z * 1.03)); // scallop drops
  }
  for (const z of [-1, 1]) {
    const med = new THREE.CylinderGeometry(0.035, 0.035, 0.008, 24);
    med.rotateX(Math.PI / 2);
    trim.push(at(med, -0.03, 0.625, z * 0.133));
    trim.push(...pearls(0.0001, 0, 1, 0.012).map((g) => at(g, -0.03, 0.625, z * 0.14)));
  }

  // Howdah: railed seat, four pillars and a lotus dome with a finial
  body.push(box(0.17, 0.03, 0.15, -0.03, 0.75, 0));
  for (const [x, z] of [[0.05, 0.065], [0.05, -0.065], [-0.11, 0.065], [-0.11, -0.065]]) {
    trim.push(box(0.012, 0.15, 0.012, x, 0.84, z));
    trim.push(sphere(0.012, x, 0.775, z));
  }
  for (const z of [-0.065, 0.065]) trim.push(box(0.17, 0.008, 0.008, -0.03, 0.79, z));
  for (const x of [0.05, -0.11]) trim.push(box(0.008, 0.008, 0.14, x, 0.79, 0));
  body.push(cyl(0.11, 0.11, 0.02, 0.915).translate(-0.03, 0, 0));
  const dome = new THREE.SphereGeometry(0.095, 32, 16, 0, TAU, 0, Math.PI / 2);
  dome.scale(1, 1.15, 1);
  body.push(at(dome, -0.03, 0.935, 0));
  body.push(...petals(0.05, 0.935, 10, 0.07, 0.05, 0.55).map((g) => at(g, -0.03, 0, 0)));
  trim.push(at(torus(0.108, 0.008, 0.935), -0.03, 0, 0), ...kalasha(1.04, 0.6).map((g) => at(g, -0.03, 0, 0)));

  // Tail with a tuft
  trim.push(strap([[-0.2, 0.62, 0], [-0.225, 0.54, 0], [-0.23, 0.46, 0]], 0.007));
  body.push(sphere(0.02, -0.23, 0.45, 0, 0.8, 1.4, 0.8));
  return { body, trim };
}

function queen(): { body: G[]; trim: G[] } {
  const base = lotusBase();
  const body = [
    ...base.body,
    lathe([[0, 0.1], [0.26, 0.1], [0.24, 0.16], [0.18, 0.4], [0.13, 0.7], [0.17, 0.74], [0.2, 0.77], [0.13, 0.8],
      [0.15, 0.88], [0.2, 0.95], [0.16, 0.96], [0, 0.96]], { n: 16, amp: 0.06, y0: 0.18, y1: 0.7 }),
    // Lotus crown: upright petals around a dome.
    ...petals(0.12, 0.95, 10, 0.13, 0.08, 1.05),
    lathe([[0, 0.94], [0.12, 0.95], [0.1, 1.01], [0.05, 1.05], [0, 1.06]]),
    ...lotusBud(1.05, 0.7),
  ];
  const trim = [
    ...base.trim,
    torus(0.2, 0.018, 0.765), ...pearls(0.16, 0.8, 18, 0.014),
    ...pearls(0.195, 0.955, 20, 0.013),
    torus(0.24, 0.012, 0.15),
  ];
  return { body, trim };
}

function king(): { body: G[]; trim: G[] } {
  const base = lotusBase(1.03);
  const body: G[] = [
    ...base.body,
    lathe([[0, 0.1], [0.27, 0.1], [0.25, 0.16], [0.19, 0.45], [0.14, 0.8], [0.18, 0.84], [0.21, 0.87], [0.14, 0.9], [0, 0.9]],
      { n: 16, amp: 0.06, y0: 0.18, y1: 0.8 }),
  ];
  // Shikhara: curved stack of octagonal tiers narrowing upward.
  let y = 0.9;
  const trim: G[] = [...base.trim, torus(0.21, 0.02, 0.855), ...pearls(0.165, 0.9, 18, 0.014), torus(0.25, 0.012, 0.15)];
  const tiers = 6;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const r = 0.19 - Math.pow(t, 1.4) * 0.1;
    const h = 0.045;
    const tier = new THREE.CylinderGeometry(r * 0.94, r, h, 8);
    tier.rotateY(Math.PI / 8);
    tier.translate(0, y + h / 2, 0);
    body.push(tier);
    if (i % 2 === 0) trim.push(...pearls(r * 0.97, y + h, 8, 0.011));
    y += h;
  }
  body.push(amalaka(0.11, y + 0.03));
  trim.push(...kalasha(y + 0.065, 0.95));
  return { body, trim };
}

const BUILDERS: Record<PieceType, () => { body: G[]; trim: G[] }> = { p: pawn, n: knight, b: bishop, r: rook, q: queen, k: king };

const merge = (parts: G[]): G => {
  const clean = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(n.attributes)) if (!["position", "normal", "uv"].includes(name)) n.deleteAttribute(name);
    if (!n.attributes.normal) n.computeVertexNormals();
    return n;
  });
  const m = mergeGeometries(clean, false);
  if (!m) throw new Error("Could not build piece geometry");
  return m;
};

const cache = new Map<PieceType, PieceGeometry>();

export function pieceGeometry(type: PieceType): PieceGeometry {
  let g = cache.get(type);
  if (!g) {
    const parts = BUILDERS[type]();
    g = { body: merge(parts.body), trim: merge(parts.trim) };
    cache.set(type, g);
  }
  return g;
}

// ------------------------------------------------------------------ materials (Option B: ivory, rosewood, brass)

/** Wood grain drawn on a canvas (no image files, so it works offline). Each seed gives a different plank. */
function woodTexture(base: string, grain: string, seed: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  let st = seed * 9301 + 49297;
  const rnd = () => ((st = (st * 16807) % 2147483647) / 2147483647);
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  // Broad soft colour variation
  for (let i = 0; i < 7; i++) {
    g.globalAlpha = 0.04 + rnd() * 0.07;
    g.fillStyle = grain;
    g.fillRect(rnd() * size, 0, 25 + rnd() * 70, size);
  }
  // Fine wavy grain lines along the plank
  g.strokeStyle = grain;
  for (let i = 0; i < 260; i++) {
    const x0 = rnd() * size;
    g.globalAlpha = 0.04 + rnd() * 0.16;
    g.lineWidth = 0.4 + rnd() * 2.2;
    const amp = 1.5 + rnd() * 5, freq = 0.004 + rnd() * 0.01, ph = rnd() * 6.28;
    g.beginPath();
    for (let y = 0; y <= size; y += 8) {
      const x = x0 + Math.sin(y * freq + ph) * amp + Math.sin(y * 0.0025 + i * 0.3) * 8;
      if (y === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Adds turned-wood grain to a material: growth rings around the piece's vertical axis plus
 * fine streaks, computed from each piece's own shape so it flows across every carved part.
 */
/** Darkens surfaces as they turn away from the viewer, so carved outlines read clearly. */
const EDGE_GLSL = (strength: number) => `
{
  float facing = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
  outgoingLight *= mix(1.0 - ${strength.toFixed(2)}, 1.0, smoothstep(0.0, 0.65, facing));
}
#include <opaque_fragment>`;

function withEdges(m: THREE.MeshPhysicalMaterial, strength: number, key: string): THREE.MeshPhysicalMaterial {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", EDGE_GLSL(strength));
  };
  m.customProgramCacheKey = () => key;
  return m;
}

function withGrain(m: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGrainPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGrainPos = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vGrainPos;
float gHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float gNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gHash(i), gHash(i + vec3(1,0,0)), f.x), mix(gHash(i + vec3(0,1,0)), gHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gHash(i + vec3(0,0,1)), gHash(i + vec3(1,0,1)), f.x), mix(gHash(i + vec3(0,1,1)), gHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  vec3 gp = vGrainPos;
  float rings = length(gp.xz) * 26.0 + gNoise(gp * vec3(5.0, 1.6, 5.0)) * 3.0 + gp.y * 1.2;
  float ring = smoothstep(0.55, 1.0, abs(sin(rings * 3.14159)));
  float streak = gNoise(vec3(gp.x * 40.0, gp.y * 3.0, gp.z * 40.0));
  float shade = 1.0 - 0.17 * ring - 0.1 * smoothstep(0.55, 0.95, streak);
  diffuseColor.rgb *= shade;
}`);
  };
  m.customProgramCacheKey = () => "rosewood-grain";
  return m;
}

export function makeMaterials() {
  const wood = (base: string, grain: string, seed: number, roughness: number) =>
    new THREE.MeshStandardMaterial({ map: woodTexture(base, grain, seed), roughness, metalness: 0 });
  // Several planks per colour so neighbouring squares don't look identical.
  const lightSquares = [1, 2, 3, 4].map((s) => wood("#c39a66", "#875a2e", s, 0.76));
  const darkSquares = [5, 6, 7, 8].map((s) => wood("#6e4325", "#3b2010", s, 0.7));
  return {
    // Real ivory: warm, creamy and softly matte rather than glossy white.
    ivory: withEdges(new THREE.MeshPhysicalMaterial({
      color: 0xd2bb90, roughness: 0.62, specularIntensity: 0.4, clearcoat: 0.06, clearcoatRoughness: 0.6,
      sheen: 0.2, sheenColor: new THREE.Color(0xf0dcb2),
    }), 0.5, "ivory-edges"),
    rosewood: withEdges(withGrain(new THREE.MeshPhysicalMaterial({ color: 0x4a1c0e, roughness: 0.58, specularIntensity: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5 })), 0.4, "rosewood-grain-edges"),
    brass: new THREE.MeshPhysicalMaterial({ color: 0xb08a4e, metalness: 1, roughness: 0.42 }),
    lightSquare: lightSquares[0],
    darkSquare: darkSquares[0],
    lightSquares,
    darkSquares,
    frame: wood("#4a2414", "#26100a", 9, 0.62),
  };
}
