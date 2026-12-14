import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mulberry32, type Rng } from "../engine";
import * as T from "./textures";

export const TILE = 96;
export const ROAD_HALF = 4.3;
const COPIES = [1, 0, -1, -2]; // tile offsets (in TILE units) kept alive around the runner
const tmpV = new THREE.Vector3();

/* ---------- geometry helpers ---------- */

function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation | ((y: number, i: number) => THREE.Color)) {
  const pos = g.getAttribute("position");
  const arr = new Float32Array(pos.count * 3);
  const fixed = typeof color === "function" ? null : new THREE.Color(color);
  for (let i = 0; i < pos.count; i++) {
    const c = fixed ?? (color as (y: number, i: number) => THREE.Color)(pos.getY(i), i);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

function norm(g: THREE.BufferGeometry) {
  // merged geometries need identical attribute sets
  const n = g.index ? g.toNonIndexed() : g;
  if (!n.getAttribute("uv")) n.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n.getAttribute("position").count * 2), 2));
  if (!n.getAttribute("color")) paint(n, 0xffffff);
  // keep the primitive's own smooth normals: recomputing them on a non-indexed mesh facets every triangle,
  // which made crowns and spruce tiers look like crumpled paper. Radial sphere normals keep foliage soft.
  if (!n.getAttribute("normal")) n.computeVertexNormals();
  return n;
}

function at(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, s: number | [number, number, number] = 1, rx = 0, rz = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
    Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s),
  );
  return g.clone().applyMatrix4(m);
}

function jitter(g: THREE.BufferGeometry, amount: number, rng: Rng) {
  // offsets are keyed by the original position, so the duplicated vertices of a non-indexed mesh
  // move together and the surface stays closed (random per-vertex offsets tore it into shards)
  const p = g.getAttribute("position");
  const seen = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    let d = seen.get(k);
    if (!d) { d = [(rng() - 0.5) * amount, (rng() - 0.5) * amount, (rng() - 0.5) * amount]; seen.set(k, d); }
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
  }
  return g;
}

/** colour by local position (paint() only sees y) */
function paintXYZ(g: THREE.BufferGeometry, fn: (x: number, y: number, z: number) => THREE.Color) {
  const pos = g.getAttribute("position");
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i)); arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

/** give every vertex the normal of a sphere around `c`: foliage cards then shade like one soft volume */
function sphereNormals(g: THREE.BufferGeometry, c: THREE.Vector3, up = 0.25) {
  const pos = g.getAttribute("position");
  const n = new Float32Array(pos.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i) - c.x, pos.getY(i) - c.y + up, pos.getZ(i) - c.z).normalize();
    n[i * 3] = v.x; n[i * 3 + 1] = v.y; n[i * 3 + 2] = v.z;
  }
  g.setAttribute("normal", new THREE.BufferAttribute(n, 3));
  return g;
}

interface TreeParts { solid: THREE.BufferGeometry; cards: THREE.BufferGeometry }

/** props merged per material inside one cell of a tile, culled as a whole */
interface Chunk { box: THREE.Box3; meshes: { mesh: THREE.Mesh; cast: boolean }[] }

/** a tile is split into cells, 48 m along the road × near/far from it: few draw calls,
 *  yet the stretch behind the camera and far trees outside the shadow map are skipped */
const CHUNK = 48;
const cellOf = (c: THREE.Vector3) => `${Math.floor(c.z / CHUNK)}`;

class Batcher {
  private parts = new Map<string, Map<string, THREE.BufferGeometry[]>>();
  add(key: string, g: THREE.BufferGeometry) {
    const n = norm(g);
    n.computeBoundingBox();
    const cell = cellOf(n.boundingBox!.getCenter(tmpV));
    if (!this.parts.has(cell)) this.parts.set(cell, new Map());
    const byKey = this.parts.get(cell)!;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(n);
  }
  /** one tile of merged geometry, placed at every copy offset (geometry is shared between copies) */
  build(materials: Record<string, THREE.Material>, opts: { shadow: string[]; receive: string[]; copies: number[]; skip: (key: string, copy: number) => boolean }) {
    const group = new THREE.Group();
    const chunks: Chunk[] = [];
    for (const byKey of this.parts.values()) {
      const box = new THREE.Box3();
      const merged: [string, THREE.BufferGeometry][] = [];
      for (const [key, list] of byKey) {
        const g = mergeGeometries(list, false);
        if (!g) continue;
        g.computeBoundingBox();
        box.union(g.boundingBox!);
        merged.push([key, g]);
      }
      box.expandByScalar(0.6); // wind sway
      for (const copy of opts.copies) {
        const chunk: Chunk = { box: box.clone().translate(tmpV.set(0, 0, copy * TILE)), meshes: [] };
        for (const [key, g] of merged) {
          if (opts.skip(key, copy)) continue;
          const mesh = new THREE.Mesh(g, materials[key]);
          mesh.position.z = copy * TILE;
          mesh.receiveShadow = opts.receive.includes(key);
          mesh.frustumCulled = false; // World.cull() decides per cell, against exact boxes
          chunk.meshes.push({ mesh, cast: opts.shadow.includes(key) });
          group.add(mesh);
        }
        chunks.push(chunk);
      }
    }
    return { group, chunks };
  }
}

/* ---------- props ---------- */

const C = (h: string) => new THREE.Color(h);

