// Slims the full-detail hero glb for the game.
//   node tools/slim_hero.mjs <full-detail.glb> <out.glb>
// Input is the full-detail export (git show 23155f2:public/assets/hero.glb).
// - body: meshopt edge collapse onto existing vertices, so skin weights and morph deltas stay valid;
//   every vertex a face morph moves is locked, the head keeps more detail than the body
// - backpack: same simplifier, then the solid-colour materials go into one palette material
//   (BP_MainCanvas and Charm_Orange stay apart: the game recolours them)
import { NodeIO, TextureInfo } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, joinPrimitives, palette, prune, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [input, output] = process.argv.slice(2);
const env = (k, d) => (process.env[k] !== undefined ? Number(process.env[k]) : d);
const NECK = env('NECK', 0.56);          // model units (positions are normalised to -1..1)
const HEAD_TRIS = env('HEAD_TRIS', 12000);
const BODY_TRIS = env('BODY_TRIS', 18000);
const HEAD_ERR = env('HEAD_ERR', 0.0015);
const BODY_ERR = env('BODY_ERR', 0.003);
const PACK_RATIO = env('PACK_RATIO', 0.35);
const PACK_ERR = env('PACK_ERR', 0.003);
const KEEP = new Set(['BP_MainCanvas', 'Charm_Orange']);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);

const floats = (acc, size) => {
  const n = acc.getCount(), out = new Float32Array(n * size), el = [];
  for (let i = 0; i < n; i++) { acc.getElement(i, el); for (let k = 0; k < size; k++) out[i * size + k] = el[k]; }
  return out;
};
const tris = (p) => p.getIndices().getCount() / 3;

/** Simplifies a set of triangles of one primitive onto its existing vertices. */
function simplify(prim, idx, target, err, lock, flags) {
  const pos = floats(prim.getAttribute('POSITION'), 3);
  const nrm = floats(prim.getAttribute('NORMAL'), 3);
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const uv = uvAcc ? floats(uvAcc, 2) : null;
  const n = pos.length / 3, stride = uv ? 5 : 3;
  const attrs = new Float32Array(n * stride);
  for (let i = 0; i < n; i++) {
    attrs.set(nrm.subarray(i * 3, i * 3 + 3), i * stride);
    if (uv) attrs.set(uv.subarray(i * 2, i * 2 + 2), i * stride + 3);
  }
  const weights = uv ? [0.5, 0.5, 0.5, 1, 1] : [0.5, 0.5, 0.5];
  const [out, e] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attrs, stride, weights, lock,
    Math.floor(target) * 3, err, ['ErrorAbsolute', ...flags]);
  return [out, e];
}

/** Flat-shaded part (every triangle has its own corners): weld by position, smooth its normals, drop the copies. */
function weldFlat(prim, idx) {
  const pos = floats(prim.getAttribute('POSITION'), 3);
  const remap = MeshoptSimplifier.generatePositionRemap(pos, 3);
  for (let i = 0; i < idx.length; i++) idx[i] = remap[idx[i]];
  const acc = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const e1 = [0, 1, 2].map((k) => pos[b + k] - pos[a + k]), e2 = [0, 1, 2].map((k) => pos[c + k] - pos[a + k]);
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    for (const v of [a, b, c]) { acc[v] += nx; acc[v + 1] += ny; acc[v + 2] += nz; }
  }
  const normal = prim.getAttribute('NORMAL');
  for (let v = 0; v < acc.length; v += 3) {
    const l = Math.hypot(acc[v], acc[v + 1], acc[v + 2]);
    if (l > 0) normal.setElement(v / 3, [acc[v] / l, acc[v + 1] / l, acc[v + 2] / l]);
  }
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(prim.getIndices().getBuffer()));
  compactPrimitive(prim);
  return new Uint32Array(prim.getIndices().getArray());
}

for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial()?.getName() ?? '';
    const before = tris(prim);
    const idx = new Uint32Array(prim.getIndices().getArray());
    let result;
    if (prim.listTargets().length) {
      const n = prim.getAttribute('POSITION').getCount();
      const lock = new Uint8Array(n), el = [];
      for (const t of prim.listTargets()) {
        const d = t.getAttribute('POSITION');
        for (let v = 0; v < n; v++) { d.getElement(v, el); if (Math.hypot(el[0], el[1], el[2]) > 1e-5) lock[v] = 1; }
      }
      const pos = floats(prim.getAttribute('POSITION'), 3);
      const head = [], body = [];
      for (let t = 0; t < idx.length; t += 3) {
        const up = pos[idx[t] * 3 + 1] > NECK && pos[idx[t + 1] * 3 + 1] > NECK && pos[idx[t + 2] * 3 + 1] > NECK;
        (up ? head : body).push(idx[t], idx[t + 1], idx[t + 2]);
      }
      // LockBorder keeps the neck cut watertight between the two halves
      const [h, he] = simplify(prim, new Uint32Array(head), HEAD_TRIS, HEAD_ERR, lock, ['LockBorder']);
      const [b, be] = simplify(prim, new Uint32Array(body), BODY_TRIS, BODY_ERR, lock, ['LockBorder']);
      console.log(`  head ${head.length / 3} -> ${h.length / 3} (err ${he.toFixed(5)}), body ${body.length / 3} -> ${b.length / 3} (err ${be.toFixed(5)}), locked ${lock.reduce((a, v) => a + v, 0)} verts`);
      result = new Uint32Array(h.length + b.length); result.set(h); result.set(b, h.length);
    } else {
      const flat = !KEEP.has(name) && prim.getAttribute('POSITION').getCount() > before * 1.6;
      [result] = simplify(prim, flat ? weldFlat(prim, idx) : idx, before * PACK_RATIO, PACK_ERR, null, []);
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(result).setBuffer(prim.getIndices().getBuffer()));
    compactPrimitive(prim);
    const n = prim.getAttribute('POSITION').getCount();
    if (n <= 65534) prim.getIndices().setArray(new Uint16Array(prim.getIndices().getArray()));
    console.log(`${mesh.getName()} ${name}: ${before} -> ${tris(prim)} tris, ${n} verts`);
  }
}

// palette: a stand-in texture keeps the recoloured materials out of it, then goes away
const dummy = doc.createTexture('keep');
for (const m of doc.getRoot().listMaterials()) if (KEEP.has(m.getName())) m.setBaseColorTexture(dummy);
await doc.transform(palette({ min: 2 }));
for (const m of doc.getRoot().listMaterials()) if (KEEP.has(m.getName())) m.setBaseColorTexture(null);
dummy.dispose();
for (const t of doc.getRoot().listTextures()) if (t.getMimeType() === 'image/png') console.log('palette texture', t.getName(), t.getImage().byteLength, 'B');
// one draw call per material: join() skips skinned meshes, so join by hand
for (const mesh of doc.getRoot().listMeshes()) {
  const groups = new Map();
  for (const p of mesh.listPrimitives()) groups.set(p.getMaterial(), [...(groups.get(p.getMaterial()) ?? []), p]);
  for (const prims of groups.values()) {
    if (prims.length < 2) continue;
    const joined = joinPrimitives(prims);
    for (const p of prims) { mesh.removePrimitive(p); p.dispose(); }
    mesh.addPrimitive(joined);
  }
}
await doc.transform(prune(), reorder({ encoder: MeshoptEncoder }));

for (const mesh of doc.getRoot().listMeshes())
  for (const p of mesh.listPrimitives()) console.log('out', mesh.getName(), p.getMaterial()?.getName(), tris(p), 'tris');
await io.write(output, doc);
