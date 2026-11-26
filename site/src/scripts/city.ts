import { run } from "../data/run";
import { C, css, mix, type RGB } from "./colour";
import { $, clamp01, reduceMotion } from "./shared";
import { drawWatchman } from "./watchman";

export type Phase = "asleep" | "run" | "morning" | "allNew";

export interface View {
  /** Vertical shift of the skyline as a fraction of the viewport height. */
  offset: number;
  offsetTarget: number;
  alpha: number;
  alphaTarget: number;
  /** 0 is night, 1 is full morning. */
  dawn: number;
  /** Minute of the night run, 0..runMinutes. */
  minute: number;
  phase: Phase;
  isApproved: boolean;
  /** Flagsmith's chance that errors rose, 0..1. Turns the lantern orange. */
  risk: number;
}

interface User { isVariant: boolean; errRank: number; moveRank: number; col: RGB }
export interface Building { x: number; w: number; h: number; setback: number; hasTank: boolean; hasAntenna: boolean }
interface CityWindow { x: number; y: number; w: number; h: number; user: number }

export { city };
export const view: View = { offset: 0.3, offsetTarget: 0.3, alpha: 0, alphaTarget: 1, dawn: 0, minute: 0, phase: "asleep", isApproved: false, risk: 0 };

// one lit window per user
const N = 2000;
let seed = 11;
const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const users: User[] = Array.from({ length: N }, (_, i) => ({ isVariant: i < run.perArm[1], errRank: 0, moveRank: 0, col: [...C.grey] }));
users.forEach((u) => { u.errRank = rand(); u.moveRank = rand(); });

interface Lever { x: number; y: number }
let city: { buildings: Building[]; windows: CityWindow[]; lever: Lever; maxReach: number } = { buildings: [], windows: [], lever: { x: 0, y: 0 }, maxReach: 1 };
const startedAt = performance.now();

function buildCity(): void {
  seed = 11;
  const W = innerWidth, H = innerHeight, isNarrow = W < 760;
  const skyline = H * (isNarrow ? 0.42 : 0.47); // tallest buildings reach this high
  const scale = isNarrow ? 0.6 : Math.max(0.75, W / 1440);
  const buildings: Building[] = [];
  for (let x = -6; x < W + 6;) {
    const w = (44 + rand() * 96) * scale;
    const h = skyline * (0.38 + rand() * 0.62);
    const detail = rand();
    buildings.push({ x, w, h, setback: detail < 0.25 ? 0.18 + rand() * 0.2 : 0, hasTank: detail > 0.72, hasAntenna: detail > 0.55 && detail <= 0.72 });
    x += w + (1 + rand() * 7) * scale;
  }
  const capacity = (cell: number): number => buildings.reduce((n, b) => n + Math.max(0, Math.floor((b.w - cell) / cell)) * Math.max(0, Math.floor((b.h * (1 - b.setback) - cell * 1.6) / (cell * 1.3))), 0);
  let cell = 10 * scale;
  for (let k = 0; k < 6; k++) cell *= Math.sqrt(capacity(cell) / 2300);
  while (capacity(cell) < N) cell *= 0.96;

  const windows: CityWindow[] = [];
  for (const b of buildings) {
    const bodyH = b.h * (1 - b.setback);
    const cols = Math.floor((b.w - cell) / cell), rows = Math.floor((bodyH - cell * 1.6) / (cell * 1.3));
    const padX = (b.w - cols * cell) / 2;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      windows.push({
        x: b.x + padX + c * cell + cell * 0.2 + (rand() - 0.5) * 0.6,
        y: H - bodyH + cell * 1.1 + r * cell * 1.3 + (rand() - 0.5) * 0.6,
        w: cell * (0.5 + rand() * 0.12), h: cell * (0.62 + rand() * 0.1), user: -1,
      });
    }
  }
  const order = windows.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let i = 0; i < N; i++) windows[order[i]].user = i;
  // the lever sits on the tallest roof right of centre, where the watchman ends his round
  const leverB = buildings.filter((b) => b.x > W * 0.55 && b.x + b.w < W * 0.85).reduce((a, b) => (b.h > a.h ? b : a), buildings[0]);
  const lever = { x: leverB.x + leverB.w * 0.5, y: H - leverB.h * (1 - leverB.setback) };
  const maxReach = Math.max(lever.x, W - lever.x) * 1.15;
  city = { buildings, windows, lever, maxReach };
}

