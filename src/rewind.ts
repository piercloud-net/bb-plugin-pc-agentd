// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The rewind card: what a `navigate_tree` rewind draws in a bb chat.
//
// WHY A CARD AT ALL. A rewind is ONE ordinary Durable entry (kind `pc.rewind`) that
// Pi Roam draws as a card (pc-tenant, slice_piroam's navigate-tree/web.tsx). bb has no
// entry renderer: a provider's timeline is made of the items this bridge emits, so
// without something here a rewind reads as "Ran tool: codemode" and the fact that the
// agent threw away everything above the anchor is never said in the person's chat.
//
// WHERE THE WORDS COME FROM — one place, and this file is the copy that says so. The
// sentence is Pi Roam's, verbatim, from pc-tenant's
// ansible/roles/slice_piroam/files/plugins/navigate-tree/web.tsx (the card's title) and
// words.ts (the tool's own answer, which arrives here over the wire and is never
// re-written). bb cannot import pc-tenant's module — the two ship as separate signed
// releases — so the ONE sentence is copied, and this note is the record of where from
// (the handoff in /data/tmp/rewind-prefix/STATE.md asks for exactly this and nothing
// more). Everything else on the card is taken off the wire.
//
// WHAT bb CANNOT DRAW, AND SAYS SO. Pi Roam's card body is the summary read out of the
// committed entry's first model message. No `pc-agent/1` event carries an entry's
// model bytes, so bb has no channel for a committed entry that is not a turn's own
// text — the summary reaches this bridge only as the model's own tool argument, and
// that argument is framed by the daemon's 4 000-character emitter cap. When it
// survives whole it IS the card body; when it does not, the card draws the tool's own
// answer, which pc-tenant composed (words.ts, `rewoundText`), and no second summary is
// invented anywhere.

/** The kind's own name. bb's provider declaration takes this (nothing but /^[a-z0-9-]+$/)
 * and namespaces it with the plugin id itself. */
export const REWIND_NAME = "rewind";

/** The extension item kind, "<pluginId>/<name>": what the host artifact puts on the item
 * and what the app's timeline renderer is registered under. */
export const REWIND_KIND = "provider-pi-durable/" + REWIND_NAME;

/** The tool the model calls, in both harnesses (pc-tenant's words.ts, TOOL_NAME). */
const TOOL = "navigate_tree";

/** What a rewind's own call says: the anchor it came back to and the continuation. */
export interface RewindCall {
  readonly action: string;
  readonly name: string;
  readonly summary: string;
}

/** What the tool's answer says, in pc-tenant's words (words.ts, `rewoundText`). */
export interface RewindAnswer {
  readonly name: string;
  readonly entry: string;
  readonly collapsed: number;
  readonly restored: boolean;
}

/**
 * rewindCall reads the rewind out of the call's own arguments.
 *
 * In bb the model reaches the harness through codemode alone (it is the only tool bb
 * offers the model), so a rewind arrives as `codemode({ code: "… tools.navigate_tree({
 * action: 'rewind', … }) …" })`. The object literal is the model's own JSON — the
 * arguments of the tool it is calling — so it is read here as JSON and nothing else:
 * a call whose words were cut by the emitter cap, or whose literal is not JSON, is
 * simply not a rewind this file can read, and the caller falls back to the plain row
 * bb draws by itself. Returns null for every other call.
 */
export function rewindCall(tool: unknown, args: unknown): RewindCall | null {
  if (String(tool ?? "") !== "codemode") return null;
  const code = codeOf(args);
  if (code === "") return null;
  const at = code.indexOf(TOOL);
  if (at === -1) return null;
  const literal = objectAt(code, code.indexOf("(", at + TOOL.length));
  if (literal === null) return null;
  let parsed: any;
  try {
    parsed = JSON.parse(literal);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || parsed.action !== "rewind") return null;
  return {
    action: "rewind",
    name: typeof parsed.name === "string" ? parsed.name : "",
    summary: typeof parsed.summary === "string" ? parsed.summary : "",
  };
}

/** The code string of a parsed codemode call, or "" when the frame carried something else. */
function codeOf(args: unknown): string {
  if (typeof args === "string") {
    try {
      const parsed = JSON.parse(args);
      return parsed !== null && typeof parsed === "object" && typeof (parsed as any).code === "string" ? (parsed as any).code : "";
    } catch {
      return "";
    }
  }
  if (args === null || typeof args !== "object") return "";
  const code = (args as any).code;
  return typeof code === "string" ? code : "";
}

