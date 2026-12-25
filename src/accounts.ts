// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// accounts: the words about a person's model accounts, in ONE place.
//
// A provider can carry several accounts (two Claude plans, two keys). The harness
// (pc-agentd) picks which one a chat runs on and moves on when one runs out; its
// events carry account ids and epoch milliseconds only (protocol/pc-agent-1.json,
// account.switched and accounts.resting). This module turns those facts into the
// sentences a person reads. The Model settings page (app.ts) and the chat line
// (server.ts, for host.ts) both use it, so the two cannot name one account two ways.
//
// Two rules hold everywhere: an account id ("anthropic-2") is never shown, and a
// time is the person's own clock. Pure on purpose: no socket, no React, no clock.

export type Account = {
  id: string;
  /** What the person calls it; "" when they gave none. */
  nickname: string;
  /** The email or login the sign-in named; "" when nobody told us. */
  email: string;
  number: number;
  kind: "subscription" | "key";
  /** WHICH WALLET A CALL ON THIS ACCOUNT SPENDS, as the relay answers it (pc-tenant
   * marks.go budgetOf): "plan" for the subscription the person already pays for, "api"
   * for pay per use, "" when nobody answered (an older relay, or a billing document
   * that did not read). IT IS NOT the kind: every Mistral account is a pasted key, and
   * half of them spend the Le Chat plan (owner, 2026-12-24). */
  budget: "plan" | "api" | "";
  /** False when the relay can't serve it any more: it needs a new sign-in or key. */
  usable: boolean;
  /** Signed in, but the person hasn't said yes with their passkey yet (gatesignins.ts), so no chat uses it. */
  confirm: boolean;
  /** Epoch ms this piercloud tries the account again, or 0 when it isn't resting. */
  until: number;
  /** WHY it rests, as the harness classified it: "limit", "credit", "signed-out",
   * "error", or "" when the store that wrote the rest recorded no reason (a slice
   * older than 2026-12-23). A reason this page has never heard of is "" too. */
  why: string;
  /** Epoch ms the PROVIDER named as its reset, or 0 when it named none: THE ONLY
   * CLOCK a sentence about the account may print. "until" is when this piercloud
   * tries again, which is ours — on 2026-12-23 two keys out of credit were shown
   * as "At its limit until 06:25", an hour we invented. */
  reset: number;
  /** The gate keeps it and nothing uses it yet (a key nobody said yes to, or one it cannot
   * carry). True only on a piercloud without the relay: there, "not on" is a fact of its own
   * and the page says only that, never a cause the gate did not state. */
  off?: boolean;
};
export type AccountRow = {
  row: string;
  label: string;
  /** The harness holds this row's order and switch. False: nothing to set yet. */
  managed: boolean;
  auto: boolean;
  /** How an account can be added: a sign-in, a pasted key, or both. */
  login: boolean;
  key: boolean;
  accounts: Account[];
};

/** One name per provider, everywhere: the connect cards' own (app.ts CONNECT_CARDS;
 * a test holds the two together). A provider with no card keeps its row's label. */
const PROVIDER_NAMES: Record<string, string> = {
  "anthropic": "Claude",
  "openai-codex": "ChatGPT",
  "github-copilot": "GitHub Copilot",
  "mistral": "Mistral",
  "google": "Google Gemini",
};
export function providerName(id: unknown, fallback: unknown = ""): string {
  if (typeof id === "string" && Object.hasOwn(PROVIDER_NAMES, id)) return PROVIDER_NAMES[id];
  return typeof fallback === "string" && fallback !== "" ? fallback : String(id ?? "");
}

/** The account a chat runs on now: the first in the person's order that can answer.
 * With automatic switching off nothing moves away from an account at its limit. */
export function accountInUse(row: AccountRow, now: number): string {
  return row.accounts.find((account) => account.usable && (!row.auto || account.until <= now))?.id ?? "";
}

/** The place a person changes any of this, as every other sentence names it. */
export const ACCOUNTS_PLACE = "Settings → Pi (durable) → Model key";

/** Where a key is set on a piercloud that runs WITHOUT the model relay: the secret
 * gate keeps it, in Secrets. The same sentence Pi Roam's Accounts screen draws (pc-tenant
 * lane relay-screens), so the two apps name one place, and the card that cannot set a
 * key says this instead of drawing a form with nowhere to go. */
