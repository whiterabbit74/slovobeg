import type { Concept, Difficulty, Lesson } from "./types";

type Seed = [id: string, ru: string, en: string, glyph: string];

function lesson(
  id: string,
  title: { ru: string; en: string },
  glyph: string,
  difficulty: Difficulty,
  words: Seed[],
): { lesson: Lesson; concepts: Concept[] } {
  return {
    lesson: { id, title, glyph, difficulty, conceptIds: words.map((w) => w[0]) },
    concepts: words.map(([cid, ru, en, g]) => ({ id: cid, ru, en, glyph: g, lessonId: id, difficulty })),
  };
}

const groups = [
  lesson("animals", { ru: "Животные", en: "Animals" }, "🐾", 1, [
    ["dog", "собака", "dog", "🐕"],
    ["cat", "кошка", "cat", "🐈"],
    ["horse", "лошадь", "horse", "🐎"],
    ["cow", "корова", "cow", "🐄"],
    ["pig", "свинья", "pig", "🐖"],
    ["bird", "птица", "bird", "🐦"],
  ]),
  lesson("food", { ru: "Еда и напитки", en: "Food & drinks" }, "🍎", 1, [
    ["apple", "яблоко", "apple", "🍎"],
    ["bread", "хлеб", "bread", "🍞"],
    ["milk", "молоко", "milk", "🥛"],
    ["cheese", "сыр", "cheese", "🧀"],
    ["egg", "яйцо", "egg", "🥚"],
    ["water", "вода", "water", "💧"],
  ]),
  lesson("transport", { ru: "Транспорт", en: "Transport" }, "🚲", 1, [
    ["car", "машина", "car", "🚗"],
    ["bus", "автобус", "bus", "🚌"],
    ["train", "поезд", "train", "🚆"],
    ["plane", "самолёт", "plane", "✈️"],
    ["boat", "лодка", "boat", "⛵"],
    ["bicycle", "велосипед", "bicycle", "🚲"],
  ]),
  lesson("nature", { ru: "Природа", en: "Nature" }, "🌿", 1, [
    ["sun", "солнце", "sun", "☀️"],
    ["moon", "луна", "moon", "🌙"],
    ["tree", "дерево", "tree", "🌳"],
    ["flower", "цветок", "flower", "🌼"],
    ["river", "река", "river", "🌊"],
    ["mountain", "гора", "mountain", "⛰️"],
  ]),
  lesson("home", { ru: "Дом", en: "Home" }, "🏠", 2, [
    ["kitchen", "кухня", "kitchen", "🍳"],
    ["bedroom", "спальня", "bedroom", "🛏️"],
    ["window", "окно", "window", "🪟"],
    ["mirror", "зеркало", "mirror", "🪞"],
    ["door", "дверь", "door", "🚪"],
    ["stairs", "лестница", "stairs", "🪜"],
  ]),
  lesson("school", { ru: "Школа", en: "School" }, "🎒", 2, [
    ["book", "книга", "book", "📘"],
    ["pencil", "карандаш", "pencil", "✏️"],
    ["teacher", "учитель", "teacher", "🧑‍🏫"],
    ["desk", "парта", "desk", "🪑"],
    ["lesson", "урок", "lesson", "📝"],
    ["backpack", "рюкзак", "backpack", "🎒"],
  ]),
  lesson("body", { ru: "Тело", en: "Body" }, "🖐️", 2, [
    ["head", "голова", "head", "🙂"],
    ["hand", "рука", "hand", "✋"],
    ["leg", "нога", "leg", "🦵"],
    ["eye", "глаз", "eye", "👁️"],
    ["ear", "ухо", "ear", "👂"],
    ["nose", "нос", "nose", "👃"],
  ]),
  lesson("actions", { ru: "Действия", en: "Actions" }, "🏃", 2, [
    ["run", "бежать", "run", "🏃"],
    ["jump", "прыгать", "jump", "🤸"],
    ["swim", "плавать", "swim", "🏊"],
    ["sing", "петь", "sing", "🎤"],
    ["read", "читать", "read", "📖"],
    ["sleep", "спать", "sleep", "😴"],
  ]),
  lesson("character", { ru: "Характер", en: "Character" }, "💛", 3, [
    ["brave", "смелый", "brave", "🦁"],
    ["kind", "добрый", "kind", "🤗"],
    ["curious", "любопытный", "curious", "🧐"],
    ["shy", "застенчивый", "shy", "🙈"],
    ["honest", "честный", "honest", "🤝"],
    ["patient", "терпеливый", "patient", "⏳"],
  ]),
  lesson("wildlife", { ru: "Дикая природа", en: "Wildlife" }, "🦊", 3, [
    ["fox", "лиса", "fox", "🦊"],
    ["wolf", "волк", "wolf", "🐺"],
    ["bear", "медведь", "bear", "🐻"],
    ["squirrel", "белка", "squirrel", "🐿️"],
    ["owl", "сова", "owl", "🦉"],
    ["hedgehog", "ёж", "hedgehog", "🦔"],
  ]),
  lesson("verbs", { ru: "Сильные глаголы", en: "Strong verbs" }, "⚡", 3, [
    ["build", "строить", "build", "🧱"],
    ["climb", "карабкаться", "climb", "🧗"],
    ["throw", "бросать", "throw", "🥏"],
    ["catch", "ловить", "catch", "🧤"],
    ["grow", "расти", "grow", "🌱"],
    ["discover", "открывать", "discover", "🔭"],
  ]),
  lesson("tricky", { ru: "Слова-ловушки", en: "Tricky words" }, "🪤", 3, [
    ["magazine", "журнал", "magazine", "📰"],
    ["family", "семья", "family", "👨‍👩‍👧"],
    ["artist", "художник", "artist", "🎨"],
    ["fabric", "ткань", "fabric", "🧵"],
    ["sympathetic", "отзывчивый", "sympathetic", "💞"],
    ["accurate", "точный", "accurate", "🎯"],
  ]),
];

export const LESSONS: Lesson[] = groups.map((g) => g.lesson);
export const CONCEPTS: Record<string, Concept> = Object.fromEntries(
  groups.flatMap((g) => g.concepts).map((c) => [c.id, c]),
);

export function lessonsFor(difficulty: Difficulty): Lesson[] {
  return LESSONS.filter((l) => l.difficulty === difficulty);
}

export function lessonById(id: string): Lesson {
  const l = LESSONS.find((x) => x.id === id);
  if (!l) throw new Error(`Unknown lesson ${id}`);
  return l;
}

/** Returns a list of problems; empty means the pack is valid. */
export function validateContent(): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const l of LESSONS) {
    if (l.conceptIds.length !== 6) problems.push(`${l.id}: needs 6 words`);
    const ru = new Set<string>();
    const en = new Set<string>();
    for (const id of l.conceptIds) {
      if (seen.has(id)) problems.push(`duplicate concept ${id}`);
      seen.add(id);
      const c = CONCEPTS[id];
      if (!c) { problems.push(`${l.id}: missing ${id}`); continue; }
      if (ru.has(c.ru)) problems.push(`${l.id}: duplicate ru ${c.ru}`);
      if (en.has(c.en)) problems.push(`${l.id}: duplicate en ${c.en}`);
      ru.add(c.ru); en.add(c.en);
    }
  }
  return problems;
}
