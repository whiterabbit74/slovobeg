import "@fontsource/rubik/cyrillic-500.css";
import "@fontsource/rubik/cyrillic-700.css";
import "@fontsource/rubik/cyrillic-800.css";
import "@fontsource/rubik/latin-500.css";
import "@fontsource/rubik/latin-700.css";
import "@fontsource/rubik/latin-800.css";
import "@fontsource/nunito/cyrillic-700.css";
import "@fontsource/nunito/latin-700.css";
import "./style.css";
import * as THREE from "three";
import { Audio } from "./audio";
import { CONCEPTS, LESSONS, lessonById, lessonsFor } from "./content";
import { advance, answer, createRun, isFinished, mulberry32, RUN_LENGTH, starsFor, type Rng } from "./engine";
import { DICTS } from "./i18n";
import { autoQuality, Stage } from "./game/stage";
import { BACKPACKS, load, reset as resetSave, save, today, type SaveData } from "./storage";
import { LEVELS, type Concept, type Difficulty, type InputMethod, type Run } from "./types";

/* ---------------- state ---------------- */

let data: SaveData = load();
let t = DICTS[data.settings.lang];
const audio = new Audio();
audio.sound = data.settings.sound; audio.music = data.settings.music; audio.voice = data.settings.voice;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const app = $("#app");
const ui = $("#ui");
const labels = $("#labels");
const canvas = $<HTMLCanvasElement>("#scene");

let stage: Stage | null = null;
let screen: "loading" | "menu" | "run" | "results" = "loading";
let run: Run | null = null;
let rng: Rng = mulberry32(Date.now());
let phase: "intro" | "approach" | "feedback" | "done" = "intro";
let phaseT = 0;
let lane: number | null = null; // lane the player picked for the current gate (null = no choice yet)
let heroLane = 0; // lane the runner physically stands in; never "between" gates
let remainT = 99; // seconds until the current gate row reaches the runner
let gateV = 0; // running speed for the current gate, m/s
/** the run speeds up gate by gate: the last gate comes this much faster than the first */
const SPEED_RAMP = 0.4;
/** speed for a gate; the row is placed speed × answer time away, so the time to answer never shrinks */
const gateSpeed = (difficulty: Difficulty, index: number) =>
  LEVELS[difficulty].speed * (1 + SPEED_RAMP * Math.min(1, index / (RUN_LENGTH - 1)));
/** the choice freezes shortly before the arch so the runner never jumps lanes inside the posts */
const LOCK_SEC = 0.3;
let moved = false; // player gave any input for this gate
let lastTickSec = 99;
let shownSec = -1; // seconds last written to the HUD timer
let paused = false;
let streak = 0;
let bestStreakRun = 0;
let lastInput: InputMethod = "tap";
let runWords: { id: string; ok: boolean }[] = [];
let fallbackZ = 0;

function persist() { save(data); }

function esc(s: string) { return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!); }
const nl = (s: string) => esc(s).replace(/\n/g, "<br>");

function src(c: Concept) { return data.settings.direction === "ru-en" ? c.ru : c.en; }
function dst(c: Concept) { return data.settings.direction === "ru-en" ? c.en : c.ru; }
function dstLang(): "en" | "ru" { return data.settings.direction === "ru-en" ? "en" : "ru"; }
function totalStars() { return Object.values(data.lessons).reduce((a, l) => a + l.stars, 0); }
function vibrate(ms: number) { if (!data.settings.reducedMotion && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(ms); }

/* ---------------- boot ---------------- */

function webglOk() {
  try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; }
}

async function boot() {
  document.documentElement.lang = data.settings.lang;
  ui.innerHTML = `<div class="loading"><div class="logo small">${logoHtml()}</div><div class="bar"><i id="loadbar"></i></div><p>${t.loading}</p></div>`;
  await document.fonts.load("800 40px Rubik").catch(() => {});
  if (webglOk()) {
    try {
      const q = data.settings.quality === "auto" ? autoQuality() : data.settings.quality;
      stage = new Stage(canvas, q);
      stage.onTick = tick;
      stage.start();
      await stage.load((p) => { const b = $("#loadbar"); if (b) b.style.width = `${Math.round(p * 100)}%`; });
      applyBackpack();
    } catch (e) {
      console.error(e);
      stage?.stop();
      stage = null;
    }
  }
  if (!stage) {
    app.classList.add("fallback");
    requestAnimationFrame(fallbackLoop);
  }
  showMenu();
}

let fbLast = performance.now();
function fallbackLoop(now: number) {
  requestAnimationFrame(fallbackLoop);
  const dt = Math.min((now - fbLast) / 1000, 0.05); fbLast = now;
  tick(dt);
}

function applyBackpack() {
  const b = BACKPACKS.find((x) => x.id === data.daily.selected) ?? BACKPACKS[0];
  stage?.hero.setColors({ canvas: b.canvas, charm: b.charm });
}

/* ---------------- menu ---------------- */

function logoHtml() {
  const title = t.title;
  const cut = title.startsWith("СЛОВО") ? 5 : Math.ceil(title.length / 2);
  const [a, b] = title.includes(" ") ? title.split(" ") : [title.slice(0, cut), title.slice(cut)];
  return `<span class="l1">${esc(a)}</span><span class="l2">${esc(b)}</span>`;
}