/** Spruce: a dark narrow core plus tiers of drooping fronds (two crossed textured cards each), sunlit tips */
function pineGeo(rng: Rng): TreeParts {
  const solid: THREE.BufferGeometry[] = [], cards: THREE.BufferGeometry[] = [];
  const H = 7.4 + rng() * 1.6, R = 1.55 + rng() * 0.3;
  solid.push(paint(at(new THREE.CylinderGeometry(0.08, 0.17, 1.6, 6), 0, 0.8, 0), "#4a2f1c"));
  const deep = C("#163a22"), deep2 = C("#2a5634");
  solid.push(paint(at(new THREE.ConeGeometry(R * 0.32, H - 0.8, 8, 4), 0, 0.8 + (H - 0.8) / 2, 0), (y) => deep.clone().lerp(deep2, THREE.MathUtils.clamp(y / H, 0, 1))));
  const tiers = 15;
  const dark = C("#5b7a63"), light = C("#ffffff");
  for (let i = 0; i < tiers; i++) {
    const k = i / (tiers - 1);
    const y = 1.0 + k * (H - 1.5);
    const len = R * 1.2 * Math.pow(1 - k, 0.8) + 0.4;
    const count = 7 + Math.round(6 * (1 - k));
    const off = rng() * Math.PI * 2;
    for (let j = 0; j < count; j++) {
      const a = off + (j / count) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      const droop = 0.3 + 0.25 * (1 - k) + rng() * 0.15;
      for (const roll of [0.55, -0.55]) {
        const g = new THREE.PlaneGeometry(len, len * 0.62);
        g.translate(len / 2, 0, 0);
        g.rotateX(Math.PI / 2 + roll); // lie flat, then tilt so the pair forms a V seen from any side
        g.rotateZ(-droop);
        g.rotateY(-a);
        g.translate(0, y, 0);
        // base in the shade of the tree, tips and upper tiers in the sun
        paintXYZ(g, (x, _y, z) => dark.clone().lerp(light, THREE.MathUtils.clamp(Math.hypot(x, z) / len * 0.9 + k * 0.25, 0, 1)));
        sphereNormals(g, new THREE.Vector3(0, y - 0.6, 0), 0);
        cards.push(g);
      }
    }
  }
  // the leader at the top
  const top = new THREE.PlaneGeometry(0.5, 1.0); top.rotateZ(Math.PI / 2); top.translate(0, H + 0.1, 0);
  cards.push(sphereNormals(paint(top, "#ffffff"), new THREE.Vector3(0, H - 1, 0)));
  return { solid: mergeGeometries(solid.map(norm))!, cards: mergeGeometries(cards.map(norm))! };
}

/** Birch-like broadleaf: banded trunk with a few limbs, crown of leaf-cluster cards around a dark core */
function birchGeo(rng: Rng): TreeParts {
  const solid: THREE.BufferGeometry[] = [], cards: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.09, 0.15, 5, 7, 14);
  const bands = Array.from({ length: 15 }, () => rng());
  const bark = (y: number, h: number) => {
    const b = bands[Math.floor(THREE.MathUtils.clamp(y / h, 0, 0.999) * 15)];
    return b > 0.72 ? C("#2b2622") : C("#ece8df").multiplyScalar(0.9 + b * 0.1);
  };
  solid.push(paint(at(trunk, 0, 2.5, 0), (y) => bark(y, 5)));
  for (let i = 0; i < 3; i++) {
    const a = rng() * Math.PI * 2;
    solid.push(paint(at(new THREE.CylinderGeometry(0.035, 0.06, 1.5, 5), Math.cos(a) * 0.45, 3.9 + i * 0.5, Math.sin(a) * 0.45, -a, 1, 0, 0.75), "#d9d4c8"));
  }
  const clumps = 6;
  const shadow = C("#6d8c5e"), sun = C("#ffffff");
  for (let ci = 0; ci < clumps; ci++) {
    const a = rng() * Math.PI * 2, rr = ci === 0 ? 0 : 0.5 + rng() * 0.6;
    const cs = 0.95 + rng() * 0.45;
    const cc = new THREE.Vector3(Math.cos(a) * rr, 4.4 + rng() * 2.0 + (ci === 0 ? 0.6 : 0), Math.sin(a) * rr);
    // dark core so the crown never looks hollow between the cards
    solid.push(paint(at(new THREE.IcosahedronGeometry(cs * 0.5, 1), cc.x, cc.y, cc.z), (y) => C("#1f3f17").lerp(C("#36632a"), THREE.MathUtils.smoothstep(y, cc.y - cs, cc.y + cs))));
    for (let j = 0; j < 28; j++) {
      const s = cs * (0.9 + rng() * 0.45);
      const d = new THREE.Vector3(rng() - 0.5, (rng() - 0.35) * 0.9, rng() - 0.5).normalize().multiplyScalar(cs * (0.45 + rng() * 0.45));
      const g = new THREE.PlaneGeometry(s, s);
      g.rotateX(rng() * Math.PI); g.rotateY(rng() * Math.PI); g.rotateZ(rng() * Math.PI);
      g.translate(cc.x + d.x, cc.y + d.y, cc.z + d.z);
      const lo = cc.y - cs, hi = cc.y + cs;
      paintXYZ(g, (_x, y) => shadow.clone().lerp(sun, THREE.MathUtils.smoothstep(y, lo, hi) * 0.9 + 0.1));
      sphereNormals(g, cc, 0.3);
      cards.push(g);
    }
  }
  return { solid: mergeGeometries(solid.map(norm))!, cards: mergeGeometries(cards.map(norm))! };
}

function bushGeo(rng: Rng) {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const s = 0.45 + rng() * 0.4;
    parts.push(paint(at(jitter(new THREE.IcosahedronGeometry(1, 1), 0.2, rng), (rng() - 0.5) * 1.0, s * 0.7, (rng() - 0.5) * 0.8, 0, s), (y) => C("#2f6b2a").lerp(C("#5d9a3a"), THREE.MathUtils.clamp(y, 0, 1))));
  }
  return mergeGeometries(parts.map(norm))!;
}

/** flat star-shaped flower head: one fan of triangles instead of a sphere per petal */
function starDisc(petals: number, rIn: number, rOut: number, colIn: string, colOut: string, cup = 0) {
  const g = new THREE.CircleGeometry(rOut, petals * 2);
  const pos = g.getAttribute("position");
  for (let i = 1; i < pos.count; i++) {
    const tip = (i - 1) % 2 === 0;
    const k = tip ? 1 : rIn / rOut;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, cup * k * k);
  }
  const ci = C(colIn), co = C(colOut);
  return paintXYZ(g, (x, y) => ci.clone().lerp(co, THREE.MathUtils.clamp(Math.hypot(x, y) / rOut, 0, 1)));
}

