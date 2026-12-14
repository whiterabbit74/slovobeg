import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/** final look: a touch more saturation and contrast, warm highlights, soft vignette (runs after tone mapping) */
/** the last pass: ACES tone mapping and sRGB output (what OutputPass does) plus the colour grade, in one draw.
 *  Raw shader, so three does not inject its own tone-mapping chunk; it still feeds toneMappingExposure. */
function finalPass() {
  return new ShaderPass(new THREE.RawShaderMaterial({
    uniforms: { tDiffuse: { value: null }, toneMappingExposure: { value: 1 }, aspect: { value: 1 } },
    vertexShader: `precision highp float;
      uniform mat4 modelViewMatrix; uniform mat4 projectionMatrix;
      attribute vec3 position; attribute vec2 uv; varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `precision highp float;
      uniform sampler2D tDiffuse; uniform float aspect; varying vec2 vUv;
      #include <tonemapping_pars_fragment>
      #include <colorspace_pars_fragment>
      void main(){
        vec3 c = sRGBTransferOETF(vec4(ACESFilmicToneMapping(texture2D(tDiffuse, vUv).rgb), 1.0)).rgb;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(l), c, 1.16);                       // vibrance
        c = (c - 0.5) * 1.06 + 0.5;                     // contrast
        c *= mix(vec3(1.0), vec3(1.03, 1.0, 0.96), smoothstep(0.55, 1.0, l)); // warm highlights
        vec2 d = (vUv - 0.5) * vec2(aspect, 1.0);
        c *= 1.0 - 0.22 * smoothstep(0.45, 1.1, length(d)); // vignette
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  }));
}
import { Fx } from "./fx";
import { GateRow, LANE_X } from "./gates";
import { Hero } from "./hero";
import { World } from "./world";

export type Quality = "low" | "medium" | "high";
export type CamMode = "menu" | "run" | "finish";

const QUALITY = {
  low: { pr: 1, shadow: 1024, bloom: false, grass: 350, flowers: 80, samples: 0 },
  medium: { pr: 1.6, shadow: 1536, bloom: true, grass: 800, flowers: 170, samples: 2 },
  high: { pr: 2, shadow: 2048, bloom: true, grass: 1500, flowers: 280, samples: 4 },
} as const;

export function autoQuality(): Quality {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (coarse && mem <= 3) return "low";
  return coarse ? "medium" : "high";
}

interface CamPose { pos: THREE.Vector3; look: THREE.Vector3; fov: number }
const viewFrustum = new THREE.Frustum();
const tmpV = new THREE.Vector3();
const projView = new THREE.Matrix4();

