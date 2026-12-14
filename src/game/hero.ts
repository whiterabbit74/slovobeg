import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * The hero is animated procedurally: every bone gets a rotation expressed in the
 * model's rest space (character faces +Z, left = +X, up = +Y), so poses are
 * written as plain angles and blended by weight.
 */
type Rot = [x: number, y: number, z: number];
type Pose = Record<string, Rot>;

export type HeroMode = "idle" | "wave" | "run" | "celebrate" | "think";

interface BoneRig {
  bone: THREE.Bone;
  q0: THREE.Quaternion;
  w: THREE.Quaternion;
  wInv: THREE.Quaternion;
}

const FINGERS = ["Index", "Middle", "Ring", "Pinky"];
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();

function add(p: Pose, name: string, x = 0, y = 0, z = 0) {
  const r = p[name] ?? (p[name] = [0, 0, 0]);
  r[0] += x; r[1] += y; r[2] += z;
}

function blendInto(target: Pose, src: Pose, w: number) {
  if (w <= 0.0001) return;
  for (const k in src) add(target, k, src[k][0] * w, src[k][1] * w, src[k][2] * w);
}

export interface BackpackColors { canvas: string; charm: string }

export class Hero {
  readonly root = new THREE.Group();
  private model!: THREE.Object3D;
  private rig = new Map<string, BoneRig>();
  private face: THREE.Mesh | null = null;
  private materials = new Map<string, THREE.MeshStandardMaterial>();

  // state
  private weights: Record<HeroMode, number> = { idle: 1, wave: 0, run: 0, celebrate: 0, think: 0 };
  mode: HeroMode = "idle";
  runSpeed = 0; // m/s, drives cadence
  private phase = 0;
  private time = 0;
  laneX = 0;
  private vx = 0;
  private lastX = 0;
  private stumbleT = 1;
  private hopT = 1;
  private smile = 0.6;
  private smileTarget = 0.6;
  private turn = 0; // 0 = faces camera in menu (towards +Z world), 1 = faces away (runs towards -Z)
  turnTarget = 0;
  private bp = { a: 0, v: 0, s: 0, sv: 0 };
  private charm = { a: 0, v: 0, s: 0, sv: 0 };
  private lastBob = 0;
  private bobVel = 0;
  bobY = 0;