function sunflowerGeo(rng: Rng) {
  const parts: THREE.BufferGeometry[] = [];
  const h = 1.3 + rng() * 0.5;
  parts.push(paint(at(new THREE.CylinderGeometry(0.03, 0.045, h, 5), 0, h / 2, 0), "#4f7f2a"));
  for (const side of [-1, 1]) parts.push(paint(at(new THREE.SphereGeometry(0.2, 6, 4), side * 0.16, h * 0.5, 0, 0, [1, 0.12, 0.55], 0, side * 0.5), "#4b8a2c"));
  const yk = h + 0.05;
  const head: THREE.BufferGeometry[] = [
    starDisc(16, 0.2, 0.4, "#f0a000", "#ffc21a", -0.06),
    at(starDisc(16, 0.17, 0.33, "#ffb000", "#ffd23a", -0.04), 0, 0, 0.01, 0, 1, 0, Math.PI / 16),
    paint(at(new THREE.CylinderGeometry(0.17, 0.19, 0.08, 12), 0, 0, 0.04, 0, 1, Math.PI / 2), "#5a3216"),
  ];
  const tilt = new THREE.Matrix4().makeRotationX(-0.25).setPosition(0, yk, 0.04);
  for (const p of head) parts.push(p.applyMatrix4(tilt));
  return mergeGeometries(parts.map(norm))!;
}

function flowerGeo(kind: "daisy" | "lupine" | "poppy", rng: Rng) {
  const parts: THREE.BufferGeometry[] = [];
  const h = kind === "lupine" ? 0.7 + rng() * 0.3 : 0.35 + rng() * 0.2;
  parts.push(paint(at(new THREE.CylinderGeometry(0.012, 0.015, h, 3), 0, h / 2, 0), "#4d8a2c"));
  if (kind === "lupine") {
    parts.push(paint(at(jitter(new THREE.ConeGeometry(0.07, 0.38, 5, 3), 0.02, rng), 0, h + 0.15, 0), (y) => C("#6b4cc9").lerp(C("#b79cf2"), THREE.MathUtils.clamp((y - h) / 0.4, 0, 1))));
  } else {
    // head faces up and a little to the side, like a real meadow flower
    const petal = kind === "daisy" ? ["#f4f1e6", "#ffffff"] : ["#c92a22", "#ee4a3a"];
    parts.push(at(starDisc(8, 0.035, 0.09, petal[0], petal[1], 0.02), 0, h, 0, rng() * 6, 1, -Math.PI / 2 + 0.3));
    parts.push(paint(at(new THREE.SphereGeometry(0.03, 5, 3), 0, h + 0.012, 0), kind === "daisy" ? "#f5c400" : "#2a1a12"));
  }
  return mergeGeometries(parts.map(norm))!;
}

function grassClumpGeo(rng: Rng) {
  const parts: THREE.BufferGeometry[] = [];
  const base = C("#3f7a25"), tip = C("#a9d35c");
  for (let i = 0; i < 7; i++) {
    const h = 0.28 + rng() * 0.35, w = 0.035 + rng() * 0.02;
    const g = new THREE.BufferGeometry();
    const bend = (rng() - 0.5) * 0.25;
    const v: number[] = [];
    const segs = 3;
    for (let s = 0; s < segs; s++) {
      const y0 = (s / segs) * h, y1 = ((s + 1) / segs) * h;
      const w0 = w * (1 - s / segs), w1 = w * (1 - (s + 1) / segs);
      const b0 = bend * (s / segs) ** 2, b1 = bend * ((s + 1) / segs) ** 2;
      v.push(-w0, y0, b0, w0, y0, b0, -w1, y1, b1, w0, y0, b0, w1, y1, b1, -w1, y1, b1);
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    paint(g, (y) => base.clone().lerp(tip, THREE.MathUtils.clamp(y / 0.6, 0, 1)));
    parts.push(at(g, (rng() - 0.5) * 0.25, 0, (rng() - 0.5) * 0.25, rng() * Math.PI));
  }
  return mergeGeometries(parts.map(norm))!;
}

function fenceSegment() {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(at(new THREE.BoxGeometry(0.14, 1.15, 0.14), 0, 0.57, 0, 0.05));
  parts.push(at(new THREE.ConeGeometry(0.11, 0.16, 4), 0, 1.22, 0, Math.PI / 4));
  for (const y of [0.45, 0.88]) parts.push(at(new THREE.BoxGeometry(0.06, 0.12, 2.42), 0.04, y, -1.2));
  return mergeGeometries(parts.map(norm))!;
}

function stoneGeo(rng: Rng) {
  const g = jitter(new THREE.DodecahedronGeometry(1, 0), 0.25, rng);
  const shade = 0.75 + rng() * 0.25;
  return paint(g, C("#9b968c").multiplyScalar(shade));
}

/* ---------- house (izba) ---------- */

function addHouse(b: Batcher, x: number, z: number, ry: number, rng: Rng) {
  const M = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
  const put = (key: string, g: THREE.BufferGeometry) => b.add(key, g.applyMatrix4(M));
  const W = 6.5, D = 5.5, H = 3.2;
  // stone foundation
  put("stone", paint(at(new THREE.BoxGeometry(W + 0.3, 0.5, D + 0.3), 0, 0.25, 0), "#8f8a80"));
  // log walls, UV scaled so logs stay ~0.32m tall
  const walls = at(new THREE.BoxGeometry(W, H, D), 0, 0.5 + H / 2, 0);
  const uv = walls.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * (H / 0.32 / 8));
  put("log", walls);
  // gable roof, ridge along X, front faces +Z (towards the road)
  const roofH = 2.3, over = 0.6;
  const shape = new THREE.Shape();
  shape.moveTo(-D / 2 - over, 0); shape.lineTo(0, roofH); shape.lineTo(D / 2 + over, 0);
  shape.lineTo(D / 2 + over - 0.25, 0); shape.lineTo(0, roofH - 0.25); shape.lineTo(-D / 2 - over + 0.25, 0); shape.closePath();
  const roof = new THREE.ExtrudeGeometry(shape, { depth: W + 0.9, bevelEnabled: false });
  roof.translate(0, 0, -(W + 0.9) / 2);
  roof.rotateY(Math.PI / 2);
  put("roof", at(roof, 0, 0.5 + H, 0));
  // gable fill (wood)
  const gable = new THREE.Shape();
  gable.moveTo(-D / 2, 0); gable.lineTo(0, roofH - 0.2); gable.lineTo(D / 2, 0); gable.closePath();
  for (const sx of [-1, 1]) {
    const g = new THREE.ShapeGeometry(gable); g.rotateY(Math.PI / 2 * sx);
    put("log", at(g, sx * (W / 2 + 0.01), 0.5 + H, 0));
  }
  // front windows with carved frames (nalichniki)
  const trim = "#f4f1e8", blue = "#2f6fb8";
  for (const wx of [-1.6, 1.6]) {
    const zf = D / 2 + 0.02, wy = 2.0;
    put("glass", at(new THREE.PlaneGeometry(0.9, 1.1), wx, wy, zf + 0.01));
    put("trim", paint(at(new THREE.BoxGeometry(1.25, 0.12, 0.1), wx, wy - 0.62, zf + 0.05), trim));
    put("trim", paint(at(new THREE.BoxGeometry(0.12, 1.35, 0.1), wx - 0.56, wy, zf + 0.05), trim));
    put("trim", paint(at(new THREE.BoxGeometry(0.12, 1.35, 0.1), wx + 0.56, wy, zf + 0.05), trim));
    put("trim", paint(at(new THREE.BoxGeometry(0.06, 1.1, 0.06), wx, wy, zf + 0.04), trim));
    // kokoshnik top
    const k = new THREE.Shape(); k.moveTo(-0.72, 0); k.quadraticCurveTo(0, 0.75, 0.72, 0); k.closePath();
    put("trim", paint(at(new THREE.ExtrudeGeometry(k, { depth: 0.1, bevelEnabled: false }), wx, wy + 0.62, zf + 0.02), blue));
    put("trim", paint(at(new THREE.BoxGeometry(1.4, 0.1, 0.14), wx, wy + 0.62, zf + 0.07), trim));
    // shutters
    for (const s of [-1, 1]) put("trim", paint(at(new THREE.BoxGeometry(0.42, 1.12, 0.06), wx + s * 0.86, wy, zf + 0.04), blue));
    // window box with flowers
    put("wood", at(new THREE.BoxGeometry(1.1, 0.18, 0.25), wx, wy - 0.78, zf + 0.15));
    for (let f = 0; f < 5; f++) put("plants", paint(at(new THREE.SphereGeometry(0.09, 6, 4), wx - 0.4 + f * 0.2, wy - 0.62, zf + 0.15), ["#e8392f", "#ffd23f", "#f2f2f2", "#d94fa8"][Math.floor(rng() * 4)]));
  }
  // chimney + gable window
  put("stone", paint(at(new THREE.BoxGeometry(0.6, 1.6, 0.6), 1.4, 0.5 + H + 1.4, -0.6), "#a49c8f"));
  put("glass", at(new THREE.CircleGeometry(0.32, 16), 0, 0.5 + H + 0.9, D / 2 + 0.03 - 0.0));
  put("trim", paint(at(new THREE.TorusGeometry(0.36, 0.06, 6, 16), 0, 0.5 + H + 0.9, D / 2 + 0.06), trim));
  // ridge carving
  put("wood", at(new THREE.BoxGeometry(0.16, 0.16, W + 1.2), 0, 0.5 + H + roofH - 0.05, 0, Math.PI / 2));
}

