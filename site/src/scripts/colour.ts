import { clamp01 } from "./shared";

export type RGB = [number, number, number];

const hex = (raw: string): RGB => {
  // the CSS minifier shortens #ffffff to #fff
  const h = /^#[0-9a-f]{3}$/i.test(raw) ? "#" + [...raw.slice(1)].map((c) => c + c).join("") : raw;
  if (!/^#[0-9a-f]{6}$/i.test(h)) throw new TypeError(`Colour token "${h}" is not a #rgb or #rrggbb hex value. Fix it in tokens.css.`);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
};

const rootStyle = getComputedStyle(document.documentElement);
const token = (name: string): RGB => hex(rootStyle.getPropertyValue(name).trim());

export const C = {
  night: token("--night"), white: token("--white"), ink: token("--ink"), ember: token("--ember"),
  grey: token("--grey"), lilac: token("--lilac"), orange: token("--orange"),
  bldNight: token("--building-night"), bldDay: token("--building-day"),
  offNight: token("--window-off-night"), offDay: token("--window-off-day"),
  moon: token("--moon"), sun: token("--sun"), lantern: token("--lantern"), chalk: token("--chalk"),
};

export const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export const css = (c: RGB): string => `rgb(${c[0]},${c[1]},${c[2]})`;

const DUSK: RGB[] = [C.night, token("--dawn-1"), token("--dawn-2"), token("--dawn-3"), C.white];

export const dawnSky = (t: number): RGB => {
  const x = clamp01(t) * (DUSK.length - 1), i = Math.min(DUSK.length - 2, Math.floor(x));
  return mix(DUSK[i], DUSK[i + 1], x - i);
};
