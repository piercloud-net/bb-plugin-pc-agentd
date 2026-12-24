// A card this plugin raises, asked in every app of the piercloud at once. pc-agentd keeps one queue of questions and Pi
// Roam draws it too; whichever app the person answers in first, the answer is the queue's and the other card closes.
// A press here counts only once the queue has taken it, so a no given elsewhere is never overruled by a late yes. A daemon
// without the queue leaves the card to bb alone, as before.
import { createHash } from "node:crypto";

const LINE_MAX = 512;
const LINES_MAX = 24;
const LOOK_EVERY_MS = 1000;
/** How long a no is offered to the queue: it already counts here, the other card would only stay up. */
const TELL_FOR_MS = 15000;

/** What bb.ui.requestInput answers, plus the queue's id for this question when it has one. */
export type CardAnswer = { outcome: string; value?: any; reason?: string; record?: string };
/** One pc-agent/1 request. null: this daemon cannot do it. It throws when the daemon cannot be reached. */
export type AgentCall = (op: string, params: any) => Promise<any>;

export type Question = {
  conversation: string;
  requestId: string;
  kind: string;
  /** bb's own headline and lines: every app shows the same words. */
  headline: string;
  lines: string[];
  /** The words on the yes button. */
  yes: string;
  /** What a yes acts on, as this side read it from the receiver (a package's name, version and fingerprint). It is
   *  written into the queue's record, so the door that installs from that record installs what this card showed —
   *  the card is drawn from these same fields, so there is no second copy to drift. A daemon too old to carry them
   *  refuses the frame, and the question then stays bb's own. */
  facts?: Record<string, string>;
  /** The value this card submits for a yes. */
  approve: string;
  expiresAt: number;
  /** Told the queue's id once the question is in it, so a restarted server can still read its answer. */
  shown?: (record: string) => void;
};

// What a card may never RENDER differently from its bytes: control characters, and the invisible ones — the
// bidirectional overrides and isolates, the zero-width set, the Arabic letter mark, the line and paragraph separators
// and the BOM (main's condition, 2026-12-24; the same set the daemon refuses in a question's facts).
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u2028\u2029\ufeff]+/g, " ").trim();

/** The frame that shows a question, or null when the queue cannot hold all of it: a question is never shown in part. */
export function shownFrame(question: Question): any {
  const act = plain(question.headline).replace(/^Your agent (?:wants|asks) to /, "").replace(/\.$/, "");
  const subject = act.charAt(0).toUpperCase() + act.slice(1);
  const lines: string[] = [];
  for (const line of question.lines.map(plain)) {
    for (let at = 0; at < line.length; at += LINE_MAX) lines.push(line.slice(at, at + LINE_MAX));
  }
  if (subject === "" || subject.length > LINE_MAX || lines.length > LINES_MAX) return null;
  // The fingerprint is of WHAT A YES ACTS ON, so an answer never counts for other words — and never for other
  // bytes (main's condition, 2026-12-24; package-card-reader): the facts are in the preimage, sorted, so a second
  // show of one requestId with the same words and a different digest carries a DIFFERENT fingerprint. The queue
  // keeps the first record for a request (approvals-store.ts byRequest), and this is what stops its answer counting
  // for bytes the person never saw: endOf() compares the row's fingerprint with the frame's and reads a difference
  // as another question.
  const facts = question.facts === undefined
    ? []
    : Object.keys(question.facts).sort().map((key) => [key, question.facts![key]]);
  const fingerprint = createHash("sha256").update(JSON.stringify([question.kind, subject, lines, facts])).digest("hex");
  return {
    do: "show",
    conversation: question.conversation,
    requestId: question.requestId,
    kind: question.kind,
    subject,
    lines,
    yes: question.yes,
    ...(question.facts === undefined ? {} : { facts: question.facts }),
    fingerprint,
    expiresAt: question.expiresAt,
  };
}

/** Why bb's card ended without an answer: the person put it away. */
export const refusedCard = (reason: unknown) => reason === "user" || reason === "dismiss" || reason === "dismissed";

const INTERRUPTED: CardAnswer = { outcome: "cancelled", reason: "interrupted" };

