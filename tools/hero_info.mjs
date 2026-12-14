// Prints what the hero glb holds: primitives, triangles, morph targets and how many vertices each one moves.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
await MeshoptDecoder.ready;
const doc = await io.read(process.argv[2]);
const el = [];
for (const mesh of doc.getRoot().listMeshes()) {
  const names = mesh.getExtras().targetNames ?? [];
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const n = pos.getCount();
    const tris = (prim.getIndices()?.getCount() ?? n) / 3;
    const m = prim.getMaterial();
    const f = m?.getBaseColorFactor().map((v) => v.toFixed(2)).join(',');
    console.log(`${mesh.getName()} | ${m?.getName()} | verts ${n} tris ${tris} | color ${f} metal ${m?.getMetallicFactor()} rough ${m?.getRoughnessFactor()} | targets ${prim.listTargets().length} | ${pos.getComponentType()} norm ${pos.getNormalized()}`);
    const moved = new Uint8Array(n);
    prim.listTargets().forEach((t, i) => {
      const d = t.getAttribute('POSITION');
      let c = 0, mx = 0;
      for (let v = 0; v < n; v++) {
        d.getElement(v, el);
        const len = Math.hypot(el[0], el[1], el[2]);
        mx = Math.max(mx, len);
        if (len > 1e-5) { c++; moved[v] = 1; }
      }
      console.log(`   target ${names[i]} moves ${c} verts, max ${mx.toFixed(4)} attrs ${t.listSemantics().join(',')}`);
    });
    if (prim.listTargets().length) {
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let c = 0;
      for (let v = 0; v < n; v++) if (moved[v]) { c++; pos.getElement(v, el); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], el[k]); hi[k] = Math.max(hi[k], el[k]); } }
      console.log(`   moved total ${c} verts, box ${lo.map((v) => v.toFixed(3))} .. ${hi.map((v) => v.toFixed(3))}`);
    }
  }
}
for (const node of doc.getRoot().listNodes()) if (node.getMesh()) console.log('node', node.getName(), 'scale', node.getScale(), 'tr', node.getTranslation());