function levelButtons() {
  return ([1, 2, 3] as Difficulty[]).map((d) => {
    const name = [t.easy, t.medium, t.hard][d - 1];
    const hint = [t.easyHint, t.mediumHint, t.hardHint][d - 1];
    return `<button class="lvl lvl${d} ${data.settings.difficulty === d ? "on" : ""}" data-level="${d}" aria-pressed="${data.settings.difficulty === d}" title="${esc(hint)}">
      <b>${esc(name)}</b><span class="stars">${"★".repeat(d)}</span></button>`;
  }).join("");
}

function showMenu() {
  screen = "menu";
  run = null; phase = "intro";
  labels.innerHTML = "";
  app.classList.remove("running");
  if (stage) {
    stage.setCam("menu");
    stage.clearRows();
    stage.targetSpeed = 0;
    stage.brake = false;
    stage.hero.setMode("wave");
    stage.hero.fidgets = true;
    stage.hero.turnTarget = 0;
    stage.hero.setSmile(0.75);
    setTimeout(() => { if (screen === "menu" && stage) stage.hero.setMode("idle"); }, 2600);
  }
  const lvl = data.settings.difficulty;
  ui.innerHTML = `
  <div class="menu">
    <div class="topbar">
      <div class="pill"><span class="ico">⭐</span>${totalStars()}<small>/${LESSONS.length * 3}</small></div>
      <div class="pill"><span class="ico">🏆</span>${data.records.best[lvl]}<small>/10</small></div>
      <button class="iconbtn" data-act="settings" aria-label="${esc(t.settings)}">⚙️</button>
    </div>
    <div class="logo">${logoHtml()}</div>
    <div class="ribbon">${esc(data.settings.direction === "ru-en" ? t.subtitle : t.subtitleRev)}</div>
    <div class="bubble" id="bubble">${nl(t.hello)}</div>
    <div class="side">
      <button class="square blue" data-act="daily"><span>📅</span>${nl(t.daily)}${dailyAvailable() ? '<i class="dot"></i>' : ""}</button>
      <button class="square purple" data-act="records"><span>🏆</span>${nl(t.leaderboard)}</button>
    </div>
    <div class="bottom">
      <div class="choose"><span>❦</span>${esc(t.chooseLevel)}<span>❦</span></div>
      <div class="levels">${levelButtons()}</div>
      <p class="lvlhint" id="lvlhint">${esc([t.easyHint, t.mediumHint, t.hardHint][lvl - 1])}</p>
      <button class="play" data-act="play"><span class="chev">«</span>${esc(t.play)}<span class="chev">»</span></button>
      <div class="row3">
        <button class="btn blue" data-act="lessons"><span>📖</span>${esc(t.lessons)}</button>
        <button class="btn orange" data-act="style"><span>🎒</span>${esc(t.style.split(" ")[0])}</button>
        <button class="btn purple" data-act="parents"><span>🔒</span>${esc(t.parents)}</button>
      </div>
    </div>
  </div>`;
  positionBubble();
}

function dailyAvailable() { return data.daily.last !== today(); }

/** beside the hero's hair: the bubble sits up and to the right of it, its tail pointing at the head */
const BUBBLE_AT = new THREE.Vector3(0.2, 1.66, 0);
/** wide screens: the side buttons are far away and the ribbon is close, so it sits lower, beside the face */
const BUBBLE_AT_WIDE = new THREE.Vector3(0.26, 1.4, 0);
const MENU_W = 520; // .menu max-width
/** write an inline style only when it changes (runs every frame) */
function css(el: HTMLElement, prop: "left" | "top" | "bottom" | "width" | "transform" | "fontSize" | "opacity", v: string) {
  if (el.style[prop] !== v) el.style[prop] = v;
}

function positionBubble() {
  const b = document.getElementById("bubble");
  if (!b) return;
  if (!stage) { css(b, "left", "56%"); css(b, "top", "38%"); return; }
  const p = stage.project(innerWidth >= 700 ? BUBBLE_AT_WIDE : BUBBLE_AT);
  // the bubble is positioned inside the centered menu column, not the window
  const w = Math.min(innerWidth, MENU_W), x0 = (innerWidth - w) / 2;
  css(b, "left", `${Math.round(Math.min(p.x - x0, w - 170))}px`);
  css(b, "bottom", `${Math.round(innerHeight - p.y)}px`);
}

function pickLesson(d: Difficulty) {
  const list = lessonsFor(d);
  const last = data.lastLesson[d];
  const notDone = list.find((l) => (data.lessons[l.id]?.stars ?? 0) < 3 && (data.lessons[l.id]?.plays ?? 0) === 0);
  return notDone?.id ?? last ?? list[0].id;
}

/* ---------------- sheets ---------------- */

