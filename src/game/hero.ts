import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/**
 * The hero is animated procedurally: every bone gets a rotation expressed in the
 * model's rest space (character faces +Z, left = +X, up = +Y), so poses are
 * written as plain angles and blended by weight.
 */
/** x, y, z in rest space (Euler YXZ) plus an optional twist about the bone's own rest X axis
 *  (the long axis of the arms in T-pose), applied first so it turns the palm without changing the swing */
type Rot = [x: number, y: number, z: number, twist?: number];
type Pose = Record<string, Rot>;

export type HeroMode = "idle" | "wave" | "run" | "celebrate" | "think" | "ready" | "sad";

interface BoneRig {
  bone: THREE.Bone;
  q0: THREE.Quaternion;
  w: THREE.Quaternion;
  wInv: THREE.Quaternion;
}

const FINGERS = ["Index", "Middle", "Ring", "Pinky"];
const tmpQ = new THREE.Quaternion();
const twQ = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0);
/** forearm + hand roll for the wave: T-pose palm faces down, raising the arm turns it outwards; this turns it to the front */
const WAVE_TWIST = -Math.PI / 2;
const tmpE = new THREE.Euler();
/** wrong gate: trip, near fall, catch, straighten */
const STUMBLE_SEC = 1.1;

function add(p: Pose, name: string, x = 0, y = 0, z = 0, tw = 0) {
  const r = p[name] ?? (p[name] = [0, 0, 0, 0]);
  r[0] += x; r[1] += y; r[2] += z; r[3] = (r[3] ?? 0) + tw;
}

function blendInto(target: Pose, src: Pose, w: number) {
  if (w <= 0.0001) return;
  for (const k in src) add(target, k, src[k][0] * w, src[k][1] * w, src[k][2] * w, (src[k][3] ?? 0) * w);
}

export interface BackpackColors { canvas: string; charm: string }

export class Hero {
  readonly root = new THREE.Group();
  private model!: THREE.Object3D;
  private rig = new Map<string, BoneRig>();
  private face: THREE.Mesh | null = null;
  private materials = new Map<string, THREE.MeshStandardMaterial>();

  // state
  private weights: Record<HeroMode, number> = { idle: 1, wave: 0, run: 0, celebrate: 0, think: 0, ready: 0, sad: 0 };
  mode: HeroMode = "idle";
  runSpeed = 0; // m/s, drives cadence
  private phase = 0;
  private time = 0;
  laneX = 0;
  private vx = 0;
  private lastX = 0;
  private stumbleT = 1;
  private tripSide: "L" | "R" = "L";
  private lurch = 0; // 0..1 how far forward he pitches while stumbling
  private recover = 0; // 0..1 straightening up afterwards
  private hopT = 1;
  private smile = 0.6;
  private smileTarget = 0.6;
  private turn = 0; // 0 = faces camera in menu (towards +Z world), 1 = faces away (runs towards -Z)
  turnTarget = 0;
  private turnPrev = 0;
  private bp = { a: 0, v: 0, s: 0, sv: 0 };
  private charm = { a: 0, v: 0, s: 0, sv: 0 };
  private lastBob = 0;
  private loco = 0; // 0 standing … 1 full run, follows the real ground speed
  private waveT = 0; // time inside the current wave, for wind-up and settle
  private fidget = { kind: -1, t: 0, next: 4, dur: 1 };
  private lookX = 0; private lookY = 0;
  private blinkT = 1; // 0..1 through a blink
  private blinkNext = 2;
  private blinkDouble = false;
  /** menu idle plays small random actions (look around, shift weight, quick wave) */
  fidgets = true;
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

  setMode(mode: HeroMode) {
    if (mode === "wave" && this.mode !== "wave") this.waveT = 0;
    this.mode = mode;
  }
  stumble() {
    this.stumbleT = 0;
    this.smileTarget = 0.1;
    this.blink();
    // the foot that is swinging forward is the one that catches
    this.tripSide = Math.cos(this.phase) > 0 ? "L" : "R";
  }
  /** quick close-open; also fired on surprise moments */
  blink() { if (this.blinkT >= 1) this.blinkT = 0; }
  hop() { this.hopT = 0; this.smileTarget = 1; }
  setSmile(v: number) { this.smileTarget = v; }

