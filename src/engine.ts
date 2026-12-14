import { CONCEPTS, lessonById } from "./content";
import type { Difficulty, Question, Run } from "./types";
import { LEVELS } from "./types";

export const RUN_LENGTH = 10;
export const MAX_SAME_LANE = 2;
export const MAX_PER_CONCEPT = 3;

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeQuestion(conceptId: string, lessonIds: string[], lanes: number, correctLane: number, rng: Rng, origin: Question["origin"]): Question {
  const distractors = shuffle(lessonIds.filter((id) => id !== conceptId), rng).slice(0, lanes - 1);
  const options = [...distractors];
  options.splice(correctLane, 0, conceptId);
  return { conceptId, options, correctLane, selectedLane: null, origin };
}

/**
 * Correct lanes for a whole run: every lane gets an equal share (10 → 5/5 or 4/3/3) and the
 * same lane never repeats more than MAX_SAME_LANE times in a row, so "always stay left"
 * or "repeat the last answer" earns nothing.
 */
export function balancedLanes(n: number, lanes: number, rng: Rng): number[] {
  const bag: number[] = [];
  for (let i = 0; i < n; i++) bag.push(i % lanes);
  // the remainder goes to random lanes, not always to lane 0
  const extra = n % lanes;
  if (extra) {
    const lucky = shuffle(Array.from({ length: lanes }, (_, i) => i), rng).slice(0, extra);
    for (let i = 0; i < extra; i++) bag[n - extra + i] = lucky[i];
  }
  for (let attempt = 0; attempt < 200; attempt++) {
    const order = shuffle(bag, rng);
    if (maxRun(order) <= MAX_SAME_LANE) return order;
  }
  // deterministic fallback: greedy pick of the most plentiful allowed lane
  const left = Array.from({ length: lanes }, (_, l) => bag.filter((x) => x === l).length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const tail = out.slice(-MAX_SAME_LANE);
    const blocked = tail.length === MAX_SAME_LANE && tail.every((l) => l === tail[0]) ? tail[0] : -1;
    let best = -1;
    for (let l = 0; l < lanes; l++) if (l !== blocked && left[l] > 0 && (best < 0 || left[l] > left[best])) best = l;
    out.push(best); left[best]--;
  }
  return out;
}

function maxRun(xs: number[]): number {
  let best = 0, cur = 0;
  for (let i = 0; i < xs.length; i++) { cur = i && xs[i] === xs[i - 1] ? cur + 1 : 1; best = Math.max(best, cur); }
  return best;
}

export function createRun(
  lessonId: string,
  difficulty: Difficulty,
  rng: Rng,
  opts: { priority?: string[]; weak?: string[] } = {},
): Run {
  const lesson = lessonById(lessonId);
  const lanes = LEVELS[difficulty].lanes;
  const ids = lesson.conceptIds;
  const priority = (opts.priority ?? []).filter((id) => ids.includes(id));
  const base = [...priority, ...shuffle(ids.filter((id) => !priority.includes(id)), rng)];
  // repeats: prefer weak concepts, then random, never more than MAX_PER_CONCEPT in total
  const weak = (opts.weak ?? []).filter((id) => ids.includes(id));
  const pool = [...shuffle(weak, rng), ...shuffle(ids, rng), ...shuffle(ids, rng)];
  const repeats: string[] = [];
  for (const id of pool) {
    if (repeats.length === RUN_LENGTH - ids.length) break;
    if (repeats.includes(id)) continue;
    if (repeats.length && repeats[repeats.length - 1] === id) continue;
    repeats.push(id);
  }
  const order = [...base, ...repeats];
  // avoid the same word twice in a row at the base/repeat border
  if (order[5] === order[6]) [order[6], order[9]] = [order[9], order[6]];
  const laneOrder = balancedLanes(order.length, lanes, rng);
  const questions = order.map((id, i) => makeQuestion(id, ids, lanes, laneOrder[i], rng, i < ids.length ? "base" : "repeat"));
  return { lessonId, difficulty, lanes, questions, index: 0, correct: 0, carryOver: [] };
}

export interface AnswerResult {
  correct: boolean;
  conceptId: string;
  run: Run;
}

/** Resolves the current question. lane === null means the timer ran out. */
export function answer(run: Run, lane: number | null, rng: Rng): AnswerResult {
  const q = run.questions[run.index];
  const correct = lane === q.correctLane;
  const questions = run.questions.map((x, i) => (i === run.index ? { ...x, selectedLane: lane } : x));
  let carryOver = run.carryOver;
  if (!correct) {
    const remaining = RUN_LENGTH - 1 - run.index;
    const count = questions.filter((x) => x.conceptId === q.conceptId).length;
    if (remaining >= 2 && count < MAX_PER_CONCEPT) {
      // put the missed word back 2–4 gates later by replacing a plain repeat
      const lesson = lessonById(run.lessonId);
      const candidates: number[] = [];
      for (let off = 2; off <= 4; off++) {
        const at = run.index + off;
        if (at < RUN_LENGTH && questions[at].origin === "repeat" && questions[at].conceptId !== q.conceptId) candidates.push(at);
      }
      if (candidates.length) {
        const at = candidates[Math.floor(rng() * candidates.length)];
        const old = questions[at];
        questions[at] = makeQuestion(q.conceptId, lesson.conceptIds, run.lanes, old.correctLane, rng, "correction");
      } else if (!carryOver.includes(q.conceptId)) {
        carryOver = [...carryOver, q.conceptId];
      }
    } else if (!carryOver.includes(q.conceptId)) {
      carryOver = [...carryOver, q.conceptId];
    }
  }
  return {
    correct,
    conceptId: q.conceptId,
    run: { ...run, questions, correct: run.correct + (correct ? 1 : 0), carryOver },
  };
}

export function advance(run: Run): Run {
  return { ...run, index: run.index + 1 };
}

export function isFinished(run: Run): boolean {
  return run.index >= RUN_LENGTH;
}

export function starsFor(correct: number): 0 | 1 | 2 | 3 {
  if (correct >= 10) return 3;
  if (correct >= 8) return 2;
  if (correct >= 5) return 1;
  return 0;
}

export function conceptOf(id: string) {
  return CONCEPTS[id];
}
