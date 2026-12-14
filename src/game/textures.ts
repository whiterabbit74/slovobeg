import * as THREE from "three";
import { mulberry32 } from "../engine";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")!] as const;
}

function tex(c: HTMLCanvasElement, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, n: number, colors: string[], rmin: number, rmax: number, seed: number) {
  const r = mulberry32(seed);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    ctx.globalAlpha = 0.25 + r() * 0.6;
    const rad = rmin + r() * (rmax - rmin);
    const x = r() * w, y = r() * h;
    for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
      ctx.beginPath(); ctx.arc(x + dx, y + dy, rad, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

export function asphaltTexture() {
  // fine, even aggregate like fresh village asphalt: no big blotches, a soft worn band where the wheels go
  const [c, x] = canvas(1024, 1024);
  x.fillStyle = "#62666c"; x.fillRect(0, 0, 1024, 1024);
  const r = mulberry32(5);
  // very low-contrast large variation so the road never looks like a flat colour
  for (let i = 0; i < 40; i++) {
    const px = r() * 1024, py = r() * 1024, rad = 120 + r() * 220;
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    const dark = r() < 0.5;
    g.addColorStop(0, dark ? "rgba(40,42,46,0.10)" : "rgba(140,142,146,0.08)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }
  speckle(x, 1024, 1024, 60000, ["#4b4e53", "#787b80", "#575a5f", "#85827b", "#3f4246"], 0.6, 1.5, 4);
  speckle(x, 1024, 1024, 2500, ["#9a9890", "#2f3236"], 1.2, 2.4, 6);
  // one thin repaired crack, kept subtle
  x.strokeStyle = "rgba(38,39,42,0.45)"; x.lineWidth = 2;
  let px = 300, py = 0;
  x.beginPath(); x.moveTo(px, py);
  for (let k = 0; k < 14; k++) { px += (r() - 0.5) * 50; py += 40 + r() * 40; x.lineTo(px, py); }
  x.stroke();
  return tex(c);
}

export function grassTexture() {
  const [c, x] = canvas(512, 512);
  x.fillStyle = "#5f9a37"; x.fillRect(0, 0, 512, 512);
  speckle(x, 512, 512, 260, ["#4f8a2c", "#74ad45", "#6aa23e", "#8dbd52"], 20, 70, 11);
  speckle(x, 512, 512, 12000, ["#3f7424", "#86bb4c", "#9bc95a", "#567f2c"], 0.7, 2, 12);
  return tex(c);
}

export function gravelTexture() {
  const [c, x] = canvas(256, 256);
  x.fillStyle = "#9a8a72"; x.fillRect(0, 0, 256, 256);
  speckle(x, 256, 256, 2500, ["#7d6f5b", "#b5a58a", "#6c604f", "#c7b89c"], 0.8, 3, 21);
  return tex(c);
}

/** dashed (or solid) white lane line, scrolling along V */
export function lineTexture(dashed: boolean) {
  const [c, x] = canvas(32, 256);
  x.clearRect(0, 0, 32, 256);
  x.fillStyle = "rgba(250,250,246,1)";
  if (dashed) x.fillRect(3, 0, 26, 140); else x.fillRect(3, 0, 26, 256);
  // light wear only, the markings must read crisp from the camera
  speckle(x, 32, 256, 40, ["rgba(90,92,96,1)"], 0.4, 1.1, 31);
  return tex(c);
}

export function woodTexture(base = "#9b6a3c") {
  const [c, x] = canvas(256, 512);
  x.fillStyle = base; x.fillRect(0, 0, 256, 512);
  const r = mulberry32(41);
  for (let i = 0; i < 70; i++) {
    x.strokeStyle = `rgba(${50 + r() * 40},${28 + r() * 20},${10 + r() * 10},${0.15 + r() * 0.3})`;
    x.lineWidth = 1 + r() * 3;
    const px = r() * 256;
    x.beginPath(); x.moveTo(px, 0);
    for (let y = 0; y <= 512; y += 32) x.lineTo(px + Math.sin(y * 0.02 + i) * 6, y);
    x.stroke();
  }
  return tex(c);
}

export function logWallTexture() {
  const [c, x] = canvas(256, 256);
  for (let i = 0; i < 8; i++) {
    const y = i * 32;
    const g = x.createLinearGradient(0, y, 0, y + 32);
    g.addColorStop(0, "#6d4524"); g.addColorStop(0.25, "#a8723f"); g.addColorStop(0.6, "#91602f"); g.addColorStop(1, "#4a2d15");
    x.fillStyle = g; x.fillRect(0, y, 256, 32);
  }
  speckle(x, 256, 256, 300, ["#3d2410", "#b98653"], 0.5, 2, 51);
  return tex(c);
}

export function roofTexture() {
  const [c, x] = canvas(256, 256);
  x.fillStyle = "#5b4a45"; x.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const off = row % 2 ? 16 : 0;
      x.fillStyle = ["#6b5751", "#574540", "#76625a", "#4d3c38"][(row * 7 + col * 3) % 4];
      x.fillRect(col * 32 + off + 1, row * 32 + 1, 30, 30);
      x.fillStyle = "rgba(0,0,0,0.3)"; x.fillRect(col * 32 + off, row * 32 + 28, 32, 4);
    }
  }
  return tex(c);
}

export function softDot(size = 64, inner = "rgba(255,255,255,1)") {
  const [c, x] = canvas(size, size);
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  return tex(c, false);
}

export function starTexture() {
  const [c, x] = canvas(64, 64);
  x.translate(32, 32);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 32);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,240,180,0.9)"); g.addColorStop(1, "rgba(255,200,80,0)");
  x.fillStyle = g;
  x.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, rr = i % 2 ? 7 : 31;
    x.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  x.closePath(); x.fill();
  return tex(c, false);
}

