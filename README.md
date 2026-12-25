<p align="center">
  <a href="https://whiterabbit74.github.io/slovobeg/"><img src="public/cover.jpg" alt="Slovobeg: a boy with a backpack waves from a mountain road next to the game logo"></a>
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a></p>

# Slovobeg (Словобег)

A 3D runner that teaches kids English words. A Russian word appears at the top, gates with English words come up the road, and you run through the right one. It works in the browser on a phone or a computer, with no install, account or ads.

### [▶ Play now](https://whiterabbit74.github.io/slovobeg/)

<table>
  <tr>
    <td width="25%"><img src="docs/github/demo.webp" alt="Gameplay: a correct gate, a stumble at a wrong one, then three gates on the hard level"></td>
    <td width="25%"><img src="docs/github/hard.jpg" alt="Hard level: the word for wolf and three gates, bear, wolf and squirrel"></td>
    <td width="25%"><img src="docs/github/lessons.jpg" alt="Lesson list: animals, food and drinks, transport, nature"></td>
    <td width="25%"><img src="docs/github/results.jpg" alt="Finish screen: 9 out of 10 correct, two stars and the words of the run"></td>
  </tr>
  <tr>
    <td align="center">A run</td>
    <td align="center">Three gates on Hard</td>
    <td align="center">Lessons</td>
    <td align="center">Finish</td>
  </tr>
</table>

## How it plays

- **72 words in 12 lessons**, from animals and food to strong verbs and tricky words such as *magazine* and *fabric*.
- **Ten gates per run.** The runner speeds up gate by gate, but the time to answer stays the same.
- **Mistakes don't end the run.** The boy stumbles, the game shows and says the right word, and that word comes back later.
- **Every word is voiced** with recorded clips, in English and in Russian.
- **Both directions:** Russian → English or English → Russian. The menus are in both languages too.
- **For parents:** accuracy, the hardest words and a progress export, behind a hold-to-open lock.

| Level | Gates | Time to answer |
|---|---|---|
| ★ Easy | 2 | 10 s |
| ★★ Medium | 2 | 8 s |
| ★★★ Hard | 3 | 7 s |

**Controls:** tap a lane, swipe, use the on-screen buttons, or press <kbd>←</kbd> <kbd>→</kbd>. <kbd>Space</kbd> pauses.

## Privacy

There is no server, sign-up or analytics. Progress is stored only in your browser, and you can export or erase it in the parents' section.

## Under the hood

- [Three.js](https://threejs.org) and TypeScript, built with Vite. No game engine and no UI framework.
- The road, forest, mountains and gates are generated in code. The only 3D model is the hero, slimmed down to 42k triangles.
- The hero has no recorded animation clips: running, waving, stumbling and blinking are all computed as he moves.
- Graphics quality adapts to the device. Without WebGL 2 the game switches to a simple 2D mode.

## Run it locally

You need Node.js 22.12 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # game rules: gate order, repeats, fair lanes
npm run build    # production build in dist/
```

| Path | What is there |
|---|---|
| [`src/engine.ts`](src/engine.ts) | Rules of a run, with no graphics |
| [`src/content.ts`](src/content.ts) | Lessons and words |
| [`src/game/`](src/game) | 3D scene: world, gates, hero, effects |
| [`src/main.ts`](src/main.ts) | Menus, HUD and input |
| [`tools/`](tools) | Hero export from Blender, voice generation, deploy |

## Credits

The gate-running idea comes from [Word Runner](https://github.com/kiku-jw/word-runner-web). Voices were made with ElevenLabs. Fonts are Rubik and Nunito (SIL Open Font License).
