import * as THREE from "three";
import { softDot, starTexture } from "./textures";

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; r: number; g: number; b: number; drag: number; grav: number; world: boolean }

/** One pooled point-sprite system; `world` particles scroll with the road. */
const ATTRS = [["position", 3], ["color", 4], ["size", 1]] as const;

class Pool {
  readonly points: THREE.Points;
  private ps: P[] = [];
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array; private col: Float32Array; private size: Float32Array;
  constructor(private max: number, map: THREE.Texture, additive: boolean) {
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 4));
    this.geo.setAttribute("size", new THREE.BufferAttribute(this.size, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: map }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC; uniform float scale;
        void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec4 vC; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC.rgb * t.rgb, vC.a * t.a); }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }
  setScale(h: number) { (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = h * 0.9; }
  emit(p: Omit<P, "life">) { if (this.ps.length < this.max) this.ps.push({ ...p, life: 0 }); }
  update(dt: number, dz: number) {
    let n = 0;
    for (const p of this.ps) {
      p.life += dt;
      if (p.life >= p.max) continue;
      p.vy -= p.grav * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt + (p.world ? dz : 0);
      const k = p.life / p.max, i3 = n * 3, i4 = n * 4;
      this.pos[i3] = p.x; this.pos[i3 + 1] = p.y; this.pos[i3 + 2] = p.z;
      this.col[i4] = p.r; this.col[i4 + 1] = p.g; this.col[i4 + 2] = p.b;
      this.col[i4 + 3] = Math.min(1, (1 - k) * 2) * Math.min(1, p.life * 12);
      this.size[n] = p.size * (1 - k * 0.4);
      this.ps[n] = p;
      n++;
    }
    this.ps.length = n;
    // nothing alive: no draw call and no upload
    this.points.visible = n > 0;
    if (!n) return;
    this.geo.setDrawRange(0, n);
    // upload only the live part of each buffer
    for (const [name, size] of ATTRS) {
      const a = this.geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * size);
      a.needsUpdate = true;
    }
  }
}

export class Fx {
  readonly group = new THREE.Group();
  private sparks = new Pool(400, starTexture(), true);
  private dust = new Pool(200, softDot(64, "rgba(210,195,170,0.45)"), false);
  private confetti = new Pool(300, softDot(32), false);
  private dustT = 0;
  constructor() { this.group.add(this.sparks.points, this.dust.points, this.confetti.points); }
  setViewport(h: number) { this.sparks.setScale(h); this.dust.setScale(h); this.confetti.setScale(h); }

  burst(at: THREE.Vector3, color: THREE.Color, n = 60) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, s = 2 + Math.random() * 5;
      const r = Math.sqrt(1 - u * u);
      this.sparks.emit({ x: at.x + (Math.random() - 0.5) * 2, y: at.y + (Math.random() - 0.5) * 2, z: at.z, vx: Math.cos(a) * r * s, vy: u * s + 2, vz: Math.sin(a) * r * s, max: 0.6 + Math.random() * 0.6, size: 0.25 + Math.random() * 0.3, r: color.r * 0.6 + 0.4, g: color.g * 0.6 + 0.4, b: color.b * 0.6 + 0.4, drag: 2.5, grav: 4, world: false });
    }
  }

  celebrate(at: THREE.Vector3) {
    const cols = [[1, 0.3, 0.3], [1, 0.8, 0.2], [0.3, 0.8, 1], [0.4, 1, 0.5], [0.9, 0.4, 1]];
    for (let i = 0; i < 160; i++) {
      const c = cols[i % cols.length];
      this.confetti.emit({ x: at.x + (Math.random() - 0.5) * 3, y: at.y + 2.5 + Math.random(), z: at.z + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 7, vy: 3 + Math.random() * 5, vz: (Math.random() - 0.5) * 7, max: 2 + Math.random(), size: 0.12 + Math.random() * 0.1, r: c[0], g: c[1], b: c[2], drag: 1.6, grav: 5, world: false });
    }
  }

  /** dust puffs under the runner's feet while running */
  footDust(x: number, speed: number, dt: number) {
    if (speed < 1) return;
    this.dustT += dt * speed * 0.6;
    while (this.dustT > 1) {
      this.dustT -= 1;
      this.dust.emit({ x: x + (Math.random() - 0.5) * 0.4, y: 0.08, z: 0.1, vx: (Math.random() - 0.5) * 0.8, vy: 0.3 + Math.random() * 0.3, vz: 1.6, max: 0.45 + Math.random() * 0.25, size: 0.18 + Math.random() * 0.14, r: 0.85, g: 0.8, b: 0.72, drag: 2, grav: -0.2, world: false });
    }
  }

  /** a puff of road dust when he trips */
  scuff(x: number) {
    for (let i = 0; i < 16; i++) {
      this.dust.emit({ x: x + (Math.random() - 0.5) * 0.6, y: 0.1, z: (Math.random() - 0.5) * 0.6, vx: (Math.random() - 0.5) * 3, vy: 0.4 + Math.random() * 0.9, vz: 0.5 + Math.random() * 2.2, max: 0.5 + Math.random() * 0.35, size: 0.2 + Math.random() * 0.18, r: 0.85, g: 0.8, b: 0.72, drag: 2.4, grav: 1.2, world: false });
    }
  }

  update(dt: number, dz: number) {
    this.sparks.update(dt, dz); this.dust.update(dt, dz); this.confetti.update(dt, 0);
  }
}