export const KEYS_IN_SECRETS = "Your piercloud keeps keys in Secrets now: add, replace or remove one there.";

/** And the same for a model provider a person added themselves: on such a piercloud
 * the providers come from its own release (pc-tenant open-asks 76j: nobody on pier,
 * tutto or test has one, and none is offered once the relay goes). */
export const PROVIDERS_FROM_RELEASE = "Your piercloud's model providers come with its own release now: none is added or edited here.";

/** The four reasons a rest may carry (protocol/pc-agent-1.json's enum, the
 * harness's own vocabulary). Anything else on the wire is dropped, never guessed:
 * a sentence that called an unknown reason "at its limit" would be a false
 * statement about the person's own account. */
export const REST_WHY: readonly string[] = ["limit", "credit", "signed-out", "error"];

/** What one RESTING account is, in words: the reason, and a clock only when the
 * provider named one. This is the same table the account half composes
 * (pi-fallback-provider's classify.ts restingWords), kept beside the sentences
 * because every one of them says it — a switch, a resting line, the panel.
 *
 *   "out of credit"      — a top-up, never a time (no window opens by itself)
 *   "at its limit until 17:00" — the provider's own clock
 *   "at its limit, and the provider named no reset time" — a limit with no clock
 *   "signed out"         — a new sign-in
 *   "resting"            — a rest this page was given no reason for
 */
export function restCause(account: { why?: string; reset?: number; until?: number }, now: number, zone: string): string {
  const reset = Number.isFinite(account?.reset) ? Number(account?.reset) : 0;
  switch (account?.why) {
    case "credit": return reset > now ? "at its limit" + untilWords(reset, now, zone) : "out of credit";
    case "signed-out": return "signed out";
    case "limit": return reset > now ? "at its limit" + untilWords(reset, now, zone) : "at its limit, and the provider named no reset time";
    case "error": return "stopped with an error from the provider";
    default: return "resting";
  }
}

/** What to do about a row where every account rests: a top-up when any is out of
 * credit, a sign-in when any is signed out, and the ordinary advice otherwise.
 * One cause only the person can end gets the sentence that ends it. */
export function adviceFor(accounts: readonly { why?: string }[]): string {
  if (accounts.some((account) => account?.why === "credit")) return "Add credit with the provider, or add another account.";
  if (accounts.some((account) => account?.why === "signed-out")) return "Sign in again in " + ACCOUNTS_PLACE + ".";
  return "To go on now, pick another model or add an account in " + ACCOUNTS_PLACE + ".";
}

/** An account's name on screen: the nickname, else the email its sign-in gave,
 * else "Account 2". Two accounts can share an email (one plan, two sign-ins):
 * the number then tells them apart. */
export function accountName(account: Account | undefined, all: Account[] = []): string {
  if (account === undefined) return "";
  if (account.nickname !== "") return account.nickname.replace(/-+/g, " ").trim() || "Account " + String(account.number);
  if (account.email === "") return "Account " + String(account.number);
  const twin = all.some((other) => other.id !== account.id && other.nickname === "" && other.email === account.email);
  return twin ? account.email + " (" + String(account.number) + ")" : account.email;
}

/** The name inside a sentence: "your work account", "pier@example.com", "Account 2". */
function named(account: Account | undefined, all: Account[]): string {
  if (account === undefined) return "another account";
  return account.nickname !== "" ? "your " + accountName(account, all) + " account" : accountName(account, all);
}

function capital(text: string): string {
  return text === "" ? "" : text[0].toUpperCase() + text.slice(1);
}

/** A time zone this runtime knows, or "": the browser's word is checked before it
 * is stored or used. */
export function knownZone(zone: unknown): string {
  if (typeof zone !== "string" || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(zone)) return "";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    return "";
  }
}

/** The person's clock: "17:00" today, "17:00 on Thu" this week, "17:00 on 3 Jan" later. The
 * day rides AFTER the clock because every sentence puts a preposition in front of this word -- "back
 * at 17:00", "at its limit until 17:00" -- and "back at Thu 00:33" is not a thing a person says. */
