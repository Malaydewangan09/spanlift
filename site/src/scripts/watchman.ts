import { pct, run } from "../data/run";
import { city, view, type Building } from "./city";
import { C, css, mix } from "./colour";
import { clamp01, reduceMotion } from "./shared";

// Spanlift as a person: walks the roofs with a lantern, pulls the lever, rests at dawn.
const me = { x: -40, stride: 0, dir: 1, alpha: 0 };

function roofAt(x: number, H: number): { y: number; b: Building | undefined } {
  const b = city.buildings.find((bd) => x >= bd.x && x <= bd.x + bd.w);
  if (!b) return { y: H, b };
  const inTower = b.setback > 0 && x > b.x + b.w * 0.22 && x < b.x + b.w * 0.78;
  return { y: H - (inTower ? b.h : b.h * (1 - b.setback)), b };
}

function targetX(now: number, W: number): number {
  const leverStop = city.lever.x - 22;
  if (view.phase === "run") return W * 0.08 + (leverStop - W * 0.08) * clamp01(view.minute / run.pauseMinute);
  if (view.phase === "morning") return leverStop;
  if (view.phase === "allNew") return W + 60;
  // a slow round across the left half while the page is still the pitch
  return W * 0.1 + W * 0.36 * (0.5 - 0.5 * Math.cos((now / 16000) * Math.PI * 2));
}

// every stroke twice, a hair apart, so it looks drawn by hand
function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.globalAlpha *= 0.45;
  ctx.beginPath(); ctx.moveTo(x1 + 0.7, y1 - 0.4); ctx.lineTo(x2 - 0.5, y2 + 0.6); ctx.stroke();
  ctx.globalAlpha /= 0.45;
}

export function drawWatchman(ctx: CanvasRenderingContext2D, now: number): void {
  const W = innerWidth, H = innerHeight;
  const h = Math.max(28, Math.min(52, H * 0.056));
  const base = ctx.globalAlpha;

  const tx = targetX(now, W);
  const dx = (tx - me.x) * (reduceMotion ? 1 : 0.05);
  me.x += dx;
  me.stride += Math.abs(dx) * 0.22;
  if (Math.abs(dx) > 0.05) me.dir = Math.sign(dx);
  const isWalking = Math.abs(dx) > 0.15;
  me.alpha += ((view.phase === "allNew" ? 0 : 1) - me.alpha) * 0.06;

  const sincePause = view.phase === "run" ? view.minute - run.pauseMinute : view.phase === "morning" ? 1 : -1;
  const pull = clamp01(sincePause / 0.25);

  // the lever, on its roof
  const lv = city.lever;
  if (view.phase === "allNew") { ctx.globalAlpha = base; return; }
  ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.lineWidth = Math.max(1.6, h / 22);
  ctx.strokeStyle = css(mix(C.chalk, C.ink, view.dawn));
  ctx.globalAlpha = base * 0.85;
  ctx.strokeRect(lv.x - 5, lv.y - 9, 10, 9);
  const ang = -0.7 + pull * 1.4;
  line(ctx, lv.x, lv.y - 7, lv.x + Math.sin(ang) * 14, lv.y - 7 - Math.cos(ang) * 14);
  ctx.beginPath(); ctx.arc(lv.x + Math.sin(ang) * 15, lv.y - 7 - Math.cos(ang) * 15, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = pull > 0.5 ? css(C.orange) : ctx.strokeStyle; ctx.fill();

  if (me.alpha < 0.02) { ctx.globalAlpha = base; return; }
  ctx.globalAlpha = base * me.alpha;

  // feet follow the roofs, with a small hop over each gap
  const here = roofAt(me.x, H), ahead = roofAt(me.x + me.dir * 6, H);
  const gapHop = !here.b ? Math.abs(Math.sin(me.x * 0.4)) * h * 0.25 : 0;
  const y = Math.min(here.y, ahead.y + 2) - gapHop;
  const x = me.x, d = me.dir;
  const swing = isWalking ? Math.sin(me.stride) : 0;

  // lantern light first, so the figure sits on top of it
  const alarm = view.phase === "run" ? clamp01((view.risk - 0.5) / 0.4) : 0;
  const lamp = mix(C.lantern, C.orange, alarm);
  const lx = x + d * h * 0.42, ly = y - h * 0.5 + Math.abs(swing) * 1.5;
  const glowA = (1 - view.dawn) * (0.28 + alarm * 0.2);
  if (glowA > 0.01) {
    const r = h * (2.2 + alarm * 1.4);
    const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, r);
    g.addColorStop(0, `rgba(${lamp[0]},${lamp[1]},${lamp[2]},${glowA})`);
    g.addColorStop(1, `rgba(${lamp[0]},${lamp[1]},${lamp[2]},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.fill();
  }

  const hipY = y - h * 0.42, neckY = y - h * 0.74, headY = y - h * 0.87;
  line(ctx, x + swing * h * 0.2, y, x, hipY);
  line(ctx, x - swing * h * 0.2, y, x, hipY);
  line(ctx, x, hipY, x + d * 1, neckY);
  ctx.beginPath(); ctx.arc(x + d * 1.5, headY, h * 0.12, 0, Math.PI * 2); ctx.stroke();
  line(ctx, x + d * 1.5 - h * 0.17, headY - h * 0.09, x + d * 1.5 + h * 0.17 * d + d * 3, headY - h * 0.1); // cap brim
  // back arm swings, front arm holds the lantern out, or reaches for the lever
  line(ctx, x, neckY + 2, x - d * h * 0.2 - swing * h * 0.12, hipY + 2);
  const isReaching = view.phase === "run" && pull > 0 && pull < 1;
  const hx = isReaching ? lv.x + Math.sin(ang) * 13 : lx, hy = isReaching ? lv.y - 7 - Math.cos(ang) * 13 : ly - h * 0.12;
  line(ctx, x, neckY + 2, hx, hy);
  if (!isReaching) {
    line(ctx, lx, ly - h * 0.12, lx, ly - h * 0.04);
    ctx.fillStyle = css(lamp); ctx.fillRect(lx - 2.6, ly - h * 0.04, 5.2, 6.5);
  }

  // what he knows, above his head
  if (view.phase === "run" && view.risk > 0) {
    ctx.font = "500 12px ui-monospace, 'SF Mono', Menlo, monospace"; ctx.textAlign = "center";
    ctx.fillStyle = css(lamp);
    ctx.fillText(pct(view.risk, true), x, headY - h * 0.38);
  }
  ctx.globalAlpha = base;
}
