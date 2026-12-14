/** Synthesised sounds + soft procedural music + recorded voice clips (ElevenLabs, public/assets/voice). Everything starts after a user gesture. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private musicTimer = 0;
  /** until this audio time the music is still fading out after being switched off */
  private fadeUntil = 0;
  private step = 0;
  sound = true;
  music = true;
  voice = true;
  private clips = new Map<string, HTMLAudioElement>();
  private playing: HTMLAudioElement | null = null;

  unlock() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.7; this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain(); this.musicGain.gain.value = 0; this.musicGain.connect(this.master);
    this.startMusic();
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend(); else this.ctx.resume();
    });
  }

  private tone(freq: number, t0: number, dur: number, type: OscillatorType, vol: number, dest?: AudioNode, glide = 0) {
    const c = this.ctx!;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest ?? this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  private noise(t0: number, dur: number, vol: number, freq: number) {
    const c = this.ctx!;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = c.createBufferSource(); s.buffer = buf;
    const f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.8;
    const g = c.createGain(); g.gain.value = vol;
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t0);
  }

  private ok() { return this.ctx && this.sound; }

  sfx(kind: "correct" | "wrong" | "whoosh" | "tick" | "click" | "finish" | "reward") {
    if (!this.ok()) return;
    const t = this.ctx!.currentTime;
    switch (kind) {
      case "correct": [784, 988, 1319].forEach((f, i) => this.tone(f, t + i * 0.07, 0.35, "triangle", 0.22)); this.noise(t, 0.25, 0.08, 6000); break;
      case "wrong": this.tone(330, t, 0.28, "sine", 0.2, undefined, 0.75); this.tone(262, t + 0.12, 0.35, "sine", 0.16, undefined, 0.8); break;
      case "whoosh": this.noise(t, 0.18, 0.12, 1400); break;
      case "tick": this.tone(1200, t, 0.05, "square", 0.04); break;
      case "click": this.tone(660, t, 0.06, "triangle", 0.12); break;
      case "finish": [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.11, 0.4, "triangle", 0.2)); break;
      case "reward": [880, 1109, 1319, 1760].forEach((f, i) => this.tone(f, t + i * 0.08, 0.5, "sine", 0.18)); break;
    }
  }

  setMusic(on: boolean) {
    const was = this.music;
    this.music = on;
    if (!this.ctx) return;
    this.musicGain.gain.setTargetAtTime(on ? 0.16 : 0, this.ctx.currentTime, 0.4);
    if (was && !on) this.fadeUntil = this.ctx.currentTime + 2.5; // switched off now: let the tail fade out
  }

  duck(on: boolean) {
    if (this.ctx && this.music) this.musicGain.gain.setTargetAtTime(on ? 0.05 : 0.16, this.ctx.currentTime, 0.1);
  }

  /** gentle pentatonic loop, 104 bpm */
  private startMusic() {
    const c = this.ctx!;
    this.setMusic(this.music);
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const prog = [0, -3, 5, 7]; // C Am F G (in semitones from C)
    const beat = 60 / 104 / 2;
    let next = c.currentTime + 0.1;
    const tick = () => {
      while (next < c.currentTime + 0.3) {
        // music off and faded out: keep the beat clock running, create no oscillators
        if (!this.music && next > this.fadeUntil) { next += beat; this.step++; continue; }
        const bar = Math.floor(this.step / 16) % 4, s = this.step % 16;
        const root = 261.63 * Math.pow(2, prog[bar] / 12);
        if (s % 8 === 0) this.tone(root / 2, next, beat * 7, "sine", 0.22, this.musicGain);
        if (s % 4 === 2) this.tone(root, next, beat * 1.2, "triangle", 0.06, this.musicGain);
        const pattern = [0, 2, 4, 2, 5, 4, 2, 3, 0, 2, 4, 6, 5, 4, 2, 1];
        if (s % 2 === 0 || (bar === 3 && s > 11)) {
          const n = scale[(pattern[s] + bar) % scale.length];
          this.tone(root * Math.pow(2, n / 12) * 2, next, beat * 1.6, "triangle", 0.07, this.musicGain);
        }
        next += beat; this.step++;
      }
    };
    this.musicTimer = window.setInterval(tick, 60);
  }

  /** play a recorded clip: `clip` is a concept id or "_hello"; there is no synthetic fallback on purpose */
  say(clip: string, lang: "en" | "ru") {
    if (!this.voice) return;
    const url = `${import.meta.env.BASE_URL}assets/voice/${lang}/${clip}.mp3`;
    let a = this.clips.get(url);
    if (!a) { a = new window.Audio(url); a.preload = "auto"; this.clips.set(url, a); }
    if (this.playing && this.playing !== a) this.playing.pause();
    this.playing = a;
    a.currentTime = 0;
    a.onplay = () => this.duck(true);
    a.onended = a.onpause = () => this.duck(false);
    a.play().catch(() => this.duck(false));
  }

  /** warm the cache for the words of the next question so playback starts instantly */
  preload(clips: string[], lang: "en" | "ru") {
    for (const c of clips) {
      const url = `${import.meta.env.BASE_URL}assets/voice/${lang}/${c}.mp3`;
      if (!this.clips.has(url)) { const a = new window.Audio(url); a.preload = "auto"; this.clips.set(url, a); }
    }
  }

  dispose() { clearInterval(this.musicTimer); }
}