/* ---------- sky & backdrop ---------- */

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sunDir: { value: new THREE.Vector3(0.45, 0.42, -0.78).normalize() } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sunDir;
      void main(){
        float h = vDir.y;
        vec3 top = vec3(0.05,0.30,0.78);
        vec3 mid = vec3(0.25,0.56,0.93);
        vec3 hor = vec3(0.74,0.87,0.98);
        vec3 col = mix(hor, mid, smoothstep(0.0, 0.14, h));
        col = mix(col, top, smoothstep(0.14, 0.6, h));
        col = mix(col, vec3(0.78,0.86,0.9), smoothstep(0.0,-0.1,h));
        float s = max(dot(vDir, sunDir), 0.0);
        col += vec3(1.0,0.86,0.6) * pow(s, 12.0) * 0.35 + vec3(1.0,0.95,0.85) * pow(s, 400.0) * 2.0;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat);
  m.renderOrder = -10;
  return m;
}

/* ---------- terrain ---------- */

/** seeded 2D gradient noise in roughly [-1, 1] */
function gradientNoise(seed: number) {
  const r = mulberry32(seed);
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const a = r() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (ix: number, iy: number, x: number, y: number) => { const h = perm[(ix & 255) + perm[iy & 255]]; return gx[h] * x + gy[h] * y; };
  return (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const u = fade(fx), v = fade(fy);
    const a = dot(ix, iy, fx, fy), b = dot(ix + 1, iy, fx - 1, fy);
    const c = dot(ix, iy + 1, fx, fy - 1), d = dot(ix + 1, iy + 1, fx - 1, fy - 1);
    return 1.41 * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
  };
}

/** ridged multifractal: sharp crests and gullies, 0..~1 */
function ridged(n: (x: number, y: number) => number, x: number, y: number, oct = 6) {
  let sum = 0, amp = 0.55, f = 1, w = 1;
  for (let o = 0; o < oct; o++) {
    let v = 1 - Math.abs(n(x * f, y * f));
    v *= v; v *= w;
    w = THREE.MathUtils.clamp(v * 1.8, 0, 1);
    sum += v * amp; f *= 2.07; amp *= 0.5;
  }
  return sum;
}

interface RangeOpts {
  seed: number; z0: number; z1: number; width: number; nx: number; nz: number;
  height: number; base: number; scale: number;
  /** half-width of the V-shaped valley the road runs into (0 = none) */
  valley: number; valleyFloor: number;
  snow: number; haze: number; forest: [string, string]; rock: [string, string];
  /** dominant summits: [x, relative height, radius] */
  peaks?: [number, number, number][];
}

