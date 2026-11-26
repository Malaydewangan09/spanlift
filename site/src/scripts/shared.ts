export const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** Throws if the selector matches nothing, since every caller targets markup this page always renders. */
export function $<T extends Element = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new TypeError(`No element matches "${selector}". Check the page markup.`);
  return el;
}
