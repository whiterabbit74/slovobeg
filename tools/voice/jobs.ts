import { CONCEPTS } from "../../src/content.ts";
import { DICTS } from "../../src/i18n.ts";
import { writeFileSync } from "fs";
const D = "public/assets/voice/";
const EN = "cgSgspJ2msm6clMCkdW9", RU = "MWyJiWDobXN8FX3CJTdE", BOY = "TX3LPaxmHKxFdv7VOQHJ";
const cap = (s: string) => s[0].toUpperCase() + s.slice(1) + ".";
const jobs: [string, string, string][] = [];
for (const [id, c] of Object.entries(CONCEPTS) as [string, any][]) { jobs.push([D + `en/${id}.mp3`, cap(c.en), EN]); jobs.push([D + `ru/${id}.mp3`, cap(c.ru), RU]); }
jobs.push([D + "ru/_hello.mp3", (DICTS as any).ru.hello.replace("\n", " "), RU]);
jobs.push([D + "en/_hello.mp3", (DICTS as any).en.hello.replace("\n", " "), BOY]);
writeFileSync("tools/voice/jobs.json", JSON.stringify(jobs));
console.log(jobs.length, jobs.reduce((a, j) => a + j[1].length, 0), jobs.slice(-2).map(j=>j[1]));