/** What the queue's row means for the card, or null while nobody answered. */
function endOf(row: any, approve: string): CardAnswer | null {
  if (row === undefined || row?.state === "withdrawn") return INTERRUPTED;
  if (row === null) return null;
  if (row.state === "open") return row.expiresAt > Date.now() ? null : { outcome: "cancelled", reason: "expired" };
  if (row.state === "answered") return { outcome: "submitted", value: { decision: approve }, record: row.record };
  if (row.state === "declined") return { outcome: "submitted", value: { decision: "decline" }, record: row.record };
  // Expired; or done and failed: this very question was already acted on, and one yes is one act.
  return row.state === "expired" ? { outcome: "cancelled", reason: "expired" } : INTERRUPTED;
}

/** The end of a card whose server went away: an answer given in another app still counts, an open question is taken back. */
export async function lostCard(call: AgentCall, record: string, approve: string): Promise<CardAnswer> {
  try {
    const row = (await call("question", { do: "close", record }))?.questions?.[0];
    return endOf(row, approve) ?? INTERRUPTED;
  } catch {
    return INTERRUPTED;
  }
}

/** Raise bb's card with `raise` and the same question in the queue. A `raise` that throws at once throws here at once. */
export function askEverywhere(
  raise: (signal: AbortSignal) => Promise<any>,
  call: AgentCall,
  question: Question,
  outer?: AbortSignal,
): Promise<CardAnswer> {
  const close = new AbortController();
  if (outer !== undefined) outer.addEventListener("abort", () => close.abort(), { once: true });
  const card: Promise<CardAnswer> = Promise.resolve(raise(close.signal));
  return follow(card, close, call, question);
}

async function follow(card: Promise<CardAnswer>, close: AbortController, call: AgentCall, question: Question): Promise<CardAnswer> {
  const frame = question.conversation === "" ? null : shownFrame(question);
  if (frame === null) return card;

  let pressed: CardAnswer | null = null;
  const settled = card.then(
    (answer) => { pressed = answer ?? { outcome: "cancelled", reason: "interrupted" }; },
    () => { pressed = { outcome: "cancelled", reason: "interrupted" }; },
  );
  let row: any = null;
  /** false: this daemon has no queue. The row is what the queue says now; undefined there means it no longer asks this. */
  const tell = async (params: any) => {
    const answer = await call("question", params);
    if (answer === null) return false;
    row = answer?.questions?.[0];
    if (params.do === "show" && typeof row?.record === "string") question.shown?.(row.record);
    return true;
  };
  const ended = () => (row !== null && row?.fingerprint !== frame.fingerprint ? INTERRUPTED : endOf(row, question.approve));

  while (pressed === null) {
    try {
      if (!(await tell(row === null ? frame : { do: "look", record: row.record })) && row === null) return card;
      const end = ended();
      // A press that came while the queue was read is still told to it below.
      if (end !== null && pressed === null) {
        close.abort();
        return end;
      }
    } catch { /* the daemon is away: the card stays, and a yes waits for the queue */ }
    let timer: any;
    await Promise.race([settled, new Promise<void>((resolve) => { timer = setTimeout(resolve, LOOK_EVERY_MS); })]);
    clearTimeout(timer);
  }

  const mine = pressed as CardAnswer;
  const yes = mine.outcome === "submitted" && mine.value?.decision === question.approve;
  // "Not now" is a no as well: a yes that comes later in the other app must not undo it.
  const no = mine.outcome === "submitted" ? !yes : refusedCard(mine.reason);
  const until = yes ? question.expiresAt + LOOK_EVERY_MS : Math.min(question.expiresAt, Date.now() + TELL_FOR_MS);
  while (true) {
    try {
      if (row === null && !(await tell(frame))) return mine;
      if (row?.state === "open") await tell({ do: yes ? "yes" : no ? "no" : "close", record: row.record });
      const end = ended();
      if (end !== null) {
        // Their no here stands against a yes given elsewhere a moment before: nothing was done yet.
        if (no) {
          if (row?.state === "answered") await tell({ do: "failed", record: row.record, text: "Declined in bb, so nothing was done." });
          return mine;
        }
        return yes || end.outcome === "submitted" ? end : mine;
      }
    } catch { /* asked again below */ }
    if (Date.now() >= until) return yes ? INTERRUPTED : mine;
    await new Promise<void>((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
}