function sheet(title: string, body: string, cls = "") {
  closeSheet();
  const el = document.createElement("div");
  el.className = `sheet-wrap ${cls}`;
  el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2><button class="iconbtn close" data-act="close" aria-label="${esc(t.close)}">✕</button></header><div class="sheet-body">${body}</div></div>`;
  app.appendChild(el);
  return el;
}
function closeSheet() { document.querySelectorAll(".sheet-wrap").forEach((e) => e.remove()); }

function showLessons(level = data.settings.difficulty) {
  const tabs = ([1, 2, 3] as Difficulty[]).map((d) => `<button class="tab ${d === level ? "on" : ""}" data-tab="${d}">${"★".repeat(d)} ${esc([t.easy, t.medium, t.hard][d - 1])}</button>`).join("");
  const cards = lessonsFor(level).map((l) => {
    const st = data.lessons[l.id]?.stars ?? 0;
    const words = l.conceptIds.map((id) => CONCEPTS[id].glyph).join(" ");
    return `<button class="lesson" data-lesson="${l.id}"><span class="lg">${l.glyph}</span><b>${esc(l.title[data.settings.lang])}</b><span class="lw">${words}</span><span class="ls">${"★".repeat(st)}<i>${"★".repeat(3 - st)}</i></span></button>`;
  }).join("");
  sheet(t.lessons, `<div class="tabs">${tabs}</div><div class="lessons">${cards}</div>`);
}

function toggle(id: string, label: string, on: boolean) {
  return `<label class="tog"><span>${esc(label)}</span><input type="checkbox" data-set="${id}" ${on ? "checked" : ""}><i></i></label>`;
}
function choice(id: string, label: string, value: string, opts: [string, string][]) {
  return `<div class="choice"><span>${esc(label)}</span><div class="seg">${opts.map(([v, n]) => `<button data-choice="${id}" data-value="${v}" class="${v === value ? "on" : ""}">${esc(n)}</button>`).join("")}</div></div>`;
}

function showSettings() {
  const s = data.settings;
  sheet(t.settings, `
    ${toggle("sound", t.sound, s.sound)}
    ${toggle("music", t.music, s.music)}
    ${toggle("voice", t.voice, s.voice)}
    ${toggle("reducedMotion", t.reduced, s.reducedMotion)}
    ${choice("lang", t.lang, s.lang, [["ru", "Русский"], ["en", "English"]])}
    ${choice("direction", t.direction, s.direction, [["ru-en", t.dirRuEn], ["en-ru", t.dirEnRu]])}
    ${choice("quality", t.quality, s.quality, [["auto", t.qAuto], ["low", t.qLow], ["medium", t.qMedium], ["high", t.qHigh]])}
    <p class="muted">${esc(t.privacy)}</p>`);
}

function showRecords() {
  const r = data.records;
  const acc = r.answers ? Math.round((r.correct / r.answers) * 100) : 0;
  sheet(t.records, `<div class="stats">
    ${([1, 2, 3] as Difficulty[]).map((d) => `<div class="stat lvl${d}"><b>${r.best[d]}/10</b><span>${t.bestScore} · ${esc([t.easy, t.medium, t.hard][d - 1])}</span></div>`).join("")}
    <div class="stat"><b>⭐ ${totalStars()}</b><span>${t.totalStars}</span></div>
    <div class="stat"><b>🔥 ${r.bestStreak}</b><span>${t.streak}</span></div>
    <div class="stat"><b>🏃 ${r.runs}</b><span>${t.totalRuns}</span></div>
    <div class="stat"><b>🎯 ${acc}%</b><span>${t.accuracy}</span></div></div>`);
}

function showStyle() {
  const items = BACKPACKS.map((b) => {
    const open = data.daily.unlocked.includes(b.id);
    return `<button class="swatch ${data.daily.selected === b.id ? "on" : ""}" data-pack="${b.id}" ${open ? "" : "disabled"}>
      <i style="background:${b.canvas}"><em style="background:${b.charm}"></em></i><span>${open ? esc(b.name[data.settings.lang]) : "🔒"}</span></button>`;
  }).join("");
  sheet(t.style, `<div class="swatches">${items}</div><p class="muted">${esc(t.dailyTitle)} → +1 🎒</p>`);
}

function showDaily() {
  const can = dailyAvailable();
  sheet(t.dailyTitle, `<div class="daily"><div class="gift ${can ? "" : "opened"}">🎁</div>
    ${can ? `<button class="play small" data-act="claim">${esc(t.dailyClaim)}</button>` : `<p>${esc(t.dailyDone)}</p>`}</div>`);
}

function claimDaily() {
  if (!dailyAvailable()) return;
  data.daily.last = today();
  const locked = BACKPACKS.filter((b) => !data.daily.unlocked.includes(b.id));
  let msg = "⭐";
  if (locked.length) {
    const b = locked[Math.floor(Math.random() * locked.length)];
    data.daily.unlocked.push(b.id); data.daily.selected = b.id;
    msg = `${t.dailyGot} ${b.name[data.settings.lang]}`;
    applyBackpack();
  }
  persist();
  audio.sfx("reward");
  stage?.hero.setMode("celebrate");
  setTimeout(() => stage && screen === "menu" && stage.hero.setMode("idle"), 1800);
  sheet(t.dailyTitle, `<div class="daily"><div class="gift opened">🎒</div><p class="big">${esc(msg)}</p><button class="btn blue" data-act="style">${esc(t.style)}</button></div>`);
  vibrate(30);
}

let holdTimer = 0;
function showParentsGate() {
  sheet(t.parents, `<div class="gate"><button class="hold" id="hold"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44"/><circle class="p" cx="50" cy="50" r="44"/></svg><span>🔒</span></button><p>${esc(t.holdToOpen)}</p></div>`);
  const h = $("#hold");
  const start = (e: Event) => {
    e.preventDefault();
    h.classList.add("holding");
    holdTimer = window.setTimeout(showParents, 2000);
  };
  const stop = () => { h.classList.remove("holding"); clearTimeout(holdTimer); };
  h.addEventListener("pointerdown", start);
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => h.addEventListener(ev, stop));
}

