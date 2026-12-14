import { describe, expect, it } from "vitest";
import { LESSONS, validateContent } from "./content";
import { answer, advance, balancedLanes, createRun, mulberry32, MAX_SAME_LANE, RUN_LENGTH } from "./engine";
import type { Difficulty } from "./types";

function maxStreak(lanes: number[]) {
  let best = 0, cur = 0, prev = -1;
  for (const l of lanes) { cur = l === prev ? cur + 1 : 1; prev = l; best = Math.max(best, cur); }
  return best;
}

describe("content", () => {
  it("is valid", () => expect(validateContent()).toEqual([]));
  it("has 4 lessons per difficulty", () => {
    for (const d of [1, 2, 3]) expect(LESSONS.filter((l) => l.difficulty === d)).toHaveLength(4);
  });
});

describe("createRun", () => {
  for (const lesson of LESSONS) {
    it(`builds a valid run for ${lesson.id}`, () => {
      for (let seed = 1; seed < 60; seed++) {
        const run = createRun(lesson.id, lesson.difficulty as Difficulty, mulberry32(seed));
        expect(run.questions).toHaveLength(RUN_LENGTH);
        // first six cover every concept once
        expect(new Set(run.questions.slice(0, 6).map((q) => q.conceptId)).size).toBe(6);
        for (const q of run.questions) {
          expect(q.options).toHaveLength(run.lanes);
          expect(new Set(q.options).size).toBe(run.lanes);
          expect(q.options[q.correctLane]).toBe(q.conceptId);
          for (const o of q.options) expect(lesson.conceptIds).toContain(o);
        }
        expect(maxStreak(run.questions.map((q) => q.correctLane))).toBeLessThanOrEqual(MAX_SAME_LANE);
        for (let i = 1; i < RUN_LENGTH; i++) expect(run.questions[i].conceptId).not.toBe(run.questions[i - 1].conceptId);
      }
    });
  }

  it("uses 3 lanes on hard", () => {
    expect(createRun("wildlife", 3, mulberry32(3)).lanes).toBe(3);
    expect(createRun("animals", 1, mulberry32(3)).lanes).toBe(2);
  });

  it("puts priority words first", () => {
    const run = createRun("animals", 1, mulberry32(9), { priority: ["pig"] });
    expect(run.questions[0].conceptId).toBe("pig");
  });
});

describe("answer", () => {
  it("counts correct answers", () => {
    let run = createRun("animals", 1, mulberry32(5));
    const r = answer(run, run.questions[0].correctLane, mulberry32(1));
    expect(r.correct).toBe(true);
    expect(r.run.correct).toBe(1);
  });

  it("returns a missed word 2–4 gates later", () => {
    for (let seed = 1; seed < 40; seed++) {
      const run = createRun("food", 1, mulberry32(seed));
      // wrong answer at question 7 (index 6) – positions 8..10 are repeats
      let r = { ...run, index: 6 };
      const missed = r.questions[6].conceptId;
      const res = answer(r, null, mulberry32(seed));
      expect(res.correct).toBe(false);
      const later = res.run.questions.slice(8, 11).map((q) => q.conceptId);
      const total = res.run.questions.filter((q) => q.conceptId === missed).length;
      expect(total).toBeLessThanOrEqual(3);
      if (!later.includes(missed)) expect(res.run.carryOver).toContain(missed);
    }
  });

  it("carries a mistake in the last gates over to the next run", () => {
    const run = { ...createRun("nature", 1, mulberry32(2)), index: 9 };
    const res = answer(run, null, mulberry32(2));
    expect(res.run.carryOver).toContain(run.questions[9].conceptId);
    expect(advance(res.run).index).toBe(10);
  });
});

describe("fair lanes", () => {
  it("splits correct lanes evenly and never repeats a lane more than twice", () => {
    for (let seed = 1; seed <= 300; seed++) {
      for (const lanes of [2, 3]) {
        const order = balancedLanes(RUN_LENGTH, lanes, mulberry32(seed));
        const counts = Array.from({ length: lanes }, (_, l) => order.filter((x) => x === l).length);
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
        expect(maxStreak(order)).toBeLessThanOrEqual(MAX_SAME_LANE);
      }
    }
  });

  it("gives nothing to a player who always stays in one lane or never answers", () => {
    for (let seed = 1; seed <= 200; seed++) {
      for (const [lesson, d] of [["animals", 1], ["home", 2], ["character", 3]] as const) {
        const lanes = createRun(lesson, d, mulberry32(seed)).lanes;
        for (let fixed = -1; fixed < lanes; fixed++) {
          const rng = mulberry32(seed);
          let run = createRun(lesson, d, rng);
          while (run.index < RUN_LENGTH) run = advance(answer(run, fixed < 0 ? null : fixed, rng).run);
          // never answering scores zero; camping in one lane is capped at an even share
          expect(run.correct).toBeLessThanOrEqual(fixed < 0 ? 0 : Math.ceil(RUN_LENGTH / lanes));
        }
      }
    }
  });
});