export function clockWords(at: number, now: number, zone: string): string {
  const parts = (options: Intl.DateTimeFormatOptions, ms: number) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }).format(ms);
  // Rounded UP to the minute: an account that is back at 17:00:40 is not back at 17:00.
  const back = Math.ceil(at / 60000) * 60000;
  const clock = parts({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, back);
  const day: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  if (parts(day, back) === parts(day, now)) return clock;
  if (back - now < 6 * 86400000) return clock + " on " + parts({ weekday: "short" }, back);
  return clock + " on " + parts({ day: "numeric", month: "short" }, back);
}

function relativeWords(at: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((at - now) / 60000));
  if (minutes < 60) return String(minutes) + (minutes === 1 ? " minute" : " minutes");
  const hours = Math.round(minutes / 60);
  if (hours < 48) return "about " + String(hours) + (hours === 1 ? " hour" : " hours");
  return "about " + String(Math.round(hours / 24)) + " days";
}

/** " until 17:00", or " for about 5 hours" while no browser has told us the
 * person's zone, or "" when the time is unknown or past. */
export function untilWords(at: number, now: number, zone: string): string {
  if (!Number.isFinite(at) || at <= now) return "";
  return zone === "" ? " for " + relativeWords(at, now) : " until " + clockWords(at, now, zone);
}

function backWords(at: number, now: number, zone: string): string {
  if (!Number.isFinite(at) || at <= now) return "back soon";
  return zone === "" ? "back in " + relativeWords(at, now) : "back at " + clockWords(at, now, zone);
}

/** The chat line for one switch: where the chat went, and why. The harness moves
 * the chat on for ANY terminal provider error, so why is one of four words: the
 * three a failure can be classified into, and "error" for one none of them names.
 * A why this page has never heard of says only what it knows — that the account
 * stopped — and never "at its limit", which would be a false statement about a
 * person's account. */
export function switchedLine(rows: AccountRow[], event: any, now: number, zone: string): string {
  const all = rows.find((row) => row.accounts.some((entry) => entry.id === event?.to || entry.id === event?.from))?.accounts ?? [];
  const from = all.find((entry) => entry.id === event?.from);
  const other = all.length === 2 || from === undefined ? "the other one" : named(from, all);
  // THE CLOCK IS THE PROVIDER'S (from.reset), never our own pause (from.until):
  // a limit the provider timed says when, one it did not says so, and a reason
  // this page has never heard of names only what it knows.
  // THE ROW'S CLOCK DESCRIBES THE REST IN FORCE, which is only THIS failure when
  // the two agree on the reason: an account that once hit a limit and is now out
  // of credit must not wear the old limit's clock.
  const reset = from !== undefined && from.why === event?.why ? from.reset : 0;
  const cause = (rest: any) => " is " + restCause(rest, now, zone) + ".";
  const why = event?.why === "credit" ? cause({ why: "credit", reset })
    : event?.why === "signed-out" ? " is signed out. Sign in again in " + ACCOUNTS_PLACE + "."
      : event?.why === "limit" ? cause({ why: "limit", reset })
        : event?.why === "error" ? " stopped with an error from the provider."
          : " stopped.";
  return "Switched to " + named(all.find((entry) => entry.id === event?.to), all) + ": " + other + why;
}

/** The one stopped line when every account rests: when the first is back, and
 * what to do now. */