export function cloudTexture(seed: number) {
  const [c, x] = canvas(512, 256);
  const r = mulberry32(seed);
  for (let i = 0; i < 26; i++) {
    const px = 90 + r() * 330, py = 130 + (r() - 0.5) * 60 - Math.sin(((px - 90) / 330) * Math.PI) * 40;
    const rad = 30 + r() * 55;
    const g = x.createRadialGradient(px, py - rad * 0.3, 0, px, py, rad);
    g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(0.7, "rgba(240,246,255,0.75)"); g.addColorStop(1, "rgba(220,232,250,0)");
    x.fillStyle = g; x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
  }
  return tex(c, false);
}

export function chevronTexture() {
  const [c, x] = canvas(128, 256);
  x.strokeStyle = "rgba(255,255,255,1)"; x.lineWidth = 16; x.lineCap = "round"; x.lineJoin = "round";
  for (let i = 0; i < 3; i++) {
    const y = 40 + i * 70;
    x.globalAlpha = 1 - i * 0.25;
    x.beginPath(); x.moveTo(18, y + 36); x.lineTo(64, y); x.lineTo(110, y + 36); x.stroke();
  }
  return tex(c, false);
}

export function signTexture(text: string) {
  const [c, x] = canvas(512, 128);
  const g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, "#a87442"); g.addColorStop(1, "#7b4f28");
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(10, 10); x.lineTo(440, 10); x.lineTo(502, 64); x.lineTo(440, 118); x.lineTo(10, 118); x.closePath(); x.fill();
  x.strokeStyle = "#5a361a"; x.lineWidth = 6; x.stroke();
  x.fillStyle = "#fff4e2"; x.font = "800 62px Rubik, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
  x.shadowColor = "rgba(60,30,10,0.8)"; x.shadowBlur = 0; x.shadowOffsetY = 4;
  x.fillText(text, 230, 68);
  return tex(c, false);
}

/** a cluster of leaves on transparent background, for the cards that make up deciduous crowns */
export function leafClusterTexture() {
  const [c, x] = canvas(256, 256);
  const r = mulberry32(31);
  const greens = ["#4f8f2c", "#5f9f33", "#6fae3a", "#83bf45", "#97cc52", "#3f7a26"];
  for (let i = 0; i < 95; i++) {
    // leaves fill a soft disc, denser in the middle; outer leaves give the ragged edge
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 100;
    const px = 128 + Math.cos(a) * d, py = 128 + Math.sin(a) * d;
    const len = 20 + r() * 16, wid = len * (0.42 + r() * 0.12);
    x.save(); x.translate(px, py); x.rotate(r() * Math.PI * 2);
    x.fillStyle = greens[Math.floor(r() * greens.length)];
    x.beginPath(); x.moveTo(-len / 2, 0);
    x.quadraticCurveTo(0, -wid, len / 2, 0); x.quadraticCurveTo(0, wid, -len / 2, 0); x.fill();
    x.strokeStyle = "rgba(30,60,15,0.35)"; x.lineWidth = 1.2;
    x.beginPath(); x.moveTo(-len / 2, 0); x.lineTo(len / 2, 0); x.stroke();
    x.restore();
  }
  const t = tex(c, false);
  t.anisotropy = 4;
  return t;
}

/** a spruce frond pointing right (+u): stem in the middle, needles angled toward the tip, tapering */
export function needleTexture() {
  const [c, x] = canvas(256, 128);
  const r = mulberry32(57);
  const cols = ["#1c4a2a", "#245a32", "#2f6a3a", "#3d7d42", "#4f9049"];
  x.lineCap = "round";
  const twig = (x0: number, y0: number, len: number, ang: number, w: number, n: number) => {
    const ex = x0 + Math.cos(ang) * len, ey = y0 + Math.sin(ang) * len;
    x.strokeStyle = "#3a2a1a"; x.lineWidth = w; x.beginPath(); x.moveTo(x0, y0); x.lineTo(ex, ey); x.stroke();
    for (let i = 0; i < n; i++) {
      const t = i / n, px = x0 + (ex - x0) * t, py = y0 + (ey - y0) * t;
      const nl = (1 - t * 0.6) * (len * 0.22 + 6);
      for (const s of [-1, 1]) {
        const na = ang + s * (0.9 + r() * 0.3);
        x.strokeStyle = cols[Math.min(cols.length - 1, Math.floor(t * 2.5 + r() * 2.5))];
        x.lineWidth = 2 + r() * 1.2;
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); x.stroke();
      }
    }
  };
  twig(4, 64, 246, 0, 3, 60);
  for (let i = 0; i < 9; i++) {
    const t = 0.1 + i * 0.09, s = i % 2 ? 1 : -1;
    twig(4 + t * 240, 64, (1 - t) * 70 + 14, s * (0.55 + r() * 0.2), 1.5, 14);
  }
  return tex(c, false);
}