function showParents() {
  const r = data.records;
  const acc = r.answers ? Math.round((r.correct / r.answers) * 100) : 0;
  const hard = Object.entries(data.words).filter(([, w]) => w.errors > 0).sort((a, b) => b[1].errors - a[1].errors).slice(0, 8)
    .map(([id, w]) => { const c = CONCEPTS[id]; return c ? `<li>${c.glyph} ${esc(c.ru)} — <b>${esc(c.en)}</b> <small>×${w.errors}</small></li>` : ""; }).join("");
  const fps = r.fps.length ? [...r.fps].sort((a, b) => a - b)[Math.floor(r.fps.length / 2)] : 0;
  const rating = data.ratings.length ? (data.ratings.reduce((a, b) => a + b, 0) / data.ratings.length).toFixed(1) : "—";
  sheet(t.parents, `<div class="stats">
    <div class="stat"><b>${r.runs}</b><span>${t.runs}</span></div>
    <div class="stat"><b>${r.answers}</b><span>${t.answers}</span></div>
    <div class="stat"><b>${acc}%</b><span>${t.accuracy}</span></div>
    <div class="stat"><b>${rating}</b><span>${t.likeQ}</span></div>
    <div class="stat"><b>${fps || "—"}</b><span>${t.fps}</span></div>
    <div class="stat"><b>${totalStars()}</b><span>${t.totalStars}</span></div></div>
    <h3>${t.hardWords}</h3><ul class="hardwords">${hard || "<li>—</li>"}</ul>
    <div class="col"><button class="btn blue" data-act="export">${esc(t.export)}</button><button class="btn red" data-act="reset">${esc(t.reset)}</button></div>
    <p class="muted">${esc(t.privacy)}</p>`);
}

/* ---------------- run ---------------- */

function startRun(lessonId: string) {
  closeSheet();
  audio.unlock();
  const lesson = lessonById(lessonId);
  const d = lesson.difficulty as Difficulty;
  data.settings.difficulty = d;
  data.lastLesson[d] = lessonId;
  persist();
  const weak = lesson.conceptIds.filter((id) => (data.words[id]?.errors ?? 0) > (data.words[id]?.correct ?? 0) / 3);
  rng = mulberry32((Date.now() ^ 0x9e3779b9) >>> 0);
  run = createRun(lessonId, d, rng, { priority: data.carryOver[lessonId] ?? [], weak });
  data.carryOver[lessonId] = [];
  runWords = [];
  streak = 0; bestStreakRun = 0;
  screen = "run";
  phase = "intro"; phaseT = 0;
  const cfg = LEVELS[d];
  lane = null;
  heroLane = cfg.lanes === 3 ? 1 : (rng() < 0.5 ? 0 : 1);
  moved = false;
  paused = false;
  app.classList.add("running");
  if (stage) {
    stage.setLanes(cfg.lanes);
    // turn round with little steps, crouch into a set position, then burst off on "Go!"
    stage.hero.setMode("ready");
    stage.hero.fidgets = false;
    stage.hero.turnTarget = 1;
    stage.hero.setSmile(0.7);
    stage.setCam("run");
    stage.targetSpeed = 0;
  }
  renderHud();
  callout(t.ready, "ready");
  goFired = false;
}

const INTRO_GO = 1.1; // seconds of "get set" before the first stride
let goFired = false;

/** big centered word for start / special moments */
function callout(text: string, kind: string) {
  const el = document.createElement("div");
  el.className = `callout ${kind}`;
  el.textContent = text;
  app.appendChild(el);
  setTimeout(() => el.remove(), kind === "go" ? 900 : 1150);
}

function renderHud() {
  if (!run) return;
  const cfg = LEVELS[run.difficulty];
  const three = cfg.lanes === 3;
  shownSec = -1;
  ui.innerHTML = `
  <div class="hud">
    <div class="topbar">
      <div class="pill"><span class="ico">⭐</span><span id="h-progress">${Math.min(run.index + 1, RUN_LENGTH)}/${RUN_LENGTH}</span></div>
      <div class="pill"><span class="ico">🏆</span><span id="h-correct">${esc(t.correctN(run.correct))}</span></div>
      <div class="pill"><span class="ico">⏱️</span><span id="h-time">—</span></div>
      <button class="iconbtn" data-act="pause" aria-label="${esc(t.pause)}">⏸</button>
    </div>
    <div class="prompt" id="prompt" aria-live="polite">
      <div class="word"><span class="glyph" id="p-glyph"></span><span id="p-word"></span></div>
      <div class="ask">${esc(data.settings.direction === "ru-en" ? t.promptRuEn : t.promptEnRu)}</div>
      <div class="timer"><i id="p-timer"></i></div>
    </div>
    <div class="toast" id="toast" aria-live="assertive"></div>
    <div class="hintpill" id="hintpill">💡 ${esc(run.index === 0 ? t.hintSwipe : t.hint)}</div>
    <div class="controls ${three ? "three" : ""}">
      <button class="ctrl left" data-dir="-1" aria-label="←"><span>«</span></button>
      <button class="ctrl right" data-dir="1" aria-label="→"><span>»</span></button>
    </div>
  </div>`;
  updatePrompt();
}