export function restingLine(rows: AccountRow[], event: any, now: number, zone: string): string {
  const row = rows.find((entry) => entry.row === event?.base);
  const all = row?.accounts ?? [];
  const label = row === undefined || row.label === "" ? "" : row.label + " ";
  const resting: any[] = Array.isArray(event?.accounts) ? event.accounts : [];
  // EACH ACCOUNT'S OWN CAUSE (MEASURED ON PIER, 2026-12-23: two Claude API keys
  // answered 400 "Your credit balance is too low", and this line said "All your
  // Claude accounts are at its limit. Your api 2 account is back at 06:19." — a
  // limit nobody stated, and our own hour of pause printed as the account's
  // reset). The row's own facts are richer than the event's, so they win when the
  // row is loaded; the event says which accounts rest.
  // THE EVENT'S OWN REASON WINS (it is the rest this line is about); the row is
  // read for the PROVIDER'S CLOCK, and only when the two agree on the reason —
  // a clock that belonged to an older failure is not this failure's.
  const facts = resting.map((rest: any) => {
    const account = all.find((entry) => entry.id === rest?.account);
    const why = typeof rest?.why === "string" && rest.why !== "" ? rest.why : account?.why ?? "";
    const agreed = account !== undefined && account.why === why;
    return {
      account,
      why,
      // The event's own clock first (it IS this rest), then the row's when the two
      // agree on the reason.
      reset: Number.isFinite(rest?.reset) ? rest.reset : agreed && account.reset > 0 ? account.reset : 0,
      until: Number.isFinite(rest?.until) ? rest.until : account?.until ?? 0,
    };
  });
  const advice = adviceFor(facts);
  if (facts.length < 2) {
    return "Your " + label + "account is " + restCause(facts[0] ?? {}, now, zone) + ". " + advice;
  }
  // ONE CAUSE, SAID ONCE: two accounts at the same limit read as one sentence,
  // which is what a person wants when both of their keys share a plan.
  const shared = facts.every((fact) => fact.why === facts[0].why && fact.reset === facts[0].reset);
  if (shared) {
    const cause = restCause(facts[0], now, zone).replace("its limit", "their limit");
    return "All your " + label + "accounts are " + cause + ". " + advice;
  }
  const said = facts
    .map((fact) => (fact.account === undefined ? "one account" : named(fact.account, all)) + " is " + restCause(fact, now, zone))
    .join("; ");
  return "All your " + label + "accounts are resting: " + said + ". " + advice;
}

/** The one closing line when every account failed this turn for a reason no word
 * covers (a bad request, a context overflow, a transport error): each account with
 * its own word, when the first is back if the harness's journal knew a time, and
 * what to do now. A never-known or already-past time is left out, never drawn as
 * "back soon". */
export function exhaustedLine(rows: AccountRow[], event: any, now: number, zone: string): string {
  const row = rows.find((entry) => entry.row === event?.base);
  const all = row?.accounts ?? [];
  const label = row === undefined || row.label === "" ? "" : row.label + " ";
  const failed: any[] = Array.isArray(event?.accounts) ? event.accounts : [];
  const word = (why: unknown) => why === "limit" ? "at its limit"
    : why === "credit" ? "out of credit"
      : why === "signed-out" ? "signed out"
        : why === "error" ? "an error from the provider"
          : "stopped";
  const listed = failed.map((entry) => named(all.find((account) => account.id === entry?.account), all) + " (" + word(entry?.why) + ")").join(", ");
  // A TIME ONLY WHERE A PROVIDER NAMED ONE: the stream's own `next` is the
  // soonest PROVIDER reset the journal knows (pc-agentd events.ts), never the
  // harness's own pause (2026-12-23).
  const next = Number.isFinite(event?.next) ? event.next : 0;
  const back = next > now ? " The first one is " + backWords(next, now, zone) + "." : "";
  const now_ = " To go on now, pick another model or add an account in " + ACCOUNTS_PLACE + ".";
  const subject = failed.length < 2 ? "Your " + label + "account" : "Every " + label + "account";
  // An event that names no account (a shape the schema refuses, but a page must
  // never draw a dangling colon) still says the one true thing it knows.
  const reason = listed === "" ? "" : ": " + listed;
  return subject + " failed this turn" + reason + "." + back + now_;
}

/** What Remove says before it does anything: the thing that goes, and the thing
 * that stays. */
export function removeWords(row: AccountRow, account: Account): string {
  return account.kind === "subscription"
    ? "This removes the sign-in on this piercloud. Your " + row.label + " account itself stays as it is."
    : "This removes the key from this piercloud. The key itself still works until you delete it where you made it.";
}

/** The person's typed name as the relay stores it: lower-case letters, digits and
 * dashes. "" is no name. */
export function nicknameFrom(typed: unknown): string {
  if (typeof typed !== "string") return "";
  return typed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
}

/** One account moved one place up (-1) or down (1); the same list at an end. */
export function movedOrder(ids: string[], id: string, by: number): string[] {
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return ids;
  const out = [...ids];
  out.splice(at, 1);
  out.splice(to, 0, id);
  return out;
}

// --- the two answers, joined ----------------------------------------------

const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
function label(value: unknown): string {
  if (typeof value !== "string" || value.length > 200) return "";
  return /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value) ? "" : value;
}

/** The accounts page's rows, from the relay's status (which accounts exist and what
 * they are called) and the harness's accounts answer (their order, the switch, who
 * rests). emails is what earlier sign-ins told this plugin, by account id; signedOut
 * the accounts a provider has refused as signed out since their last sign-in. A relay
 * that predates accounts names no slot and gives no rows. */
