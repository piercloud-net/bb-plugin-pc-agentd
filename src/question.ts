// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The agent's question to the people who run piercloud, waiting for the person's yes (pc-tenant docs/ask-piercloud.md).
//
// pc-agentd holds the question and acts on the answer; this plugin draws it and carries the press. The open questions of
// a chat are that thread's own extension state: the bridge writes the list, the app draws it above the composer, so the
// person can go on typing. This file is what the three artifacts share: the shape, its checks and the card's words.

export const QUESTION_NAME = "question";
/** The plugin id in front, as bb wants it from the bridge (see REWIND_KIND). */
export const QUESTION_KIND = "provider-pi-durable/" + QUESTION_NAME;

const FIELDS = ["requestId", "conversation", "subject", "message", "slice", "gen", "release", "fingerprint"] as const;

export type Question = Record<(typeof FIELDS)[number], string> & { expiresAt: number };

/** One question as the card needs it, whole, or null: a card never shows part of what would be sent. */
export function questionFrom(value: any): Question | null {
  if (value === null || typeof value !== "object") return null;
  if (!FIELDS.every((name) => typeof value[name] === "string" && value[name] !== "")) return null;
  const question: any = Object.fromEntries(FIELDS.map((name) => [name, value[name]]));
  question.expiresAt = Number.isInteger(value.expiresAt) && value.expiresAt > 0 ? value.expiresAt : 0;
  return question;
}

/** The questions of a thread's state that can still be answered, the oldest first. */
export function openQuestions(state: any, now: number): Question[] {
  const rows: any[] = Array.isArray(state?.questions) ? state.questions : [];
  return rows.map(questionFrom).filter((row): row is Question => row !== null && (row.expiresAt === 0 || row.expiresAt > now));
}

const schema = (check: (value: any) => string | null) => ({
  "~standard": {
    version: 1 as const,
    vendor: "provider-pi-durable",
    validate(value: any) {
      const problem = value === null || typeof value !== "object" || Array.isArray(value) ? "expected an object" : check(value);
      return problem === null ? { value } : { issues: [{ message: problem }] };
    },
  },
});

export const questionStateSchema = schema((value) => (Array.isArray(value.questions) ? null : "questions must be a list"));

const answerFields = ["conversation", "requestId", "decision", "fingerprint"];

/** The press, from the app to the server artifact and from there to the host artifact, which reaches pc-agentd. */
export const QUESTION_CONTRACT = {
  "question.answer": {
    input: schema((value) => {
      if (Object.keys(value).some((key) => !answerFields.includes(key))) return "unknown field";
      if (!answerFields.every((name) => typeof value[name] === "string" && value[name] !== "")) return "every field must be a non-empty string";
      return value.decision === "yes" || value.decision === "no" ? null : "decision must be yes or no";
    }),
    // taken: the agent has the answer. closed: the question can't be answered any more. away: nobody heard the press.
    output: schema((value) => (["taken", "closed", "away"].includes(value.state) ? null : "state must be taken, closed or away")),
  },
};

/** THE ONE SENTENCE A PERSON WHO MAY NOT ANSWER READS, in place of the button: the same words Pi Roam's own cards
 *  draw (pc-tenant's pc-approvals web.tsx), so one product says one thing about whose press a card is. It lives here,
 *  beside the card's own words, because both halves read it: the corner card (other-apps.ts, in the page) and the route
 *  that refuses the press (question-answer.ts, in bb's server). */
export const OWNER_ONLY = "Only the owner of this piercloud can answer this.";

export const QUESTION_COPY = {
  title: "Send this to piercloud?",
  send: "Send to piercloud",
  sending: "Sending…",
  decline: "Decline",
  declining: "Declining…",
  closed: "This question is closed, and this press sent nothing. If you still want it sent, ask your agent to write it again.",
  away: "Your agent didn't take the answer. Press again in a moment.",
  facts: (question: Question) =>
    "Sent with it: this piercloud's name (" + question.slice + "), how many times it was set up (" + question.gen + "), its version (" + question.release
    + ") and the time. Piercloud's people see this text and whose piercloud it comes from. They can't look into your piercloud. "
    + "They keep the text for 180 days.",
  more: (count: number) => (count === 1 ? "One more question waits after this one." : String(count) + " more questions wait after this one."),
};