let labelW100: number[] = [];

function updatePrompt() {
  if (!run || isFinished(run)) return;
  const q = run.questions[run.index];
  const c = CONCEPTS[q.conceptId];
  $("#p-word").textContent = src(c);
  $("#p-glyph").textContent = c.glyph;
  $("#h-progress").textContent = `${run.index + 1}/${RUN_LENGTH}`;
  $("#h-correct").textContent = t.correctN(run.correct);
  audio.preload(q.options, dstLang());
  labels.innerHTML = q.options.map((id, i) => `<button class="glabel" data-lane="${i}" style="opacity:0">${esc(dst(CONCEPTS[id]))}</button>`).join("");
  labelW100 = [...labels.children].map((el) => { (el as HTMLElement).style.fontSize = "100px"; return (el as HTMLElement).offsetWidth; });
}

function spawnGate() {
  if (!run) return;
  const cfg = LEVELS[run.difficulty];
  phase = "approach"; phaseT = 0;
  moved = false;
  lastTickSec = 99;
  shownSec = -1;
  remainT = cfg.answerTime;
  lane = null; // no input yet for this gate; the runner keeps his lane, and that lane is the answer
  gateV = gateSpeed(run.difficulty, run.index);
  if (stage) { stage.spawnRow(gateV * cfg.answerTime); stage.targetSpeed = gateV; }
  else fallbackZ = -gateV * cfg.answerTime;
  updatePrompt();
  markCtrls(null, null);
  const p = $("#prompt"); p?.classList.remove("pop"); void p?.offsetWidth; p?.classList.add("pop");
}

function select(dir: number | null, absolute: number | null, how: InputMethod) {
  if (screen !== "run" || paused || !run || phase !== "approach" || remainT < LOCK_SEC) return;
  const lanes = LEVELS[run.difficulty].lanes;
  let next: number;
  if (absolute != null) next = absolute;
  else if (dir === 0) next = heroLane; // swipe up: "this one"
  else if (lanes === 2) next = dir! < 0 ? 0 : 1;
  else next = THREE.MathUtils.clamp(heroLane + dir!, 0, 2);
  if (next !== lane || !moved) { audio.sfx("whoosh"); vibrate(8); }
  lane = next; heroLane = next; moved = true; lastInput = how;
  $("#hintpill")?.classList.add("hide");
  labels.querySelectorAll(".glabel").forEach((el, i) => el.classList.toggle("sel", i === lane));
  markCtrls(lanes === 2 ? lane : null, "on");
}

/** highlights the on-screen button that matches the chosen side (2 lanes), or flashes the result on it */
function markCtrls(side: number | null, cls: "on" | "good" | "bad" | null) {
  document.querySelectorAll<HTMLElement>(".ctrl").forEach((el, i) => {
    el.classList.remove("on", "good", "bad");
    if (cls && side === i) el.classList.add(cls);
  });
}

function resolve() {
  if (!run) return;
  const q = run.questions[run.index];
  // the answer is the gate the runner actually runs through; staying in the right lane is a right answer.
  // Camping gives no edge: correct lanes are balanced across the run (balancedLanes, at most 2 in a row).
  const chosen = heroLane;
  const res = answer(run, chosen, rng);
  run = res.run;
  const c = CONCEPTS[q.conceptId];
  const w = (data.words[c.id] ??= { attempts: 0, correct: 0, errors: 0, last: null });
  w.attempts++; w.last = new Date().toISOString();
  data.records.answers++;
  runWords.push({ id: c.id, ok: res.correct });
  const row = stage?.row;
  const toast = $("#toast");
  labels.querySelectorAll<HTMLElement>(".glabel").forEach((el, i) => {
    el.classList.add(i === q.correctLane ? "good" : i === chosen ? "bad" : "dim");
  });
  if (run.lanes === 2) markCtrls(chosen, chosen === q.correctLane ? "good" : "bad");
  if (res.correct) {
    w.correct++; data.records.correct++;
    streak++; bestStreakRun = Math.max(bestStreakRun, streak);
    audio.sfx("correct");
    vibrate(15);
    const g = row?.gates[q.correctLane];
    if (g && stage) {
      g.open();
      stage.hero.hop();
      const p = new THREE.Vector3(); g.labelAnchor(p);
      stage.fx.burst(p, new THREE.Color("#7dffa0"), data.settings.reducedMotion ? 20 : 70);
      if (!data.settings.reducedMotion) stage.fovKick = 6;
    }
    toast.innerHTML = `<b class="ok">${esc(t.great[Math.floor(Math.random() * t.great.length)])}</b> ${c.glyph} ${esc(src(c))} — <b>${esc(dst(c))}</b>`;
  } else {
    w.errors++;
    streak = 0;
    audio.sfx("wrong");
    vibrate(40);
    if (row && stage) {
      row.gates[chosen].bump();
      row.gates[q.correctLane].reveal();
      stage.hero.stumble();
      stage.fx.scuff(stage.hero.laneX);
      if (!data.settings.reducedMotion) stage.kick(0.1);
      stage.speed *= 0.45;
    }
    toast.innerHTML = `<span>${esc(t.oops)}</span> ${c.glyph} ${esc(src(c))} — <b>${esc(dst(c))}</b>`;
  }
  toast.className = `toast show ${res.correct ? "good" : "soft"}`;
  setTimeout(() => audio.say(c.id, dstLang()), res.correct ? 150 : 250);
  $("#h-correct").textContent = t.correctN(run.correct);
  phase = "feedback"; phaseT = 0;
  persist();
}

