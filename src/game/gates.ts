import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { chevronTexture, woodTexture } from "./textures";

export const LANE_X: Record<number, number[]> = { 2: [-1.95, 1.95], 3: [-2.86, 0, 2.86] };
const ARCH_W: Record<number, number> = { 2: 3.65, 3: 2.75 };

const NEUTRAL = new THREE.Color("#7fd3ff");
const GOOD = new THREE.Color("#4dff7a");
const BAD = new THREE.Color("#ff6a4d");

const woodMat = new THREE.MeshStandardMaterial({ map: woodTexture("#a8703b"), roughness: 0.6, metalness: 0.0 });
const darkWood = new THREE.MeshStandardMaterial({ map: woodTexture("#6e4423"), roughness: 0.7 });
const stoneMat = new THREE.MeshStandardMaterial({ color: "#a59c8e", roughness: 0.9 });
const chevTex = chevronTexture();

function panelMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uColor: { value: NEUTRAL.clone() }, uTime: { value: 0 }, uOpen: { value: 0 }, uFlash: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec2 vUv; uniform vec3 uColor; uniform float uTime; uniform float uOpen; uniform float uFlash;
      void main(){
        vec2 c = vUv - 0.5;
        float edge = smoothstep(0.32, 0.5, max(abs(c.x)*1.0, abs(c.y)*0.9));
        float shimmer = smoothstep(0.0, 0.04, abs(fract(vUv.x*1.4 + vUv.y*0.9 - uTime*0.25) - 0.5) - 0.44);
        float sweep = 1.0 - smoothstep(0.0, 0.08, abs(fract(vUv.y*0.5 - uTime*0.35) - 0.5));
        vec3 col = uColor * (0.55 + 0.9*edge) + vec3(1.0)*shimmer*0.25 + uColor*sweep*0.15;
        float a = 0.42 + edge*0.45 + shimmer*0.1;
        col += uColor * uFlash * 1.5;
        a = mix(a, a*0.0, uOpen);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export class Gate {
  readonly group = new THREE.Group();
  readonly panel: THREE.Mesh;
  readonly panelMat: THREE.ShaderMaterial;
  readonly gem: THREE.Mesh;
  readonly chevrons: THREE.Mesh;
  private openT = -1;
  private bumpT = -1;
  private flash = 0;
  private color = NEUTRAL.clone();
  private targetColor = NEUTRAL.clone();

  constructor(width: number) {
    const h = 3.7, post = 0.38;
    // stone bases
    for (const s of [-1, 1]) {
      const base = new THREE.Mesh(new RoundedBoxGeometry(post + 0.22, 0.45, post + 0.22, 2, 0.05), stoneMat);
      base.position.set(s * width / 2, 0.22, 0);
      const p = new THREE.Mesh(new RoundedBoxGeometry(post, h, post, 3, 0.06), woodMat);
      p.position.set(s * width / 2, h / 2 + 0.3, 0);
      const cap = new THREE.Mesh(new RoundedBoxGeometry(post + 0.14, 0.22, post + 0.14, 2, 0.05), darkWood);
      cap.position.set(s * width / 2, h + 0.32, 0);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), darkWood);
      knob.position.set(s * width / 2, h + 0.55, 0);
      // carved rings
      for (const y of [1.0, 2.8]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(post * 0.62, 0.035, 6, 16), darkWood);
        ring.rotation.x = Math.PI / 2; ring.position.set(s * width / 2, y, 0);
        this.group.add(ring);
      }
      this.group.add(base, p, cap, knob);
    }
    // arch
    const arch = new THREE.Mesh(new THREE.TorusGeometry(width / 2, 0.16, 10, 36, Math.PI), woodMat);
    arch.position.set(0, h + 0.05, 0);
    arch.scale.set(1, 0.55, 1);
    const arch2 = new THREE.Mesh(new THREE.TorusGeometry(width / 2 - 0.12, 0.06, 8, 36, Math.PI), darkWood);
    arch2.position.copy(arch.position); arch2.scale.copy(arch.scale); arch2.position.z = 0.12;
    this.group.add(arch, arch2);
    // gem
    this.gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), new THREE.MeshStandardMaterial({ color: "#ffd56b", emissive: "#ffb21a", emissiveIntensity: 0.8, roughness: 0.15, metalness: 0.4 }));
    this.gem.scale.set(1, 1.35, 0.6);
    this.gem.position.set(0, h + width * 0.275 + 0.45, 0.05);
    const gemFrame = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.07, 8, 20), darkWood);
    gemFrame.position.copy(this.gem.position);
    this.group.add(this.gem, gemFrame);
    // glass panel: rectangle + half ellipse
    const shape = new THREE.Shape();
    const w2 = width / 2 - post / 2, top = h + 0.05;
    shape.moveTo(-w2, 0.3); shape.lineTo(w2, 0.3); shape.lineTo(w2, top);
    shape.absellipse(0, top, w2, w2 * 0.5, 0, Math.PI, false);
    shape.lineTo(-w2, 0.3);
    const pg = new THREE.ShapeGeometry(shape, 24);
    // normalised uv
    const pos = pg.getAttribute("position"), uv = pg.getAttribute("uv");
    const maxY = top + w2 * 0.5;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w2) / (2 * w2), (pos.getY(i) - 0.3) / (maxY - 0.3));
    this.panelMat = panelMaterial();
    this.panel = new THREE.Mesh(pg, this.panelMat);
    this.panel.renderOrder = 2;
    this.group.add(this.panel);
    // chevrons painted on the road in front of the gate
    this.chevrons = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3), new THREE.MeshBasicMaterial({ map: chevTex, transparent: true, opacity: 0.5, depthWrite: false, color: NEUTRAL, toneMapped: false }));
    this.chevrons.rotation.x = -Math.PI / 2;
    this.chevrons.rotation.z = Math.PI;
    this.chevrons.position.set(0, 0.02, 3.2);
    this.group.add(this.chevrons);
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== this.panel && o !== this.chevrons) { o.castShadow = true; o.receiveShadow = true; } });
  }

  /** panel center in world space, for the DOM label */
  labelAnchor(out: THREE.Vector3) {
    return out.set(0, 2.35, 0).applyMatrix4(this.group.matrixWorld);
  }

  reset() {
    this.openT = -1; this.bumpT = -1; this.flash = 0;
    this.color.copy(NEUTRAL); this.targetColor.copy(NEUTRAL);
    this.panelMat.uniforms.uOpen.value = 0;
    this.panel.scale.set(1, 1, 1);
    this.panel.visible = true;
    this.group.rotation.set(0, 0, 0);
  }

  open() { this.openT = 0; this.targetColor.copy(GOOD); this.flash = 1; }
  reveal() { this.targetColor.copy(GOOD); this.flash = 0.7; }
  bump() { this.bumpT = 0; this.targetColor.copy(BAD); this.flash = 0.8; }

  update(dt: number, time: number) {
    this.panelMat.uniforms.uTime.value = time;
    this.color.lerp(this.targetColor, 1 - Math.exp(-dt * 10));
    this.panelMat.uniforms.uColor.value.copy(this.color);
    (this.chevrons.material as THREE.MeshBasicMaterial).color.copy(this.color);
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.panelMat.uniforms.uFlash.value = this.flash;
    this.gem.rotation.y = time * 1.4;
    (this.gem.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.8 + this.flash * 3;
    if (this.openT >= 0) {
      this.openT = Math.min(1, this.openT + dt / 0.45);
      this.panelMat.uniforms.uOpen.value = this.openT;
      const s = 1 + this.openT * 0.35;
      this.panel.scale.set(s, s, 1);
    }
    if (this.bumpT >= 0 && this.bumpT < 1) {
      this.bumpT = Math.min(1, this.bumpT + dt / 0.6);
      this.group.rotation.x = -Math.sin(this.bumpT * Math.PI * 3) * 0.06 * (1 - this.bumpT);
    }
  }
}

export class GateRow {
  readonly group = new THREE.Group();
  readonly gates: Gate[] = [];
  readonly lanes: number;
  active = false;
  constructor(lanes: number) {
    this.lanes = lanes;
    for (const x of LANE_X[lanes]) {
      const g = new Gate(ARCH_W[lanes]);
      g.group.position.x = x;
      this.gates.push(g);
      this.group.add(g.group);
    }
    this.group.visible = false;
  }
  spawn(z: number) {
    this.group.position.set(0, 0, z);
    this.group.visible = true;
    this.active = true;
    for (const g of this.gates) g.reset();
  }
  update(dt: number, time: number, dz: number) {
    if (!this.group.visible) return;
    this.group.position.z += dz;
    for (const g of this.gates) g.update(dt, time);
    // once the runner is through, the row sinks into the road instead of flying into the camera
    const z = this.group.position.z;
    // starts dropping as the runner enters and is fully gone long before it could reach the camera
    this.group.position.y = z > -0.3 ? -Math.pow(z + 0.3, 1.4) * 3.2 : 0;
    if (z > 1.6) { this.group.visible = false; this.active = false; }
  }
}