/** a mountain range as a real heightfield with baked light and aerial haze (cheap: unlit material) */
function mountainRange(o: RangeOpts) {
  const n = gradientNoise(o.seed), mask = gradientNoise(o.seed + 1);
  const depth = o.z0 - o.z1;
  const heightAt = (x: number, z: number) => {
    const t = THREE.MathUtils.clamp((o.z0 - z) / depth, 0, 1);
    const env = THREE.MathUtils.smoothstep(t, 0, 0.55) * (1 - 0.25 * THREE.MathUtils.smoothstep(t, 0.8, 1));
    let massif = 0.5 + 0.4 * mask(x / (o.scale * 3.1), 3.7);
    for (const [px, ph, pr] of o.peaks ?? []) massif += ph * Math.exp(-(((x - px) / pr) ** 2));
    const v = o.valley > 0 ? o.valleyFloor + (1 - o.valleyFloor) * THREE.MathUtils.smoothstep(Math.abs(x), o.valley * 0.15, o.valley) : 1;
    return o.base + o.height * env * massif * v * ridged(n, x / o.scale, z / o.scale);
  };
  const g = new THREE.PlaneGeometry(o.width, depth, o.nx, o.nz);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, (o.z0 + o.z1) / 2);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const nrm = g.getAttribute("normal");
  const cols = new Float32Array(pos.count * 3);
  const L = new THREE.Vector3(0.82, 0.48, 0.3).normalize(); // low side light carves the ridges
  const [f0, f1] = o.forest.map(C), [r0, r1] = o.rock.map(C);
  const snow = C("#f4f8ff"), snowShade = C("#9fb6d6"), haze = C("#b4d0ee");
  const c = new THREE.Color(), nv = new THREE.Vector3();
  const tree = gradientNoise(o.seed + 7);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    nv.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
    const slope = 1 - nv.y; // 0 flat .. 1 vertical
    const line = o.snow + 18 * tree(x / 40, z / 40);
    // forest up to a ragged tree line, rock above and on steep faces, snow on the gentler high ground
    const rockT = THREE.MathUtils.smoothstep(y, line * 0.45, line * 0.75) + THREE.MathUtils.smoothstep(slope, 0.42, 0.62);
    c.copy(f0).lerp(f1, 0.5 + 0.5 * tree(x / 9, z / 9));
    c.lerp(r0.clone().lerp(r1, THREE.MathUtils.clamp(y / (o.base + o.height), 0, 1)), THREE.MathUtils.clamp(rockT, 0, 1));
    const lit = 0.32 + 1.05 * Math.max(0, nv.dot(L)) + 0.12 * nv.y;
    const snowy = y > line && slope < 0.46 + 0.14 * tree(x / 13, z / 13);
    if (snowy) c.copy(snowShade).lerp(snow, THREE.MathUtils.clamp((lit - 0.6) * 1.6, 0, 1));
    else c.multiplyScalar(lit);
    // aerial perspective: farther and lower is hazier
    const far = THREE.MathUtils.clamp((o.z0 - z) / depth, 0, 1);
    c.lerp(haze, THREE.MathUtils.clamp(o.haze * (0.75 + 0.5 * far) + 0.12 * (1 - THREE.MathUtils.clamp(y / 60, 0, 1)) * o.haze * 4, 0, 0.9));
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  // light is baked into the colours; the range is cut into ~320 m sections sharing one vertex buffer,
  // so the parts beside the view are frustum-culled (a narrow phone screen sees about a third of it)
  const color = new THREE.BufferAttribute(cols, 3);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const index = g.getIndex()!, mesh = new THREE.Group(), sections = Math.max(1, Math.round(o.width / 320));
  for (let k = 0; k < sections; k++) {
    const c0 = Math.floor((k * o.nx) / sections), c1 = Math.floor(((k + 1) * o.nx) / sections);
    const ids: number[] = [];
    for (let iz = 0; iz < o.nz; iz++) for (let ix = c0; ix < c1; ix++) for (let j = 0; j < 6; j++) ids.push(index.getX((iz * o.nx + ix) * 6 + j));
    const part = new THREE.BufferGeometry();
    part.setAttribute("position", pos);
    part.setAttribute("color", color);
    part.setIndex(ids);
    // bounds of this section only: computeBoundingBox() would measure the whole shared buffer
    part.boundingBox = new THREE.Box3();
    for (const id of ids) part.boundingBox.expandByPoint(tmpV.fromBufferAttribute(pos, id));
    mesh.add(new THREE.Mesh(part, mat));
  }
  return { mesh, heightAt };
}

function ridge(rng: Rng, opts: { z: number; width: number; height: number; base: number; seg: number; colors: [string, string, string]; snow: number; haze: number; depth: number }) {
  const { width, seg } = opts;
  const freqs = Array.from({ length: 5 }, (_, i) => ({ f: (0.004 + rng() * 0.004) * (i + 1) ** 1.35, p: rng() * 10, a: 1 / (i + 1) ** 1.2 }));
  const heightAt = (x: number) => {
    let h = 0;
    for (const q of freqs) h += Math.sin(x * q.f + q.p) * q.a;
    return opts.base + (h * 0.5 + 0.6) * opts.height;
  };
  const rows = 8;
  const g = new THREE.PlaneGeometry(width, 1, seg, rows);
  const pos = g.getAttribute("position");
  const cols = new Float32Array(pos.count * 3);
  const [low, rock, snow] = opts.colors.map((c) => C(c));
  const hazeCol = C("#a9c8ea");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const v = pos.getY(i) + 0.5; // 0 bottom .. 1 top
    const top = heightAt(x);
    const y = -10 + v * (top + 10);
    const zz = opts.z - (1 - v) * opts.depth * -1 + Math.sin(x * 0.05) * 6 * (1 - v);
    pos.setXYZ(i, x + (rng() - 0.5) * 3 * (1 - v), y + (v > 0 && v < 1 ? (rng() - 0.5) * 6 : 0), zz + v * -opts.depth);
    const t = y / (opts.base + opts.height);
    let c = low.clone().lerp(rock, THREE.MathUtils.smoothstep(t, 0.25, 0.65));
    if (y > opts.snow + Math.sin(x * 0.08) * 12 + (rng() - 0.5) * 8) c = snow.clone();
    c.lerp(hazeCol, opts.haze);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, flatShading: true }));
  return m;
}

/* ---------- wind material ---------- */

export const windUniforms = { uTime: { value: 0 } };

/** `fade`: small ground props sink into the ground between these distances (m) — beyond that they are
 *  under a pixel, so they cost no fragments, and the far copy of the road can leave them out without a pop */
