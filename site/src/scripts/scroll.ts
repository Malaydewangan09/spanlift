import { run } from "../data/run";
import { view } from "./city";
import { C, css, dawnSky, mix } from "./colour";
import { $, clamp01, reduceMotion } from "./shared";

const BEATS: { at: number; text: string }[] = [
  { at: 0,    text: "Half the users get the cached price book." },
  { at: 2,    text: "It is three times faster." },
  { at: 4,    text: "Prices are republished. The cache empties." },
  { at: 6,    text: "Every request hits the database at once. Errors climb on the new half." },
  { at: 10,   text: "Flagsmith is 96% sure errors rose. Spanlift pauses the experiment." },
  { at: 10.6, text: "Rollout set to 0%. Everyone is back on the old code. Nobody was paged." },
];

const clockStart = 12 - run.pauseMinute;
const fmtClock = (minute: number): string => {
  const total = 3 * 60 + clockStart + Math.floor(minute);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
};

const progress = (el: Element): number => { const r = el.getBoundingClientRect(); return clamp01(-r.top / (r.height - innerHeight)); };
const isAt = (el: Element, f = 0.5): boolean => { const r = el.getBoundingClientRect(); return r.top < innerHeight * f && r.bottom > innerHeight * f; };

export function startScroll(): void {
  const pillars = $("#pillars");
  const why = $("#why"), night = $("#night"), morning = $("#morning"), zero = $("#zero"), turn = $("#turn");
  const clock = $("#clock"), status = $("#status"), beat = $("#beat");
  const root = document.documentElement;
  let lastBeat = -1;

  const setBeat = (i: number): void => {
    if (i === lastBeat) return;
    lastBeat = i;
    if (reduceMotion || beat.textContent === "") { beat.textContent = BEATS[i].text; return; }
    beat.classList.add("is-swapping");
    setTimeout(() => { beat.textContent = BEATS[i].text; beat.classList.remove("is-swapping"); }, 160);
  };

  const onScroll = (): void => {
    const vh = innerHeight;
    why.classList.toggle("is-split", progress(why) > 0.3);

    const minute = progress(night) * run.runMinutes;
    const isPaused = minute >= run.pauseMinute;
    clock.textContent = fmtClock(Math.min(minute, run.runMinutes));
    clock.classList.toggle("is-alarm", isPaused);
    status.textContent = isPaused ? "Paused. Rollout set to 0%." : "Experiment running";
    status.classList.toggle("orange", isPaused);
    let b = 0;
    BEATS.forEach((bt, i) => { if (minute >= bt.at) b = i; });
    setBeat(b);
    view.risk = run.snapshots.filter((s) => minute >= s.minute).pop()?.risk ?? 0;

    const dawn = clamp01(progress(morning) * 2.2);
    view.dawn = morning.getBoundingClientRect().top < vh * 0.5 ? dawn : 0;
    const inNight = isAt(night);
    const ember = isPaused && inNight ? clamp01((minute - run.pauseMinute) * 1.2) * 0.9 : 0;
    const zr = zero.getBoundingClientRect();
    const isDay = zr.top < vh * 0.5;
    const bg = isDay ? C.white : view.dawn > 0 ? dawnSky(view.dawn) : mix(C.night, C.ember, ember);
    root.style.setProperty("--bg", css(bg));
    root.style.setProperty("--fg", css(isDay || view.dawn > 0.55 ? C.ink : C.white));

    // where the city sits and what it shows
    if (isAt(turn, 0.6) || turn.getBoundingClientRect().top < vh * 0.4) {
      Object.assign(view, { phase: "allNew", offsetTarget: 0.12, alphaTarget: 1 }); view.dawn = 1;
    } else if (zr.top < vh * 0.85) {
      Object.assign(view, { alphaTarget: 0, offsetTarget: 0.5 });
    } else if (morning.getBoundingClientRect().top < vh * 0.5) {
      Object.assign(view, { phase: "morning", offsetTarget: 0.04, alphaTarget: 1 });
    } else if (night.getBoundingClientRect().top < vh * 0.5) {
      Object.assign(view, { phase: "run", minute, offsetTarget: 0, alphaTarget: 1 });
    } else if (why.getBoundingClientRect().top < vh * 0.5 || pillars.getBoundingClientRect().top < vh * 0.6) {
      Object.assign(view, { phase: "asleep", offsetTarget: 0.34, alphaTarget: 0.35 });
    } else {
      Object.assign(view, { phase: "asleep", offsetTarget: 0.2, alphaTarget: 1 });
    }
  };

  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  onScroll();
}