function finishRun() {
  if (!run) return;
  phase = "done";
  const r = run;
  const stars = starsFor(r.correct);
  const prev = data.lessons[r.lessonId] ?? { stars: 0, best: 0, plays: 0 };
  data.lessons[r.lessonId] = { stars: Math.max(prev.stars, stars), best: Math.max(prev.best, r.correct), plays: prev.plays + 1 };
  data.records.runs++;
  data.records.best[r.difficulty] = Math.max(data.records.best[r.difficulty], r.correct);
  data.records.bestStreak = Math.max(data.records.bestStreak, bestStreakRun);
  data.carryOver[r.lessonId] = r.carryOver;
  if (stage) { data.records.fps.push(stage.fps()); data.records.fps = data.records.fps.slice(-30); }
  persist();
  labels.innerHTML = "";
  audio.sfx("finish");
  if (stage) {
    stage.targetSpeed = 0;
    lane = null;
    const s = stage;
    // let him run out the speed first, then turn to the camera and react
    setTimeout(() => {
      if (screen !== "run") return;
      s.hero.turnTarget = 0;
      s.setCam("finish");
    }, 650);
    setTimeout(() => {
      if (screen !== "run") return;
      const good = r.correct >= 5;
      s.hero.setMode(good ? "celebrate" : "sad");
      s.hero.setSmile(good ? 1 : 0.15);
      if (good) s.fx.celebrate(new THREE.Vector3(s.hero.laneX, 0, 0));
    }, 1150);
  }
  setTimeout(() => showResults(r, stars, prev.stars), 1900);
}

function showResults(r: Run, stars: number, prevStars: number) {
  screen = "results";
  app.classList.remove("running");
  const lesson = lessonById(r.lessonId);
  const seen = new Map<string, boolean>();
  for (const w of runWords) seen.set(w.id, (seen.get(w.id) ?? true) && w.ok);
  const words = [...seen].map(([id, ok], i) => { const c = CONCEPTS[id]; return `<li class="${ok ? "ok" : "miss"}" style="--i:${i}">${c.glyph} <span>${esc(src(c))}</span> <b>${esc(dst(c))}</b><button class="say" data-say="${id}" aria-label="▶">🔊</button></li>`; }).join("");
  const suggestNext = r.correct >= 8 && r.difficulty < 3;
  const showRate = data.ratings.length < 50 && data.records.runs % 3 === 1;
  ui.innerHTML = `<div class="results">
    <div class="card">
      <h2>${esc(t.results)}</h2>
      <div class="bigstars">${[1, 2, 3].map((i) => `<span class="${i <= stars ? "on" : ""} ${i <= stars && i > prevStars ? "new" : ""}" style="--d:${i * 0.18}s">★</span>`).join("")}</div>
      <p class="score">${esc(t.resultLine(r.correct))}</p>
      <p class="muted">${lesson.glyph} ${esc(lesson.title[data.settings.lang])} · ${esc([t.easy, t.medium, t.hard][r.difficulty - 1])}</p>
      ${suggestNext ? `<button class="btn orange next" data-act="nextlevel">⬆ ${esc(t.nextLevel)}</button>` : ""}
      <h3>${esc(t.words)}</h3>
      <ul class="words">${words}</ul>
      ${showRate ? `<div class="rate"><span>${esc(t.likeQ)}</span>${["😞", "🙁", "😐", "🙂", "😍"].map((e, i) => `<button data-rate="${i + 1}">${e}</button>`).join("")}</div>` : ""}
      <button class="play" data-act="again">${esc(t.again)}</button>
      <div class="row2"><button class="btn blue" data-act="lessons">${esc(t.toLessons)}</button><button class="btn purple" data-act="menu">${esc(t.toMenu)}</button></div>
    </div></div>`;
}

function togglePause(on: boolean) {
  if (screen !== "run") return;
  paused = on;
  if (stage) {
    stage.targetSpeed = on ? 0 : run && phase !== "intro" && phase !== "done" ? gateV : 0;
    stage.brake = on;
    if (!on) { stage.hero.turnTarget = 1; if (phase !== "intro" && phase !== "done") stage.hero.setMode("run"); }
  }
  if (on) {
    document.querySelectorAll(".callout").forEach((el) => el.remove());
    sheet(t.pause, `<div class="col"><button class="play" data-act="resume">${esc(t.resume)}</button><button class="btn purple" data-act="menu">${esc(t.toMenu)}</button></div>`, "pause");
  } else closeSheet();
}