export function accountRows(status: any, harness: any, emails: Record<string, string> = {}, logins: string[] = [], signedOut: string[] = []): AccountRow[] {
  const providers: any[] = Array.isArray(status?.providers) ? status.providers : [];
  const settings: any[] = Array.isArray(harness?.rows) ? harness.rows : [];
  const out: AccountRow[] = [];
  for (const held of Array.isArray(status?.keys) ? status.keys : []) {
    if (held === null || typeof held !== "object") continue;
    if (typeof held.provider !== "string" || !ACCOUNT_ID.test(held.provider)) continue;
    if (typeof held.slot !== "string" || held.slot === "") continue;
    const provider = providers.find((entry) => entry?.id === held.slot);
    // A row the relay does not offer any more, or one that keeps a single key by
    // rule, has no accounts to order: it is left to the key form.
    if (provider === undefined) continue;
    if (Array.isArray(status.accounts) && !status.accounts.some((entry: any) => entry?.provider === held.slot)) continue;
    let row = out.find((entry) => entry.row === held.slot);
    const setting = settings.find((entry) => entry?.row === held.slot);
    if (row === undefined) {
      row = {
        row: held.slot,
        label: providerName(held.slot, label(provider.label) || "model"),
        managed: setting !== undefined,
        auto: setting === undefined ? true : setting.auto !== false,
        login: logins.includes(held.slot),
        key: provider.auth !== "subscription",
        accounts: [],
      };
      out.push(row);
    }
    const live = (Array.isArray(setting?.accounts) ? setting.accounts : []).find((entry: any) => entry?.id === held.provider);
    row.accounts.push({
      id: held.provider,
      nickname: typeof held.nickname === "string" && /^[a-z0-9-]{1,64}$/.test(held.nickname) ? held.nickname : "",
      email: label(held.account) || (Object.hasOwn(emails, held.provider) ? label(emails[held.provider]) : ""),
      number: Number.isInteger(held.number) && held.number > 0 ? held.number : 1,
      kind: held.auth === "subscription" ? "subscription" : "key",
      budget: held.budget === "plan" || held.budget === "api" ? held.budget : "",
      usable: held.servable === true && live?.servable !== false && !signedOut.includes(held.provider),
      off: held.off === true,
      confirm: held.confirm === true,
      until: Number.isInteger(live?.resting?.until) ? live.resting.until : 0,
      why: REST_WHY.includes(live?.resting?.why) ? live.resting.why : "",
      reset: Number.isInteger(live?.resting?.reset) ? live.resting.reset : 0,
    });
  }
  for (const row of out) {
    const order: any[] = settings.find((entry) => entry?.row === row.row)?.order
      ?? (Array.isArray(status.accounts) ? status.accounts : []).find((entry: any) => entry?.provider === row.row)?.order ?? [];
    const place = (account: Account) => { const at = order.indexOf(account.id); return at < 0 ? order.length + account.number : at; };
    row.accounts.sort((a, b) => place(a) - place(b));
  }
  return out;
}

// --- the model walk: the list a chat may go on with ------------------------
//
// When EVERY account of a model's row is used up, the harness (pi-fallback-provider's
// durable half) may hand the conversation to the NEXT model of the person's list, in
// the person's order. The list and its switch are ONE document for both apps and for
// the pi CLI: the relay's keys document, which `pc-model-relay accounts-json` renders
// into /etc/pi/accounts.json (the slice's copy pc-agentd reads, and the zone's copy Pi
// Roam's half reads). This module holds the words and the two pure readings of that
// document, so the page and the server cannot spell the list two ways.

/** One entry of the list, as the relay spells it: "<row>/<model-id>".
 *
 * THE GRAMMAR IS THE NARROWEST OF THE TWO RULES ALREADY ON THE SLICE, copied
 * deliberately: the relay refuses what its own ModelEntryRE refuses
 * (agent/internal/modelrelay/store.go: a lower-case row id, then "/", then a model
 * id), and pc-agentd's reader drops a model id that starts with a "-" or a ":"
 * (src/accounts.ts, MODEL_ID_PATTERN). A page that accepted either would write an
 * entry one of the two halves silently ignores, so what a person may add is the
 * intersection: nothing here is ever a lie about what the walk will do. */