const CAMS: Record<CamMode, CamPose> = {
  menu: { pos: new THREE.Vector3(0, 1.05, 5.0), look: new THREE.Vector3(0, 1.22, 0), fov: 42 },
  run: { pos: new THREE.Vector3(0, 2.75, 6.2), look: new THREE.Vector3(0, 1.45, -14), fov: 52 },
  finish: { pos: new THREE.Vector3(1.6, 1.4, -4.2), look: new THREE.Vector3(0, 1.0, 0), fov: 45 },
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
  readonly hero = new Hero();
  readonly world: World;
  readonly fx = new Fx();
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private sun: THREE.DirectionalLight;
  private rows = new Map<number, GateRow[]>();
  row: GateRow | null = null;
  private camMode: CamMode = "menu";
  private camPos = CAMS.menu.pos.clone();
  private camLook = CAMS.menu.look.clone();
  private camFov = CAMS.menu.fov;
  private shake = 0;
  speed = 0;
  targetSpeed = 0;
  /** stronger braking (pause): stops within about a metre instead of coasting */
  brake = false;
  fovKick = 0;
  time = 0;
  onTick: (dt: number) => void = () => {};
  private last = performance.now();
  private frames: number[] = [];
  private running = true;
  private viewW = 1;
  private viewH = 1;

  constructor(private canvas: HTMLCanvasElement, readonly quality: Quality) {
    const q = QUALITY[quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.samples === 0, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, q.pr));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.fog = new THREE.Fog("#bcd8f2", 80, 330);
    this.world = new World({ grass: q.grass, flowers: q.flowers });
    this.scene.add(this.world.root);

    // image based light from the same sky
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(this.world.sky.clone());
    const ground = new THREE.Mesh(new THREE.CircleGeometry(800, 16), new THREE.MeshBasicMaterial({ color: "#4f7f3a", side: THREE.DoubleSide }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -5;
    envScene.add(ground);
    this.scene.environment = pmrem.fromScene(envScene, 0.03).texture;
    this.scene.environmentIntensity = 0.75;

    this.sun = new THREE.DirectionalLight("#ffe8c4", 2.9);
    this.sun.position.set(18, 30, 9);
    this.sun.target.position.set(0, 0, -6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(q.shadow, q.shadow);
    const sc = this.sun.shadow.camera;
    sc.left = -20; sc.right = 20; sc.top = 24; sc.bottom = -24; sc.near = 1; sc.far = 90;
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.05;
    sc.layers.enable(1); // world cells outside the view still cast shadows from layer 1
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight("#bfdcff", "#5a7a34", 0.6));

    this.scene.add(this.hero.root, this.fx.group);

    if (q.bloom) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.samples });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.55, 0.92);
      this.composer.addPass(this.bloom);
      this.grade = finalPass();
      this.grade.uniforms.toneMappingExposure.value = this.renderer.toneMappingExposure;
      this.composer.addPass(this.grade);
    }
    addEventListener("resize", () => this.resize());
    this.resize();
  }

  async load(onProgress: (p: number) => void) {
    await this.hero.load(`${import.meta.env.BASE_URL}assets/hero.glb`, onProgress);
    this.renderer.compile(this.scene, this.camera);
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.viewW = w; this.viewH = h;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    if (this.grade) this.grade.uniforms.aspect.value = w / h;
    this.fx.setViewport(h * this.renderer.getPixelRatio());
    this.camera.updateProjectionMatrix();
  }

  setCam(mode: CamMode) { this.camMode = mode; }
  kick(shake: number) { this.shake = Math.max(this.shake, shake); }

  setLanes(n: number) {
    this.world.setLanes(n);
    if (!this.rows.has(n)) {
      const pair = [new GateRow(n), new GateRow(n)];
      this.rows.set(n, pair);
      for (const r of pair) this.scene.add(r.group);
    }
    for (const list of this.rows.values()) for (const r of list) { r.group.visible = false; r.active = false; }
    this.lanes = n;
    this.row = null;
  }

  lanes = 2;
  /** takes a free gate row and places it `distance` meters ahead */
  spawnRow(distance: number) {
    const list = this.rows.get(this.lanes)!;
    const free = list.find((r) => !r.group.visible) ?? list[0];
    free.spawn(-distance);
    this.row = free;
    return free;
  }

  clearRows() {
    for (const list of this.rows.values()) for (const r of list) { r.group.visible = false; r.active = false; }
    this.row = null;
  }

  laneX(lane: number | null) {
    return lane === null ? 0 : LANE_X[this.lanes][lane];
  }

  /** screen position of a point on the hero (for the speech bubble) */
  project(p: THREE.Vector3) {
    const v = tmpV.copy(p).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.viewW, y: (-v.y * 0.5 + 0.5) * this.viewH };
  }

  /** screen-space anchor for each gate label */
  labelAnchors(): { x: number; y: number; scale: number; visible: boolean }[] {
    if (!this.row || !this.row.group.visible) return [];
    // the size cached on resize: reading clientWidth here would force a layout after the HUD writes
    const w = this.viewW, h = this.viewH;
    const v = tmpV;
    return this.row.gates.map((g) => {
      g.labelAnchor(v);
      const dist = this.camera.position.distanceTo(v);
      v.project(this.camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, scale: h / dist, visible: v.z < 1 };
    });
  }

  /** stop rendering for good and free the GPU (used when loading failed and the 2D fallback takes over) */
  stop() {
    this.running = false;
    this.renderer.dispose();
  }

  fps() {
    const f = [...this.frames].sort((a, b) => a - b);
    return f.length ? Math.round(1000 / f[Math.floor(f.length / 2)]) : 0;
  }

  start() {
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const now = performance.now();
      const raw = now - this.last;
      this.last = now;
      if (document.hidden) return;
      this.frames.push(raw); if (this.frames.length > 120) this.frames.shift();
      const dt = Math.min(raw / 1000, 1 / 20);
      this.time += dt;
      this.frame(dt);
    };
    requestAnimationFrame(loop);
  }

  private frame(dt: number) {
    this.speed += (this.targetSpeed - this.speed) * (1 - Math.exp(-dt * (this.brake ? 7 : this.targetSpeed > this.speed ? 1.8 : 2.2)));
    const dz = this.speed * dt;
    this.onTick(dt);
    this.world.advance(dz, this.time, dt);
    for (const list of this.rows.values()) for (const r of list) r.update(dt, this.time, dz);
    this.hero.runSpeed = this.speed;
    this.hero.update(dt);
    this.fx.footDust(this.hero.laneX, this.camMode === "run" ? this.speed : 0, dt);
    this.fx.update(dt, dz);

    // camera
    const target = CAMS[this.camMode];
    const k = 1 - Math.exp(-dt * (this.camMode === "run" ? 2.2 : 1.6));
    const follow = this.camMode === "run" ? this.hero.laneX * 0.55 : 0;
    this.camPos.lerp(tmpV.set(target.pos.x + follow, target.pos.y, target.pos.z), k);
    this.camLook.lerp(tmpV.set(target.look.x + follow * 0.6, target.look.y, target.look.z), k);
    this.fovKick *= Math.exp(-dt * 2);
    this.camFov += (target.fov + this.fovKick - this.camFov) * k;
    // keep a minimum horizontal field of view on narrow portrait screens
    const minH = this.camMode === "run" ? 44 : 30;
    const vFromH = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(minH) / 2) / this.camera.aspect));
    // a touch wider as he speeds up, narrower again when he stumbles and slows
    const speedFov = this.camMode === "run" ? THREE.MathUtils.clamp((this.speed - 8) * 0.35, 0, 3) : 0;
    const fov = Math.max(this.camFov, Math.min(vFromH, 75)) + speedFov;
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    this.shake *= Math.exp(-dt * 6);
    const sx = (Math.random() - 0.5) * this.shake, sy = (Math.random() - 0.5) * this.shake;
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy + (this.camMode === "run" ? this.hero.bobY * 0.15 : 0), this.camPos.z);
    this.camera.lookAt(this.camLook);
    this.camera.updateMatrixWorld();
    viewFrustum.setFromProjectionMatrix(projView.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    this.sun.updateMatrixWorld(); this.sun.target.updateMatrixWorld();
    this.sun.shadow.updateMatrices(this.sun);
    this.world.cull(viewFrustum, this.sun.shadow.getFrustum());

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