/**
 * objectAt returns the balanced {...} that starts at or after `from`, string- and
 * escape-aware, or null when the text ends first (a literal the cap cut in half).
 */
function objectAt(text: string, from: number): string | null {
  if (from < 0) return null;
  let start = -1;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at];
    if (quote !== "") {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") { quote = char; continue; }
    if (char === "{") { if (depth === 0) start = at; depth += 1; continue; }
    if (char !== "}") continue;
    depth -= 1;
    if (depth === 0 && start !== -1) return text.slice(start, at + 1);
    if (depth < 0) return null;
  }
  return null;
}

/**
 * rewindAnswer reads the facts off the answer the tool gave, in the words pc-tenant
 * composed: "Rewound to `name` (entry 41): your context is now … (…), 9 entries
 * collapsed, and the chat keeps every turn." plus, when a compaction or a reset landed
 * after the anchor, the sentence that says the start had to move. A refused rewind
 * ("would free only ~2.4k tokens") and every other answer are not a rewind: null.
 */
export function rewindAnswer(output: unknown): RewindAnswer | null {
  const text = String(output ?? "");
  // ANYWHERE IN THE OUTPUT, not at its head: in bb the harness runs the model's script
  // and the tool's answer is the SCRIPT's RETURN VALUE, so the daemon's `tool.completed`
  // output is the harness's own preamble ("Script completed / Wall time… / Output:…")
  // followed by the answer pc-tenant composed. Measured: pc-agentd entry 48 of the
  // bb-chat-truth sandbox reads exactly "Script completed…\nRewound to `pre-work`
  // (entry 19): … 7 entries collapsed, and the chat keeps every turn." The sentence is
  // still the one place it was composed; only its position moved.
  const head = /Rewound to `(.+?)` \(entry ([0-9]+)\):/.exec(text);
  if (head === null) return null;
  const collapsed = /([0-9]+) entr(?:y|ies) collapsed/.exec(text);
  return {
    name: head[1],
    entry: head[2],
    collapsed: collapsed === null ? 0 : Number(collapsed[1]),
    restored: text.includes("A compaction or a reset landed after this anchor"),
  };
}

/** The refusal a rewind's answer can be, in one line for the row that says so. */
export function rewindRefusal(output: unknown): string {
  const text = String(output ?? "").trim();
  if (text === "") return "";
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const refusal = lines.find((line) => line.includes("navigate_tree:"));
  if (refusal !== undefined) return refusal.replace(/^Error:\s*/u, "");
  return lines.length === 0 ? "" : lines[lines.length - 1];
}

/**
 * rewindTitle is Pi Roam's own sentence, character for character (navigate-tree/web.tsx):
 * the anchor it came back to and how much it collapsed into the summary below it.
 */
export function rewindTitle(anchor: string, collapsed: number): string {
  return "Rewound to " + anchor + " — " + collapsed + " turn" + (collapsed === 1 ? "" : "s") + " collapsed into the summary below.";
}

/**
 * rewindItemSchema is the item kind's payload as a **Standard Schema v1** validator.
 *
 * bb's provider declaration takes a validator here, not a boolean (measured: a boolean
 * is refused with "extensionKinds.rewind.item must be a Standard Schema v1 validator"),
 * and this repository carries no schema library — the plugin ships no dependencies at
 * all — so the interface is written out by hand. It says what this file's own emitter
 * writes and nothing else: an object with the five fields the card is drawn from. It
 * passes extra fields through, because a bridge from a newer release may emit one.
 */
export const rewindItemSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "provider-pi-durable",
    validate(value: unknown) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return { issues: [{ message: "a rewind card's payload is an object" }] };
      }
      return { value };
    },
  },
} as const;

/**
 * The same validator for the STATE half of the same kind.
 *
 * The bridge publishes the card's payload as the thread's own state as well (so the
 * app can draw it above the composer, where a folded turn cannot hide it), and bb's
 * declaration takes a validator per half. One object, two halves: the two can never
 * describe different data.
 */
export const rewindStateSchema = rewindItemSchema;

/** The card's payload: what the app's renderer draws under bb's own row header. */
export interface RewindPayload {
  readonly anchor: string;
  readonly entry: string;
  readonly collapsed: number;
  readonly restored: boolean;
  readonly summary: string;
  readonly answer: string;
}