  async load(url: string, onProgress?: (p: number) => void): Promise<void> {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(url, (e) => {
      if (e.total) onProgress?.(e.loaded / e.total);
    });
    this.model = gltf.scene;
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && mat.name) this.materials.set(mat.name, mat);
        if (m.morphTargetDictionary && "Smile" in m.morphTargetDictionary) this.face = m;
      }
    });
    // skin a touch warmer / softer under the sun
    const skin = [...this.materials.values()].find((m) => m.name.startsWith("tripo"));
    if (skin) { skin.envMapIntensity = 0.9; skin.roughness = 1; }
    this.root.add(this.model);
    this.model.updateMatrixWorld(true);
    const rootInv = this.model.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.model.traverse((o) => {
      const b = o as THREE.Bone;
      if (!b.isBone) return;
      const w = rootInv.clone().multiply(b.getWorldQuaternion(new THREE.Quaternion()));
      this.rig.set(b.name, { bone: b, q0: b.quaternion.clone(), w, wInv: w.clone().invert() });
    });
  }

  setColors(c: BackpackColors) {
    this.materials.get("BP_MainCanvas")?.color.set(c.canvas);
    this.materials.get("Charm_Orange")?.color.set(c.charm);
  }

  setMode(mode: HeroMode) { this.mode = mode; }
  stumble() { this.stumbleT = 0; this.smileTarget = 0.1; }
  hop() { this.hopT = 0; this.smileTarget = 1; }
  setSmile(v: number) { this.smileTarget = v; }

  private poseIdle(t: number): Pose {
    const p: Pose = {};
    const br = Math.sin(t * 1.6);
    add(p, "Spine", 0.02 * br);
    add(p, "Chest", 0.025 * br);
    add(p, "Head", -0.04 + 0.03 * Math.sin(t * 0.7), 0.12 * Math.sin(t * 0.43), 0.03 * Math.sin(t * 0.9));
    add(p, "UpperArmL", 0.05, 0, -1.3 - 0.02 * br);
    add(p, "UpperArmR", 0.05, 0, 1.3 + 0.02 * br);
    add(p, "LowerArmL", 0, -0.25);
    add(p, "LowerArmR", 0, 0.25);
    this.fingers(p, 0.25, 0.2);
    add(p, "UpperLegL", 0, 0, 0.03);
    add(p, "UpperLegR", 0, 0, -0.03);
    return p;
  }

  private poseWave(t: number): Pose {
    const p = this.poseIdle(t);
    // right arm up and waving
    add(p, "UpperArmR", 0.35, 0, -2.25 - 0.05 * Math.sin(t * 7));
    add(p, "LowerArmR", 0, -0.25, -0.9 - 0.45 * Math.sin(t * 7));
    add(p, "HandR", 0, 0, -0.15 * Math.sin(t * 7 + 0.6));
    this.fingers(p, -0.2, 0, "R");
    add(p, "Head", 0.03, 0, -0.08);
    add(p, "Spine", 0, 0, 0.04);
    return p;
  }

  private poseThink(t: number): Pose {
    const p = this.poseIdle(t);
    add(p, "Head", 0.08, 0.25, 0.1);
    add(p, "UpperArmR", -0.55, 0, 0.25);
    add(p, "LowerArmR", 0, 1.9);
    return p;
  }

  private poseCelebrate(t: number): Pose {
    const p: Pose = {};
    const b = Math.sin(t * 9);
    add(p, "UpperArmL", 0.2, 0, 0.9 + 0.12 * b);
    add(p, "UpperArmR", 0.2, 0, -0.9 - 0.12 * b);
    add(p, "LowerArmL", 0, 0, 0.3);
    add(p, "LowerArmR", 0, 0, -0.3);
    this.fingers(p, 0.9, 0.6);
    add(p, "Head", -0.15, 0, 0);
    add(p, "Spine", -0.08);
    add(p, "UpperLegL", -0.1 - 0.15 * Math.max(0, b), 0, 0.05);
    add(p, "UpperLegR", -0.1 - 0.15 * Math.max(0, -b), 0, -0.05);
    add(p, "LowerLegL", 0.3 + 0.3 * Math.max(0, b));
    add(p, "LowerLegR", 0.3 + 0.3 * Math.max(0, -b));
    return p;
  }

  private poseRun(ph: number): Pose {
    const p: Pose = {};
    const s = Math.sin(ph);
    const legs = (side: "L" | "R", ps: number) => {
      const sn = Math.sin(ps);
      const swingFwd = Math.max(0, Math.cos(ps + 0.5));
      add(p, `UpperLeg${side}`, -0.62 * sn - 0.18);
      add(p, `LowerLeg${side}`, 0.25 + 1.35 * Math.pow(swingFwd, 1.4));
      add(p, `Foot${side}`, -0.15 + 0.35 * Math.sin(ps - 0.8));
    };
    legs("L", ph);
    legs("R", ph + Math.PI);
    // arms opposite to legs, elbows bent ~90°
    add(p, "UpperArmL", 0.75 * s, 0, -1.25);
    add(p, "UpperArmR", -0.75 * s, 0, 1.25);
    add(p, "LowerArmL", 0, -1.35 - 0.25 * Math.max(0, -s));
    add(p, "LowerArmR", 0, 1.35 + 0.25 * Math.max(0, s));
    this.fingers(p, 0.75, 0.55);
    add(p, "Hips", 0, 0.1 * s);
    add(p, "Spine", 0.2, -0.16 * s);
    add(p, "Chest", 0.05, -0.08 * s);
    add(p, "Head", -0.18, 0.12 * s);
    return p;
  }

  /** curl: 0 open, ~1 loose fist */
  private fingers(p: Pose, curl: number, thumb: number, only?: "L" | "R") {
    for (const side of ["L", "R"] as const) {
      if (only && only !== side) continue;
      const sg = side === "L" ? -1 : 1;
      FINGERS.forEach((f, i) => {
        const c = curl * (1 + i * 0.08);
        add(p, `${f}01${side}`, 0, 0, sg * c * 0.9);
        add(p, `${f}02${side}`, 0, 0, sg * c * 1.1);
        add(p, `${f}03${side}`, 0, 0, sg * c * 0.7);
      });
      add(p, `Thumb02${side}`, 0, sg * -thumb * 0.4, 0);
      add(p, `Thumb03${side}`, 0, sg * -thumb * 0.5, 0);
    }
  }

  update(dt: number) {
    if (!this.model) return;
    this.time += dt;
    const t = this.time;
    // blend weights towards current mode
    const k = 1 - Math.exp(-dt * 7);
    for (const m of Object.keys(this.weights) as HeroMode[]) {
      this.weights[m] += ((m === this.mode ? 1 : 0) - this.weights[m]) * k;
    }
    const cadence = 1.2 + this.runSpeed * 0.13; // cycles per second
    this.phase += dt * cadence * Math.PI * 2 * Math.min(1, this.weights.run + 0.2);

    const pose: Pose = {};
    blendInto(pose, this.poseIdle(t), this.weights.idle);
    blendInto(pose, this.poseWave(t), this.weights.wave);
    blendInto(pose, this.poseThink(t), this.weights.think);
    blendInto(pose, this.poseRun(this.phase), this.weights.run);
    blendInto(pose, this.poseCelebrate(t), this.weights.celebrate);

    // lane change lean
    const x = this.laneX;
    const v = (x - this.lastX) / Math.max(dt, 1e-3);
    this.lastX = x;
    this.vx += (v - this.vx) * (1 - Math.exp(-dt * 10));
    const lean = THREE.MathUtils.clamp(this.vx * 0.05, -0.35, 0.35);
    // facing away from camera mirrors X, so lean sign flips with turn
    add(pose, "Hips", 0, 0, lean * 0.6);
    add(pose, "Spine", 0, 0, lean * 0.5);
    add(pose, "Head", 0, 0, -lean * 0.4);

    // stumble (wrong answer): short forward fold, arms out
    if (this.stumbleT < 1) {
      this.stumbleT = Math.min(1, this.stumbleT + dt / 0.7);
      const e = Math.sin(this.stumbleT * Math.PI);
      add(pose, "Spine", 0.45 * e);
      add(pose, "Head", 0.2 * e);
      add(pose, "UpperArmL", -0.9 * e, 0, 0.6 * e);
      add(pose, "UpperArmR", -0.9 * e, 0, -0.6 * e);
    }
    // hop through the gate (correct answer)
    let hopY = 0;
    if (this.hopT < 1) {
      this.hopT = Math.min(1, this.hopT + dt / 0.55);
      const e = Math.sin(this.hopT * Math.PI);
      hopY = 0.45 * e;
      add(pose, "UpperArmL", -0.5 * e, 0, 0.5 * e);
      add(pose, "UpperArmR", -0.5 * e, 0, -0.5 * e);
      add(pose, "UpperLegL", -0.4 * e);
      add(pose, "LowerLegL", 0.8 * e);
    }

    // body bob
    const runW = this.weights.run;
    const bob = runW * 0.06 * Math.abs(Math.cos(this.phase)) + this.weights.celebrate * 0.12 * Math.abs(Math.sin(t * 9));
    this.bobY = bob + hopY;
    this.model.position.y = this.bobY;
    // vertical acceleration drives backpack & charm springs
    const vy = (this.bobY - this.lastBob) / Math.max(dt, 1e-3);
    const ay = (vy - this.bobVel) / Math.max(dt, 1e-3);
    this.lastBob = this.bobY; this.bobVel = vy;
    this.spring(this.bp, dt, ay * 0.0016 + runW * 0.05, -this.vx * 0.012, 140, 9);
    this.spring(this.charm, dt, ay * 0.004 + runW * 0.15, -this.vx * 0.05 + Math.sin(this.phase) * runW * 0.06, 60, 3.5);
    add(pose, "Backpack", Math.max(-0.02, this.bp.a), 0, this.bp.s);
    add(pose, "Charm", this.charm.a, 0, this.charm.s);

    // turn around between menu (faces camera) and run (faces away)
    this.turn += (this.turnTarget - this.turn) * (1 - Math.exp(-dt * 5));
    this.root.rotation.y = this.turn * Math.PI;
    this.root.position.x = this.laneX;

    this.apply(pose);

    this.smile += (this.smileTarget - this.smile) * (1 - Math.exp(-dt * 6));
    if (this.face?.morphTargetInfluences && this.face.morphTargetDictionary) {
      const d = this.face.morphTargetDictionary;
      const inf = this.face.morphTargetInfluences;
      inf[d.Smile] = this.smile;
      if (d.Brow_Up_L !== undefined) inf[d.Brow_Up_L] = this.weights.wave * 0.5 + this.weights.celebrate * 0.8;
      if (d.Brow_Up_R !== undefined) inf[d.Brow_Up_R] = this.weights.wave * 0.4 + this.weights.celebrate * 0.8;
      if (d.Eye_Look_Up !== undefined) inf[d.Eye_Look_Up] = this.weights.think * 0.6;
    }
  }

  private spring(s: { a: number; v: number; s: number; sv: number }, dt: number, fx: number, fz: number, k: number, d: number) {
    const steps = Math.ceil(dt / (1 / 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      s.v += (-k * (s.a - fx) - d * s.v) * h; s.a += s.v * h;
      s.sv += (-k * (s.s - fz) - d * s.sv) * h; s.s += s.sv * h;
    }
    s.a = THREE.MathUtils.clamp(s.a, -0.4, 0.6);
    s.s = THREE.MathUtils.clamp(s.s, -0.5, 0.5);
  }

  private apply(pose: Pose) {
    for (const [name, r] of this.rig) {
      const rot = pose[name];
      if (!rot) { r.bone.quaternion.copy(r.q0); continue; }
      // R = Ry * Rx * Rz in model rest space, converted to bone local
      tmpE.set(rot[0], rot[1], rot[2], "YXZ");
      tmpQ.setFromEuler(tmpE);
      r.bone.quaternion.copy(r.q0).multiply(r.wInv).multiply(tmpQ).multiply(r.w);
    }
  }
}