/* ---------------- frame ---------------- */

function tick(dt: number) {
  if (screen === "menu") positionBubble();
  if (screen !== "run" || !run || paused) {
    if (stage && screen !== "run") stage.hero.laneX += (0 - stage.hero.laneX) * (1 - Math.exp(-dt * 6));
    // paused: once he has stopped, he turns half round and waits, looking back at the player
    if (stage && paused && stage.speed < 0.6) { stage.hero.turnTarget = 0.62; stage.hero.setMode("idle"); }
    return;
  }
  const cfg = LEVELS[run.difficulty];
  phaseT += dt;
  // runner follows the chosen lane
  if (stage) {
    const tx = phase === "done" ? 0 : stage.laneX(lane ?? heroLane);
    stage.hero.laneX += (tx - stage.hero.laneX) * (1 - Math.exp(-dt * 9));
  }
  if (phase === "intro" && phaseT > INTRO_GO && !goFired) {
    goFired = true;
    callout(t.go, "go");
    audio.sfx("whoosh");
    vibrate(12);
    if (stage) { stage.hero.setMode("run"); stage.targetSpeed = cfg.speed; stage.kick(0.05); stage.fovKick = 4; }
  }
  if (phase === "intro" && phaseT > INTRO_GO + 0.7) spawnGate();
  if (phase === "approach") {
    const z = stage?.row ? stage.row.group.position.z : (fallbackZ += gateV * dt);
    const remain = Math.max(0, -z / gateV);
    remainT = remain;
    const sec = Math.ceil(remain);
    if (sec !== shownSec) {
      shownSec = sec;
      const tEl = $("#h-time");
      if (tEl) tEl.textContent = `${sec} ${t.sec}`;
      $("#p-timer")?.classList.toggle("low", sec <= 3);
    }
    const bar = $("#p-timer");
    if (bar) css(bar, "width", `${((remain / cfg.answerTime) * 100).toFixed(1)}%`);
    if (sec <= 3 && sec < lastTickSec && sec > 0) { audio.sfx("tick"); lastTickSec = sec; }
    if (z >= -0.4) resolve();
  }
  if (phase === "feedback" && phaseT > (run.correct ? 1.25 : 1.25)) {
    $("#toast")?.classList.remove("show");
    run = advance(run);
    if (isFinished(run)) finishRun();
    else spawnGate();
  }
  // gate labels follow the arches
  if (stage && (phase === "approach" || phase === "feedback")) {
    const anchors = stage.labelAnchors();
    const els = labels.children as HTMLCollectionOf<HTMLElement>;
    // far away the arches are tiny and long words would overlap: spread the labels over equal
    // screen slots, then let them slide onto their own arch as the row comes closer
    const n = anchors.length, W = innerWidth;
    const spacing = n > 1 ? anchors[1].x - anchors[0].x : W;
    const slotW = W / n;
    const k = THREE.MathUtils.clamp((slotW - spacing) / (slotW * 0.5), 0, 1);
    const avail = THREE.MathUtils.lerp(Math.max(spacing, slotW * 0.5), slotW, k) * 0.94;
    anchors.forEach((a, i) => {
      const el = els[i];
      if (!el) return;
      let size = THREE.MathUtils.clamp(a.scale * 0.95, 18, 54);
      const w100 = labelW100[i] || 1;
      if (w100 * size / 100 > avail) size = Math.max(12, avail * 100 / w100);
      const x = THREE.MathUtils.lerp(a.x, slotW * (i + 0.5), k);
      css(el, "transform", `translate(${x.toFixed(1)}px, ${a.y.toFixed(1)}px) translate(-50%, -50%)`);
      css(el, "fontSize", `${size.toFixed(1)}px`);
      const fade = phase === "feedback" ? Math.max(0, 1 - phaseT * 1.6) : Math.min(1, phaseT * 2);
      css(el, "opacity", `${a.visible ? +fade.toFixed(2) : 0}`);
    });
  } else if (!stage && phase === "approach") {
    const els = labels.children as HTMLCollectionOf<HTMLElement>;
    for (let i = 0; i < els.length; i++) { els[i].style.opacity = "1"; els[i].classList.add("static"); }
  }
}

/* ---------------- input ---------------- */