  private poseIdle(t: number): Pose {
    const p: Pose = {};
    const br = Math.sin(t * 1.6);
    // slow weight shift from foot to foot, hips lead and the chest counters
    const sh = Math.sin(t * 0.55) * 0.7 + Math.sin(t * 0.23) * 0.3;
    add(p, "Hips", 0, 0.04 * sh, 0.035 * sh);
    add(p, "Spine", 0.02 * br, 0, -0.025 * sh);
    add(p, "Chest", 0.025 * br, 0, -0.015 * sh);
    add(p, "Head", -0.04 + 0.03 * Math.sin(t * 0.7) + this.lookY, 0.1 * Math.sin(t * 0.43) + this.lookX, 0.03 * Math.sin(t * 0.9) + 0.02 * sh);
    add(p, "UpperArmL", 0.05, 0, -1.3 - 0.02 * br - 0.03 * sh);
    add(p, "UpperArmR", 0.05, 0, 1.3 + 0.02 * br - 0.03 * sh);
    add(p, "LowerArmL", 0, -0.25 - 0.05 * br);
    add(p, "LowerArmR", 0, 0.25 + 0.05 * br);
    this.fingers(p, 0.28 + 0.04 * br, 0.2);
    add(p, "UpperLegL", -0.03 * Math.max(0, -sh), 0, 0.03);
    add(p, "UpperLegR", -0.03 * Math.max(0, sh), 0, -0.03);
    add(p, "LowerLegL", 0.07 * Math.max(0, -sh));
    add(p, "LowerLegR", 0.07 * Math.max(0, sh));
    return p;
  }

  /** set, low start: knees bent, chest forward, arms cocked — the beat before the first stride */
  private poseReady(t: number): Pose {
    const p: Pose = {};
    const br = Math.sin(t * 5) * 0.03;
    add(p, "Hips", 0.05);
    add(p, "Spine", 0.45 + br);
    add(p, "Chest", 0.12);
    add(p, "Head", -0.42);
    add(p, "UpperLegL", -0.6, 0, 0.04);
    add(p, "LowerLegL", 0.95);
    add(p, "FootL", -0.2);
    add(p, "UpperLegR", 0.15, 0, -0.04);
    add(p, "LowerLegR", 0.55);
    add(p, "FootR", 0.25);
    add(p, "UpperArmL", -0.55, 0, -1.2);
    add(p, "UpperArmR", 0.6, 0, 1.2);
    add(p, "LowerArmL", 0, -1.4);
    add(p, "LowerArmR", 0, 1.4);
    this.fingers(p, 0.8, 0.6);
    return p;
  }

  /** shoulders drop, head hangs, hands loose — after a weak run */
  private poseSad(t: number): Pose {
    const p = this.poseIdle(t);
    add(p, "Head", 0.38, 0.06 * Math.sin(t * 0.8));
    add(p, "Spine", 0.12);
    add(p, "Chest", 0.08);
    add(p, "UpperArmL", 0.1, 0, 0.08);
    add(p, "UpperArmR", 0.1, 0, -0.08);
    this.fingers(p, -0.1, 0);
    return p;
  }

