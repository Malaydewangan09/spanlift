export const pct = (x: number | null | undefined, digits = 1): string => {
  if (x == null) return "not yet";
  // a probability never rounds up to 100%, Flagsmith is never certain
  if (digits === 0 && x >= 0.995) return "over 99%";
  return `${(x * 100).toFixed(digits)}%`;
};

export const hhmm = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

export const count = (n: number): string => n.toLocaleString("en");

export const minutesBetween = (a: string, b: string): number => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000));

export const STATUS_LABEL: Record<string, string> = {
  created: "Not started",
  running: "Running",
  paused: "Paused",
  waiting: "Waiting for you",
  rolled_out: "Shipped",
  kept_paused: "Kept paused",
  completed: "Ended",
};

const NAME_KEY = "spanlift.by";
// storage can be blocked in private windows, and the name is only a convenience
export const savedName = (): string => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } };
export const saveName = (v: string): void => { try { localStorage.setItem(NAME_KEY, v); } catch { /* ignore */ } };