function windMaterial(base: THREE.MeshStandardMaterialParameters, amp: number, from: number, foliage = false, fade?: [number, number]) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, ...base });
  m.onBeforeCompile = (sh) => {
    // foliage cards carry volume normals: both sides of a card must shade the same, so no flip on back faces
    if (foliage) sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>",
      THREE.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", ""));
    sh.uniforms.uTime = windUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float hgt = max(position.y - ${from.toFixed(2)}, 0.0);
        float w = sin(uTime * 1.7 + position.x * 0.35 + position.z * 0.22) + 0.5 * sin(uTime * 3.1 + position.z * 0.9);
        transformed.x += w * hgt * hgt * ${amp.toFixed(3)};
        transformed.z += w * hgt * hgt * ${(amp * 0.6).toFixed(3)};${fade ? `
        float camD = distance((modelMatrix * vec4(transformed, 1.0)).xyz, cameraPosition);
        transformed.y *= smoothstep(${fade[1].toFixed(1)}, ${fade[0].toFixed(1)}, camD);` : ""}`);
  };
  return m;
}

/* ---------- world ---------- */

/** small plants shrink into the ground between these distances (m); copy -2 is never nearer than ~100 m */
const FADE: [number, number] = [75, 100];
const cullBox = new THREE.Box3();

export interface WorldQuality { grass: number; flowers: number }

export class World {
  readonly root = new THREE.Group();
  readonly scrolling = new THREE.Group();
  private stripTextures: { tex: THREE.Texture; metersPerRepeat: number }[] = [];
  private laneLines = new Map<number, THREE.Mesh[]>();
  private clouds: THREE.Sprite[] = [];
  private chunks: Chunk[] = [];
  /** backdrop parts (mountain sections, forest stands) culled against the view by exact boxes */
  private statics: { obj: THREE.Object3D; box: THREE.Box3 }[] = [];
  readonly sky: THREE.Mesh;
  scroll = 0;

  constructor(private quality: WorldQuality) {
    this.sky = makeSky();
    this.root.add(this.sky, this.scrolling);
    this.buildGround();
    this.buildBackdrop();
    this.buildTiles();
    this.buildLaneLines();
    this.setLanes(2);
  }

  private strip(width: number, x: number, y: number, tex: THREE.Texture, metersPerRepeat: number, opts: THREE.MeshStandardMaterialParameters = {}) {
    const len = 520;
    // narrow painted lines keep the whole texture across their width
    tex.repeat.set(width < 1 ? 1 : width / metersPerRepeat, len / metersPerRepeat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(width, len), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, ...opts }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, -len / 2 + 40);
    m.receiveShadow = true;
    this.root.add(m);
    if (!this.stripTextures.some((s) => s.tex === tex)) this.stripTextures.push({ tex, metersPerRepeat });
    return m;
  }

  private buildGround() {
    this.strip(2 * ROAD_HALF, 0, 0.0, T.asphaltTexture(), 6, { roughness: 0.88 });
    this.strip(1.2, -(ROAD_HALF + 0.6), 0.005, T.gravelTexture(), 2.5);
    this.strip(1.2, ROAD_HALF + 0.6, 0.005, T.gravelTexture(), 2.5);
    for (const s of [-1, 1]) this.strip(400, s * (ROAD_HALF + 1.2 + 200), -0.02, T.grassTexture(), 9, { color: "#cfe8b0" });
    // solid edge lines
    for (const s of [-1, 1]) {
      const t = T.lineTexture(false);
      this.strip(0.2, s * (ROAD_HALF - 0.28), 0.012, t, 4, { transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
    }
  }

  /** dashed lines between lanes, for both layouts, built once; setLanes() only toggles them */
  private buildLaneLines() {
    const t = T.lineTexture(true);
    for (const [n, xs] of [[2, [0]], [3, [-1.43, 1.43]]] as const) {
      this.laneLines.set(n, xs.map((x) => this.strip(0.18, x, 0.012, t, 6, { transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 })));
    }
  }

  setLanes(n: number) {
    for (const [k, lines] of this.laneLines) for (const m of lines) m.visible = k === n;
  }

  private buildBackdrop() {
    const rng = mulberry32(77);
    // three layers like the reference: blue snowy peaks far away, forested mountains, green foothills
    const far = mountainRange({ seed: 11, z0: -600, z1: -860, width: 2600, nx: 420, nz: 70, height: 240, base: 10, scale: 190, peaks: [[-75, 0.6, 110], [160, 0.45, 130], [-360, 0.35, 160], [420, 0.35, 160]],
      valley: 0, valleyFloor: 1, snow: 118, haze: 0.13, forest: ["#2f5a4e", "#3f6a58"], rock: ["#2c4674", "#5673a6"] });
    const mid = mountainRange({ seed: 23, z0: -420, z1: -620, width: 2000, nx: 340, nz: 60, height: 175, base: 0, scale: 120, peaks: [[-150, 0.5, 90], [130, 0.4, 80]],
      valley: 70, valleyFloor: 0.2, snow: 118, haze: 0.07, forest: ["#1d4a2a", "#2f6a34"], rock: ["#4a5566", "#6e7a8a"] });
    const hills = mountainRange({ seed: 37, z0: -250, z1: -430, width: 1500, nx: 260, nz: 50, height: 70, base: -1, scale: 90,
      valley: 45, valleyFloor: 0.1, snow: 999, haze: 0.05, forest: ["#2c6431", "#4b8a3a"], rock: ["#5d7a4a", "#6f8a58"] });
    const trees = this.treeline(rng, hills.heightAt);
    this.root.add(far.mesh, mid.mesh, hills.mesh, trees);
    for (const part of [...far.mesh.children, ...mid.mesh.children, ...hills.mesh.children, ...trees.children] as THREE.Mesh[]) {
      part.frustumCulled = false; // World.cull() tests the exact box, three's bounding sphere is too loose here
      this.statics.push({ obj: part, box: (part as THREE.InstancedMesh).boundingBox ?? part.geometry.boundingBox! });
    }
    // side hills so a wide screen never sees the edge of the world
    for (const s of [-1, 1]) {
      const h = ridge(rng, { z: 0, width: 600, height: 40, base: 5, seg: 80, colors: ["#3d7a37", "#55893c", "#6b9a4a"], snow: 999, haze: 0.1, depth: 30 });
      h.rotation.y = s * Math.PI / 2;
      h.position.set(s * 230, 0, -150);
      this.root.add(h);
    }
    // fair-weather cumulus: a high row behind the peaks and a few lower ones in front of them
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.SpriteMaterial({ map: T.cloudTexture(100 + i), fog: false, depthWrite: false, transparent: true, opacity: 0.96 });
      const sp = new THREE.Sprite(mat);
      // all behind the summits and above them, so they frame the peaks instead of hiding them
      const high = i >= 9;
      const w = high ? 220 + rng() * 160 : 260 + rng() * 200;
      sp.scale.set(w, w / 2, 1);
      sp.position.set(-700 + rng() * 1400, high ? 420 + rng() * 160 : 300 + rng() * 120, -980 - rng() * 120);
      this.clouds.push(sp);
      this.root.add(sp);
    }
  }

  /** dense dark spruce forest on the foothills: a few thousand instanced cones in six stands across x */
  private treeline(rng: Rng, hillAt: (x: number, z: number) => number) {
    const n = 2600;
    // two stacked tiers read as a spruce even far away
    // open-ended: the bottom caps are buried or edge-on from the road, half the triangles for nothing
    const g = mergeGeometries([
      new THREE.ConeGeometry(1, 0.62, 7, 1, true).translate(0, 0.31, 0),
      new THREE.ConeGeometry(0.72, 0.62, 7, 1, true).translate(0, 0.66, 0),
    ].map((x) => x.toNonIndexed()))!;
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ flatShading: true, fog: false });
    const hazeC = C("#a9c6e2");
    // buckets across x, so the stands beside a narrow view are frustum-culled
    const edges = [-200, -90, 0, 90, 200];
    const buckets = Array.from({ length: edges.length + 1 }, () => [] as { m: THREE.Matrix4; c: THREE.Color }[]);
    const q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      // bands left and right of the valley, thinning out towards the centre where the road runs
      const side = rng() < 0.5 ? -1 : 1;
      const z = -120 - rng() * 290;
      const x = side * (28 + Math.pow(rng(), 0.8) * 330);
      const ground = z < -250 ? hillAt(x, z) : 0;
      if (ground > 48) { i--; continue; } // no forest on the bare tops
      const h = (8 + rng() * 9) * (1 + Math.min(0.8, (Math.abs(x) - 28) / 200));
      p.set(x, ground - 0.8, z);
      sc.set(h * 0.32, h, h * 0.32);
      const col = new THREE.Color().setHSL(0.36 + rng() * 0.05, 0.38 + rng() * 0.15, 0.15 + rng() * 0.08);
      col.lerp(hazeC, THREE.MathUtils.clamp((-z - 120) / 600, 0, 0.45)); // aerial perspective instead of the road fog
      const k = edges.findIndex((e) => x < e);
      buckets[k < 0 ? edges.length : k].push({ m: new THREE.Matrix4().compose(p, q, sc), c: col });
    }
    const group = new THREE.Group();
    for (const list of buckets) {
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((t, i) => { mesh.setMatrixAt(i, t.m); mesh.setColorAt(i, t.c); });
      mesh.computeBoundingBox();
      group.add(mesh);
    }
    return group;
  }

  private buildTiles() {
    const rng = mulberry32(2024);
    const b = new Batcher();
    const pines = Array.from({ length: 4 }, () => pineGeo(rng));
    const birches = Array.from({ length: 3 }, () => birchGeo(rng));
    const bushes = Array.from({ length: 3 }, () => bushGeo(rng));
    const suns = Array.from({ length: 3 }, () => sunflowerGeo(rng));
    const flowers = [flowerGeo("daisy", rng), flowerGeo("lupine", rng), flowerGeo("poppy", rng), flowerGeo("daisy", rng)];
    const grass = Array.from({ length: 3 }, () => grassClumpGeo(rng));
    const fence = fenceSegment();
    const stones = Array.from({ length: 4 }, () => stoneGeo(rng));

    {
      // one tile, placed at every copy offset → seamless loop
      const r = mulberry32(99);
      const z0 = 0;
      const Z = () => z0 - r() * TILE;
      const side = () => (r() < 0.5 ? -1 : 1);
      // fences: left full, right with gaps
      for (const s of [-1, 1]) {
        for (let z = 0; z < TILE; z += 2.4) {
          if (s === 1 && ((z > 30 && z < 44) || z > 84)) continue;
          b.add("wood", at(fence, s * (ROAD_HALF + 1.35), 0, z0 - z));
        }
      }
      // stone wall on the right
      for (let z = 31; z < 44; z += 0.55) {
        for (let y = 0; y < 3; y++) b.add("vc", at(stones[(Math.floor(z * 3) + y) % 4], ROAD_HALF + 1.55, 0.18 + y * 0.3, z0 - z, r() * 6, [0.32, 0.2, 0.3]));
      }
      // houses
      addHouse(b, 15.5, z0 - 20, -Math.PI / 2 + 0.25, r);
      addHouse(b, -17, z0 - 64, Math.PI / 2 - 0.2, r);
      addHouse(b, 24, z0 - 78, -Math.PI / 2 + 0.1, r);
      // signpost
      {
        const sx = -(ROAD_HALF + 0.9), sz = z0 - 52;
        b.add("wood", at(new THREE.BoxGeometry(0.16, 2.9, 0.16), sx, 1.45, sz));
        ["s0", "s1", "s2"].forEach((k, i) => {
          const g = new THREE.BoxGeometry(1.7, 0.42, 0.07);
          b.add(k, at(g, sx + 0.55, 2.5 - i * 0.55, sz, 0.35 - i * 0.12));
        });
      }
      // trees
      // dense spruce stands like an Altai valley: many close to the fence, big ones further out
      for (let i = 0; i < 84; i++) {
        const s = side(), x = s * (7.6 + Math.pow(r(), 1.7) * 48), z = Z();
        if (Math.abs(x) < 26 && ((x > 0 && Math.abs(z - (z0 - 20)) < 7) || (x < 0 && Math.abs(z - (z0 - 64)) < 7) || (x > 0 && Math.abs(z - (z0 - 78)) < 8))) continue;
        const pine = pines[i % 4], ry = r() * 6, sc = (0.75 + r() * 0.7) * (1 + Math.min(0.8, (Math.abs(x) - 7.6) / 40));
        b.add("trees", at(pine.solid, x, 0, z, ry, sc));
        b.add("needles", at(pine.cards, x, 0, z, ry, sc));
      }
      for (let i = 0; i < 16; i++) {
        const s = side(), x = s * (7.2 + r() * 14), z = Z();
        const birch = birches[i % 3], ry = r() * 6, sc = 0.8 + r() * 0.5;
        b.add("trees", at(birch.solid, x, 0, z, ry, sc));
        b.add("leaves", at(birch.cards, x, 0, z, ry, sc));
      }
      for (let i = 0; i < 26; i++) {
        const s = side();
        b.add("plants", at(bushes[i % 3], s * (6.4 + r() * 10), 0, Z(), r() * 6, 0.7 + r() * 0.6));
      }
      for (let i = 0; i < 4; i++) b.add("vc", at(stones[i], side() * (7 + r() * 8), 0.2, Z(), r() * 6, [0.7 + r(), 0.5, 0.6 + r() * 0.5]));
      // small boulders right by the road edge, in the foreground
      for (let i = 0; i < 14; i++) b.add("vc", at(stones[i % 4], side() * (ROAD_HALF + 1.0 + r() * 0.5), 0.05, Z(), r() * 6, [0.22 + r() * 0.25, 0.14 + r() * 0.1, 0.2 + r() * 0.2]));
      // sunflowers in clusters along the right fence & near houses
      for (let c = 0; c < 5; c++) {
        const s = c % 2 ? 1 : -1, cz = Z();
        for (let i = 0; i < 7; i++) b.add("plants", at(suns[i % 3], s * (ROAD_HALF + 1.9 + r() * 1.6), 0, cz - r() * 4, (s > 0 ? -0.3 : 0.3) + (r() - 0.5) * 0.6, 0.85 + r() * 0.3));
      }
      // small flowers & grass
      const nf = this.quality.flowers;
      for (let i = 0; i < nf; i++) {
        const s = side(), x = s * (ROAD_HALF + 1.6 + Math.pow(r(), 1.8) * 16);
        b.add("plants", at(flowers[i % 4], x, 0, Z(), r() * 6, 0.8 + r() * 0.6));
      }
      const ng = this.quality.grass;
      for (let i = 0; i < ng; i++) {
        const s = side(), x = s * (ROAD_HALF + 1.25 + Math.pow(r(), 1.6) * 22);
        b.add("grass", at(grass[i % 3], x, 0, Z(), r() * 6, 0.8 + r() * 0.9));
      }
    }

    const wood = new THREE.MeshStandardMaterial({ map: T.woodTexture(), roughness: 0.85, vertexColors: true });
    const sign = (t: string) => new THREE.MeshStandardMaterial({ map: T.signTexture(t), roughness: 0.8, vertexColors: true });
    const mats: Record<string, THREE.Material> = {
      vc: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      wood,
      trees: windMaterial({}, 0.0012, 2),
      needles: windMaterial({ map: T.needleTexture(), alphaTest: 0.45, side: THREE.DoubleSide }, 0.0012, 2, true),
      leaves: windMaterial({ map: T.leafClusterTexture(), alphaTest: 0.45, side: THREE.DoubleSide }, 0.002, 2, true),
      plants: windMaterial({}, 0.05, 0.1, false, FADE),
      grass: windMaterial({ side: THREE.DoubleSide }, 0.35, 0, false, FADE),
      log: new THREE.MeshStandardMaterial({ map: T.logWallTexture(), roughness: 0.85, vertexColors: true }),
      roof: new THREE.MeshStandardMaterial({ map: T.roofTexture(), roughness: 0.8, vertexColors: true }),
      trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }),
      stone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      glass: new THREE.MeshStandardMaterial({ color: "#1d3c5e", roughness: 0.15, metalness: 0.3, emissive: "#0e2238", vertexColors: true }),
      s0: sign("АЛТАЙ"), s1: sign("СЛОВА"), s2: sign("ПРИКЛЮЧЕНИЯ"),
    };
    (mats.roof as THREE.MeshStandardMaterial).map!.repeat.set(1.5, 1.5);
    const { group, chunks } = b.build(mats, {
      copies: COPIES,
      // the farthest copy is always beyond the fade distance of small plants
      skip: (key, copy) => copy === COPIES[COPIES.length - 1] && (key === "plants" || key === "grass"),
      shadow: ["wood", "trees", "needles", "leaves", "plants", "log", "roof", "vc", "stone", "s0", "s1", "s2", "trim"],
      // foliage cards do not receive shadows: self-shadowing double-sided cards only adds noise
      receive: ["vc", "wood", "trees", "plants", "grass", "log", "roof", "trim", "stone", "glass", "s0", "s1", "s2"],
    });
    // shadows of foliage follow the leaf shapes, not the card quads
    group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.alphaTest > 0 && m.map) (o as THREE.Mesh).customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.map, alphaTest: m.alphaTest });
    });
    this.scrolling.add(group);
    this.chunks = chunks;
  }

  /** show only cells in the view frustum; cells outside it still cast shadows when they reach the shadow map.
   *  Layer 1 is seen by the shadow camera only. */
  cull(view: THREE.Frustum, shadow: THREE.Frustum) {
    for (const s of this.statics) s.obj.visible = view.intersectsBox(s.box);
    const dz = this.scrolling.position.z;
    for (const c of this.chunks) {
      cullBox.min.set(c.box.min.x, c.box.min.y, c.box.min.z + dz);
      cullBox.max.set(c.box.max.x, c.box.max.y, c.box.max.z + dz);
      const seen = view.intersectsBox(cullBox);
      const lit = shadow.intersectsBox(cullBox);
      for (const { mesh, cast } of c.meshes) {
        mesh.castShadow = cast && lit;
        mesh.visible = seen || mesh.castShadow;
        mesh.layers.set(seen ? 0 : 1);
      }
    }
  }

  /** advance the world towards the runner by `d` meters */
  advance(d: number, time: number, dt: number) {
    this.scroll += d;
    this.scrolling.position.z = this.scroll % TILE;
    for (const s of this.stripTextures) s.tex.offset.y = this.scroll / s.metersPerRepeat;
    windUniforms.uTime.value = time;
    // slow drift; they wrap far outside even an ultra-wide view (the row is ~1 km away)
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += 0.6 * (1 + (i % 3) * 0.3) * dt;
      if (c.position.x > 1500) c.position.x -= 3000;
    }
  }
}