export const MODEL_ENTRY = /^[a-z0-9][a-z0-9._-]{0,127}\/[A-Za-z0-9._@+~][A-Za-z0-9._:@+~\/-]{0,199}$/;

/** How many models the list may name: the relay's own cap (MaxModelOrder), so a
 * frame this page refuses is one the relay would refuse too. */
export const MAX_MODEL_ORDER = 64;

/** One model the person may add: the value the document stores, the words the page
 * draws, and the row it belongs to. */
export type ModelChoice = { value: string; label: string; row: string };

/** The models the slice's rows offer, from the relay's GET /v1/providers: a row's
 * own catalog when the release declares one, and its default model when it does not
 * (a row with no catalog still serves something, and that something is what a
 * person's chat would run). THEN the entries the list already holds that no row
 * offers any more, drawn by their own value: a model a release dropped stays
 * removable instead of becoming invisible. Duplicates are dropped, and the list is
 * capped, because this answer becomes a picker on a page. */
export function modelChoices(providers: any, listed: readonly string[] = []): ModelChoice[] {
  const out: ModelChoice[] = [];
  const seen = new Set<string>();
  const add = (value: string, label: string, row: string) => {
    if (!MODEL_ENTRY.test(value) || seen.has(value) || out.length >= 200) return;
    seen.add(value);
    out.push({ value, label: label === "" ? value : label, row });
  };
  const rows: any[] = (Array.isArray(providers?.presets) ? providers.presets : []).concat(Array.isArray(providers?.custom) ? providers.custom : []);
  for (const row of rows) {
    if (row === null || typeof row !== "object" || typeof row.id !== "string") continue;
    const rowLabel = providerName(row.id, label(row.label) || row.id);
    const catalog: any[] = Array.isArray(row.models) ? row.models : [];
    if (catalog.length > 0) {
      for (const model of catalog) {
        if (model === null || typeof model !== "object" || typeof model.id !== "string") continue;
        const name = label(model.name) || model.id;
        add(row.id + "/" + model.id, rowLabel + " \u00b7 " + name, row.id);
      }
      continue;
    }
    if (typeof row.default_model === "string" && row.default_model !== "") {
      const name = label(row.default_model_name) || row.default_model;
      add(row.id + "/" + row.default_model, rowLabel + " \u00b7 " + name, row.id);
    }
  }
  for (const entry of listed) {
    if (typeof entry === "string") add(entry, entry, entry.slice(0, entry.indexOf("/")));
  }
  return out;
}

/** The page's own name for one entry: the words a choice already carries, else the
 * entry itself (a model this release no longer offers). */
export function modelLabel(choices: readonly ModelChoice[], entry: string): string {
  return choices.find((choice) => choice.value === entry)?.label ?? entry;
}

/** The person's list and its switch, read from the relay's GET /v1/status, with the
 * picker's choices beside them. `auto` is OFF unless the document says true: a move
 * to another model hands the chat to another provider, so it only ever happens
 * because the person asked. An entry this page cannot read is dropped here, never
 * guessed, and the cap is the relay's. */
export function modelWalk(status: any, providers: any = undefined) {
  const held: any[] = Array.isArray(status?.models?.order) ? status.models.order : [];
  const order: string[] = [];
  for (const entry of held) {
    if (typeof entry !== "string" || !MODEL_ENTRY.test(entry) || order.includes(entry)) continue;
    order.push(entry);
    if (order.length >= MAX_MODEL_ORDER) break;
  }
  return { models: { order, auto: status?.models?.auto === true }, choices: modelChoices(providers, order) };
}

/** What the walk's switch says, and what the list under it is called. The sentence
 * is the owner's own (2026-12-23), word for word: it is the ONE sentence both apps
 * show, because Pi Roam draws no copy of this screen and links to this one. */
export const MODEL_WALK_COPY = {
  title: "Going on to the next model",
  auto: "When every account for a model is used up, go on with the next model in your list.",
  autoHint: "Your chat moves on in the order below and says so. It only ever does this because you asked.",
  listTitle: "Your models, in the order they are tried",
  empty: "No models yet. Add the models your chat may go on with when one is used up.",
  pick: "Pick a model",
  add: "Add",
  remove: "Remove",
};
