import type { Difficulty, Direction, Lang } from "./types";
import type { Quality } from "./game/stage";

export interface Settings {
  lang: Lang;
  direction: Direction;
  sound: boolean;
  music: boolean;
  voice: boolean;
  quality: "auto" | Quality;
  reducedMotion: boolean;
  difficulty: Difficulty;
}

export interface WordStat { attempts: number; correct: number; errors: number; last: string | null }

export interface SaveData {
  schema: 1;
  settings: Settings;
  lessons: Record<string, { stars: number; best: number; plays: number }>;
  words: Record<string, WordStat>;
  carryOver: Record<string, string[]>;
  records: { runs: number; bestStreak: number; answers: number; correct: number; best: Record<Difficulty, number>; fps: number[] };
  daily: { last: string | null; unlocked: string[]; selected: string };
  ratings: number[];
  lastLesson: Record<Difficulty, string>;
}

const KEY = "slovobeg-v1";

export const BACKPACKS: { id: string; canvas: string; charm: string; name: { ru: string; en: string } }[] = [
  { id: "navy", canvas: "#2c4675", charm: "#ff6b14", name: { ru: "Классика", en: "Classic" } },
  { id: "red", canvas: "#b8352c", charm: "#ffd23f", name: { ru: "Рябина", en: "Rowan" } },
  { id: "forest", canvas: "#2f6b3c", charm: "#ff4f9a", name: { ru: "Тайга", en: "Taiga" } },
  { id: "sun", canvas: "#e09a1f", charm: "#2f8cff", name: { ru: "Подсолнух", en: "Sunflower" } },
  { id: "sky", canvas: "#3a8ad0", charm: "#ff3b3b", name: { ru: "Небо", en: "Sky" } },
  { id: "berry", canvas: "#6e3fa8", charm: "#3dffb0", name: { ru: "Черника", en: "Berry" } },
  { id: "night", canvas: "#1d2027", charm: "#f4f4f4", name: { ru: "Ночь", en: "Night" } },
];

function defaults(): SaveData {
  const lang: Lang = "ru";
  return {
    schema: 1,
    settings: {
      lang, direction: lang === "ru" ? "ru-en" : "en-ru", sound: true, music: true, voice: true, quality: "auto",
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches, difficulty: 1,
    },
    lessons: {}, words: {}, carryOver: {},
    records: { runs: 0, bestStreak: 0, answers: 0, correct: 0, best: { 1: 0, 2: 0, 3: 0 }, fps: [] },
    daily: { last: null, unlocked: ["navy"], selected: "navy" },
    ratings: [],
    lastLesson: { 1: "animals", 2: "home", 3: "character" },
  };
}

export function load(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const d = JSON.parse(raw) as Partial<SaveData>;
    const base = defaults();
    return {
      ...base, ...d,
      settings: { ...base.settings, ...d.settings },
      records: { ...base.records, ...d.records, best: { ...base.records.best, ...d.records?.best } },
      daily: { ...base.daily, ...d.daily },
      lastLesson: { ...base.lastLesson, ...d.lastLesson },
    } as SaveData;
  } catch {
    return defaults();
  }
}

export function save(d: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage full or blocked */ }
}

export function reset(): SaveData {
  localStorage.removeItem(KEY);
  return defaults();
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