document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-level],[data-lesson],[data-tab],[data-choice],[data-pack],[data-rate],[data-say],[data-dir],[data-lane]");
  audio.unlock();
  if (!el) return;
  const d = el.dataset;
  if (d.dir) { select(Number(d.dir), null, "button"); return; }
  if (d.lane) { select(null, Number(d.lane), "tap"); return; }
  audio.sfx("click");
  if (d.level) {
    data.settings.difficulty = Number(d.level) as Difficulty; persist();
    document.querySelectorAll(".lvl").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-pressed", String(b === el)); });
    const h = $("#lvlhint"); if (h) h.textContent = [t.easyHint, t.mediumHint, t.hardHint][data.settings.difficulty - 1];
    stage?.hero.setMode("wave"); setTimeout(() => screen === "menu" && stage?.hero.setMode("idle"), 1200);
    return;
  }
  if (d.lesson) { startRun(d.lesson); return; }
  if (d.tab) { showLessons(Number(d.tab) as Difficulty); return; }
  if (d.pack) { data.daily.selected = d.pack; persist(); applyBackpack(); showStyle(); return; }
  if (d.rate) { data.ratings.push(Number(d.rate)); persist(); el.parentElement!.innerHTML = "💛"; return; }
  if (d.say) { audio.say(d.say, dstLang()); return; }
  if (d.choice) {
    const s = data.settings as unknown as Record<string, string>;
    s[d.choice] = d.value!; persist();
    if (d.choice === "quality") { location.reload(); return; }
    if (d.choice === "lang") { t = DICTS[data.settings.lang]; document.documentElement.lang = data.settings.lang; }
    if (screen === "menu") showMenu();
    showSettings();
    return;
  }
  switch (d.act) {
    case "play": startRun(pickLesson(data.settings.difficulty)); break;
    case "settings": showSettings(); break;
    case "lessons": showLessons(); break;
    case "records": showRecords(); break;
    case "daily": showDaily(); break;
    case "claim": claimDaily(); break;
    case "style": showStyle(); break;
    case "parents": showParentsGate(); break;
    case "close": closeSheet(); if (screen === "menu") showMenu(); break;
    case "pause": togglePause(true); break;
    case "resume": togglePause(false); break;
    case "menu": closeSheet(); paused = false; showMenu(); break;
    case "again": if (run) startRun(run.lessonId); break;
    case "nextlevel": if (run) { const d2 = (run.difficulty + 1) as Difficulty; data.settings.difficulty = d2; startRun(pickLesson(d2)); } break;
    case "export": exportData(); break;
    case "reset": if (confirm(t.resetConfirm)) { data = resetSave(); t = DICTS[data.settings.lang]; applyBackpack(); closeSheet(); showMenu(); } break;
  }
});

document.addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement;
  const key = el.dataset.set;
  if (!key) return;
  (data.settings as unknown as Record<string, boolean>)[key] = el.checked;
  persist();
  audio.sound = data.settings.sound; audio.voice = data.settings.voice;
  if (key === "music") { audio.unlock(); audio.setMusic(el.checked); }
});

// first gesture in the menu: hero says hello
let greeted = false;
document.addEventListener("pointerdown", () => {
  audio.unlock();
  if (!greeted && screen === "menu") {
    greeted = true;
    setTimeout(() => { if (screen === "menu") audio.say("_hello", data.settings.lang === "ru" ? "ru" : "en"); }, 150);
  }
}, { capture: true });

// touch: tap on a lane area or swipe; ignored on UI controls
let touch: { x: number; y: number; t: number; id: number } | null = null;
app.addEventListener("pointerdown", (e) => {
  if (screen !== "run" || (e.target as HTMLElement).closest("button, .sheet-wrap")) return;
  touch = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
});
app.addEventListener("pointerup", (e) => {
  if (!touch || touch.id !== e.pointerId || !run) { touch = null; return; }
  const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
  const lanes = LEVELS[run.difficulty].lanes;
  if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.2) select(Math.sign(dx), null, "swipe");
  else if (dy < -40 && Math.abs(dy) > Math.abs(dx) * 1.2) select(0, null, "swipe");
  else if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && performance.now() - touch.t < 450) {
    const w = innerWidth;
    const abs = lanes === 2 ? (e.clientX < w / 2 ? 0 : 1) : Math.min(2, Math.floor((e.clientX / w) * 3));
    select(null, abs, "tap");
    const rp = document.createElement("div");
    rp.className = "ripple"; rp.style.left = `${e.clientX}px`; rp.style.top = `${e.clientY}px`;
    app.appendChild(rp); setTimeout(() => rp.remove(), 500);
  }
  touch = null;
});
app.addEventListener("touchmove", (e) => { if (screen === "run") e.preventDefault(); }, { passive: false });

document.addEventListener("keydown", (e) => {
  if (screen === "run") {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "ф") select(-1, null, "keyboard");
    else if (e.key === "ArrowRight" || e.key === "d" || e.key === "в") select(1, null, "keyboard");
    else if (e.key === "ArrowUp" || e.key === "w" || e.key === "ц" || e.key === "Enter") select(0, null, "keyboard");
    else if (["1", "2", "3"].includes(e.key) && run && Number(e.key) <= LEVELS[run.difficulty].lanes) select(null, Number(e.key) - 1, "keyboard");
    else if (e.key === "Escape" || e.key === " " || e.key === "p") { e.preventDefault(); togglePause(!paused); }
  } else if (e.key === "Escape") { closeSheet(); }
  else if (screen === "menu" && e.key === "Enter" && !document.querySelector(".sheet-wrap")) startRun(pickLesson(data.settings.difficulty));
});

document.addEventListener("visibilitychange", () => { if (document.hidden && screen === "run" && !paused) togglePause(true); });

function exportData() {
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), lastInput, ...data }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `slovobeg-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// debug handle for automated checks
(window as unknown as { __game: unknown }).__game = { get stage() { return stage; }, get run() { return run; }, get screen() { return screen; }, get phase() { return phase; }, select, startRun };

boot();