  private poseWave(t: number): Pose {
    const p = this.poseIdle(t);
    const w = this.waveT;
    // 0..0.35 s: arm swings up with a little overshoot, then the forearm waves from the elbow
    const up = w < 0.35 ? THREE.MathUtils.smootherstep(w / 0.35, 0, 1) * (1 + 0.12 * Math.sin((w / 0.35) * Math.PI)) : 1;
    const amp = THREE.MathUtils.smoothstep(w, 0.25, 0.55);
    const f = (w - 0.3) * 8.4; // ~1.35 waves per second
    const sw = Math.sin(f) * amp;
    add(p, "UpperArmR", 0.35 * up, 0, (-2.3 - 0.06 * sw) * up);
    // twist the forearm about its own axis so the palm, not the back of the hand, faces the viewer
    add(p, "LowerArmR", 0, -0.2 * up, (-0.75 - 0.5 * sw) * up, WAVE_TWIST * 0.7 * up);
    add(p, "HandR", 0, 0, -0.28 * Math.sin(f - 0.9) * amp, WAVE_TWIST * 0.3 * up); // wrist trails the forearm
    this.fingers(p, -0.25 * up, -0.2 * up, "R");
    add(p, "Head", 0.03 + 0.04 * up, -0.08 * up, -0.1 * up); // tilt towards the wave
    add(p, "Spine", 0, -0.05 * up, 0.05 * up + 0.015 * sw);
    add(p, "Hips", 0, 0, -0.03 * up);
    add(p, "UpperArmL", 0, 0, 0.06 * up); // the free arm relaxes outwards a bit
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

  private poseRun(ph: number, a = 1): Pose {
    const p: Pose = {};
    const s = Math.sin(ph) * a;
    const legs = (side: "L" | "R", ps: number) => {
      const sn = Math.sin(ps);
      const swingFwd = Math.max(0, Math.cos(ps + 0.5));
      add(p, `UpperLeg${side}`, (-0.62 * sn - 0.18) * a);
      add(p, `LowerLeg${side}`, (0.25 + 1.35 * Math.pow(swingFwd, 1.4)) * a);
      add(p, `Foot${side}`, (-0.15 + 0.35 * Math.sin(ps - 0.8)) * a);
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
    add(p, "Spine", 0.1 + 0.12 * a, -0.16 * s);
    add(p, "Chest", 0.05, -0.08 * s);
    add(p, "Head", -0.1 - 0.08 * a, 0.12 * s);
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
    this.waveT += dt;
    this.updateFidget(dt);
    // legs follow the real ground speed, so braking, stopping and starting never slide or freeze mid-stride
    const lTarget = THREE.MathUtils.smoothstep(this.runSpeed, 0.4, 4.5);
    this.loco += (lTarget - this.loco) * (1 - Math.exp(-dt * 8));
    const L = this.loco;
    const cadence = 0.9 + this.runSpeed * 0.16; // strides per second
    // a stumble makes the feet scramble: quick short steps while the speed drops
    const scramble = this.stumbleT < 1 ? Math.sin(this.stumbleT * Math.PI) : 0;
    if (L > 0.01) this.phase += dt * (cadence + 1.8 * scramble) * Math.PI * 2;

    const rest: Pose = {};
    const wsum = this.weights.idle + this.weights.wave + this.weights.think + this.weights.celebrate + this.weights.ready + this.weights.sad + this.weights.run;
    const nw = (m: HeroMode) => (m === "idle" ? this.weights.idle + this.weights.run : this.weights[m]) / Math.max(wsum, 1e-3);
    // build only the poses that carry weight: most of them are at zero most of the time
    const mix = (target: Pose, w: number, make: () => Pose) => { if (w > 0.0001) blendInto(target, make(), w); };
    mix(rest, nw("idle"), () => this.poseIdle(t));
    mix(rest, nw("wave"), () => this.poseWave(t));
    mix(rest, nw("think"), () => this.poseThink(t));
    mix(rest, nw("celebrate"), () => this.poseCelebrate(t));
    mix(rest, nw("ready"), () => this.poseReady(t));
    mix(rest, nw("sad"), () => this.poseSad(t));
    const pose: Pose = {};
    blendInto(pose, rest, 1 - L);
    mix(pose, L, () => this.poseRun(this.phase, 0.55 + 0.45 * L));

    // turning on the spot: little stepping feet instead of a frozen spin
    const turning = Math.min(1, Math.abs(this.turnTarget - this.turn) * 4) * (1 - L);
    if (turning > 0.02) {
      const st = Math.sin(t * 13);
      add(pose, "UpperLegL", -0.35 * Math.max(0, st) * turning);
      add(pose, "LowerLegL", 0.6 * Math.max(0, st) * turning);
      add(pose, "UpperLegR", -0.35 * Math.max(0, -st) * turning);
      add(pose, "LowerLegR", 0.6 * Math.max(0, -st) * turning);
    }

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

    // stumble (wrong answer): the swinging foot catches and trails behind, he pitches forward and
    // nearly falls, one hand reaches for the road while the other arm flails, then he straightens
    // up with a small overshoot and shakes his head
    let dip = 0;
    this.lurch = 0; this.recover = 0;
    if (this.stumbleT < 1) {
      this.stumbleT = Math.min(1, this.stumbleT + dt / STUMBLE_SEC);
      const u = this.stumbleT;
      const lurch = u < 0.2 ? 1 - (1 - u / 0.2) ** 2 : u < 0.4 ? 1 : 1 - THREE.MathUtils.smoothstep(u, 0.4, 0.8);
      const trip = Math.sin(Math.min(1, u / 0.32) * Math.PI);
      const rec = u > 0.6 ? Math.sin(((u - 0.6) / 0.4) * Math.PI) : 0;
      this.lurch = lurch; this.recover = rec;
      const s = this.tripSide, o = s === "L" ? "R" : "L";
      // legs: the caught one bends back, the free one reaches forward to land the save
      add(pose, `UpperLeg${s}`, 0.6 * trip);
      add(pose, `LowerLeg${s}`, 1.0 * trip);
      add(pose, `UpperLeg${o}`, -0.35 * lurch);
      add(pose, `LowerLeg${o}`, 0.3 * lurch);
      // body pitches forward from the hips; legs stay under him, eyes stay on the road
      add(pose, "Hips", 0.32 * lurch - 0.1 * rec);
      add(pose, "UpperLegL", -0.25 * lurch);
      add(pose, "UpperLegR", -0.25 * lurch);
      add(pose, "Spine", 0.5 * lurch - 0.14 * rec);
      add(pose, "Chest", 0.28 * lurch);
      add(pose, "Head", -0.5 * lurch + 0.08 * rec, 0.2 * rec * Math.sin(u * 42));
      // arms (left arm points +X: raising it is +Z, straightening the elbow is +Y; the right one is mirrored)
      const side = (a: "L" | "R") => (a === "L" ? 1 : -1);
      const flail = Math.sin(u * 30) * lurch;
      add(pose, `UpperArm${o}`, -1.25 * lurch, 0, side(o) * 0.35 * lurch); // reaches for the road
      add(pose, `LowerArm${o}`, 0, side(o) * 1.1 * lurch);
      add(pose, `UpperArm${s}`, 0.45 * lurch + 0.35 * flail, 0, side(s) * 1.0 * lurch); // flails up and back
      add(pose, `LowerArm${s}`, 0, side(s) * 0.6 * lurch);
      this.fingers(pose, -0.6 * lurch, -0.3 * lurch); // hands open
      dip = 0.16 * lurch;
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
    const runW = L;
    const bob = runW * 0.06 * Math.abs(Math.cos(this.phase)) + (1 - L) * this.weights.celebrate * 0.12 * Math.abs(Math.sin(t * 9))
      - (1 - L) * this.weights.ready * 0.16 + turning * 0.03 * Math.abs(Math.sin(t * 13));
    this.bobY = bob + hopY - dip;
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
    if (Math.abs(this.turnTarget - this.turn) > 0.3 && Math.abs(this.turnTarget - this.turnPrev) > 0.01) this.blink();
    this.turnPrev = this.turnTarget;
    this.turn += (this.turnTarget - this.turn) * (1 - Math.exp(-dt * 5));
    this.root.rotation.y = this.turn * Math.PI;
    this.root.position.x = this.laneX;

    this.apply(pose);

    this.smile += (this.smileTarget - this.smile) * (1 - Math.exp(-dt * 6));
    if (this.face?.morphTargetInfluences && this.face.morphTargetDictionary) {
      const d = this.face.morphTargetDictionary;
      const inf = this.face.morphTargetInfluences;
      inf[d.Smile] = this.smile;
      // stumbling: surprise while he lurches, then a sheepish frown
      const surprise = this.lurch * 0.8;
      if (d.Brow_Up_L !== undefined) inf[d.Brow_Up_L] = Math.min(1, this.weights.wave * 0.5 + this.weights.celebrate * 0.8 + surprise);
      if (d.Brow_Up_R !== undefined) inf[d.Brow_Up_R] = Math.min(1, this.weights.wave * 0.4 + this.weights.celebrate * 0.8 + surprise);
      if (d.Eye_Look_Up !== undefined) inf[d.Eye_Look_Up] = this.weights.think * 0.6;
      if (d.Blink !== undefined) inf[d.Blink] = this.blinkAmount(dt);
      // eyes lead the head when he looks around
      if (d.Eye_Look_L !== undefined) inf[d.Eye_Look_L] = THREE.MathUtils.clamp(this.lookX * 2.2, 0, 1);
      if (d.Eye_Look_R !== undefined) inf[d.Eye_Look_R] = THREE.MathUtils.clamp(-this.lookX * 2.2, 0, 1);
      if (d.Brow_Down_L !== undefined) inf[d.Brow_Down_L] = this.weights.sad * 0.5 + this.recover * 0.6;
      if (d.Brow_Down_R !== undefined) inf[d.Brow_Down_R] = this.weights.sad * 0.5 + this.recover * 0.6;
    }
  }

  /** natural blinking: every 2–6 s, sometimes twice; fast close (~60 ms), slower open (~110 ms) */
  private blinkAmount(dt: number): number {
    this.blinkNext -= dt;
    if (this.blinkNext <= 0 && this.blinkT >= 1) {
      this.blinkT = 0;
      this.blinkDouble = Math.random() < 0.2;
      this.blinkNext = 2 + Math.random() * 4;
    }
    if (this.blinkT >= 1) return 0;
    this.blinkT = Math.min(1, this.blinkT + dt / 0.17);
    if (this.blinkT >= 1 && this.blinkDouble) { this.blinkDouble = false; this.blinkT = 0; }
    const k = this.blinkT;
    const v = k < 0.35 ? k / 0.35 : 1 - (k - 0.35) / 0.65;
    return 0.88 * v * v * (3 - 2 * v);
  }

  /** small random menu actions so the idle never looks like a loop */
  private updateFidget(dt: number) {
    const f = this.fidget;
    let lx = 0, ly = 0;
    if (f.kind >= 0) {
      f.t += dt;
      const e = Math.sin(Math.min(1, f.t / f.dur) * Math.PI);
      if (f.kind === 0) lx = 0.32 * e * Math.sign(Math.sin(f.dur * 17));
      else if (f.kind === 1) { lx = 0.25 * Math.sin(f.t * 2.4) * e; ly = -0.06 * e; }
      if (f.t >= f.dur) {
        if (f.kind === 2 && this.mode === "wave") this.mode = "idle";
        f.kind = -1; f.next = 4 + Math.random() * 5;
      }
    } else if (this.fidgets && this.mode === "idle" && this.turn < 0.15 && this.loco < 0.05) {
      f.next -= dt;
      if (f.next <= 0) {
        f.kind = Math.floor(Math.random() * 3); f.t = 0;
        f.dur = f.kind === 2 ? 1.9 : 1.6 + Math.random();
        if (f.kind === 2) { this.mode = "wave"; this.waveT = 0; }
      }
    }
    this.lookX += (lx - this.lookX) * (1 - Math.exp(-dt * 6));
    this.lookY += (ly - this.lookY) * (1 - Math.exp(-dt * 6));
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
      if (rot[3]) tmpQ.multiply(twQ.setFromAxisAngle(X_AXIS, rot[3]));
      r.bone.quaternion.copy(r.q0).multiply(r.wInv).multiply(tmpQ).multiply(r.w);
    }
  }
}