function windowColour(u: User, w: CityWindow, now: number): RGB {
  // on load the switch is flipped and the new code spreads left to right
  if (view.phase === "asleep") {
    const t = reduceMotion ? 1e9 : now - startedAt;
    if (!u.isVariant || t < 500 + (w.x / innerWidth) * 1400) return C.grey;
    // a few users on the new code hit errors, so the key in the hero has something to point at
    return t > 2600 && u.errRank < 0.03 && Math.sin(now / 700 + u.moveRank * 20) > 0.2 ? C.orange : C.lilac;
  }
  if (view.phase === "allNew") return C.lilac;
  if (view.phase === "morning") return view.isApproved || u.isVariant ? C.lilac : C.grey;
  const m = view.minute, idx = Math.min(run.runMinutes, Math.floor(m));
  const share = (u.isVariant ? run.varErrShare : run.ctrlErrShare)[idx];
  const sincePause = m - run.pauseMinute;
  if (u.errRank < share) return C.orange;
  if (u.isVariant && sincePause > 0 && Math.hypot(w.x - city.lever.x, w.y - city.lever.y) < (sincePause / 0.6) * city.maxReach) return C.grey;
  return u.isVariant ? C.lilac : C.grey;
}

export function startCity(): void {
  const canvas = $<HTMLCanvasElement>("#city");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new TypeError("The browser could not create a 2D canvas context for the skyline.");

  const resize = (): void => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildCity();
  };

  const draw = (now: number): void => {
    const W = innerWidth, H = innerHeight;
    const ease = reduceMotion ? 1 : 0.08;
    view.offset += (view.offsetTarget - view.offset) * ease;
    view.alpha += (view.alphaTarget - view.alpha) * ease;
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = view.alpha;
    const d = view.dawn;

    // moon sets, sun rises behind the roofs
    const moonA = 1 - clamp01(d * 2);
    if (moonA > 0) {
      ctx.fillStyle = css(C.moon); ctx.globalAlpha = view.alpha * moonA;
      ctx.beginPath(); ctx.arc(W * 0.84, H * (W < 760 ? 0.6 : 0.3), 16, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath(); ctx.arc(W * 0.84 + 7, H * (W < 760 ? 0.6 : 0.3) - 4, 14, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }
    if (d > 0) {
      ctx.globalAlpha = view.alpha * clamp01(d * 1.4);
      ctx.fillStyle = css(C.sun);
      ctx.beginPath(); ctx.arc(W * 0.58, H * (0.78 - d * 0.36), Math.min(W, H) * 0.09, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = view.alpha;

    ctx.save();
    ctx.translate(0, view.offset * H);
    const bld = css(mix(C.bldNight, C.bldDay, d));
    ctx.fillStyle = bld; ctx.strokeStyle = bld; ctx.lineWidth = 1.2;
    for (const b of city.buildings) {
      const top = H - b.h, bodyTop = H - b.h * (1 - b.setback);
      ctx.fillRect(b.x, bodyTop, b.w, b.h * (1 - b.setback) + 2);
      if (b.setback) ctx.fillRect(b.x + b.w * 0.22, top, b.w * 0.56, bodyTop - top + 1);
      if (b.hasTank) {
        const tx = b.x + b.w * 0.62, tw = Math.min(16, b.w * 0.2);
        ctx.fillRect(tx, bodyTop - 15, tw, 10);
        ctx.beginPath(); ctx.moveTo(tx + 2, bodyTop - 5); ctx.lineTo(tx + 1, bodyTop); ctx.moveTo(tx + tw - 2, bodyTop - 5); ctx.lineTo(tx + tw - 1, bodyTop); ctx.stroke();
      }
      if (b.hasAntenna) { ctx.beginPath(); ctx.moveTo(b.x + b.w * 0.3, top); ctx.lineTo(b.x + b.w * 0.31, top - 26); ctx.stroke(); }
    }
    const off = css(mix(C.offNight, C.offDay, d));
    const lerp = reduceMotion ? 1 : 0.14;
    for (const w of city.windows) {
      if (w.user < 0) { ctx.fillStyle = off; ctx.fillRect(w.x, w.y, w.w, w.h); continue; }
      const u = users[w.user], t = windowColour(u, w, now);
      u.col[0] += (t[0] - u.col[0]) * lerp; u.col[1] += (t[1] - u.col[1]) * lerp; u.col[2] += (t[2] - u.col[2]) * lerp;
      ctx.fillStyle = `rgb(${u.col[0] | 0},${u.col[1] | 0},${u.col[2] | 0})`;
      ctx.fillRect(w.x, w.y, w.w, w.h);
    }
    drawWatchman(ctx, now);
    ctx.restore();
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  };

  addEventListener("resize", resize);
  resize();
  requestAnimationFrame(draw);
}
