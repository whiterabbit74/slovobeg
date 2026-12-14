export type Difficulty = 1 | 2 | 3;
export type Lang = "ru" | "en";
export type Direction = "ru-en" | "en-ru";
export type InputMethod = "tap" | "swipe" | "button" | "keyboard" | "timeout";

export interface Concept {
  id: string;
  ru: string;
  en: string;
  glyph: string;
  lessonId: string;
  difficulty: Difficulty;
}

export interface Lesson {
  id: string;
  title: { ru: string; en: string };
  glyph: string;
  difficulty: Difficulty;
  conceptIds: string[];
}

export interface Question {
  conceptId: string;
  /** concept ids shown on the gates, left to right */
  options: string[];
  correctLane: number;
  selectedLane: number | null;
  origin: "base" | "repeat" | "correction";
}

export interface Run {
  lessonId: string;
  difficulty: Difficulty;
  lanes: number;
  questions: Question[];
  index: number;
  correct: number;
  /** concepts missed near the end, to be shown first next run */
  carryOver: string[];
}

export interface LevelConfig {
  difficulty: Difficulty;
  lanes: 2 | 3;
  /** seconds until the gate reaches the runner */
  answerTime: number;
  /** world speed, m/s */
  speed: number;
}

export const LEVELS: Record<Difficulty, LevelConfig> = {
  1: { difficulty: 1, lanes: 2, answerTime: 10, speed: 7.5 },
  2: { difficulty: 2, lanes: 2, answerTime: 8, speed: 9.5 },
  3: { difficulty: 3, lanes: 3, answerTime: 7, speed: 11.5 },
};
