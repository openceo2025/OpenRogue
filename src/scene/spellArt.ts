import { VFX, type Visual } from "../core/discovery";
import type { Position } from "../core/types";

/** A single, transparent 408 × 264 pixel layer. One cell is 24px here and 48px in the scene.
 * Time is normalized. No random draws or rules are attached to an effect. */
export const ART_WIDTH = 408,
  ART_HEIGHT = 264;
export const spellDuration = (key: Visual) => (key === "scan" || key === "atlas" ? 1080 : 820);
const TAU = Math.PI * 2;
const { sin, cos, round } = Math;
const cream = "#fff4b2",
  pearl = "#e8ffff",
  blue = "#68d5ff",
  rose = "#ff8380",
  mint = "#56fbdc",
  lilac = "#bd96ff";

export function drawSpell(c: CanvasRenderingContext2D, key: Visual, t: number, marks: Position[] = []) {
  // A frame timestamp can precede performance.now() when a selection changes mid-frame.
  t = Math.max(0, Math.min(1, t));
  const { width, height } = c.canvas;
  c.clearRect(0, 0, width, height);
  c.save();
  c.translate(width / 2, height / 2);
  const k = width / ART_WIDTH;
  c.scale(k, k);
  const age = 1 - (1 - t) ** 3;
  const fade = Math.min(1, t * 10 + 0.32, (1 - t) * 3.7);
  const dot = (x: number, y: number, color: string, size = 2, alpha = 1) => {
    c.fillStyle = color;
    c.globalAlpha = alpha * fade;
    c.fillRect(round(x - size / 2), round(y - size / 2), size, size);
  };
  const path = (pts: number[], color: string, w = 2, a = 1) => {
    c.beginPath();
    c.moveTo(round(pts[0]), round(pts[1]));
    for (let i = 2; i < pts.length; i += 2) c.lineTo(round(pts[i]), round(pts[i + 1]));
    c.strokeStyle = color;
    c.lineWidth = w;
    c.globalAlpha = a * fade;
    c.stroke();
  };
  const arc = (r: number, color: string, alpha = 1, y = 0, h = 1, start = 0, length = TAU, w = 2) => {
    c.beginPath();
    c.ellipse(0, y, r, r * h, 0, start, start + length);
    c.lineWidth = w;
    c.strokeStyle = color;
    c.globalAlpha = alpha * fade;
    c.stroke();
  };
  const star = (x: number, y: number, size: number, color: string) => {
    path([x - size, y, x + size, y], color);
    path([x, y - size * 1.5, x, y + size * 1.5], color);
    dot(x, y, pearl, 3);
  };
  const spoke = (n: number, paint: (angle: number, i: number) => void) => {
    for (let i = 0; i < n; i++) paint((TAU * i) / n, i);
  };
  const gleam = (n: number, col: string) =>
    spoke(n, (a, i) => {
      const r = 16 + age * (24 + 17 * (i % 4));
      star(cos(a + t) * r, sin(a + t) * r, 2 + 2 * Math.abs(sin(i + 6 * t)), col);
    });
  switch (key) {
    case "scan": {
      const r = 15 + 225 * t;
      arc(r, mint, 0.21, 0, 1, 0, TAU, 10);
      arc(r, pearl, 1);
      arc(r - 7, blue, 0.72, 0, 1, 0, TAU, 1);
      spoke(24, (a) => path([cos(a) * (r - 6), sin(a) * (r - 6), cos(a) * (r + 2), sin(a) * (r + 2)], cream, 2));
      arc(22 + 14 * age, mint, 0.9);
      for (const p of marks) {
        const x = p.x * 24,
          y = p.y * 24;
        if (Math.hypot(x, y) > r + 12) continue;
        const h = 14 + sin(t * 21) * 3;
        path([x - h, y, x, y - h, x + h, y, x, y + h, x - h, y], cream, 2);
        path([x, y - 7, x, y + 1], rose, 4);
        dot(x, y + 6, pearl, 4);
      }
      break;
    }
    case "atlas":
      for (let i = 0; i < 12; i++) {
        const a = i * 2.4,
          b = a + 2.4,
          r = age * (32 + 9 * i),
          s = r + 9 * age;
        const x = r * cos(a),
          y = r * 0.68 * sin(a);
        if (i !== 11) path([x, y, s * cos(b), s * 0.68 * sin(b)], blue, 1, 0.58);
        star(x, y, 4, cream);
      }
      arc(84 * age, blue, 0.7, 0, 0.7);
      break;
    case "bolt":
      for (const x of [-44, 0, 44]) {
        const dx = round(6 * sin(x + Math.floor(t * 9)));
        const pts = [x * 1.7, -134, x + dx, -87, x + 20, -87, x - 12, -52, x + 9, -52, x * 0.7, 4];
        path(pts, "#6d7cff", 9, 0.54);
        path(pts, cream, 4);
        path(pts, pearl, 1);
      }
      gleam(9, cream);
      break;
    case "nova":
      spoke(16, (a, i) => {
        const r = (i % 2 ? 84 : 127) * age;
        path([cos(a) * r * t, sin(a) * r * t, cos(a) * r, sin(a) * r], i % 2 ? rose : cream, 4);
      });
      arc(71 * age, pearl);
      gleam(14, cream);
      break;
    case "ember":
      for (let i = 0; i < 32; i++) {
        const f = (i * 0.318 + t) % 1,
          x = sin(i * 45) * 52 + cos(9 * f + i) * 6,
          y = 23 - f * 112;
        dot(x, y, rose, 7, 0.72);
        dot(x, y + 3, cream, 4);
      }
      break;
    case "frost":
      spoke(6, (a) => {
        c.save();
        c.rotate(a + t * 0.46);
        const r = 76 * age;
        path([0, 0, r, 0], pearl);
        for (const p of [0.34, 0.68]) path([r * (p + 0.18), -r * 0.19, r * p, 0, r * (p + 0.18), r * 0.19], blue, 3);
        c.restore();
      });
      gleam(12, blue);
      break;
    case "breeze":
      for (let i = 0; i < 7; i++)
        arc(17 + age * (16 + 7 * i), i % 2 ? mint : pearl, 0.94, 29 - i * 12, 0.36, 10 * t + i, 4.8, 3);
      break;
    case "sleep":
      arc(21, cream, 1, -27 - age * 20, 1, t, 4.1, 6);
      for (let i = 0; i < 3; i++) {
        const x = 24 + i * 13,
          y = -4 - 42 * t - i * 18;
        path([x, y, x + 9, y, x, y + 9, x + 9, y + 9], lilac, 3);
      }
      gleam(7, lilac);
      break;
    case "haste":
      for (const x of [-34, 0, 34])
        for (let i = 0; i < 3; i++) {
          const y = 54 + 18 * i - 145 * t - Number(x === 0) * 31;
          path([x - 13, y + 10, x, y, x + 13, y + 10], i === 1 ? cream : mint, 5);
        }
      break;
    case "slow":
      c.rotate(Math.PI * age);
      path([-20, -30, 20, -30, -20, 30, 20, 30, -20, -30], cream, 3);
      for (let i = 0; i < 16; i++) dot(sin(i) * 2, ((i * 11 + 53 * t) % 42) - 21, cream);
      arc(46, lilac);
      break;
    case "confusion":
      spoke(3, (a, i) => {
        const p: number[] = [];
        for (let m = 0; m < 40; m++) {
          const r = 10 + 1.7 * m,
            angle = a + 10 * t + m * 0.15;
          p.push(cos(angle) * r, sin(angle) * r * 0.72);
        }
        path(p, [lilac, rose, cream][i], 3);
      });
      break;
    case "seal":
      for (const a of [-0.66, 0.66]) {
        c.save();
        c.rotate(a);
        for (let i = -7; i <= 7; i++) {
          const x = i * 15 + (1 - age) * Math.sign(i) * 125;
          path([x - 10, 0, x, -6, x + 10, 0, x, 6, x - 10, 0], i % 2 ? lilac : pearl, 3);
        }
        c.restore();
      }
      arc(40, rose);
      break;
    case "quake":
      spoke(8, (a) => {
        c.save();
        c.rotate(a);
        const p = [14, 0];
        for (let i = 0; i < 12 * age; i++) p.push(18 + i * 9, sin(i * 5 + a) * 8);
        path(p, "#482337", 7);
        path(p, "#ffa458", 3);
        c.restore();
      });
      break;
    case "tide":
      for (let i = 0; i < 5; i++) {
        const pts: number[] = [];
        for (let x = -156; x <= 156; x += 4) pts.push(x, 110 - t * 200 - i * 13 + sin(x * 0.074 + i * 0.5 - t * 7) * 12);
        path(pts, i === 4 ? pearl : blue, i === 4 ? 3 : 6, i === 4 ? 1 : 0.52);
      }
      break;
    case "heal":
      for (let i = 0; i < 10; i++) {
        const x = cos(i * 4) * 61,
          y = 42 - 110 * ((t + i * 0.377) % 1);
        path([x - 5, y, x + 5, y], mint, 4);
        path([x, y - 6, x, y + 6], mint, 4);
        dot(x, y, pearl);
      }
      arc(36 * age, mint, 0.9, 10, 0.4);
      break;
    case "blessing":
      for (let i = -3; i <= 3; i++) {
        const x = 16 * i;
        path([x, -131, x, 14 + cos(i) * 8], cream, 10, 0.24);
        path([x, -127, x, 16], pearl, 1, 0.72);
      }
      arc(57 * age, cream, 1, 12, 0.36);
      gleam(10, cream);
      break;
    case "warp":
      for (let i = 0; i < 8; i++) {
        const f = (i / 8 + t * 1.45) % 1;
        arc(6 + f * 65, i % 2 ? blue : lilac, 1 - f * 0.85, 12 - 37 * f, 0.55, t * 9 + i, 5.8, 3);
      }
      break;
    case "sight": {
      const h = 31 * Math.sin(Math.PI * t);
      const p: number[] = [];
      for (let i = 0; i <= 40; i++) {
        const a = (TAU * i) / 40;
        p.push(58 * cos(a), h * sin(a) * Math.abs(sin(a)));
      }
      path(p, cream, 3);
      arc(16 * age, mint);
      dot(0, 0, pearl, 6);
      gleam(6, cream);
      break;
    }
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
  c.restore();
}

/** The same frames are shown in the workshop, without launching a run or modifying a save. */
const playing = new WeakMap<HTMLCanvasElement, number>();
export function previewSpell(canvas: HTMLCanvasElement | null, value: unknown) {
  if (!canvas) return;
  cancelAnimationFrame(playing.get(canvas) ?? 0);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (typeof value !== "string" || !Object.hasOwn(VFX, value)) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const key = value as Visual;
  const start = performance.now();
  const loop = (now: number) => {
    if (!canvas.isConnected) return;
    const t = Math.min(1, (now - start) / spellDuration(key));
    drawSpell(ctx, key, t < 1 ? t : 0.43, [
      { x: 2, y: 1 },
      { x: -3, y: -1 },
    ]);
    if (t < 1) playing.set(canvas, requestAnimationFrame(loop));
  };
  playing.set(canvas, requestAnimationFrame(loop));
}
