/**
 * HOW EVERY SCREEN SAYS WHEN SOMETHING WAS.
 *
 * Pier, 2026-12-25: "I would put relative time and then clicking shows UTC." And 2026-12-28 20:04Z, about a bubble here
 * that said "20:59": "What happened to the time showing only relative and a tap shows the absolute Z one? We need to stay
 * consistent".
 *
 * The rule: "just now" under 45 seconds, "5 min ago", "2h ago", "3d ago" under 30 days, then the day itself in UTC. A tap
 * swaps it for "2026-12-25 02:10Z" and back (ago-time.ts). Never the reader's own clock.
 *
 * Pi Roam's own chat has the same rule in its patch 0075 (message-time.ts), which can't import from a plugin. agoStep
 * below is that function word for word, and the two stay the same. Pi Roam's plugins take this file through
 * pc-updates/shared; nobody writes a third.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Under this many seconds nothing is counted: it was just now. */
const JUST_NOW = 45;
/** Past this many days the day itself says more than a count does ("34d ago" against "2026-11-21"). */
const DAYS_COUNTED = 30;

/** How far back at is from now, as the step of the rule it falls in: "now", "m:4", "h:2", "d:3" or "day". */
export function agoStep(at: number, now: number): string {
	const seconds = Math.max(0, (now - at) / 1000);
	if (seconds < JUST_NOW) return "now";
	// 45 s to a minute is ONE minute, never "0 min ago" (the Docs bar's own guard).
	const minutes = Math.max(1, Math.floor(seconds / 60));
	if (minutes < 60) return "m:" + minutes;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return "h:" + hours;
	const days = Math.floor(hours / 24);
	return days < DAYS_COUNTED ? "d:" + days : "day";
}

/** The words of a step, as drawn and as a screen reader says them ("2h ago" is read out as "two H ago"). */
export function agoWords(step: string, at: number): { readonly short: string; readonly spoken: string } {
  const [kind, count = "0"] = step.split(":");
  const n = Number(count);
  const said = (unit: string) => (n === 1 ? `1 ${unit} ago` : `${n} ${unit}s ago`);
  if (kind === "now") return { short: "just now", spoken: "just now" };
  if (kind === "m") return { short: `${n} min ago`, spoken: said("minute") };
  if (kind === "h") return { short: `${n}h ago`, spoken: said("hour") };
  if (kind === "d") return { short: `${n}d ago`, spoken: said("day") };
  const day = new Date(at).toISOString().slice(0, 10);
  return { short: day, spoken: `on ${day}` };
}

/** The moment itself, the same on every machine: "2026-12-25 02:10Z". */
export function utcStamp(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")}Z`;
}

/** A stamp or a number as milliseconds, or undefined when no moment can be read from it. */
export function momentOf(at: string | number | null | undefined): number | undefined {
  const ms = typeof at === "string" ? Date.parse(at) : (at ?? Number.NaN);
  // 0 is what a program writes that never set it, not 1970. Past what a Date holds, toISOString throws.
  return ms > 0 && ms <= 8.64e15 ? ms : undefined;
}

/** "5 min ago", for words that nobody can tap and that are drawn again anyway. Empty when there is no moment. */
export function agoOf(at: string | number | null | undefined, now: number = Date.now()): string {
  const moment = momentOf(at);
  return moment === undefined ? "" : agoWords(agoStep(moment, now), moment).short;
}

const readers = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | undefined;

/** One interval for every time on the page, running while there is at least one. A time redraws only when its step changes. */
export function onTick(reader: () => void): () => void {
  readers.add(reader);
  ticker ??= setInterval(() => {
    for (const ask of [...readers]) ask();
  }, 1000);
  return () => {
    readers.delete(reader);
    if (readers.size === 0 && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
}
