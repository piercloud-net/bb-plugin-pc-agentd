// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// provider-pi-durable — the bb server artifact (the adapter lane).
//
// Two surfaces:
//   1. the provider registration, the same contract provider-pi uses at bb
//      0.49.0 (plugins/provider-pi/src/server.ts + src/declaration.ts):
//      bb.providers.register(declaration), disposed with the plugin;
//   2. the model-key form's backend (OQ-R1): status / set / delete plus the
//      provider table read, over the relay's admin socket
//      (/run/pc-model-relay/admin.sock), never a read-back path. The key
//      arrives in the RPC body, goes straight into the PUT to the socket,
//      and is never logged, echoed, returned or stored.
//
// This is the plugin's server SOURCE, not a shipped artifact: bb 0.49.0
// bundles it into its own cache at every load (buildCachedPluginServer), so
// the bytes bb runs are bb's own bundle of this file. Zero imports beyond node
// builtins: the bundle must run on the slice's Node 22.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { request } from "node:http";
import { connect } from "node:net";
import { closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, statSync, writeSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { QUESTION_CONTRACT, QUESTION_NAME, questionStateSchema } from "./question.ts";
import { REWIND_NAME, rewindItemSchema, rewindStateSchema } from "./rewind.ts";
import { PACKAGE_COPY, PACKAGE_NAME, PACKAGE_QUEUE_KIND, packageFactLines, packageFactsFrom, packageLinesSchema } from "./package-card.ts";
import { registerWhoamiRoute } from "./whoami.ts";
import { registerQuestionsAnswerRoute, type AnswerInput } from "./question-answer.ts";
import { askEverywhere, lostCard, refusedCard } from "./questions.ts";
import { queueCaller } from "./queue-link.ts";
import { providerSummaryLines } from "./provider-summary.ts";
import { storyActionTransport } from "./story-action.ts";
import * as gate from "./gatesignins.ts";
import * as modelgate from "./modelaccounts.ts";
import { relayOff } from "./relayoff.ts";
import { KEYS_IN_SECRETS, MAX_MODEL_ORDER, MODEL_ENTRY, accountName, accountRows, exhaustedLine, knownZone, modelWalk, restingLine, switchedLine } from "./accounts.ts";

const ADMIN_SOCKET = process.env.PC_MODEL_ADMIN_SOCKET || "/run/pc-model-relay/admin.sock";
// The relay's own provider-id rule: a
// set request's provider is validated here before it is ever written to the
// socket, and the relay validates it again against the offered table.
const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// A row's managed_proxy names a helper THIS RELEASE installs (the relay's own
// table, config.go's managedProxies): a short lowercase name and nothing else.
// The name is the whole fact the page needs, so it is all the field carries: an
// ill-shaped value is read as "no helper" rather than passed on, and the
// helper's ADDRESS never has this field to travel in (row.host still names the
// row's destination, the local helper included, because that is where the
// request goes and the relay's own view says so).
const HELPER_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

// keyPage is a row's key-acquisition page as this side will hand it to a page
// (pc-tenant #3431): one https URL, no query, no credentials, inside the relay's
// own bound (maxKeyURL in agent/internal/modelrelay/config.go). Anything else is
// "" and the form draws no link -- a row's URL is the one field here a browser
// acts on, so it is narrowed where it becomes an href and never passed through.
const KEY_PAGE_MAX = 200;
function keyPage(value: any) {
  if (typeof value !== "string" || value === "" || value.length > KEY_PAGE_MAX) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" || url.search !== "" || url.username !== "" || url.password !== "") return "";
  return value;
}
const MAX_ANSWER = 64 * 1024;
const MAX_KEY = 512;
const MIN_KEY = 8;

// --- the plugin approval card (W3, an earlier fix) -------------------------
//
// The card is raised HERE, not in the host artifact: bb 0.49.0 puts
// ui.requestInput on the server-side plugin context only (the host bridge's
// context has no ui), and the frontend renders a card only when a
// pendingInteraction slot's id equals the request's rendererId. The host
// artifact stages the tree and calls this method over bb's loopback API as
// pc-bb (the bb plugin rpc call verb), so the answer travels bb's UI -> this
// handler -> the host artifact -> pc-agentd's respond, never through the model.
const APPROVAL_RENDERER = "plugin-approval";
const APPROVAL_TIMEOUT_MS = 600000;
const APPROVAL_ACTIONS = ["install", "update", "disable", "uninstall"];

/** The tenant copy (design W3, V10): one sentence naming the plugin, what it
 * would do, and — for a staged tree — how many files and which fingerprint the
 * owner is approving. */
function approvalHeadline(input: any = undefined) {
  const quoted = '"' + input.name + '"';
  const staged = input.hash === "" ? "" : " (" + String(input.files) + " files, fingerprint " + input.hash.slice(0, 12) + ")";
  if (input.action === "install") return "Your agent wants to install the plugin " + quoted + staged + ".";
  if (input.action === "update") return "Your agent wants to update the plugin " + quoted + staged + ".";
  if (input.action === "disable") return "Your agent wants to turn off the plugin " + quoted + ".";
  return "Your agent wants to remove the plugin " + quoted + ".";
}

function approvalPayload(input: any = undefined) {
  return {
    requestId: input.requestId,
    action: input.action,
    name: input.name,
    files: input.files,
    bytes: input.bytes,
    hash: input.hash,
    headline: approvalHeadline(input),
    body: "Plugins run inside this app and can read your files.",
    install: input.action === "disable" ? "Turn off" : input.action === "uninstall" ? "Remove" : "Install",
    decline: "Decline",
  };
}

// The card's own premise, read from bb's plugin table (#1888). A card asks a
// question; when the question stops being true while the card is up — the id
// was removed or turned off by another route, the tenant's own API included —
// the card resolves itself as "already done" instead of waiting out its bound,
// and the host answers the agent the verb's own status.
//
// The read is bb's own HTTP API on loopback (the surface the host artifact
// already drives as pc-bb). null means the read did not answer: a card is never
// withheld, and never withdrawn, on a read that failed.
const PREMISE_POLL_MS = 2000;
async function pluginRows(bb: any = undefined) {
  const base = bb !== null && typeof bb === "object" ? bb.loopbackBaseUrl : null;
  if (typeof base !== "string" || base === "") return null;
  let listed: any;
  try {
    const response = await fetch(base + "/api/v1/plugins", { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    listed = await response.json();
  } catch {
    return null;
  }
  if (listed === null || typeof listed !== "object" || !Array.isArray(listed.plugins)) return null;
  return listed.plugins
    .filter((row: any) => row !== null && typeof row === "object")
    .map((row: any) => ({ id: String(row.id ?? ""), enabled: row.enabled === true }));
}

/** The status the card's action would answer if it were already done, or null
 * when it still has work in it. The host artifact carries the same rule for its
 * own pre-flight read; the two cannot import each other (each is bb's own
 * bundle of one file), so the rule is written twice and stated once. */
function alreadySettled(input: any = undefined, rows: any = undefined) {
  if (!Array.isArray(rows)) return null;
  const row = rows.find((entry: any) => entry.id === input.name);
  if (input.action === "uninstall") return row === undefined ? "uninstalled" : null;
  if (input.action === "disable") return row === undefined || row.enabled === false ? "disabled" : null;
  return null;
}

// --- pi's three choices for the branch a fork leaves (#17) ----------------
//
// pi /tree offers three choices when you go back: no summary, the default
// branch summary, or a summary with your own focus. Here they ride bb's own
// Fork into new thread and Edit message, with no button of this plugin's. bb
// gives a provider no room to ask BEFORE the fork (its thread/fork request runs
// on a two-minute clock, deriveProviderOptions cannot ask, and Edit message
// refuses while a card is pending), so the host forks first and then asks in
// the thread, through this card: the host calls fork.choice as pc-bb over bb's
// loopback API, the way the approval card is reached. The answer comes from
// bb's UI only. A chosen summary is the host's second fork, from the same point
// with the summary (pc-agentd's fork op); No summary keeps the first fork.
const CHOICE_RENDERER = "branch-choice";
const CHOICE_MODES = ["none", "default", "custom"];
const MAX_CHOICE_INSTRUCTIONS = 4096;
// The card's clock is the host's (a held edit waits on it, a fork icon does
// not); this is only the bound it may ask for.
const MAX_CHOICE_TIMEOUT_MS = 30 * 60 * 1000;
const CHOICE_COPY: Record<string, any> = {
  title: "The branch this thread leaves",
  heading: "Keep a summary of the part left behind?",
  fork: "This thread starts from an earlier answer. What came after it in the original thread is not part of this one.",
  edit: "The thread went back to the message you edited. What came after it is left behind (kept, not deleted).",
  none: "No summary",
  noneHint: "Continue with nothing from the part left behind.",
  default: "Summarize",
  defaultHint: "Your agent gets a short summary of the part left behind.",
  custom: "Summarize with custom focus",
  customHint: "The same summary, focused on what you write below.",
  focus: "What should the summary focus on?",
  go: "Continue",
};

function declaration() {
  return {
    id: "pi-durable",
    displayName: "Pi (durable)",
    icon: "./icons/pi-durable.svg",
    strings: {
      signInHint: "Enter the model key in this plugin's settings.",
      expiredHint: "Your piercloud refused the key. Set a new one in this plugin's settings.",
      // bb requires this string; its picker shows it only on "CLI not found",
      // which this provider never answers (the agent runs on the piercloud).
      // It names the product page, the same page for every piercloud.
      installUrl: "https://www.piercloud.net/",
      iconTint: { light: "#2F7D6E", dark: "#2F7D6E" },
    },
    maintenance: { health: true, usage: false, installation: false },
    env: { passthrough: [] },
    capabilities: {
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      // "checkpoint" turns on bb's own Edit message, which is how a thread goes
      // back to an earlier message: bb forks the session at the preceding
      // turn's providerCheckpointId (the bridge's thread/fork, pc-agentd's fork
      // op) and truncates its timeline there; it also turns on bb's Fork into
      // new thread. pi's summary choice for the branch left is asked in the
      // thread after the fork (fork.choice below).
      fork: "checkpoint",
      supportsManualCompaction: false,
      supportsThreadArchive: false,
      supportsThreadRename: true,
      permissionModes: ["full"],
      // bb validates a thread's requested reasoning level against this set
      // (server/dist/start-server.js:73878) and refuses a level the provider
      // does not declare, so bb's own DEFAULT_REASONING_LEVEL ("medium",
      // :73495) must be in it: a fresh project has no remembered default and
      // its first create would be a 400 without medium (D6, A14). The six are
      // bb's standard chat levels (packages/domain/src/provider-types.ts);
      // per-model lists in model/list narrow the picker to what a chosen model
      // supports (lane bb-model-choice). The level travels to pc-agentd as the
      // chat's thinking_level, which clamps it to the model.
      reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],
    },
    // The composer's picker: each level under the label a tenant sees.
    reasoningLevels: [
      { id: "none", label: "No extra thinking" },
      { id: "low", label: "Brief thinking" },
      { id: "medium", label: "Balanced thinking" },
      { id: "high", label: "Deep thinking" },
      { id: "xhigh", label: "Extra-deep thinking" },
      { id: "max", label: "Maximum thinking" },
    ],
    // The model catalog is the slice's, not a workspace's: the provider rows
    // and their keys are global to the piercloud, so every workspace reads the
    // same menu (bb's models.scope, "host" | "workspace", defaults workspace).
    // No static fallback models: the host's model/list answers the catalog.
    models: { fallback: [], scope: "host" },
    // ONE ITEM KIND, DECLARED. bb draws a provider's own item only for a kind the
    // provider declared here ("<pluginId>/<name>"), and the app artifact's
    // experimental_timelineRenderer names the same string to draw its body. This is
    // the rewind card (src/rewind.ts): the host artifact emits it where the model
    // called navigate_tree's rewind, and no state is kept (the entry the rewind
    // committed is the daemon's; this row is the chat's reading of it).
    // The KEY is the kind's own name — bb refuses anything but /^[a-z0-9-]+$/ there and
    // namespaces it with this plugin's id itself, so the item kind the host artifact
    // emits and the app's renderer matches is "<pluginId>/rewind" (REWIND_KIND).
    // The questions to piercloud are a state alone: they are drawn above the composer, never as a row.
    //
    // AND SO IS WHAT CAME OF A PI PACKAGE'S PRESS (2026-12-24). bb replaces the composer only WHILE a card is pending, so
    // the card is gone the instant the person presses; the line that says "installing", then what came of it, is thread
    // state under this kind. A kind a plugin does not DECLARE here is refused at ingest — measured in the sandbox on
    // 2026-12-24: "plugin \"provider-pi-durable\" declares no extension kind \"pi-package\"", and the line drew nowhere.
    extensionKinds: {
      [REWIND_NAME]: { item: rewindItemSchema, state: rewindStateSchema },
      [QUESTION_NAME]: { state: questionStateSchema },
      [PACKAGE_NAME]: { state: packageLinesSchema },
    },
    composerActions: [],
  };
}

// --- the relay's admin socket ---------------------------------------------

// A SETTINGS PAGE MAY NOT WAIT THIRTY SECONDS ON A READ THAT DRAWS ONE LINE
// (user-walk run 115, 2026-12-21, NEW-115-A and NEW-115-B, tenant tutto).
//
// tutto's /settings/agent sat 9.27 s on "Checking which AI this piercloud offers…" with
// the section's aria-busy still 1, and /settings/updates jammed the tab for 53.49 s in the
// same run, while the same two pages on test took 1.85 s and 1.44 s. tutto is the one
// slice of the three with NO model key. The two verbs that page draws its Model-key
// section from -- model.status and provider.list -- are reads, they answer one line of
// copy, and their whole budget was this module's own 30 s socket default: the longest
// bound in the plugin, written for a key write. So a relay that took a moment to answer
// (no key to name, a relay restarting under the converge) held a person's settings page
// for as long as node's socket would wait, and everything that page queues behind it.
//
// THE BOUND IS A READ'S, AND IT IS SHORT: five seconds is more than a local unix socket
// that is up needs (measured: 80-150 ms on every slice this plugin runs on) and less than
// a person's patience for a sentence. A read that misses it answers the same one error a
// refusal does, in the same words, and the page draws that sentence instead of a spinner.
// Writes keep the long default: a key write or a device sign-in is a keystroke the tenant
// is watching, not a line of copy.
const ADMIN_READ_TIMEOUT_MS = 5000;

// adminRequest sends one admin request over the unix socket and returns the
// decoded JSON answer. A non-2xx answer becomes an Error naming the relay's
// status and nothing else: the refusal body is a peer's free text, and "the key
// is never echoed, never in an error" has to be this code's guarantee rather
// than the relay's good behaviour. options.timeoutMs bounds the one call (a
// READ's bound is ADMIN_READ_TIMEOUT_MS); the default is the write's 30 s.
function adminRequest(method: any = undefined, path: any = undefined, body: any = undefined, options: any = undefined) {
  // A piercloud without the model relay has nothing on this socket: the refusal is
  // the sentence a person reads, not a transport error about a unit that is gone.
  if (relayOff()) return Promise.reject(new Error(KEYS_IN_SECRETS));
  const bound = Number.isInteger(options?.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 30000;
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(body, "utf8");
    const req = request({
      socketPath: ADMIN_SOCKET,
      path,
      method,
      headers: payload
        ? { "Content-Type": "application/json", "Content-Length": String(payload.length) }
        : {},
      timeout: bound,
    }, (res) => {
      const chunks: any = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_ANSWER) { req.destroy(new Error("the relay's answer is over the cap")); return; }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let parsed = null;
        try { parsed = raw === "" ? null : JSON.parse(raw); } catch { parsed = null; }
        if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
          // No message from the body is forwarded: a relay (or anything
          // answering in its place) could echo the key it was sent, and bb
          // renders this text in the settings form.
          reject(new Error("the relay refused the request with status " + String(res.statusCode)));
          return;
        }
        resolve(parsed ?? {});
      });
    });
    req.on("timeout", () => req.destroy(new Error("the relay's admin socket timed out")));
    req.on("error", (error) => {
      reject(new Error("cannot reach the relay's admin socket " + ADMIN_SOCKET + ": " + error.message));
    });
    if (payload) req.write(payload);
    req.end();
  });
}


// --- the rate-limit card's snapshot (V14, an earlier fix) ------------------
//
// pc-seen.service (role slice_seen) writes ONE snapshot with the platform's
// answer about this slice's own sites; this handler is the card's only reader.
// Read-only by construction: nothing here writes, repairs or acknowledges, and
// the visitor IPs the answer holds are passed through to the card (the tenant's
// own data) and to no log line, error text or cache of their own.
//
// The file is root-written 0644, so a read is unprivileged; the open refuses a
// symlink (the path is root's, and a card must not be able to be pointed at
// another file). A malformed snapshot is reported as unavailable, never as an
// empty list: the card must not claim "nothing was blocked" over data this
// reader could not read.
const SEEN_SNAPSHOT = process.env.PC_SEEN_SNAPSHOT || "/var/lib/pc-tenant/seen.json";
const SEEN_MAX = 4 * 1024 * 1024;
const SEEN_STALE_MS = 15 * 60 * 1000;
const SEEN_ROWS_CAP = 5000;
const SEEN_STATES = ["rows", "empty", "unavailable"];
// The owner-approved monitoring line (approved 2026-11-05). It is a copy pin,
// not a passthrough: the card prints its own approved constant, and a snapshot
// carrying any other sentence is not this platform's answer, so the read
// refuses it rather than handing a renderer bytes nobody approved.
const SEEN_DISCLOSURE = "Requests to /waitlist and /e on every piercloud.site address, your sites included, share one rate limit at Cloudflare. When it blocks a request, we see when it happened, which address it was for, and the visitor's connection details, such as their IP address. You see the same records for your own sites in your piercloud.";
// STAMP_RE is the platform's own timestamp grammar, and seenRow refuses
// anything outside
// it. The card groups rows by the first ten characters of "at", so a row whose
// stamp is not a stamp used to vanish from a card that then showed a shorter
// list with no line — the writer refuses such a row, so the reader must too.
const STAMP_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$/;

function stringField(value: any = undefined) {
  return typeof value === "string" ? value : "";
}

function seenRow(row: any = undefined) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
  const out = {
    at: stringField(row.at),
    address: stringField(row.address),
    path: stringField(row.path),
    action: stringField(row.action),
    ip: stringField(row.ip),
  };
  if (!STAMP_RE.test(out.at) || out.address === "" || !out.path.startsWith("/") || out.action !== "block") return null;
  return out;
}

// seenView normalizes the snapshot. Every field the card renders is an
// allowlist, and a value the writer would have refused makes the whole answer
// unavailable rather than a quietly smaller list.
function seenView(snapshot: any = undefined, now: any = undefined) {
  const unavailable = (reason: any) => ({
    state: "unavailable", reason, sampled: false, as_of: "", window_days: 0,
    disclosure: "", truncated: false, fetched_at: "", stale: false, rows: [],
  });
  if (snapshot === null) return { ...unavailable("never_fetched"), state: "never_fetched" };
  if (snapshot === undefined || typeof snapshot !== "object" || Array.isArray(snapshot)) return unavailable("unreadable_snapshot");
  const doc = snapshot;
  if (typeof doc.v !== "number" || doc.v !== 1) return unavailable("unreadable_snapshot");
  if (!SEEN_STATES.includes(doc.state)) return unavailable("unreadable_snapshot");
  const rows = [];
  if (Array.isArray(doc.rows)) {
    if (doc.rows.length > SEEN_ROWS_CAP) return unavailable("unreadable_snapshot");
    for (const raw of doc.rows) {
      const row = seenRow(raw);
      if (row === null) return unavailable("unreadable_snapshot");
      rows.push(row);
    }
  }
  // A rows answer with no rows is not a state the writer can produce: it would
  // render a blank body under no line at all. The writer refuses it, so the
  // reader refuses it and the card says the records are unavailable.
  if (doc.state === "rows" && rows.length === 0) return unavailable("unreadable_snapshot");
  if (doc.state !== "rows" && rows.length > 0) return unavailable("unreadable_snapshot");
  const view = {
    state: doc.state,
    reason: stringField(doc.reason),
    sampled: doc.sampled === true,
    as_of: stringField(doc.as_of),
    window_days: Number.isInteger(doc.window_days) ? doc.window_days : 0,
    disclosure: stringField(doc.disclosure),
    truncated: doc.truncated === true,
    fetched_at: stringField(doc.fetched_at),
    stale: false,
    rows,
  };
  if (doc.state !== "unavailable" && (view.as_of === "" || view.window_days <= 0)) {
    return unavailable("unreadable_snapshot");
  }
  // The disclosure is pinned: an answer that carries bytes other than the
  // approved line is refused in every state, and a rows/empty answer must carry
  // it (the platform serves it in each of its answers).
  if (view.disclosure !== "" && view.disclosure !== SEEN_DISCLOSURE) return unavailable("unreadable_snapshot");
  if (doc.state !== "unavailable" && view.disclosure !== SEEN_DISCLOSURE) return unavailable("unreadable_snapshot");
  const fetched = Date.parse(view.fetched_at);
  view.stale = stringField(doc.last_error) !== "" || !Number.isFinite(fetched) || now - fetched > SEEN_STALE_MS;
  return view;
}

// seenSnapshot reads the card's file. O_NONBLOCK is the renderer's guard: an
// open of a FIFO for reading blocks until a writer opens it, and a FIFO at this
// path would park one libuv threadpool thread per render — four of them and the
// home's filesystem work stops. With O_NONBLOCK the open returns at once, the
// stat below refuses the file as non-regular, and the card says unavailable.
async function seenSnapshot() {
  let fh;
  try {
    fh = await open(SEEN_SNAPSHOT, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error: any) {
    if (error && error.code === "ENOENT") return null;
    return undefined;
  }
  try {
    const info = await fh.stat();
    if (!info.isFile() || info.size > SEEN_MAX) return undefined;
    const raw = await fh.readFile("utf8");
    return JSON.parse(raw);
  } catch {
    return undefined;
  } finally {
    await fh.close();
  }
}

function statusView(answer: any = undefined) {
  // Only the fields the form renders. A relay that ever grew a key field would
  // still not leak it here: this is an allowlist, not a spread.
  return {
    provider: typeof answer.provider === "string" ? answer.provider : "",
    upstream: typeof answer.upstream === "string" ? answer.upstream : "",
    key_set: answer.key_set === true,
    store_ok: answer.store_ok === true,
    kv_version: Number.isInteger(answer.kv_version) ? answer.kv_version : 0,
    requests: answer.requests && typeof answer.requests === "object" ? answer.requests : {},
    last_upstream_status: Number.isInteger(answer.last_upstream_status) ? answer.last_upstream_status : 0,
    // How the active record authenticates: "key" (a pasted key) or
    // "subscription" (a sign-in the relay renews). account is the sign-in's
    // own label (an email or a login), never a token.
    auth: answer.auth === "subscription" || answer.auth === "key" ? answer.auth : "",
    account: boundedLabel(answer.account),
    ...(answer.waiting === true ? { waiting: true } : {}),
    providers: Array.isArray(answer.providers)
      ? answer.providers
        .filter((row: any) => row !== null && typeof row === "object" && !Array.isArray(row))
        .map((row: any) => ({
          id: typeof row.id === "string" ? row.id : "",
          label: typeof row.label === "string" ? row.label : "",
          custom: row.custom === true,
          auth: row.auth === "subscription" ? "subscription" : "",
          login: row.login === true,
        }))
      : [],
  };
}

// boundedLabel is a short display string or "": an account label, a
// sign-in's fixed sentence. Control and bidi characters are refused, so a
// label cannot rearrange the line it is printed in.
function boundedLabel(value: any = undefined, cap = 200) {
  if (typeof value !== "string" || value.length > cap) return "";
  if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) return "";
  return value;
}

// --- sign-in with a subscription (cad0p/pc-tenant#1778) ---------------------
//
// The relay runs every sign-in: it holds the PKCE verifier, the device code
// and every token, and answers only LoginView. This side forwards the one
// paste code a person types (a one-time code bound to a verifier it never
// sees) and narrows the answer to the fields below. The link a card opens is
// checked against the provider's own sign-in hosts here as well, so a relay
// answer can never turn the button into a link elsewhere.
const LOGIN_ID = /^[0-9a-f]{32}$/;
const LOGIN_PROVIDERS: Record<string, { flow: string; hosts: string[] }> = {
  "anthropic": { flow: "paste", hosts: ["claude.ai"] },
  "openai-codex": { flow: "device", hosts: ["auth.openai.com"] },
  "github-copilot": { flow: "device", hosts: ["github.com"] },
};
const LOGIN_STATES = ["pending", "done", "failed"];
const USER_CODE = /^[A-Za-z0-9-]{4,24}$/;
const MAX_LOGIN_CODE = 2048;

function loginURL(provider: string, value: any = undefined) {
  if (typeof value !== "string" || value.length > 4096) return "";
  const spec = LOGIN_PROVIDERS[provider];
  if (spec === undefined) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return "";
    return spec.hosts.includes(url.hostname) ? url.href : "";
  } catch {
    return "";
  }
}

function loginView(answer: any = undefined) {
  const provider = typeof answer?.provider === "string" && LOGIN_PROVIDERS[answer.provider] !== undefined ? answer.provider : "";
  const status = LOGIN_STATES.includes(answer?.status) ? answer.status : "failed";
  return {
    id: typeof answer?.id === "string" && LOGIN_ID.test(answer.id) ? answer.id : "",
    provider,
    flow: provider === "" ? "" : LOGIN_PROVIDERS[provider].flow,
    url: loginURL(provider, answer?.url),
    user_code: typeof answer?.user_code === "string" && USER_CODE.test(answer.user_code) ? answer.user_code : "",
    status,
    account: boundedLabel(answer?.account),
    message: boundedLabel(answer?.message, 400),
    expires_at: Number.isInteger(answer?.expires_at) ? answer.expires_at : 0,
  };
}

// upstreamHost renders where a key would be sent — the description line's
// "sent to <host>" — and a row whose upstream does not parse is dropped rather
// than rendered with a blank destination.
function upstreamHost(upstream: any = undefined) {
  if (typeof upstream !== "string") return "";
  try {
    return new URL(upstream).host;
  } catch {
    return "";
  }
}

/** The tenant's own row in the relay's own field names, for the editor: the form
 * writes it back whole, so an edit of the label keeps the extra headers and the
 * compatibility flags nobody touched. An absent field stays absent (the relay
 * fills its own defaults), and auth is not carried: a custom row never has one
 * (the relay refuses it) and the form has no control for it. */
function editorRow(row: any = undefined) {
  const out: any = {};
  for (const field of ["id", "label", "upstream", "auth_header", "auth_prefix", "api", "default_model", "default_model_name", "thinking_level", "role"]) {
    if (typeof row?.[field] === "string") out[field] = row[field];
  }
  if (row?.models !== undefined) out.models = row.models;
  if (row?.headers !== undefined) out.headers = row.headers;
  if (row?.compat !== undefined) out.compat = row.compat;
  for (const field of ["context_window", "max_tokens"]) {
    if (Number.isInteger(row?.[field])) out[field] = row[field];
  }
  if (row?.local === true) out.local = true;
  return out;
}

// providersView is the form's provider table: the fields the select and its
// description line render, allowlisted — a row's auth_header and auth_prefix
// shape the key transport and are never the tenant's to see HERE, on a select
// description line. Two additions since the Models form learned to edit rows
// (lane classifier-models, #2815 item 7): account_required, because keying such
// a row takes the provider's account id as well, and — on the tenant's OWN rows
// only, never a shipped preset — the row whole, in the relay's own field names,
// so the editor edits what is servable and an edit that touches one field cannot
// silently drop the others.
function providersView(answer: any = undefined) {
  const rows = (list: any, custom: any) => (Array.isArray(list) ? list : [])
    .filter((row) => row !== null && typeof row === "object" && !Array.isArray(row))
    .map((row) => ({
      id: typeof row.id === "string" ? row.id : "",
      label: typeof row.label === "string" ? row.label : "",
      custom,
      default_model: typeof row.default_model === "string" ? row.default_model : "",
      // The catalog's display name ("Claude Opus 5.5"); "" from a relay that
      // predates it, and the app then shows the id.
      default_model_name: boundedLabel(row.default_model_name, 64),
      thinking_level: typeof row.thinking_level === "string" ? row.thinking_level : "",
      auth: row.auth === "subscription" ? "subscription" : "",
      host: upstreamHost(row.upstream),
      // The relay's own fact (rowJSON marks every row whose upstream carries the
      // account placeholder), never a rule this side re-derives.
      account_required: row.account_required === true,
      // The release's own fact too (pc-tenant #3087): the row is served through a
      // helper this release installs on this machine, which checks the enclave
      // before the request leaves. That is the whole confidentiality claim a
      // tenant can be shown here, so the form carries it and the page draws its
      // confidential block from it — never by matching on a label.
      managed_proxy: typeof row.managed_proxy === "string" && HELPER_PATTERN.test(row.managed_proxy) ? row.managed_proxy : "",
      // Where a PERSON gets a key for this row (pc-tenant #3431): the provider's own
      // page, one https URL with no query, bounded. The relay validates it and
      // serves it on the row (config.go: validateKeyURL); this narrowing is the
      // second half of that one rule, because this value becomes an href on a page
      // and a URL is the one row field a browser acts on. A row that names no page
      // answers "" here and the page draws no link for it.
      key_url: keyPage(row.key_url),
      role: row.role === "classifier" ? "classifier" : "",
      // The row's provider keeps a prompt prefix for reuse (the relay's
      // prompt_caching fact, true only where the release table marks it): the
      // Models form draws the keep-warm switch only for these rows. A relay
      // that predates the fact carries none, so no switch is drawn.
      prompt_caching: row.prompt_caching === true,
      // The person's keep-warm switch for this row, on by default: the relay
      // stores an explicit bool per provider, and an absent field from an older
      // relay means on.
      keep_warm: row.keep_warm !== false,
      ...(custom ? { row: editorRow(row) } : {}),
    }))
    .filter((row) => PROVIDER_PATTERN.test(row.id) && row.host !== "");
  return {
    providers: rows(answer.presets, false).concat(rows(answer.custom, true)),
    rows_version: Number.isInteger(answer.rows_version) ? answer.rows_version : 0,
    // The rows this relay can sign in to (an older relay answers none).
    logins: Array.isArray(answer.logins)
      ? answer.logins.filter((id: any) => typeof id === "string" && LOGIN_PROVIDERS[id] !== undefined)
      : [],
  };
}

// --- the Certificates card (websites plan piece P2) ------------------------
//
// The card reads the witness's own two documents and nothing else: the status
// (public DNS facts and hashes) and the subscribe document (the one link that
// adds the tenant's phone to the tenant's own ntfy topic). Both are written by
// the slice's pc-witness units. Nothing in this artifact changes either: a
// finding is shown with the sentence that describes it, and the tenant acts in
// the agent (V15, a panel shows state and hands off).
//
// The view is narrowed field by field, with bounds: a status document is a
// file this slice wrote, but a card that renders whatever a file says is a
// channel from that file into the UI, and the bounds are what keeps a corrupt
// or hostile document from becoming a page of arbitrary content.
const WITNESS_STATUS = process.env.PC_WITNESS_STATUS || "/var/lib/pc-tenant/witness.json";
const WITNESS_SUBSCRIBE = process.env.PC_WITNESS_SUBSCRIBE || "/var/lib/pc-tenant/ntfy-subscribe.json";
const WITNESS_MAX = 64 * 1024;
const WITNESS_TEXT = 400;
const WITNESS_FINDINGS = 20;
const WITNESS_RECORDS = 16;
const WITNESS_OWN_NAMES = 100;
// The three .net nodes (the wildcard, the base and the slice-served unlock
// page's own node) plus every .site name the declared set can carry (the
// publication refuses more than eight) — an unread or drifting .site node the
// runner kept on the card must not be dropped by the cap.
const WITNESS_CAA = 11;
const FINDING_CLASSES = ["foreign-cert", "caa-drift", "ct-blind", "ledger-gap", "registry-unread"];
const SOURCE_STATES = ["ok", "delayed", "blind"];
// The node the set was read at, so the card can say what is true of THAT node:
// a wildcard, the bare name, the slice-served unlock page and an edge name are
// four different facts, and one sentence for all of them was wrong for three
// (the page Pier read on 2026-12-17). An unknown word reads as no kind, and the
// card then draws no claim about the node at all.
const CAA_KINDS = ["wildcard", "base", "unlock", "edge"];
// "unpinned" is the edge name's own verdict: it carries no CAA by decision, so
// "ok" would claim a pin that is not there.
const CAA_VERDICTS = ["ok", "drift", "unread", "unpinned"];
// The sane range the witness's own freshness bound is read inside: the card
// never invents a bound of its own — a document that carries none, a string
// or a number outside this range reads as not fresh.
const WITNESS_FRESH_MAX_SECONDS = 86400;

// witnessFresh judges the document on the slice's clock — the same host and
// clock that stamped generated_at — against the bound the witness itself
// wrote. Anything absent, malformed or ahead of now fails closed: a card
// that cannot prove freshness prints the out-of-window line, never the
// strong headline.
function witnessFresh(status: any = undefined, now: any = undefined) {
  const bound = status.freshness_seconds;
  if (!Number.isInteger(bound) || bound < 1 || bound > WITNESS_FRESH_MAX_SECONDS) return false;
  const stamp = Date.parse(typeof status.generated_at === "string" ? status.generated_at : "");
  if (!Number.isFinite(stamp) || stamp > now) return false;
  return now - stamp < bound * 1000;
}

function boundedText(value: any = undefined) {
  return typeof value === "string" && value !== "" ? value.slice(0, WITNESS_TEXT) : "";
}

function readWitnessFile(path: any = undefined) {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > WITNESS_MAX) {
      return { doc: null, problem: "a witness document is not the shape this card reads" };
    }
    return { doc: JSON.parse(readFileSync(path, "utf8")), problem: "" };
  } catch (error: any) {
    if (error !== null && typeof error === "object" && error.code === "ENOENT") return { doc: null, problem: "" };
    return { doc: null, problem: "a witness document could not be read" };
  }
}

function boundedArray(value: any = undefined, cap: any = undefined) {
  return Array.isArray(value) ? value.slice(0, cap) : [];
}

// ownCertificates is the names this piercloud serves with a certificate it made itself, because
// the public one did not come (the witness's "private-leaf"). That is the design, not trouble, so
// they are no finding: read as one they fell to "ledger-gap", which said the opposite.
function ownCertificates(value: any = undefined) {
  const names = (Array.isArray(value) ? value : [])
    .filter((finding) => finding !== null && typeof finding === "object" && finding.class === "private-leaf")
    .flatMap((finding) => boundedArray(finding.names, 8))
    .map(boundedText).filter((name) => name !== "");
  return [...new Set(names)].slice(0, WITNESS_OWN_NAMES);
}

function witnessView() {
  const problems = [];
  const opened = readWitnessFile(WITNESS_STATUS);
  if (opened.problem !== "") problems.push(opened.problem);
  const subscribe = readWitnessFile(WITNESS_SUBSCRIBE).doc;
  const status = opened.doc;
  if (status === null || typeof status !== "object" || status.v !== 1) {
    if (status !== null) problems.push("the witness status is not the document this card reads");
    return { status: null, subscribe: subscribeView(subscribe), problems };
  }
  const ledger = status.ledger !== null && typeof status.ledger === "object" ? status.ledger : {};
  const ntfy = status.ntfy !== null && typeof status.ntfy === "object" ? status.ntfy : {};
  return {
    status: {
      generated_at: boundedText(status.generated_at),
      fresh: witnessFresh(status, Date.now()),
      names: boundedArray(status.names, 8).map(boundedText).filter((name) => name !== ""),
      account_uri: boundedText(status.account_uri),
      ledger: {
        entries: Number.isInteger(ledger.entries) && ledger.entries >= 0 ? ledger.entries : 0,
        last_at: boundedText(ledger.last_at),
        readable: ledger.readable === true,
        detail: boundedText(ledger.detail),
      },
      sources: boundedArray(status.sources, 4)
        .map((row) => ({
          id: boundedText(row !== null && typeof row === "object" ? row.id : ""),
          state: row !== null && typeof row === "object" && SOURCE_STATES.includes(row.state) ? row.state : "blind",
          last_ok: boundedText(row !== null && typeof row === "object" ? row.last_ok : ""),
          detail: boundedText(row !== null && typeof row === "object" ? row.detail : ""),
          // When a rate-limited source may be read again: the class and the
          // reason are in detail, and this is the one fact that says whether
          // waiting is all a person has to do.
          retry_after: boundedText(row !== null && typeof row === "object" ? row.retry_after : ""),
        }))
        .filter((row) => row.id !== ""),
      caa: boundedArray(status.caa, WITNESS_CAA).map((node) => ({
        name: boundedText(node !== null && typeof node === "object" ? node.name : ""),
        kind: node !== null && typeof node === "object" && CAA_KINDS.includes(node.kind) ? node.kind : "",
        verdict: node !== null && typeof node === "object" && CAA_VERDICTS.includes(node.verdict) ? node.verdict : "unread",
        detail: boundedText(node !== null && typeof node === "object" ? node.detail : ""),
        records: boundedArray(node !== null && typeof node === "object" ? node.records : null, WITNESS_RECORDS).map((record) => ({
          flag: record !== null && typeof record === "object" && Number.isInteger(record.Flag) ? record.Flag : 0,
          tag: boundedText(record !== null && typeof record === "object" ? record.Tag : ""),
          value: boundedText(record !== null && typeof record === "object" ? record.Value : ""),
        })),
      })),
      own_certificates: ownCertificates(status.findings),
      findings: boundedArray(Array.isArray(status.findings)
        ? status.findings.filter((finding: any) => finding === null || typeof finding !== "object" || finding.class !== "private-leaf")
        : null, WITNESS_FINDINGS).map((finding) => ({
        class: finding !== null && typeof finding === "object" && FINDING_CLASSES.includes(finding.class) ? finding.class : "ledger-gap",
        key: boundedText(finding !== null && typeof finding === "object" ? finding.key : ""),
        first_seen: boundedText(finding !== null && typeof finding === "object" ? finding.first_seen : ""),
        last_seen: boundedText(finding !== null && typeof finding === "object" ? finding.last_seen : ""),
        detail: boundedText(finding !== null && typeof finding === "object" ? finding.detail : ""),
        names: boundedArray(finding !== null && typeof finding === "object" ? finding.names : null, 8)
          .map(boundedText).filter((name) => name !== ""),
      })),
      ntfy: { topic_set: ntfy.topic_set === true, detail: boundedText(ntfy.detail) },
      // The graded set the card sees is capped at WITNESS_CAA nodes: a status
      // carrying more was read only in part, so "every node ok" can never be
      // claimed of it.
      caa_complete: Array.isArray(status.caa) && status.caa.length <= WITNESS_CAA,
    },
    subscribe: subscribeView(subscribe),
    problems,
  };
}

// subscribeView accepts the witness's subscribe document and returns only the
// link: the topic is the link, and the card needs nothing else.
function subscribeView(doc: any = undefined) {
  if (doc === null || typeof doc !== "object" || typeof doc.url !== "string") return null;
  if (!/^https:\/\/[^\s]+$/.test(doc.url) || doc.url.length > WITNESS_TEXT) return null;
  return { url: doc.url };
}

// --- the updates card (T-C, an earlier fix; the door for #1041) ------------
//
// Two duties, both bounded:
//   1. the read: /var/lib/pc-update/update-status.json, the document
//      pc-release-update.service writes from the SIGNED manifest (T-B). This
//      artifact reads it O_NOFOLLOW with a size cap like the certificates
//      card's, and returns an allowlist of it. A document this reader cannot
//      vouch for is never "up to date": it is unreadable, and the card says so.
//   2. the tap: ONE request file with O_CREAT|O_EXCL|O_NOFOLLOW into
//      /run/pc-slice/update-requests, the spool T-B owns (1730 root:pc-bb),
//      carrying {"v":1,"action":"apply","version":"X.Y.Z"}. Nothing else: no
//      command, no path, no secret, and no version the status document did not
//      offer at tap time (re-read here, not trusted from the browser). The window
//      and the restart are the piercloud's update page's.
//
// The status document is the T-B contract (docs/image.md, "The status
// document"): {v, state, running:{version}, staged:{version, severity,
// security, summary, arrived_at, cap_seconds, deadline_reached}, restart_owed,
// window, window_set, switched_off, last_result, refusals, generated_at}. A
// staged object carrying "kind", and a top-level "boot" offer, are read too:
// the boot-chain switch of the host plane stages its offer in the same
// document, so
// the same card covers a boot-image update without a second door.
const UPDATE_STATUS = process.env.PC_UPDATE_STATUS_FILE || "/var/lib/pc-update/update-status.json";
// THE ENDING THIS CARD CANNOT DERIVE, WRITTEN WHERE IT CAN READ (user walk run 91, NEW-91-A,
// tenant tutto, 2026-12-21 08:00-08:02Z). tutto's own update page said "The update to version
// 0.3.188 did not start: the run that installs updates ended without applying it." while its
// Updates card said only "Your piercloud runs version 0.3.187." and home drew the console's
// "updating to 0.3.188 from 0.3.187" nineteen minutes after the run died.
//
// The document's own run_end (pc-release-update's record) is the first source and the writer of
// the run is the one that knows it. A slice whose updater predates that record -- tutto ran
// 0.3.187, cut before the writer landed -- leaves the ending to pc-install's systemd read, which
// is a root read this card cannot make. pc-install therefore persists what the door draws, in
// the same shape it serves, beside the document this card already opens; when the document has
// no ending of its own, that file is the ending.
const UPDATE_RUN_END = process.env.PC_UPDATE_RUN_END_FILE || "/var/lib/pc-update/run-end.json";
const UPDATE_RUN_END_MAX = 4096;
// THE DECIDER'S ONE STORY (main's ruling 2026-12-21; door-stale-approval owns the
// decider in pc-install's serveUpdateProgress, /pc-update/progress). pc-install
// persists the exact story object served there to this file, 0644, atomically,
// and this card renders it verbatim instead of composing update-state sentences
// of its own. The shape is the agreed contract: {state, version, headline,
// sentences, action, facts}; facts are diagnostic only and never rendered.
// UPDATE_MOVE is THE SLICE'S ONE POSITION AND ITS END, persisted by the same decider that
// writes the story beside it (pc-install's update_move.go / updateMovePersist): a count
// while a full pass's total can be stood behind, the part in plain words where it cannot,
// and the finished release with its age for ninety minutes after the update ended
// (NEW-238-A, NEW-240-A). This plugin READS it and republishes it; it never computes a
// position of its own -- a second arithmetic here is exactly the disagreement the file
// exists to end.
const UPDATE_MOVE = process.env.PC_UPDATE_MOVE_FILE || "/var/lib/pc-update/move.json";
const UPDATE_MOVE_MAX = 512;
const UPDATE_MOVE_SAID_MAX = 60;
const UPDATE_MOVE_AGE_MAX = 40;
const UPDATE_STORY = process.env.PC_UPDATE_STORY_FILE || "/var/lib/pc-update/story.json";
const UPDATE_STORY_MAX = 16384;
const UPDATE_STORY_ACTIONS = ["chain", "install", "restart", "approve"];
const UPDATE_STORY_SENTENCES_MAX = 16;
const UPDATE_STORY_HEADLINE_MAX = 400;
const UPDATE_STORY_SENTENCE_MAX = 1000;
const UPDATE_STORY_LABEL_MAX = 80;
const UPDATE_STORY_STATE_RE = /^[a-z0-9_-]{1,64}$/;
const UPDATE_SPOOL = process.env.PC_UPDATE_SPOOL || "/run/pc-slice/update-requests";
const UPDATE_STATUS_MAX = 64 * 1024;
const UPDATE_TEXT = 200;
const UPDATE_OFFERS = 2;
const UPDATE_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
// "failed" is the root tool's own word for an attempt that ran and did not
// switch the slice (scripts/pc-release-update derives it from last_result while
// the release stays staged). Without it here the whole document read
// "unreadable", so tutto's Updates card hid a failed update behind "We cannot
// show your piercloud's updates right now" (2026-12-17).
// THE UPDATER'S OWN VOCABULARY, and the one word this build was missing (pc-tenant
// progress-state contract, 2026-12-20; user-walk run 49 on pier): "fell_back" is written
// where a move was TRIED and did not take -- the chain armed, the restart came up on the
// old one -- and it is NOT written for a chain only waiting for the tenant's passkey. A
// word outside this list made the WHOLE document unreadable, so 0.2.34 failed closed
// ("We cannot show your piercloud's updates right now") on the one slice whose truth was
// in that document. The word is read as "nothing else is happening": the record below is
// what says what happened, and the state never draws a sentence of its own.
// ... AND "chain_unapproved" (pc-tenant #3914, ee8e94771; owner ruling 2026-12-21 02:13Z:
// "boot and release are one and they ship together never weird mixes of version"): the
// release is installed and its boot chain waits for the owner's passkey, because the arm
// found a UKI with no consent line. It is NOT up_to_date -- the half of the update that
// starts the machine is not in force -- and a word outside this list would print that
// document as one this build could not read, which claims nothing at all.
const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "fell_back", "chain_unapproved"];
const UPDATE_SEVERITIES = ["critical", "high", "medium", "low"];
// The key a staged release verified under, as the slice's one verifier recorded it
// (pc-tenant scripts/pc-release-update scan, staged.signer): "platform" is the
// platform's release pin, "own" the owner's own key a source build baked. Anything
// else is "" -- an older document that does not say -- and the card then falls back
// to the version's shape (app.ts ownBuild). A BYOH slice trusts both keys (owner
// ruling 2026-12-18), so the signer and not the number decides who takes the tap.
const UPDATE_SIGNERS = ["platform", "own"];
const UPDATE_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
// The one act this card asks the updater for. The window and the restart are chosen on the
// piercloud's own update page.
const UPDATE_ACTIONS = ["apply"];
// The acts the document's last_result may name: the updater still carries all of them out, whoever
// asked, and the card tells what came of the last one.
const UPDATE_RESULT_ACTIONS = ["apply", "restart", "set-window", "clear-window", "restart-now", "restart-later"];
// The bounds a window in the document is read by (updateWindow).
const WINDOW_MIN_MINUTES = 60;
const WINDOW_MAX_MINUTES = 720;
const WINDOW_MAX_SLOTS = 7;
const ZONE_RE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;
const CLOCK_RE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

function updateText(value: any = undefined) {
  return typeof value === "string" && value !== "" ? value.slice(0, UPDATE_TEXT) : "";
}

// THE RELEASE'S OWN BOOT CHAIN, as the updater recorded it: which release, one
// closed outcome word, and the updater's one sentence for the tenant. Until this
// field existed the card could not tell a restart that boots a new chain from one
// that boots the chain already running, so it offered "Restart your piercloud to
// finish it" over a chain that had faulted (the standing BYOH canary,
// 0.3.166002, 2026-12-19 18:27Z: PCREL-BOOT-INSTALL outcome=fault
// reason=efivar-default, and /pc-update/ saying the truth beside it).
//
// The outcome set is the updater's BOOT_CHAIN_DETAIL keys and nothing else: a word
// this build does not know is no record, and no record claims nothing. The
// sentence is drawn VERBATIM by both surfaces -- it is written where the fact is
// recorded (pc-release-update's boot_chain.detail) and it is the tenant's words
// already, so a second author here would be a second thing two pages could say.
const UPDATE_CHAIN_OUTCOMES = ["armed", "awaiting-consent", "refused", "fault"];
// WHAT THE BOOT ITSELF DID ABOUT AN ARM, in the updater's three words (lane
// card-chain-live, 2026-12-19; the standing BYOH canary slice-45925eed85f5,
// release 0.3.167002, 18:46Z). The record above is the ARM's: it says a chain is
// ready and is "tried the next time your piercloud restarts". The canary armed
// 0.3.167002's chain, the machine restarted, and it came up on the OLD chain
// (PCBOOT-CHAIN 0.3.161) -- and the card drew an update "installed" with a restart
// to finish it, because it reads this document and this document could only ever
// say what the ARM did. The boot's answer rides under the arm as boot_chain.live:
//   armed-this-boot  no boot has happened since the arm: the restart is still the
//                    act that tries the chain, so it is still owed;
//   running          the chain this boot starts is the one its release installed:
//                    nothing to ask;
//   did-not-start    a boot has happened and it is NOT the chain the arm put
//                    there: the update is in place, the chain is not, and no
//                    control on the card may offer a restart for it.
const UPDATE_CHAIN_LIVE = ["armed-this-boot", "running", "did-not-start"];

// A VERDICT IS CARRIED ONLY AS THE TWO WORDS IT IS, and live is null for anything
// else: a state outside the three is no verdict (an updater this build does not
// know, or a word it may not read), and a verdict that names no boot can never be
// drawn -- the page compares boot_id against this boot's own, so an empty one
// could only ever match another empty one.
function updateBootChainLive(raw: any = undefined) {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!UPDATE_CHAIN_LIVE.includes(raw.state)) return null;
  if (typeof raw.boot_id !== "string" || raw.boot_id === "") return null;
  return { state: raw.state, boot_id: raw.boot_id };
}

function updateBootChain(raw: any = undefined) {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return null;
  const outcome = UPDATE_CHAIN_OUTCOMES.includes(raw.outcome) ? raw.outcome : "";
  if (outcome === "") return null;
  const chain: any = { version: updateVersion(raw.version), outcome, detail: updateText(raw.detail),
    // The boot's answer to the arm, or null when there is none to read. Only an
    // ARM has a boot to answer for (pc-release-update writes this under "armed"
    // and nowhere else), and this reader does not invent one for the outcomes that
    // have no boot behind them.
    live: updateBootChainLive(raw.live) };
  // THE RELEASE WHOSE CHAIN THIS BOOT CAME UP ON (pc-tenant progress-state contract,
  // 2026-12-20; the door's own JSON names it boot.booted). It is the only name the
  // document has for what RUNS when "running" names none, so the fallback's sentence can
  // say which version the piercloud is on instead of "the version it had". OPTIONAL, and
  // omitted rather than emptied: a field every document from before this one does not
  // carry would otherwise appear in every chain this build draws, and a value that is not
  // a release is no release.
  const booted = updateVersion(raw.booted);
  if (booted !== "") chain.booted = booted;
  return chain;
}

// THIS BOOT'S OWN IDENTITY, and the other half of the one rule above: a live
// verdict is drawn ONLY when it names the boot it was computed on, and this is
// how a reader knows which boot that is. /proc's boot_id is a fresh UUID per boot
// -- the same one the updater records -- and a read that FAILS is "", never a
// guess: no verdict can carry an empty boot id, so a failed read matches nothing
// instead of matching whatever the document happens to say. (The env names the
// file for the harness, the way PC_UPDATE_STATUS_FILE names the document.)
const BOOT_ID_FILE = process.env.PC_BOOT_ID_FILE || "/proc/sys/kernel/random/boot_id";
const BOOT_ID_MAX = 64;

function readBootId() {
  try {
    return readFileSync(BOOT_ID_FILE, "utf8").trim().slice(0, BOOT_ID_MAX);
  } catch {
    return "";
  }
}

function updateVersion(value: any = undefined) {
  return typeof value === "string" && UPDATE_SEMVER.test(value) ? value : "";
}

function updateStamp(value: any = undefined) {
  const text = updateText(value);
  return Number.isFinite(Date.parse(text)) ? text : "";
}

// LAST_RUN_AHEAD_MS is the most a merely SLOW clock can be out and still be
// describing the same run. Anything further ahead is a wrong clock, not a slow
// one.
const LAST_RUN_AHEAD_MS = 24 * 3600 * 1000;

// updateRunStamp is updateStamp for an instant the SLICE's clock wrote (the
// apt run stamps): it is published only when this server's clock can reconcile
// it, so the wrapped 2217 stamp a guest kernel produced (pier, pc-tenant #3333)
// never reaches a surface as a time, whether or not the document's tool
// carried the untrusted mark. The RUN is still a fact the document names
// (last_success_untrusted below); the DRESSING OF IT AS A DATE is not.
// THE TREE'S ONE WINDOW (app.ts's WHEN_FIRST_MS/WHEN_LAST_MS, pc-tenant's clockCeiling and
// its 2026-01-01 build epoch): an instant before the epoch or at 2100 and later is not a
// reading any clock on this tree can vouch for. The comparison below against THIS PROCESS's
// clock cannot see the class that matters -- pier's "Last run 2/10/2122" was recorded by a boot
// whose clock had wrapped, and the writer and this reader were the same wrong clock seconds
// apart (pc-tenant #3482) -- so the wall is the window, and the ahead-of-now rule stays as the
// second, slower-clock guard it was.
const RUN_STAMP_FIRST_MS = Date.UTC(2026, 0, 1);
const RUN_STAMP_LAST_MS = Date.UTC(2100, 0, 1);

function updateRunStamp(value: any = undefined) {
  const text = updateStamp(value);
  if (text === "") return "";
  const at = Date.parse(text);
  if (at < RUN_STAMP_FIRST_MS || at >= RUN_STAMP_LAST_MS) return "";
  return at - Date.now() > LAST_RUN_AHEAD_MS ? "" : text;
}

// updatesSnapshot reads the document the root tool wrote: O_NOFOLLOW,
// O_NONBLOCK (a FIFO parked there must never hold a renderer thread), regular
// file only, capped. null is "the tool has not run", undefined is unreadable.
// THE READ ANSWERS WHY IT FAILED, ONE CLOSED WORD (2026-12-18, the console's own
// card on tutto saying "We cannot show your piercloud's updates right now. Reload
// this page in a minute." every time). Four different things make that one
// sentence, and the sentence's advice is only true for one of them: a record this
// page is not allowed to open, a record too big to read, a record being rewritten,
// and a document whose shape this build does not know. A person reloading a page
// that will never be allowed to read the file is being told to do something that
// cannot work, and a lane reading a screenshot cannot tell which of the four it
// was. So the reason travels with the answer as its own word.
// ... AND THE TWO HALVES OF A DOCUMENT THAT WAS READ AND NOT FULLY VOUCHED FOR: a state
// word this build does not know ("state") and a staged release it cannot raise as an offer
// ("offer"). They are reasons, not verdicts: the document keeps every fact it carried
// (user-walk run 50, tutto, 2026-12-20 18:00Z -- one bare sentence over a record whose
// running release, last attempt and offer had all just been read).
const UPDATE_READ_REASONS = ["denied", "not-a-file", "too-big", "not-json", "unreadable", "state", "offer"];

async function updatesSnapshot() {
  // THIS BOOT'S ID IS READ BESIDE THE DOCUMENT, and every answer below carries it:
  // the card may draw the boot chain's verdict only for the boot it was computed
  // on, so the view needs this half even when the document itself cannot be read
  // (a record nobody can open still has a boot, and "" -- the failed read -- is
  // what tells the card to draw no verdict at all).
  const boot_id = readBootId();
  let fh;
  try {
    fh = await open(UPDATE_STATUS, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error: any) {
    // A record that is not there is not a failure: it is a piercloud that has not
    // checked yet, and the card says so.
    if (error && error.code === "ENOENT") return { doc: null, problem: "", boot_id };
    const code = error && typeof error.code === "string" ? error.code : "";
    const denied = code === "EACCES" || code === "EPERM" || code === "ELOOP";
    return { doc: undefined, problem: denied ? "denied" : "unreadable", boot_id };
  }
  try {
    const info = await fh.stat();
    if (!info.isFile()) return { doc: undefined, problem: "not-a-file", boot_id };
    if (info.size > UPDATE_STATUS_MAX) return { doc: undefined, problem: "too-big", boot_id };
    const text = await fh.readFile("utf8");
    try {
      return { doc: JSON.parse(text), problem: "", boot_id };
    } catch {
      return { doc: undefined, problem: "not-json", boot_id };
    }
  } catch {
    return { doc: undefined, problem: "unreadable", boot_id };
  } finally {
    await fh.close();
  }
}

// The patch facts the root tool reports (an earlier fix: the `apt` object and the
// last in-window `patch_restart`), normalized like everything else here: a
// count is a small non-negative integer or null, a kernel is a kernel ABI or "",
// a flag is true, false or null ("cannot tell" is never a value). The card shows
// the same facts pc-status/5 publishes to the platform, read from the same file.
const KERNEL_RE = /^[0-9][0-9A-Za-z.+_-]{0,63}$/;

function updateCount(value: any = undefined) {
  return Number.isInteger(value) && value >= 0 && value < 100000 ? value : null;
}

function updateFlag(value: any = undefined) {
  return value === true ? true : value === false ? false : null;
}

// The severity counts : the
// five words the plate treats a pending security update with, each a small
// non-negative count, and the whole object only when every count is one. The
// feed's own state is the closed list the tool writes; anything else is "" and
// draws nothing, because "the feed was stale" is a claim about a read this
// process did not make.
const UPDATE_SEVERITIES_WORDS = ["critical", "high", "low", "medium", "none"];
const UPDATE_SEVERITY_FEEDS = ["fresh", "stale", "missing", "unreadable", "off"];

function updateSeverity(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const counts: Record<string, any> = {};
  for (const word of UPDATE_SEVERITIES_WORDS) {
    const value = updateCount(raw[word]);
    if (value === null) return null;
    counts[word] = value;
  }
  return counts;
}

// THE DAILY PACKAGE PASS'S OWN CLOCK, READ FROM THIS MACHINE'S TIMER (main's ruling
// 2026-12-24; lane updates-words, off user walk 299-B on pier). The card promised "Updates
// install by themselves every day at 04:00 for 1 h" -- the RELEASE window pc-release-update
// owns -- in the same pane as the security-updates block, and a reader takes one promise from
// the two. The packages install in their own pass, and its clock is the slice's: pc-tenant's
// slice_baseline writes the drop-in 50-pc-after-refresh.conf on a slice that carries #6468
// (OnCalendar= 07:30, RandomizedDelaySec= 30m), and a slice that does not keeps the distro's
// timer (06:00 with an hour's jitter). NEITHER NUMBER IS TYPED HERE: this reads the units the
// machine actually has, the vendor's first and then every drop-in in name order exactly as
// systemd orders them (an empty OnCalendar= clears the list -- systemd.timer(5)), and a timer
// this build cannot read answers null, so the card states the pass and gives it no time.
// Each of these can be pointed at a copy of the machine's own files (PC_APT_*), the same
// way every other reader in this file can: production sets none of them.
const APT_INSTALL_TIMER = process.env.PC_APT_INSTALL_TIMER || "/usr/lib/systemd/system/apt-daily-upgrade.timer";
const APT_INSTALL_TIMER_DROPIN = process.env.PC_APT_INSTALL_TIMER_DROPIN || "/etc/systemd/system/apt-daily-upgrade.timer.d";
// Where systemd looks for the link that makes it start the timer, and the one path that
// takes it away: "systemctl enable" writes <target>.wants/<unit>, "systemctl mask" writes
// <unit> -> /dev/null. systemd reads all three of /etc, /run and /usr/lib, in that order.
const APT_INSTALL_TIMER_WANTS = process.env.PC_APT_INSTALL_TIMER_WANTS
  ? [process.env.PC_APT_INSTALL_TIMER_WANTS]
  : [
    "/etc/systemd/system/timers.target.wants/apt-daily-upgrade.timer",
    "/run/systemd/system/timers.target.wants/apt-daily-upgrade.timer",
    "/usr/lib/systemd/system/timers.target.wants/apt-daily-upgrade.timer",
  ];
const APT_INSTALL_TIMER_MASK = process.env.PC_APT_INSTALL_TIMER_MASK || "/etc/systemd/system/apt-daily-upgrade.timer";
const INSTALL_TIMER_MAX = 64 * 1024;

// timerSeconds is a systemd time span in seconds: "30m", "1h", "90s", or a bare number of
// seconds. Anything else is 0, which reads as "no jitter".
function timerSeconds(value: any = "") {
  const match = /^([0-9]+)\s*(s|sec|m|min|h|hr)?$/.exec(String(value).trim().toLowerCase());
  if (match === null) return 0;
  const n = Number(match[1]);
  switch (match[2]) {
    case "m": case "min": return n * 60;
    case "h": case "hr": return n * 3600;
    default: return n;
  }
}

// THE PASS THAT INSTALLS, NOT THE PASS THAT MAY ONLY DOWNLOAD (lane patch-truth,
// 2026-12-24, pier's own card). The run this card dated was the newest of apt's three
// periodic stamps, and the newest is unattended-upgrades-stamp: written by ANY
// invocation, including the refresh half's --download-only run (06:14 that morning) and
// even a --dry-run a person typed. That pass may install nothing by design, so it kept
// the card looking fresh while the pass that CAN install had finished at 07:03 and left
// 17 security updates behind -- the reader's own words: "usually within a day" beside a
// run that left them. So the run the card dates is the install pass's OWN stamp, and
// whether it installed anything is read from apt's own history rather than assumed.
const APT_INSTALL_STAMP = process.env.PC_APT_INSTALL_STAMP || "/var/lib/apt/periodic/upgrade-stamp";
const APT_HISTORY_LOG = process.env.PC_APT_HISTORY_LOG || "/var/log/apt/history.log";
const APT_HISTORY_MAX = 512 * 1024;
// The pass's own log, which is the only place a FAILED try leaves a word: apt's daily script
// stamps upgrade-stamp only when the install half SUCCEEDED ("if unattended-upgrade ...; then
// update_stamp ..."), so a failed try advances nothing and would otherwise read as "it has not
// run yet" -- true of the stamp, wrong about the machine, and the card then promises the next
// 08:30-09:00 as if nothing had happened (pc-tenant #6798).
const APT_UNATTENDED_LOG = process.env.PC_APT_UNATTENDED_LOG || "/var/log/unattended-upgrades/unattended-upgrades.log";
const APT_RUN_START = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2}),\d+\s+INFO\s+Starting unattended upgrades script/;

// readSliceFile is one bounded read of a file the slice owns, or "" when it cannot be
// read: both readers below answer "cannot tell" rather than throwing into a page that
// has three other facts to draw.
function readSliceFile(path: any, max: any) {
  try {
    if (typeof path !== "string" || path === "") return "";
    const info = lstatSync(path);
    if (!info.isFile() || info.size > max) return "";
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

// installPassFinished is the instant the install pass last FINISHED: apt's daily script
// stamps upgrade-stamp after the half that may install has run, so the file's own mtime
// is that run's ending, and a run that installed nothing still dates itself (which is
// the honest fact a reader wants: the pass ran).
export function installPassFinished() {
  try {
    const info = lstatSync(APT_INSTALL_STAMP);
    if (!info.isFile()) return "";
    return new Date(info.mtimeMs).toISOString();
  } catch {
    return "";
  }
}

// installPassFoundNothing answers "did that run install anything" from apt's own
// history, or null when it cannot tell. A transaction is an install unless its
// Commandline says --dry-run; unattended-upgrade writes one only when it changes
// something. The claim is made only when the newest install transaction ENDED well CLEAR
// of the stamp (an hour before it), and it is apt's own End-Date, never the start plus a
// guess: a pass of 70 minutes begins an hour before it ends, so a start-based clearance
// called a run that had just installed "found nothing". Silence when the log cannot tell,
// and the card then dates the run and says nothing more.
export function installPassFoundNothing(finished: any) {
  if (finished === "") return null;
  const stamp = Date.parse(finished);
  if (!Number.isFinite(stamp)) return null;
  const text = readSliceFile(APT_HISTORY_LOG, APT_HISTORY_MAX);
  if (text === "") return null;
  // One entry is "Start-Date:" plus the lines under it, and a later entry never erases an
  // earlier one: the dry-run pass at 06:14 came after the install pass at 06:03 and must
  // not hide a real install, nor invent one.
  let newest = NaN;
  let start = NaN;
  let end = NaN;
  let dryRun = false;
  // apt writes its log in the machine's own zone; every slice runs UTC.
  const at = (found: any) => Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3]), Number(found[4]), Number(found[5]), Number(found[6]));
  const commit = () => {
    if (!Number.isFinite(start) || dryRun) return;
    // An entry with no End-Date has not finished and is not counted; the newest FINISHED
    // transaction is what answers the question.
    if (!Number.isFinite(end)) return;
    if (!Number.isFinite(newest) || end > newest) newest = end;
  };
  for (const line of text.split("\n")) {
    const entry = /^Start-Date:\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(line);
    if (entry !== null) {
      commit();
      start = at(entry);
      end = NaN;
      dryRun = false;
      continue;
    }
    const done = /^End-Date:\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/.exec(line);
    if (done !== null) {
      end = at(done);
      continue;
    }
    const command = /^Commandline:\s*(.*)$/.exec(line);
    if (command !== null && command[1].includes("--dry-run")) dryRun = true;
  }
  commit();
  if (!Number.isFinite(newest)) return null;
  return newest < stamp - 3600 * 1000;
}

// installPassFailed answers "did the newest try FAIL", or null when it cannot tell. Two facts
// have to agree, because either alone lies: the pass's own log shows a try that started AFTER
// the instant the stamp dates (so the stamp did not advance), and that try's own block carries
// apt's error word. A try still running has no error word yet, so it is not called a failure;
// a log this build cannot read answers null, and the card then says nothing about a failure.
export function installPassFailed(finished: any) {
  const stamp = typeof finished === "string" && finished !== "" ? Date.parse(finished) : NaN;
  const text = readSliceFile(APT_UNATTENDED_LOG, APT_HISTORY_MAX);
  if (text === "") return null;
  let newest = NaN;
  let failed = false;
  for (const line of text.split("\n")) {
    const start = APT_RUN_START.exec(line);
    if (start !== null) {
      // A new try opens a new block; the previous block's verdict dies with it.
      // apt's log writes the MACHINE's own local time (Python's logging, no zone in the line), and
      // this build runs on that machine, so its own local clock reads it back correctly. Date.UTC
      // was wrong for a slice in any zone but UTC, which put a try near midnight on the wrong day.
      newest = new Date(Number(start[1]), Number(start[2]) - 1, Number(start[3]), Number(start[4]), Number(start[5]), Number(start[6])).getTime();
      failed = false;
      continue;
    }
    if (Number.isFinite(newest) && /\bERROR\b/.test(line)) failed = true;
  }
  if (!Number.isFinite(newest)) return null;
  // The stamp is the authority on success: a try that started after the instant it dates left
  // nothing behind, and this log's own error word says why. The instant travels with the answer
  // because the card must name WHICH try it is talking about ("this morning's" is a lie about
  // an older one).
  if (Number.isFinite(stamp) && newest <= stamp) return { failed: false, at: "" };
  return failed ? { failed: true, at: new Date(newest).toISOString() } : { failed: false, at: "" };
}
// installTimerWanted answers "will systemd start this timer at all": a timer runs because a
// target wants it -- the link "systemctl enable" writes -- and a mask keeps it from starting
// whatever its calendar says. Main's finding, 2026-12-24: the sentence hung on apt.conf.d's
// 20auto-upgrades flag, which says the pass MAY install and never that an hour is coming.
function installTimerWanted() {
  try {
    if (readlinkSync(APT_INSTALL_TIMER_MASK) === "/dev/null") return false;
  } catch { /* not masked: the usual slice carries no unit there at all */ }
  for (const link of APT_INSTALL_TIMER_WANTS) {
    try {
      lstatSync(link);
      return true;
    } catch { /* not wanted here; keep looking */ }
  }
  return false;
}

// timerNextFromList is the next run apt-daily-upgrade.timer names, from systemctl list-timers
// --output=json (microseconds since the epoch, systemd 255 on the slices), as an ISO instant or
// "". A value outside 2020-2100 is another unit or another clock, never a date this card prints.
export function timerNextFromList(text: any = "", unit: any = "apt-daily-upgrade.timer") {
  if (typeof text !== "string" || text.length > 64 * 1024) return "";
  let rows: any;
  try { rows = JSON.parse(text); } catch { return ""; }
  if (!Array.isArray(rows)) return "";
  const row = rows.find((entry: any) => entry !== null && typeof entry === "object" && entry.unit === unit);
  const micros = row ? Number(row.next) : NaN;
  if (!Number.isFinite(micros)) return "";
  const ms = Math.floor(micros / 1000);
  if (ms < Date.UTC(2020, 0, 1) || ms > Date.UTC(2100, 0, 1)) return "";
  return new Date(ms).toISOString();
}

// installPassNext asks systemd for that timer's own next elapse, or "" where it cannot say.
// The calendar files give the hour and jitter, but only systemd knows WHICH elapse is next:
// at 08:32 in Rome, inside an open 08:30-09:00 window whose run had not happened yet, the
// calendar alone moved the run to tomorrow (user walk 444-B, 2026-12-29).
// The call is async and runs beside the other status reads: systemd can be slow under load
// and a synchronous child would stall every RPC of this server for its whole timeout.
export function installPassNext(run: any = undefined) {
  const call = typeof run === "function"
    ? run
    : (args: any) => new Promise((resolve, reject) => {
      execFile("systemctl", args, { encoding: "utf8", timeout: 2000, maxBuffer: 64 * 1024 }, (error: any, stdout: any) => {
        if (error) reject(error);
        else resolve(stdout);
      });
    });
  return Promise.resolve()
    .then(() => call(["list-timers", "--all", "--no-pager", "--output=json", "apt-daily-upgrade.timer"]))
    .then((text: any) => timerNextFromList(text))
    .catch(() => "");
}

// installPassRead is installPassSchedule with the timer's own next elapse, asked of systemd
// beside the other snapshot reads while the timer is wanted; null and off stay as they are.
async function installPassRead() {
  const schedule = installPassSchedule("");
  if (schedule === null || schedule.off) return schedule;
  return { ...schedule, next: await installPassNext() };
}

// installPassSchedule is that timer's one daily instant and its jitter, in minutes; next is
// the elapse systemd names, supplied by installPassRead (never read here synchronously); null
// when no unit could be read or the calendar is not the one daily form this card can date.
// "off" is the other half of the answer: the units were read and systemd is not wanted to start
// this timer (see installTimerWanted), so there is no hour AND no install coming until it is
// turned back on -- two different things a card may not say with one blank.
export function installPassSchedule(next: any = "") {
  const files = [APT_INSTALL_TIMER];
  try {
    for (const name of readdirSync(APT_INSTALL_TIMER_DROPIN).sort()) {
      if (name.endsWith(".conf")) files.push(APT_INSTALL_TIMER_DROPIN + "/" + name);
    }
  } catch { /* no drop-in directory: the distro's own timer is the whole schedule */ }
  let calendar = "";
  let jitter = 0;
  let read = false;
  for (const file of files) {
    let text = "";
    try {
      const info = statSync(file);
      if (!info.isFile() || info.size > INSTALL_TIMER_MAX) continue;
      text = readFileSync(file, "utf8");
    } catch { continue; }
    read = true;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
      const set = /^OnCalendar\s*=\s*(.*)$/.exec(line);
      if (set !== null) {
        const value = set[1].trim();
        if (value === "") calendar = "";
        else if (calendar === "") calendar = value;
        continue;
      }
      const delay = /^RandomizedDelaySec\s*=\s*(.*)$/.exec(line);
      if (delay !== null) jitter = timerSeconds(delay[1]);
    }
  }
  if (!read) return null;
  const at = /^\*-\*-\*\s+([0-9]{1,2}):([0-5][0-9])(?::[0-5][0-9])?$/.exec(calendar);
  if (at === null || Number(at[1]) > 23) return null;
  const off = !installTimerWanted();
  return {
    at: String(Number(at[1])).padStart(2, "0") + ":" + at[2],
    jitter_minutes: Math.round(jitter / 60),
    off,
    next: off || typeof next !== "string" ? "" : next,
  };
}

export function updatePatch(apt: any = undefined, restart: any = undefined, installPass: any = null, zone: any = "") {
  if (apt === null || typeof apt !== "object" || Array.isArray(apt)) return null;
  const plain = (value: any) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
  const pending = plain(apt.pending);
  const kernel = plain(apt.kernel);
  const kernelText = (value: any) => (typeof value === "string" && KERNEL_RE.test(value) ? value : "");
  const done = plain(restart);
  const severity = plain(apt.severity);
  const lastRestart = done.on === "reboot" || done.on === "services"
    ? {
      at: updateStamp(done.at),
      kind: done.on === "reboot" ? "soft-reboot" : "services",
      outcome: done.outcome === "failed" ? "failed" : "ok",
    }
    : null;
  const lastSuccess = updateRunStamp(apt.last_success);
  // "Cannot tell" is never a value here either: the slice's own word for an
  // unusable stamp, or this server's refusal of an instant its clock cannot
  // reconcile, which is the same answer to the card's one question (may I print
  // a date?). The run happened in both.
  const lastSuccessUntrusted = apt.last_success_untrusted === true
    || (lastSuccess === "" && updateStamp(apt.last_success) !== "");
  // THE PASS THIS CARD MAY DATE: the schedule read from the machine's timer, normalized here
  // like every other fact (a clock this build cannot vouch for is null, never a guessed hour),
  // and drawn by patchLines in one sentence of its own (installPassText).
  const passNext = installPass !== null && typeof installPass === "object"
    && typeof installPass.next === "string" && installPass.next !== ""
    && Number.isFinite(Date.parse(installPass.next)) ? installPass.next : "";
  const pass = installPass !== null && typeof installPass === "object"
    && typeof installPass.at === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(installPass.at)
    ? {
      at: installPass.at,
      jitter_minutes: Number.isInteger(installPass.jitter_minutes) && installPass.jitter_minutes >= 0 && installPass.jitter_minutes < 1440
        ? installPass.jitter_minutes : 0,
      off: installPass.off === true,
      next: passNext,
    }
    : null;
  // Read once: both answers below are about the same run, and the history log is a bounded
  // half-megabyte read.
  const installFinished = installPassFinished();
  const failedPass = installPassFailed(installFinished);
  return {
    unattended: updateFlag(apt.unattended),
    kernel_blacklist: ["release-owned", "absent", "other"].includes(apt.kernel_blacklist) ? apt.kernel_blacklist : "",
    kernel_running: kernelText(kernel.running),
    kernel_release: kernelText(kernel.release),
    pending: updateCount(pending.upgradable),
    pending_security: updateCount(pending.security),
    last_success: lastSuccess,
    // The other half of the same fact, and the one the card needs to keep
    // saying something true when the instant is not printable: the root tool
    // writes this key ONLY when a periodic apt run happened and the clock that
    // stamped it cannot be vouched for (scripts/pc-release-update's
    // last_apt_success; pier's guest clock wrapped into the year 2217,
    // pc-tenant #3333). Absent is "the stamp's time was fine or there is no
    // stamp", so this is a boolean and not a tri-state like updateFlag: the
    // absence is the answer.
    last_success_untrusted: lastSuccessUntrusted,
    reboot_required: apt.reboot_required === true,
    reboot_kernel_only: updateFlag(apt.reboot_kernel_only),
    // The packages that asked for it, by the names dpkg gives them; an older updater sends none.
    reboot_packages: (Array.isArray(apt.reboot_packages) ? apt.reboot_packages : [])
      .filter((name: any) => typeof name === "string" && /^[a-z0-9][a-z0-9+.-]{0,63}$/.test(name)).slice(0, 64),
    last_restart: lastRestart,
    // an earlier fix, the severity feed: the counts the caps were computed from,
    // the feed's own state, and how many updates the feed did not name (those
    // keep the safe default, which is what the card says out loud). No raw
    // object: the card renders what this function allowed, nothing else.
    severity_counts: updateSeverity(severity.counts),
    severity_feed: UPDATE_SEVERITY_FEEDS.includes(severity.feed) ? severity.feed : "",
    severity_unresolved: updateCount(severity.unresolved),
    // The daily package pass, when this build could read the machine's timer: its instant and
    // the jitter the timer itself carries. null is "no clock this card can state", and the
    // card then says what the packages do and gives no time.
    install_pass: pass === null || pass.off ? null : { at: pass.at, jitter_minutes: pass.jitter_minutes, next: pass.next, zone: typeof zone === "string" && ZONE_RE.test(zone) ? zone.slice(0, 64) : "" },
    // ... AND WHETHER THE PASS IS COMING AT ALL: true only when this build READ the units and
    // systemd is not wanted to start them. A unit it could not read says false (not "off"),
    // because "cannot tell" must never become "nothing will install them".
    install_pass_off: pass !== null && pass.off === true,
    // ... AND THE RUN ITSELF: when the install pass last finished, and whether it
    // installed anything. "" / null is "this machine cannot tell", and the line then
    // falls back to the newest of apt's stamps, which is what it always dated.
    install_last: updateStamp(installFinished),
    install_found_nothing: installPassFoundNothing(installFinished),
    // ... AND WHETHER THE NEWEST TRY FAILED, which apt's stamp cannot say (it is written only
    // when a try succeeds), with the instant that try started. null is "this build cannot tell",
    // and the card then promises nothing.
    install_failed: failedPass === null ? null : failedPass.failed === true,
    install_failed_at: failedPass === null ? "" : failedPass.at,
  };
}

function updateOffer(candidate: any = undefined, fallbackKind: any = undefined) {
  if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const version = updateVersion(candidate.version);
  if (version === "") return null;
  const severity = UPDATE_SEVERITIES.includes(candidate.severity) ? candidate.severity : "low";
  const kind = candidate.kind === "boot-image" ? "boot-image" : fallbackKind;
  const arrived = updateStamp(candidate.arrived_at);
  const cap = Number.isInteger(candidate.cap_seconds) && candidate.cap_seconds > 0 ? candidate.cap_seconds : 0;
  const deadline = arrived !== "" && cap > 0 ? new Date(Date.parse(arrived) + cap * 1000).toISOString() : "";
  return {
    version,
    kind,
    severity,
    security: candidate.security === true,
    summary: updateText(candidate.summary),
    arrived_at: arrived,
    deadline,
    deadline_reached: candidate.deadline_reached === true,
    signer: UPDATE_SIGNERS.includes(candidate.signer) ? candidate.signer : "",
  };
}

function updateWindow(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || raw.v !== 1) return null;
  const timezone = typeof raw.timezone === "string" && ZONE_RE.test(raw.timezone) ? raw.timezone.slice(0, 64) : "";
  if (timezone === "" || !Array.isArray(raw.slots)) return null;
  const slots = [];
  for (const rawSlot of raw.slots.slice(0, WINDOW_MAX_SLOTS)) {
    if (rawSlot === null || typeof rawSlot !== "object" || Array.isArray(rawSlot)) return null;
    const days = Array.isArray(rawSlot.days) ? rawSlot.days.filter((day: any) => UPDATE_DAYS.includes(day)) : [];
    const start = typeof rawSlot.start === "string" && CLOCK_RE.test(rawSlot.start) ? rawSlot.start : "";
    const minutes = Number.isInteger(rawSlot.minutes) ? rawSlot.minutes : 0;
    if (days.length === 0 || start === "" || minutes < WINDOW_MIN_MINUTES || minutes > WINDOW_MAX_MINUTES) return null;
    slots.push({ days, start, minutes });
  }
  if (slots.length === 0) return null;
  return { v: 1, timezone, slots };
}

function compareVersions(left: any = undefined, right: any = undefined) {
  const a = left.split(".").map((part: any) => Number(part));
  const b = right.split(".").map((part: any) => Number(part));
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

// updatesView normalizes the document into what the card may render. Every
// value is an allowlist; anything else makes the whole answer unreadable
// rather than a different claim.
// While the root tool applies a release, the converge's pc_timer callback keeps
// ONE line, "step=<n> of=<m>", the converge's own pass beside the count (the
// running role's index -- a count and never a name), in
// /run/pc-boot/converge-progress. The card shows it so a tenant who approved the
// update sees it moving instead of the old offer. Anything else in the file reads
// as no progress, never as an error.
//
// THE PASS IS ON THE LINE, AND A READER THAT WANTED "step=N of=M" ALONE SAW NO
// PROGRESS AT ALL (F5, lane canary-ux, 2026-12-19, the standing BYOH canary
// slice-45925eed85f5, arm64, release 0.3.168002 updated from 0.3.167002 off an
// attached disk image). For 222 s the card was frozen on "Preparing 0.3.168002 /
// Your piercloud keeps working while it installs" -- no step, no bar value, no ETA
// -- while the console printed PCBOOT-PROGRESS converge step=10 of=32 pass=1
// passes=2 s=30, then 15/32 and 32/32, then 11/32, 16/32 and 23/32 on the SECOND
// pass (console-segments.log t+38 s to t+218 s; shots 05-progress-010.png to
// -180.png; timeline.jsonl). Every one of those lines failed this reader's
// whole-line match, so view.progress was null, updateFigures said "preparing" at
// 0 %, and UPDATE_COPY.installing had no step to draw.
//
// THE GRAMMAR IS pc-tenant'S OWN, LINE FOR LINE (update_serve.go's
// updateConvergeProgressRE, agent/cmd/pc-install): the pass pair is OPTIONAL and
// comes AFTER the two fields this reader has always read, so a converge older than
// it writes a line read exactly as before, and a line the converge writes must not
// change shape under it (which is why the pair is appended and never interleaved,
// and why this stays a whole-line match).
const CONVERGE_PROGRESS = process.env.PC_CONVERGE_PROGRESS_FILE || "/run/pc-boot/converge-progress";
// THE HALF OF A FULL PASS IS ON THE LINE TOO (user walk run 102, NEW-102-D,
// 2026-12-21 on tenants test and tutto): a full pass is two ansible invocations, each
// counting its steps from 1, and pc-tenant ce01ccd17 appended the half it is on —
// "step=15 of=33 part=2 parts=2" — to the same line, widening its own reader with it
// (update_serve.go's updateConvergeProgressRE). A reader that still wanted the count
// alone read EVERY line of that install as no progress at all: the card said
// "Preparing 0.3.192 / Your piercloud keeps working while it installs" with no step,
// no part and no estimate while the slice's own page counted two thirds of it. Same
// defect as the pass pair one field earlier (cases.updatesProgress), same rule: the
// grammar is pc-install's, line for line, the pairs are optional and all-or-nothing,
// and the order on the line is the order the converge appends them in.
// AND THE HALF'S OWN BUDGET COMES AFTER IT (user walk run 176, NEW-176-B, test,
// 2026-12-22 18:43-18:47Z, lane page-followups-4). pc_timer.py's _budget_fields appends
// the work the whole half is worth ("part_step=10 part_of=35 base=0 total=70") to the
// same line, and pc-install's reader has carried those four fields since it started
// sending them (update_serve.go's updateConvergeProgressRE); this one did not, so a
// converge on the CURRENT shape read as no progress at all. The card then had no count
// it could vouch for and drew the executor's step line -- a SECOND number -- beside the
// story's own "step 10 of 35", frozen at "step 4 since today at 19:42" while the count
// moved. Same defect as the pass pair and the half before it, same rule: the grammar is
// pc-install's, line for line, every field after the count is optional and appended in
// the converge's own order, and a trailer this reader cannot read exactly is no count.
// The four budget fields are pc-install's arithmetic for its own page's share of the
// whole install; this card's bar is drawn from the count, the pass pair and the half
// (homeCardPercent), so they are matched and not kept.
const CONVERGE_PROGRESS_RE = /^step=([0-9]{1,3}) of=([0-9]{1,3})(?: pass=([0-9]{1,2}) passes=([0-9]{1,2}))?(?: part=([0-9]{1,2}) parts=([0-9]{1,2}))?(?: part_step=([0-9]{1,4}) part_of=([0-9]{1,4}) base=([0-9]{1,4}) total=([0-9]{1,4}))?\n?$/;
function convergeProgress() {
  try {
    // THE BOUND IS THE WHOLE LINE, NOT THE FIRST COUNT (pc-install's own read, 256
    // bytes): the count, the pass, the half and the budget are 80-odd characters, so a
    // 64-byte window cut the line before its end and no whole-line match could land.
    const match = CONVERGE_PROGRESS_RE.exec(readFileSync(CONVERGE_PROGRESS, "utf8").slice(0, 256));
    if (match === null) return null;
    const step = Number(match[1]);
    const of = Number(match[2]);
    if (!(step >= 1 && step <= of)) return null;
    // THE PASS, WHERE THE LINE CARRIES ONE, AND ONLY WHERE IT IS A COHERENT PAIR:
    // the count above is a fact whether or not the pass is, so a broken pair loses
    // the word and never the count (pc-install's own rule). The regex already makes
    // the pair all-or-nothing; pass must be 1..passes and passes at least 1, and a
    // pair outside that is dropped, never repaired and never invented -- a card that
    // said "pass 0 of 2" would be worse than one that says only the step.
    let pass = 0;
    let passes = 0;
    if (match[3] !== undefined && match[4] !== undefined) {
      const seen = Number(match[3]);
      const total = Number(match[4]);
      if (seen >= 1 && total >= 1 && seen <= total) {
        pass = seen;
        passes = total;
      }
    }
    // THE PART, AND THE SAME WAY: a pair this build cannot stand behind is dropped
    // and never repaired (pc-install drops part 0, parts < 2 and part > parts), so
    // the card keeps the count it always drew instead of inventing a half.
    let part = 0;
    let parts = 0;
    if (match[5] !== undefined && match[6] !== undefined) {
      const half = Number(match[5]);
      const halves = Number(match[6]);
      if (half >= 1 && halves >= 2 && half <= halves) {
        part = half;
        parts = halves;
      }
    }
    return { step, of, pass, passes, part, parts };
  } catch {
    return null;
  }
}

// --- the step a failed converge stopped at --------------------------------
//
// The updater's document says an attempt failed; it does not say where. The
// converge does, in two records beside the release, and pc-tenant's own reader
// (agent/cmd/pc-install/update_serve.go) is the shape copied here line for line:
// the same whole-line literals, the same size caps (256 and 512 bytes), the same
// O_NOFOLLOW + regular-file-only discipline, and the same open vocabulary on the
// one word that can be new -- "a page that guesses a cause is worse than one
// that quotes an unknown one".
//
//   /var/lib/pc-slice/converge.failed  "PCCONVERGE-FAIL phase=<identity|full>
//                                       rc=<n> release=<x.y.z>", written by an
//                                       EXIT trap as a run ends non-zero;
//   /var/lib/pc-slice/converge.reason  "PCCONVERGE-FAIL reason=<class> [k=v...]",
//                                       the pass's own one-line account of why,
//                                       removed at the START of every run.
//   /var/lib/pc-slice/converge.stopped "PCCONVERGE-STOPPED phase=<identity|full|
//                                       image> rc=<n> task=<role> : <name>", WHERE
//                                       the pass stopped, by name, in the ring's
//                                       own "<role> : <name>" (pc-tenant #3472).
//
// Neither is a fact this build may invent: absent, oversized, another shape, or a
// path this process cannot read (the state dir is root's, 0750 in the seed) are
// all "no step", and the card then says only what the document says.
const CONVERGE_FAILED_FILE = process.env.PC_CONVERGE_FAILED_FILE || "/var/lib/pc-slice/converge.failed";
const CONVERGE_REASON_FILE = process.env.PC_CONVERGE_REASON_FILE || "/var/lib/pc-slice/converge.reason";
// THE TASK THAT STOPPED IS A RECORD OF ITS OWN (pc-tenant #3472, 1c3e377c, lane
// update-fail-cause; the standing BYOH canary, arm64 0.3.172002 on byohcanary1218, that
// slice's own 06:04Z update). Its card said "The update stopped at one step: converge":
// the class in converge.reason -- the executor's whole switch -- over a pass that had
// stopped at slice_browser's "Push the compiled AppArmor profile into the dev zone". The
// task's name had lived on the console ring and nowhere a card can read, because
// converge.failed carries a phase, an exit status and a release and converge.reason
// carries a class; so the pass writes the name in a third record, in the ring's own
// words, and this is the reader that turns it into the sentence a person acts on.
//
// THE DIRECTORY IS THE READER'S, NOT THE STATE DIR'S: /var/lib/pc-slice is 0750 root:root
// on purpose (the restic passphrase and the unlock key live beside these files), so
// scripts/002-converge publishes a copy of each record into /var/lib/pc-slice/status
// (0640, in a 2750 root:pc-bb directory, status_publish) and the card, which runs as
// pc-bb, reads THAT. pc-tenant #2572 did it for the first two records and pc-bb.service
// names their copies with PC_CONVERGE_FAILED_FILE/PC_CONVERGE_REASON_FILE; this record is
// published by the same function (002-converge's status_publish converge.stopped), so the
// default here is already the readable path, and the unit's PC_CONVERGE_STOPPED_FILE (when
// it exports one) can only name the same file.
const CONVERGE_STOPPED_FILE = process.env.PC_CONVERGE_STOPPED_FILE || "/var/lib/pc-slice/status/converge.stopped";
const CONVERGE_FAILED_MAX = 256;
const CONVERGE_REASON_MAX = 512;
const CONVERGE_STOPPED_MAX = 400;
// THE PATCH MAY CARRY SIX DIGITS, BECAUSE A SELF-BUILT RELEASE IS ONE (Pier's own
// BYOH slice, home.pier.piercloud.net, 2026-12-19). image/byoh-build.sh numbers a
// piercloud's own build X.Y.(base*1000+local), so the release that slice applies is
// 0.3.154001 -- and read as a four-digit patch this line matched nothing, so the
// verdict was invisible, the "is this record about the release on offer" guard below
// was SKIPPED (it can only compare a record it could read), and the card fell through
// to the reason's own class alone: "The update stopped at one step: converge", which
// is the machinery's word and not a step a person can act on. pc-tenant's own reader
// widened the same grammar for the same reason (update_serve.go's updateVersionRE,
// six digits); this is that grammar, line for line.
const CONVERGE_FAILED_RE = /^PCCONVERGE-FAIL phase=(?:identity|full) rc=([0-9]{1,3}) release=([0-9]{1,4})\.([0-9]{1,4})\.([0-9]{1,6})\n?$/;
const CONVERGE_REASON_RE = /^PCCONVERGE-FAIL reason=([a-z][a-z0-9-]{0,39})((?: [a-z][a-z0-9-]{0,20}=[^ \n]{1,40})*)\n?$/;
const CONVERGE_PAIRS = 8;
// pc-tenant's own grammar for the task record, line for line (update_serve.go's
// updateConvergeStoppedRE): the beacon's opening token, the phase, the pass's status, and
// the task -- a role and a name exactly as the ring's task= carries them, one line,
// printable ASCII. It is a whole-line match for the reason every reader here is: a record
// this build cannot read exactly is no record, and the card then names no step rather than
// a sentence it cannot stand behind. The task is a FREE STRING and not a token -- ansible's
// task names are sentences ("Push the compiled AppArmor profile into the dev zone") -- and
// a grammar that refused one would refuse the very account this record exists for.
const CONVERGE_STOPPED_RE = /^PCCONVERGE-STOPPED phase=(?:identity|full|image) rc=([0-9]{1,3}) task=([ -~]{1,200})\n?$/;

// convergeText reads one record under the same discipline as the status document
// itself: O_NOFOLLOW, O_NONBLOCK (a FIFO parked there must never hold a renderer
// thread), a regular file only, and a cap. Anything else is no record.
async function convergeText(path: any = undefined, cap: any = undefined) {
  let fh;
  try {
    fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return "";
  }
  try {
    const info = await fh.stat();
    if (!info.isFile() || info.size > cap) return "";
    return await fh.readFile("utf8");
  } catch {
    return "";
  } finally {
    await fh.close();
  }
}

// convergeTaskSplit is the task record's "<role> : <name>" in the two words the card
// draws, exactly as pc-tenant's page splits it (updateConvergeStopped's caller uses
// lastIndexOf, so a name that contains " : " keeps its own). A record with no separator is
// a name with no role, which is what a task outside a role looks like.
function convergeTaskSplit(task: any = undefined) {
  const text = typeof task === "string" ? task.trim() : "";
  const at = text.lastIndexOf(" : ");
  if (at < 0) return { task: text, role: "" };
  return { task: text.slice(at + 3).trim(), role: text.slice(0, at).trim() };
}

// convergeStep is the one step the converge's own record names, or null.
//   - converge.failed is the run's verdict and it names the release it was
//     applying, so a record about ANOTHER release is history and draws nothing
//     (pc-tenant's own rule: "the failure is history and the offer moved on"). A
//     record this build cannot read says nothing about a release -- the root-room
//     preflight writes "release=-" -- and then the records below still stand.
//   - converge.stopped is WHERE the pass stopped, by name (pc-tenant #3472): its task is
//     drawn as the step, and the role it names with it is the parenthesis beside it. Where
//     that record is present, it IS the answer -- a record that says "unknown" says the
//     play log carried no task at all, and standing the reason's class in for it is the
//     defect the record exists to end.
//   - converge.reason is the fallback, for a release whose converge predates the task
//     record: its class QUOTED, never interpreted (this build knows no class, and
//     pc-tenant's page is where a class is taught a sentence), with the role it names.
async function convergeStep(version: any = undefined) {
  const failed = CONVERGE_FAILED_RE.exec(await convergeText(CONVERGE_FAILED_FILE, CONVERGE_FAILED_MAX));
  if (failed !== null && version !== "" && [failed[2], failed[3], failed[4]].join(".") !== version) return null;
  const stopped = CONVERGE_STOPPED_RE.exec(await convergeText(CONVERGE_STOPPED_FILE, CONVERGE_STOPPED_MAX));
  const reason = CONVERGE_REASON_RE.exec(await convergeText(CONVERGE_REASON_FILE, CONVERGE_REASON_MAX));
  // NOTHING THIS BUILD CAN READ IS NO STEP AT ALL: the view keeps its old shape (null) for
  // a slice that never stopped, and the card says only what the document says.
  if (stopped === null && reason === null && failed === null) return null;
  let task = "";
  let role = "";
  if (stopped !== null) {
    // "unknown" IS NOT A TASK (pc-tenant's own refusal): the beacon writes it where the play
    // log carried no task header for the run -- a converge refused before its play, a log
    // that was cut -- and its guard arms write a parenthesised reason beside it. Both name
    // the ABSENCE of a task, so a card that drew one would name a step no run ever reached.
    if (!stopped[2].trim().startsWith("unknown")) ({ task, role } = convergeTaskSplit(stopped[2]));
  } else if (reason !== null) {
    task = reason[1];
    for (const token of (reason[2].match(/ [a-z][a-z0-9-]{0,20}=[^ \n]{1,40}/g) ?? []).slice(0, CONVERGE_PAIRS)) {
      const at = token.indexOf("=");
      if (role === "" && token.slice(1, at) === "role") role = token.slice(at + 1);
    }
  }
  // WHAT THE RECORD ITSELF DATES AND WHAT THE PASS EXITED WITH (W1, lane byoh-approve-b,
  // user-walk 2026-12-20T03:38Z on pier's own BYOH slice). The document's last_result is
  // written by the updater's RUN, and an update the EXECUTOR runs writes no document at all:
  // on pier the card named 03:00:52Z and "no-approval" -- an attempt the platform had
  // already superseded -- while the slice's own records named two later passes
  // (PCCONVERGE-FAIL rc=143 slice_browser watchdog, then rc=2 slice_pi). The rc is the
  // pass's own exit status, quoted and never interpreted, and the instant is the file's own
  // mtime: the two facts that let the card say what ACTUALLY stopped last instead of what the
  // document last recorded. A record that cannot be read keeps them empty, and the card then
  // says only what the document says, as before.
  //
  // AND THE INSTANT IS THE FAILURE'S OWN, from the record that IS the verdict: pc-tenant
  // dates a stop with converge.failed's mtime (updateConvergeFailureAt) and serves that same
  // instant as /pc-update/progress's stopped.at, so two surfaces cannot name one stop two
  // ways. A record this build cannot read whole dates nothing -- an mtime with no line to
  // vouch for it is not a fact about a failure.
  const rc = failed === null ? 0 : Number(failed[1]);
  return { task, role, rc: rc >= 1 && rc <= 255 ? rc : 0, at: failed === null ? "" : convergeAt(CONVERGE_FAILED_FILE) };
}

// convergePartial is the release whose own converge RAN AND STOPPED over a piercloud that
// still runs an older one, or "" when the slice's record cannot say it.
//
// IT IS pc-tenant's OWN RULE, LINE FOR LINE (update_serve.go's updatePartial, served to the
// door as /pc-update/progress's partial, and scripts/pc-release-update's left_part, which
// writes the ring's words): "PCREL-UPDATE-FAILED release=0.3.184 running=0.3.175 partial=yes
// rc=2 (not switched; part of 0.3.184 may be in place)". That line is written FROM this file,
// which this process already reads, so the fact needs no second source.
//
// WHY IT IS HERE (user-walk run 71, NEW-71-B, 2026-12-21 00:58Z): one failed 0.3.184 install
// was drawn on the slice's own two surfaces as two different events. home said "stopped
// partway ... what it had already set up may be left switched off"; the Updates card said
// only "did not install" and read as a clean no-op over a pass that had already rewritten
// units, installed packages and rewritten the tenant's own pi settings.
//
// It fails closed on every count a reader cannot come back from: no record, one this build
// cannot read exactly, one whose release is unknown (the root-space preflight writes "-"),
// one naming the release the slice RUNS (a boot converge that failed leaves the release in
// place unchanged), one naming a release BELOW it, and two releases written in different
// numberings -- a self-built X.Y.(base*1000+local) does not sort against a platform X.Y.Z by
// the triple alone (pc-tenant's updateOneNumbering).
async function convergePartial(running: any = undefined) {
  const failed = CONVERGE_FAILED_RE.exec(await convergeText(CONVERGE_FAILED_FILE, CONVERGE_FAILED_MAX));
  if (failed === null) return "";
  const release = [failed[2], failed[3], failed[4]].join(".");
  if (typeof running !== "string" || running === "" || release === running) return "";
  if (!oneNumbering(release, running)) return "";
  return compareVersions(release, running) > 0 ? release : "";
}

// oneNumbering reports whether two releases are written in ONE numbering: both platform
// releases, or both self-built ones. pc-tenant's updateOneNumbering, rule for rule, because
// the two readers of one record must not read the same two releases differently.
function oneNumbering(a: any = undefined, b: any = undefined) {
  const left = String(a).split(".");
  const right = String(b).split(".");
  if (left.length !== 3 || right.length !== 3) return false;
  const patchA = Number(left[2]);
  const patchB = Number(right[2]);
  if (!Number.isInteger(patchA) || !Number.isInteger(patchB)) return false;
  return (patchA >= 1000) === (patchB >= 1000);
}

// convergeAt is the instant a converge record was written, from the file itself, or "".
function convergeAt(path: any = undefined) {
  try {
    return new Date(statSync(path).mtimeMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  } catch {
    return "";
  }
}

function updateWaiting(waiting: any = undefined) {
  if (waiting === null || typeof waiting !== "object" || Array.isArray(waiting)) return null;
  if (waiting.on !== "boot-converge") return null;
  return { on: "boot-converge", since: updateStamp(waiting.since), version: updateVersion(waiting.version) };
}

const RESTART_UNLOCK = ["auto", "passkey", "unknown"];
const RESTART_SET_BY = ["default", "now", "hour", "window"];
const RESTART_OVERDUE_MS = 15 * 60 * 1000;
const UPDATED_KEEP_MS = 72 * 3600 * 1000;
function updateSummaryLine(value: any = undefined) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 240);
}

function updateRestart(restart: any = undefined, now: number = Date.now()) {
  if (restart === null || typeof restart !== "object" || Array.isArray(restart)) return null;
  const version = updateVersion(restart.version);
  const dueAt = updateStamp(restart.due_at);
  if (version === "" || dueAt === "" || !RESTART_UNLOCK.includes(restart.unlock) || !RESTART_SET_BY.includes(restart.set_by)) return null;
  const due = Date.parse(dueAt);
  const next = updateStamp(restart.window_next);
  // The release this update came FROM, when the countdown record names one: the
  // updater writes it (begin_restart's from_version) and no record it leaves
  // behind after the restart carries it, so the sentence that says an update
  // happened can name the version it came from only while the countdown stands.
  // Read with the same closed shape as every other version here.
  const fromVersion = updateVersion(restart.from_version);
  return {
    version,
    from_version: fromVersion,
    due_at: dueAt,
    remaining_seconds: Math.max(0, Math.ceil((due - now) / 1000)),
    set_by: restart.set_by,
    unlock: restart.unlock,
    summary: updateSummaryLine(restart.summary),
    window_next: next !== "" && Date.parse(next) > now ? next : "",
    overdue: now - due > RESTART_OVERDUE_MS,
  };
}

// UPDATED_CHAINS is the updater's own set of words for how well it could prove
// the chain that booted is this release's (pc-tenant's UPDATED_CHAINS): "confirmed"
// only when the chain this piercloud came from carried a different carrier, so an
// equal digest is the proof. A record that carries no word reads as "cannot say",
// which is why the card draws "Updated to" for "confirmed" and nothing else.
const UPDATED_CHAINS = ["confirmed", "unknown"];

function updateUpdated(updated: any = undefined, now: number = Date.now()) {
  if (updated === null || typeof updated !== "object" || Array.isArray(updated)) return null;
  const version = updateVersion(updated.version);
  const at = updateStamp(updated.at);
  if (version === "" || at === "") return null;
  const age = now - Date.parse(at);
  if (age < -60_000 || age > UPDATED_KEEP_MS) return null;
  return {
    version,
    at,
    summary: updateSummaryLine(updated.summary),
    // The chain, in the updater's own two words or none at all.
    chain: UPDATED_CHAINS.includes(updated.chain) ? updated.chain : "",
    // The release this update came FROM (2026-12-18): the updater writes it here
    // because the countdown record that carried it is deleted in the same step,
    // so this is the only place a surface can still read it after the restart.
    from_version: updateVersion(updated.from_version),
  };
}

// updateBooted is THE ONE DECIDER for "which release does this piercloud run" (main's ruling
// 2026-12-21, user walk run 99, NEW-99-A): the release the slice's own record says the machine
// came UP on while a fallback record stands, and the marker's release everywhere else. The
// marker is the userspace's copy -- written by the update that APPLIED, before anything boots,
// and never restored by a rollback -- so a view built from it alone can name a release nobody
// booted, which is what pier's card did ("runs version 0.3.178009, the current release" over a
// chain that came up on 0.3.175008). pc-tenant's own publication answers the same question the
// same way since its #4011 (it publishes the booted release), so the two documents a person can
// read about one machine agree.
//
// TWO LEGS, AND BOTH ARE pc-tenant's: the fall-back record's back_to while it stands (above),
// and the boot chain's own "booted" over a claim that sorts above it (updateBootedOutranks,
// #4139). The composed answer is what pc-status/6 "release" carries -- pc-tenant's
// updateRunningToPublish is that same rule, and this decider mirrors it rather than deriving a
// second answer the card and the publication could disagree about.
function updateBooted(running: any = "", fellBack: any = undefined, chain: any = undefined) {
  const backTo = fellBack !== null && fellBack !== undefined && typeof fellBack.back_to === "string"
    ? fellBack.back_to : "";
  const release = backTo !== "" && updateVersion(backTo) !== ""
    ? updateVersion(backTo)
    : typeof running === "string" ? running : "";
  return updateBootedOutranks(release, chain);
}

// THE BOOT'S OWN WORD OVER A CLAIM THAT SORTS ABOVE IT is the second half of pc-tenant's own
// decider (#4139, fcde89661, its `updateBootedOutranks`), and it is here for the reason that
// half exists: the rule above corrects the marker only while a fall-back record still stands,
// and the record is kept for three days and dropped the moment the piercloud moves past it, so
// a machine that went back once and stayed there is left with the MARKER alone -- the release
// whose chain never booted. Measured on pier's laptop slice: the marker named 0.3.178009, the
// boot came up on 0.3.175008, the record had aged out, and the card drew
// "Update available: 0.3.178009 -> 0.3.192001" over a machine running 0.3.175008 while
// pc-tenant's publication (pc-status/6 "release") had named the booted one since its #4139.
//
// The input is pc-status/11's "booted" (boot_chain.booted, BOOT_CHAIN_LIVE in
// scripts/pc-release-update): the release of the boot chain THIS boot came up on. It is read
// ONLY for this comparison, and it names no chain when it is empty -- an older updater, a
// release tree already reaped, a value outside the version grammar -- so nothing changes.
//
// ONE SHAPE IS THE OTHER WAY ROUND, and it is why this is not "always publish booted": a
// release whose userspace converged and RUNS on the chain before it, while its own chain is
// armed or waiting for the owner's passkey (chain_unapproved; pier ran 0.3.178009's userspace
// over 0.3.175008's chain for a day). There the userspace ahead of the chain is the state
// itself, the page says so, and the record says WHICH release is pending: the release that runs
// is that one. A chain record with no readable release is no record at all, which is
// pc-tenant's own fail-closed read (its updateBootChain answers nil), so the claim stands.
const UPDATE_CHAIN_HELD = ["awaiting-consent", "armed"];
function updateBootedOutranks(release: any = "", chain: any = undefined) {
  const record = chain !== null && chain !== undefined && typeof chain === "object"
    && !Array.isArray(chain) && updateVersion(chain.version) !== "" ? chain : null;
  const booted = record === null ? "" : updateVersion(record.booted);
  if (booted === "" || typeof release !== "string" || release === "") return release;
  if (compareVersions(release, booted) <= 0) return release;
  if (record.version === release && UPDATE_CHAIN_HELD.includes(record.outcome)) return release;
  return booted;
}

// updateFellBack reads the one record that says a restart came up on the chain this
// piercloud ran BEFORE: the update did not take (user-walk run 48, NEW-1, Pier's own
// laptop slice pier, 2026-12-20 17:04:22Z, and the door's own fix in pc-tenant
// f122acec). The updater writes it as {"version": the release that did not take,
// "back_to": the one the chain came up on, "at": when}; pc-tenant serves the same
// record as phase "fellback" with running already corrected to the booted release.
//
// WHAT IS NOT A RECORD: a version that is not one, a back_to that is not a version,
// an instant no clock can vouch for, and one older than the "Updated to" line's own
// keep window (a fallback nobody is on any more is history, not news).
//
// AND TWO SHAPES A RECORD CAN HAVE AND STILL NOT BE THE MOVE ON SCREEN, both of them
// pc-tenant's own rule (update_restart.go, updateFallbackFor), so the two surfaces
// answer one question one way:
//   - the piercloud has APPLIED PAST it: a release above the record's version runs,
//     so the record describes a move nobody is on;
//   - the record NAMES THE RELEASE THAT RUNS and names no other chain: one number is never
//     both the move that failed and the one that boots (pc-control #2354's sentence, one
//     surface over), so with nothing else to name that shape is the chain's fault and not a
//     move. WHERE back_to NAMES ANOTHER RELEASE THE RECORD STANDS: the userspace applied and
//     the chain came up on the release before it, so back_to is what runs (updateBooted) and
//     the record is the move's own account of the chain (main's ruling, 2026-12-21).
function updateFellBack(fell: any = undefined, running: any = "", now: number = Date.now()) {
  if (fell === null || typeof fell !== "object" || Array.isArray(fell)) return null;
  const version = updateVersion(fell.version);
  if (version === "") return null;
  // "" is the older updater's own answer for "a release it cannot name", and pc-tenant
  // draws it as "the version it had": it is a record, not a missing field.
  const backTo = fell.back_to === undefined || fell.back_to === null || fell.back_to === ""
    ? "" : updateVersion(fell.back_to);
  if (backTo === "" && typeof fell.back_to === "string" && fell.back_to !== "") return null;
  const at = updateStamp(fell.at);
  if (at === "") return null;
  const age = now - Date.parse(at);
  if (age < -60_000 || age > UPDATED_KEEP_MS) return null;
  const runs = typeof running === "string" ? running : "";
  // ONE NUMBER IS NEVER BOTH THE MOVE THAT FAILED AND THE ONE THAT BOOTS (pc-control
  // #2354). A record naming the release that runs is the mixed state -- the userspace
  // applied and the chain did not -- and with the two-version display deleted (owner ruling
  // 2026-12-21 02:16Z) there is no sentence that prints both.
  //
  // ... AND WHEN THE RECORD NAMES THE OTHER CHAIN, THE RECORD IS THE MOVE (main's ruling
  // 2026-12-21, user walk run 99, NEW-99-A, pier: the userspace applied 0.3.178009, the
  // restart came up on 0.3.175008, and the card read "runs version 0.3.178009, the current
  // release" while the door said the release it names had been rolled back). ONE DECIDER,
  // WHOSE INPUT IS THE BOOTED RELEASE: back_to is the release the machine came up on, so a
  // record that names a DIFFERENT release there is this card's account of the chain, and the
  // version it "runs" is back_to (updateBooted below), never the marker. Nothing prints two
  // versions: the release named is the booted one, and the release that did not take is the
  // sentence's subject.
  //
  // A record with NO back_to has no other release to name, and the marker's release is
  // therefore the only one there is: that shape stays the chain's fault (boot_chain.outcome,
  // and from pc-tenant #3914 the document's own "chain_unapproved" state), never a move.
  if (runs !== "" && runs === version && (backTo === "" || backTo === version)) return null;
  if (runs !== "" && compareVersions(runs, version) > 0) return null;
  return { version, back_to: backTo, at };
}

// The converge's own record that a run is under way ("release=<v>
// started=<RFC3339>", scripts/002-converge) and the instant its progress line
// was written: the two facts the estimate is measured from.
//
// THE CEILING IS pc-tenant'S OWN (updateRunCeiling, 29 minutes: pc-host's
// ReleaseConvergeBound, two guest passes plus a margin). A marker left behind by a
// run killed where no trap reaches it stops being a run at the same instant the
// host has already refused that converge, so a stale file cannot make this card
// claim an install for ever.
const CONVERGE_RUNNING = process.env.PC_CONVERGE_RUNNING_FILE || "/run/pc-boot/converge-running";
const CONVERGE_RUNNING_MAX = 96;
const CONVERGE_RUNNING_RE = /^release=([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}) started=([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)\n?$/;
const CONVERGE_RUNNING_CEILING_MS = 29 * 60 * 1000;
function convergeRun(now: number = Date.now()) {
  let text = "";
  try {
    text = readFileSync(CONVERGE_RUNNING, "utf8").slice(0, CONVERGE_RUNNING_MAX);
  } catch {
    return null;
  }
  const match = CONVERGE_RUNNING_RE.exec(text);
  if (match === null) return null;
  const started = Date.parse(match[2]);
  if (!Number.isFinite(started) || started > now) return null;
  if (now - started > CONVERGE_RUNNING_CEILING_MS) return null;
  return { version: updateVersion(match[1]), started: match[2] };
}
// THE CONVERGE'S OWN END, AND THE DOCUMENT'S STALE "applying" (BYOH canary,
// 2026-12-19, lane canary-ux, slice-45925eed85f5, release 0.3.168002 -- and measured
// again the same evening by lane byoh-canary-h on 0.3.169002). After PCCONVERGE-OK the
// card went on saying "Preparing 0.3.169002" over a piercloud whose converge had ended,
// and it said so until the tab was reloaded. The document's state is written by the
// updater's RUN, and a run that converged green has finished its work while its document
// still says "applying" -- on a BYOH piercloud the next run that would rewrite it is the
// boot timer or the hourly tick, so "until the next run" can be an hour.
//
// The proof is the one pc-install's own page already reads (agent/cmd/pc-install,
// updateApplyEnded): pc-first-boot --update writes /var/lib/pc-slice/release.current
// INSIDE the block that runs only after 002-converge returned zero, so a release.current
// naming the release the document says it is applying is that apply's converge ending
// green. Nothing else is inferred: an unreadable or absent record is no answer (the card
// keeps the document's word), and a record naming another release is not this apply's.
const RELEASE_CURRENT = process.env.PC_RELEASE_CURRENT_FILE || "/var/lib/pc-slice/release.current";
function convergeEnded(applying: any) {
  const version = typeof applying === "string" ? updateVersion(applying) : "";
  if (version === "") return "";
  let text = "";
  try {
    text = readFileSync(RELEASE_CURRENT, "utf8").slice(0, 64);
  } catch {
    return "";
  }
  return updateVersion(text.trim()) === version ? version : "";
}

// A RUN THAT IS ONLY THE REPLAY OF THE RELEASE THIS PIERCLOUD ALREADY RUNS IS NOT AN
// INSTALL (pc-install's own updateRunOnScreen, update_serve.go). Every boot after an
// update re-converges the release it booted and writes the same record, so a reader
// that took the record at its word would draw "Installing 0.3.170002" about the
// version the tenant is already on -- the same kind of lie as the wrong release, in
// the other direction. An install is a converge of a release this slice does NOT run,
// or one the updater's own document says it is applying; anything else keeps the
// word the card had.
function convergeRunOnScreen(run: any = undefined, running: any = undefined, state: any = undefined) {
  if (run === null || typeof run !== "object") return null;
  if (typeof run.version !== "string" || run.version === "") return null;
  if (run.version === updateVersion(running) && state !== "applying") return null;
  return run;
}

function convergeTimes() {
  const run = convergeRun();
  let stepAt = NaN;
  try {
    stepAt = statSync(CONVERGE_PROGRESS).mtimeMs;
  } catch { /* no position */ }
  return { started: run === null ? NaN : Date.parse(run.started), stepAt };
}

// updateFigures is the progress bar: the phase, the percent and the seconds
// left, from the converge's own count and instants and nothing else. The
// percent counts finished roles (step N of M is running) and never reads 0 or
// 100 while a run is under way; the estimate is the measured time per finished
// role times the roles left, and is absent until one role has finished.
//
// THE COUNT IS FINISHED ROLES IN THE WHOLE RUN, NOT IN ONE PASS (F5, lane
// canary-ux, 2026-12-19, the same canary: the converge ran the play TWICE, and
// every pass starts its own count at 1). Read one pass at a time the card lost
// two thirds of its bar at the boundary -- 32 of 32, then 11 of 32 -- and its
// estimate said about 0 minutes left over the 32 roles a second pass still had to
// run. With the pass pair known, the finished count is (pass-1)*of + step - 1 out
// of passes*of, so the bar only ever moves forward and the estimate covers what is
// really left; the clamp (never 0, never 100 while a run is under way) and the
// arithmetic (the run's own start against the progress line's own mtime) are
// unchanged, and a line that names no pass is counted exactly as it was before.
function updateFigures(view: any, progress: any, times: any, now: number = Date.now()) {
  if (view.restart !== null && view.restart !== undefined) {
    return { phase: view.restart.remaining_seconds === 0 ? "restarting" : "ready", percent: 100, eta_seconds: 0 };
  }
  if (view.state === "applying" && progress !== null && progress !== undefined) {
    // THE HALF COMES FIRST, BECAUSE IT IS THE ONE THE PAGE COUNTS (pc-tenant's
    // updateParts: done = (part-1)*of + step-1 out of parts*of). A full pass is two
    // ansible invocations and each writes step=1..of, so read one half at a time the
    // bar starts the second half at 1 of 33 after ending the first at 33 of 33 — the
    // same backwards jump the pass pair was read for, one field later. The pass pair
    // is the fallback for a converge that names a retry and no half, and no pair at
    // all is the count every reader here could see before either field existed.
    const half = Number.isInteger(progress.part) && Number.isInteger(progress.parts)
      && progress.part >= 1 && progress.parts >= 2 && progress.part <= progress.parts;
    const paired = Number.isInteger(progress.pass) && Number.isInteger(progress.passes)
      && progress.pass >= 1 && progress.passes >= 1 && progress.pass <= progress.passes;
    const done = half ? (progress.part - 1) * progress.of + progress.step - 1
      : paired ? (progress.pass - 1) * progress.of + progress.step - 1
        : progress.step - 1;
    const total = half ? progress.parts * progress.of : paired ? progress.passes * progress.of : progress.of;
    const percent = Math.min(99, Math.max(1, Math.floor((100 * done) / total)));
    let eta = 0;
    if (done > 0 && Number.isFinite(times?.started) && Number.isFinite(times?.stepAt) && times.stepAt > times.started) {
      const per = (times.stepAt - times.started) / done;
      eta = Math.max(0, Math.round((per * (total - done) - (now - times.stepAt)) / 1000));
    }
    return { phase: "installing", percent, eta_seconds: eta };
  }
  if (view.state === "applying" || view.waiting !== null && view.waiting !== undefined) {
    return { phase: "preparing", percent: 0, eta_seconds: 0 };
  }
  // AN UPDATE THAT WENT BACK IS DRAWN BEFORE "updated", AND INSTEAD OF IT: a record
  // that says the chain came up on the release before can never also be this page
  // claiming the piercloud runs the one that did not take (pc-tenant's own order in
  // updateFigures, and design note 2026-12-17 section 6). Nothing is in progress, so
  // the bar is absent rather than dashed.
  if (view.fell_back !== null && view.fell_back !== undefined && view.state !== "applying") {
    return { phase: "fellback", percent: 0, eta_seconds: 0 };
  }
  if (view.updated !== null && view.updated !== undefined && view.updated.version === view.running) {
    return { phase: "updated", percent: 100, eta_seconds: 0 };
  }
  return { phase: "", percent: 0, eta_seconds: 0 };
}

// THE RELEASE THE UPDATER HAS STOPPED TRYING BY ITSELF (2026-12-20, user-walk N6 on
// Pier's own BYOH slice). pc-release-update's held_line writes "held": {version,
// manifest_sha256, reason, at} the first time a clock refuses to relaunch a staged release,
// and its reason word is the closed set below. It is the ONE fact that says a saved window
// will NOT install the release by itself: the tool's own words are "an attempt ran against
// this staged release and did not switch the slice, so no clock relaunches it: the next
// attempt needs a new release staged or the owner's next press". Until this reader existed
// the card promised "it installs by itself in your window" over exactly that record, and the
// window's own attempt had already failed hours earlier.
const UPDATE_HELD_REASONS = ["attempt-failed"];

function updateHeld(value: any = undefined) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const version = updateVersion(value.version);
  const reason = UPDATE_HELD_REASONS.includes(value.reason) ? value.reason : "";
  const at = updateStamp(value.at);
  // A hold the document cannot date or name is not one this card will draw: the reason and
  // the release are the whole claim, and the instant is what tells this hold from the last one.
  if (version === "" || reason === "" || at === "") return null;
  return { version, reason, at };
}

// updateWithdrawn is THE SLICE'S OWN RECORD THAT A RELEASE WAS TAKEN BACK (user-walk run 69,
// NEW-69-A/NEW-68-A, 2026-12-21). Until this field existed the only withdrawal any surface
// could read was the CONSOLE's answer (pc-control's intent, read by this plugin's server half
// over the network), so a card whose platform read failed -- and every card inside the hour
// between a withdraw and pc-release-update's next run -- went on offering the withdrawn
// release with a live Approve. On tutto and test the card drew "Update available: 0.3.175 ->
// 0.3.183" for nineteen minutes after the platform had taken 0.3.183 back.
//
// The record is the WRITER'S, and it carries the one sentence so no reader can word the same
// withdrawal a second way: pc-release-update composes it (it is the process that knows which
// release the platform withdrew and which one this piercloud therefore keeps) and both
// surfaces print it verbatim -- this card and pc-tenant's own door, which draws the same block
// off the same document.
//
// Strict, like every other field of this document: a release in the platform's three-part
// shape, one sentence, an instant this build can parse. A block that is not that shape is not
// a withdrawal this card may act on, and "no withdrawal" is exactly today's card.
function updateWithdrawn(value: any = undefined) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const version = updateVersion(value.version);
  const said = updateText(value.said);
  const at = updateStamp(value.at);
  if (version === "" || said === "" || at === "") return null;
  const running = updateVersion(value.running);
  return { version, running: running === version ? "" : running, at, said };
}

// A RUN THAT ENDED WITHOUT APPLYING ITS RELEASE (user-walk run 81, NEW-81-B, tenant tutto,
// 2026-12-21 04:32Z; pc-tenant #4003 963ab0242, whose update_run.go this reader mirrors fold
// for fold).
//
// tutto's 0.3.186 update was launched by the STAGED 0.3.183's own updater. That release's
// tools staged and verified 0.3.186, were never asked again, and the run ended
//
//	PCREL-NOT-APPLIED 0.3.186 launched reason=no-intent; ...
//	PCREL-UPDATE-END rc=3
//
// -- applying nothing, and writing nothing into the document this card reads. So the document
// went on reading state=staged with 0.3.183 staged above 0.3.175 running, the console's own
// answer ({"state":"available","to":"0.3.186","last_attempt":{...,"retry":true}}) vouched for a
// retry, and this card drew "Update available: 0.3.175 -> 0.3.186 / Approve the update" over a
// run that had already exited. The run's ending is now a record in the same document (lane
// staged-intent owns the writer, shape agreed with the door), and this is its reader.
//
// WHAT IT IS NOT: the door's SECOND source. update_run.go falls back to `systemctl show` for
// a run that died before it could write; this artifact makes no systemd read at all (every
// read here is a file, or the console's public answer), so a document that carries no record
// answers null and the card says nothing it cannot vouch for. The door, which can ask the
// unit, names that ending -- the one half of this fact this surface leaves to the page that
// owns it.
const UPDATE_RUN_RESULTS = ["applied", "unapplied", "failed"];
// The tool's own UNAPPLIED_EXIT (scripts/pc-release-update): "not a fault of this tool (a 1 is)
// and not success either".
const UPDATE_RUN_UNAPPLIED_EXIT = 3;

/** updateRunResultWord is an ending in the two words this card has sentences for, or "" for an
 * ending it cannot place: "applied" is the news and not this record, and a writer that named
 * nothing at all still leaves rc -- 0 is a decision or an apply, 3 is the tool's unapplied
 * class, and anything else is a fault. */
function updateRunResultWord(result: any = undefined, rc: any = undefined) {
  if (typeof result === "string" && UPDATE_RUN_RESULTS.includes(result)) return result;
  if (result === "faulted") return "failed";
  // THE TOOL'S OWN EXIT CLASSES, folded the way the door folds them (runResultWord): 0 is a
  // decision or an apply, 3 is UNAPPLIED_EXIT, and anything else is a fault. This reader accepts
  // ANY integer for the last class -- a negative one included -- because the door's Go int accepts
  // it and two readers of one record may not read one value two ways; a value that is not an
  // integer at all is no exit status, and an ending with neither a word nor a status is one this
  // build does not place.
  if (typeof rc !== "number" || !Number.isInteger(rc)) return "";
  if (rc === 0) return "";
  return rc === UPDATE_RUN_UNAPPLIED_EXIT ? "unapplied" : "failed";
}

/** updateRunReason keeps a reason to the shape a reason has on this ring (update_run.go's
 * runReasonWord): one word, lower case, digits and dashes. Anything else answers "" -- the card
 * then says its generic sentence and quotes nothing, and no press is withheld on a word this
 * build cannot read. A reason is the writer's word, and a reader that tidied one would be
 * writing it. */
function updateRunReason(reason: any = undefined) {
  if (typeof reason !== "string" || reason === "" || reason.length > 32) return "";
  return /^[a-z0-9-]+$/.test(reason) ? reason : "";
}

/** updateRunEnd is the writer's run_end as this card will draw it, or null where the document
 * carries no ending this build can place. Each field is validated on its own: a reason or a
 * release this build cannot read is dropped rather than mapped, and the release the run applied
 * nothing of is kept only where the word is a release this card would print. */
function updateRunEnd(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const result = updateRunResultWord(raw.result, raw.rc);
  if (result === "") return null;
  // WHAT THE VIEW CARRIES IS WHAT THE CARD DRAWS. `rc` is read above, where it decides a record
  // with no result word, and it is not served: the door prints it in its technical-details
  // disclosure, and this card has none (the rule NEW-61 applied to the converge's step). `launched`
  // is the same shape -- the door's "the version whose updater ran" row, machinery this surface has
  // nowhere to put -- and a field the card does not draw is not a field it carries.
  //
  // The instant is read by this file's own stamp rule (updateStamp: an instant no clock can parse is
  // no instant), which is looser than the door's strict RFC 3339: every other instant this card
  // draws goes through that same rule, and one field may not date itself by a second one.
  return {
    result,
    reason: updateRunReason(raw.reason),
    ended_at: updateStamp(raw.ended_at),
    candidate: updateVersion(raw.candidate),
  };
}

/** runEndSnapshot reads the ending pc-install persisted for this card, or null. The same
 * discipline as the document read above and for the same reason: a record this card may not
 * open, one that is not a regular file, one too big to be a record and one that is not JSON are
 * each no ending at all, and none of them is an error the card would draw. */
// updateStory is the decider's ONE story as this card will render it, or null
// where the file is absent, unreadable or not a shape this build can vouch for.
// Text is carried verbatim: this reader maps no word, adds no full stop and
// invents no sentence. Facts are diagnosis for the decider, never a branch here,
// so they are carried untouched and the app never reads them.
export function updateStoryView(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.state !== "string" || !UPDATE_STORY_STATE_RE.test(raw.state)) return null;
  if (typeof raw.headline !== "string" || raw.headline === "" || raw.headline.length > UPDATE_STORY_HEADLINE_MAX) return null;
  if (raw.version !== undefined && (typeof raw.version !== "string" || updateVersion(raw.version) === "")) return null;
  if (!Array.isArray(raw.sentences) || raw.sentences.length > UPDATE_STORY_SENTENCES_MAX) return null;
  const sentences: string[] = [];
  for (const line of raw.sentences) {
    if (typeof line !== "string" || line.length > UPDATE_STORY_SENTENCE_MAX) return null;
    sentences.push(line);
  }
  let action: any = null;
  if (raw.action !== undefined && raw.action !== null) {
    if (typeof raw.action !== "object" || Array.isArray(raw.action)) return null;
    if (!UPDATE_STORY_ACTIONS.includes(raw.action.kind)) return null;
    if (typeof raw.action.label !== "string" || raw.action.label === "" || raw.action.label.length > UPDATE_STORY_LABEL_MAX) return null;
    if (typeof raw.action.version !== "string" || updateVersion(raw.action.version) === "") return null;
    action = { kind: raw.action.kind, label: raw.action.label, version: raw.action.version };
  }
  const story: any = { state: raw.state };
  if (raw.version !== undefined) story.version = raw.version;
  story.headline = raw.headline;
  story.sentences = sentences;
  story.action = action;
  if (raw.facts !== undefined && raw.facts !== null && typeof raw.facts === "object" && !Array.isArray(raw.facts)) {
    story.facts = raw.facts;
  }
  return story;
}

// storySnapshot reads the decider's persisted story with the same discipline as
// the document and run-end reads above: regular file, bounded, JSON, and no
// error a card would draw. Anything else is no story at all (fail closed).
async function storySnapshot() {
  let fh;
  try {
    fh = await open(UPDATE_STORY, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = await fh.stat();
    if (!info.isFile() || info.size > UPDATE_STORY_MAX) return null;
    const text = await fh.readFile("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

// moveSnapshot reads the decider's move with the story's own discipline.
async function moveSnapshot() {
  let fh;
  try {
    fh = await open(UPDATE_MOVE, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = await fh.stat();
    if (!info.isFile() || info.size > UPDATE_MOVE_MAX) return null;
    const text = await fh.readFile("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

// updateMoveView is that file as this card can vouch for it: a count with its own bound, or
// the part in the slice's words, or the finished moment -- and null where it says none of
// them. A field over its bound or of the wrong type is no field, and a move that ends up
// empty is no move (fail closed: the pages then draw what they drew before it existed).
export function updateMoveView(raw: any = undefined) {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return null;
  const step = Number.isInteger(raw.step) && raw.step > 0 ? raw.step : 0;
  const of = step > 0 && Number.isInteger(raw.of) && raw.of >= step ? raw.of : 0;
  const said = typeof raw.said === "string" && raw.said.trim() !== "" && raw.said.trim().length <= UPDATE_MOVE_SAID_MAX
    ? raw.said.trim() : "";
  const done = updateVersion(raw.done);
  const age = typeof raw.age === "string" && raw.age.trim() !== "" && raw.age.trim().length <= UPDATE_MOVE_AGE_MAX
    ? raw.age.trim() : "";
  if (of > 0) return { step, of };
  if (said !== "") return { said };
  if (done !== "" && age !== "") return { done, age };
  return null;
}

async function runEndSnapshot() {
  let fh;
  try {
    fh = await open(UPDATE_RUN_END, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const info = await fh.stat();
    if (!info.isFile() || info.size > UPDATE_RUN_END_MAX) return null;
    const text = await fh.readFile("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

function updatesView(doc: any = undefined, problem: any = undefined, boot_id: any = "", passSchedule: any = undefined) {
  const unreadable = {
    state: "unreadable", running: "", offers: [], window: null, window_set: null, held: null,
    // This boot's own id, read where the snapshot was built: the card draws the
    // boot chain's live verdict only when it names this one. "" is a read that
    // failed (or a view built without one), and it matches no verdict.
    boot_id: typeof boot_id === "string" ? boot_id : "",
    release_restart: false, release_restart_set: null,
    // Not the person's own machine until the document says so: a card that
    // guessed would stop offering an approval it should have offered.
    own_machine: false,
    restart_owed: false, boot_chain: null, switched_off: [], last_result: null, generated_at: "", patch: null,
    waiting: null, attempt_started: "", restart: null, updated: null, fell_back: null, converge: null,
    converge_running: null,
    // No run's ending was read: a document this build could not vouch for says nothing about a
    // run that ended (see updateRunEnd).
    run: null,
    // No decider story was read: this card composes no update-state story of its own from a
    // record it could not vouch for (see updateStoryView).
    story: null,
    // No withdrawal was read: a document this build could not vouch for withdraws nothing.
    withdrawn: null,
    // No release's pass ran and stopped: a document this build could not vouch for leaves
    // nothing switched off that it would say.
    partial: "",
    // One closed word, or "": why this page could not read the record, so the card
    // can say which of the four it is instead of one sentence with the wrong advice.
    unreadable_reason: UPDATE_READ_REASONS.includes(problem) ? problem : "",
  };
  if (problem !== undefined && problem !== "") return unreadable;
  if (doc === null) return { ...unreadable, state: "never_checked" };
  if (doc === undefined || typeof doc !== "object" || Array.isArray(doc) || doc.v !== 1) return unreadable;
  // A STATE WORD THIS BUILD DOES NOT KNOW IS NOT A REASON TO THROW THE DOCUMENT AWAY: the
  // view is built from the facts the document carries and the word it could not read is
  // named in unreadable_reason, so no surface claims anything the record does not say and
  // none of them goes blank while the running release, the attempt and the offer are right
  // there. "unreadable" is the one word the app knows means "nothing here is a claim about
  // the move", and every up-to-date arm requires the document's own word.
  const knownState = UPDATE_STATES.includes(doc.state) ? doc.state : "unreadable";
  // THE MARKER: the release the userspace's own /var/lib/pc-slice/release.current names. It is
  // written by the update that APPLIED, before anything boots, and a rollback never restores
  // it -- so on the one machine this matters for it is the release that did NOT take.
  const marker = doc.running !== null && typeof doc.running === "object" && !Array.isArray(doc.running)
    ? updateVersion(doc.running.version) : "";
  // THE UPDATE THAT WENT BACK, read before the offers because it changes them: the
  // release that did not take is still staged above what runs (that is what makes the
  // next press retry it), and it is never offered again -- the door draws no press over
  // it either (pc-tenant f122acec), and a version is never re-issued (owner ruling
  // 2026-12-20): a slice that fell back gets its fix as a HIGHER release.
  // THE BOOT CHAIN, READ ONCE: the decider below needs its "booted" (pc-status/11) and the view
  // draws the rest, and two reads of one record are two answers waiting to disagree.
  const chain = updateBootChain(doc.boot_chain);
  const fellBack = updateFellBack(doc.fell_back, marker, Date.now());
  // ... AND THE RELEASE THIS PIERCLOUD RUNS IS THE ONE THAT BOOTED (see updateFellBack, and
  // main's ruling of 2026-12-21 above). The record answers where it stands, the marker
  // everywhere else: one decider, and every sentence below is built from its answer, so no
  // surface can name a second release of its own.
  const running = updateBooted(marker, fellBack, chain);
  const offers = [];
  const staged = updateOffer(doc.staged, "release");
  // An offer that is not above the running version is not one the root tool
  // would apply, so the card does not raise it. With no running version the
  // card cannot judge, so the offer stands.
  const retried = (offer: any) => fellBack === null || offer.version !== fellBack.version;
  if (staged !== null && retried(staged) && (running === "" || compareVersions(staged.version, running) > 0)) offers.push(staged);
  const boot = updateOffer(doc.boot, "boot-image");
  if (boot !== null && retried(boot) && running !== "" && compareVersions(boot.version, running) > 0) offers.push(boot);
  const lastRaw = doc.last_result !== null && typeof doc.last_result === "object" && !Array.isArray(doc.last_result)
    ? doc.last_result : null;
  const view = {
    state: knownState,
    // Why this page could not vouch for the whole document, when it could not: a read that
    // failed (the reasons above) or a half of the shape this build does not know. "" is a
    // document it read whole.
    unreadable_reason: knownState === "unreadable"
      ? "state" : UPDATE_READ_REASONS.includes(problem) ? problem : "",
    running,
    // The release the document says it is APPLYING, which is the staged one for as
    // long as the apply runs (pc-release-update's apply_staged keeps it until
    // claim_applied clears it). "" when nothing is staged.
    applying: staged !== null ? staged.version : "",
    boot_id: typeof boot_id === "string" ? boot_id : "",
    offers: offers.slice(0, UPDATE_OFFERS),
    window: updateWindow(doc.window),
    window_set: doc.window_set !== null && typeof doc.window_set === "object" && !Array.isArray(doc.window_set)
      && updateStamp(doc.window_set.at) !== "" ? { at: updateStamp(doc.window_set.at) } : null,
    // The release the updater stopped relaunching by itself, in its own words (updateHeld).
    // A document that does not carry it answers null, which is "no such record", never "the
    // window is still trying": the card says nothing it cannot read.
    held: updateHeld(doc.held),
    // THE RELEASE THIS PIERCLOUD'S OWN RECORD SAYS WAS TAKEN BACK, with the one sentence that
    // says so, written where the withdrawal was learned (see updateWithdrawn).
    withdrawn: updateWithdrawn(doc.withdrawn),
    // The owner's own answer to "restart for piercloud updates in my window"
    // . The document carries it only when it is ON, and the
    // absence is the answer: off. Nothing here defaults it to true.
    release_restart: doc.release_restart === true,
    release_restart_set: doc.release_restart_set !== null && typeof doc.release_restart_set === "object"
      && !Array.isArray(doc.release_restart_set) && updateStamp(doc.release_restart_set.at) !== ""
      ? { at: updateStamp(doc.release_restart_set.at) } : null,
    restart_owed: doc.restart_owed === true,
    // WHETHER THIS PIERCLOUD RUNS ON A MACHINE OF THE PERSON'S OWN, read from the
    // updater's own document (pc-tenant #3418 writes it from one stat of the machine
    // key's partition). True only for a literal true: an updater older than the word
    // writes no such key, and "not the person's own machine" is the answer that keeps
    // today's card.
    own_machine: doc.own_machine === true,
    // What became of the boot chain this release brought: absent when the release
    // brought none (or an updater older than the arm wrote the document), which is
    // also the fail-closed answer -- an absent record makes no claim either way.
    boot_chain: chain,
    switched_off: Array.isArray(doc.switched_off)
      ? doc.switched_off.filter((unit: any) => typeof unit === "string" && unit !== "").slice(0, 4).map(updateText) : [],
    last_result: lastRaw === null ? null : {
      action: UPDATE_RESULT_ACTIONS.includes(lastRaw.action) ? lastRaw.action : "",
      version: updateVersion(lastRaw.version),
      at: updateStamp(lastRaw.at),
      // "interrupted" is the root tool's own distinction for an attempt whose
      // run was killed between "applying" and its verdict (pc-release-update's
      // settle_applying: the run is gone, nothing was switched, the release stays
      // staged). It is a failure the tenant must be able to read, and a card that
      // dropped the word would draw a run that "did not finish" for one that was
      // cut off.
      // "restarting" is do_restart's own word for the moment a restart is under
      // way (pc-release-update writes it with last_result.detail "restarting to
      // finish the update"). Dropping it left the outcome empty, and the card then
      // fell through to last_result.detail and drew the updater's log line under
      // the restart toggle (owner report 2026-12-18 20:17Z, pier-laptop).
      outcome: ["applied", "failed", "interrupted", "restarted", "restarting"].includes(lastRaw.outcome) ? lastRaw.outcome : "",
      detail: updateText(lastRaw.detail),
    },
    generated_at: updateStamp(doc.generated_at),
    patch: updatePatch(doc.apt, doc.patch_restart, passSchedule === undefined ? installPassSchedule("") : passSchedule, (updateWindow(doc.window) || { timezone: "" }).timezone),
    // The root tool's own word that an approved update is owed but waits for
    // the piercloud's start-up work to end (pc-tenant one-approval-update):
    // the card says it waits instead of claiming an install that is not
    // running. Only the one shape the root tool writes is read.
    waiting: updateWaiting(doc.waiting),
    // The countdown to the restart that finishes an approved update, and the
    // update that restart finished: the root tool's own records, with the
    // seconds left counted here on the slice's clock (every surface reads the
    // same instant, so every surface shows the same seconds).
    restart: updateRestart(doc.restart, Date.now()),
    updated: updateUpdated(doc.updated, Date.now()),
    // The update the restart did not finish: what did not take, what the chain came up
    // on, and when. null is the ordinary slice, and it is what every document written
    // before pc-release-update recorded the fallback answers.
    fell_back: fellBack,
    // When the running attempt began: the attempt record's own started_at,
    // never the document's generated_at (a run that only re-wrote the document
    // is not an install that started then).
    attempt_started: doc.attempt !== null && typeof doc.attempt === "object" && !Array.isArray(doc.attempt)
      && doc.attempt.outcome === "running" ? updateStamp(doc.attempt.started_at) : "",
    // The step a FAILED attempt stopped at, filled in by the handler below from
    // the converge's own records and null everywhere else: a run under way, a
    // settled slice and a document this build cannot vouch for claim no step.
    converge: null,
    // A CONVERGE THAT IS RUNNING NOW, from the converge's own "a run is under way"
    // record and never from the document's word about the last attempt (the
    // executor's converge writes no updater document at all, so on a slice the
    // platform is moving the document can say "failed" for hours while a run is in
    // flight -- measured on home.pier.piercloud.net, 2026-12-19 10:05Z: step 16 of
    // 32 on the slice's own page, "did not finish ... approve it again" on this card,
    // and a live retry drawn over it).
    converge_running: null,
    // THE RUN THAT WAS GOING TO INSTALL THIS RELEASE, AND WHAT BECAME OF IT (NEW-81-B): the
    // writer's run_end, read here so the card can say a run ended without applying before it
    // says the update is available. null is the ordinary slice -- and every document written
    // before the writer kept the record.
    run: updateRunEnd(doc.run_end),
  };
  // A staged state with no offer the card could show is not a state the root
  // tool writes; saying "up to date" about it would be the one lie this card
  // must never print.
  // THE TWO HALVES A DOCUMENT CAN SAY AND THIS BUILD CANNOT VOUCH FOR KEEP THEIR FACTS AND
  // LOSE THEIR CLAIMS: the view is the one just built, marked unreadable with the half that
  // did not read. A blank shape here is what made tutto's card one bare sentence while its
  // running release, its failed attempt and its offer had all been read (user-walk run 50).
  if (view.state === "staged" && view.offers.length === 0) return { ...view, state: "unreadable", unreadable_reason: "offer" };
  // ... AND THE OTHER STATE THAT NAMES A MOVE: "fell_back" with no record this build can
  // vouch for is not a document the updater writes, and falling through would print "up to
  // date" over a move that went back -- the one lie this card must never print.
  if (view.state === "fell_back" && view.fell_back === null) return { ...view, state: "unreadable", unreadable_reason: "state" };
  return view;
}

// ---------------------------------------------------------- the platform's offer ----
//
// THE RECORD THIS CARD DRAWS IS THE SLICE'S OWN, AND THE OFFER IS NOT ON IT (user-walk
// 2026-12-20, run 29, V1). /var/lib/pc-update/update-status.json is what the slice's
// updater has staged, applied or failed; a release the PLATFORM offers before the tenant
// has approved it is not staged anywhere on the slice, so the document cannot carry it.
// It lives in one place: pc-control's public GET /pc-update/intent?alias=<alias>, the
// answer the piercloud's own approval page reads (pc-tenant's
// agent/cmd/pc-install/update_page.html, intentURL()). Measured on home.test and
// home.tutto at 11:46Z that morning, in the same minute: the door drew "Version 0.3.175
// is available. [Approve with your passkey]", the console drew "Version 0.3.175 is ready
// for your approval", the sidebar card drew "Updated to 0.3.170." and the Updates page
// drew "Your piercloud runs version 0.3.170. It is up to date." -- and 0.3.175 was the
// truth. A card that never reads the offer says "up to date" over the one question the
// person opened it to answer.
//
// WHY THE READ IS HERE AND NOT IN THE PAGE: the console sets CORS for exactly one origin,
// https://id.<alias>.<zone> (pc-control's internal/web/pc_update.go, "All three set CORS
// for exactly one origin"), which is the door's own name. This plugin's page runs on
// home.<alias>.<zone>, so a browser read from it is refused by the browser before the
// answer is ever seen. The plugin's server half has no such rule, and the endpoint is
// public by design (its answer is release names, a generation and boot-file digests).
//
// WHAT THIS READ MAY COST: nothing on the card's first paint beyond a cache miss, and a
// cache miss is bounded at UPDATE_INTENT_TIMEOUT_MS and runs BESIDE the document read
// (Promise.all in the handler), never before it. The answer is cached for
// UPDATE_INTENT_TTL_MS, so a page's own re-reads (60 s while an offer stands, 5 s while
// an install runs) are file reads again. A stale cache is drawn while it refreshes: a
// read that is late is never a card that waits.
//
// ... AND A READ THAT DID NOT HAPPEN MAKES NO CLAIM: every failure -- no alias, a name
// this build may not put in a URL, an HTTP error, a body this build cannot read, a
// timeout -- is the one state "unknown", and the card keeps the slice's own record for
// its line. That is the limit worth saying out loud: the card suppresses "the current
// release" when the platform ANSWERED with an offer, and a platform that did not answer
// leaves the last thing the slice itself knew standing, exactly as every other read in
// this plugin does.
const UPDATE_INTENT_URL = (typeof process.env.PC_UPDATE_INTENT_URL === "string"
  ? process.env.PC_UPDATE_INTENT_URL.trim() : "") || "https://console.piercloud.net/pc-update/intent";
// One page's own read of an endpoint that answers two release names. Two seconds is the
// door page's own budget for the same answer (its intent fetch), and it is a ceiling,
// not a pace: a warm cache answers in the same tick.
const UPDATE_INTENT_TIMEOUT_MS = 2000;
const UPDATE_INTENT_TTL_MS = 30_000;
// A PAGE THAT HAS JUST OPENED IS NOT ONE OF THE LOADS INSIDE THIS ANSWER'S MINUTE (376-A, user
// walk run 376 on test, 2026-12-25 07:45:05-07:46:57Z). The console's card read "Version 0.3.249
// is ready for your approval" at 07:45:05; a fresh tab opened on the piercloud's own Settings >
// Updates at 07:45:30 and read the answer from BEFORE the offer, because the two loads were inside
// this cache's window and were answered as one read. The page was opened to ask the question. So a
// read a page opens with may not be answered from memory older than this: five seconds, which is
// also the floor this server already puts between two asks (UPDATE_INTENT_RETRY_MS), so an open
// page spends no more of the console's reads than an install's own poll would.
const UPDATE_INTENT_OPEN_MS = 5_000;
const UPDATE_INTENT_BYTES = 8 * 1024;
// The four states pc-control's own view declares (pcUpdateIntentView): available (a tap
// can be made), current (the slice already boots the offered release or a newer one),
// updating (a move is already running) and unavailable (the executor could not be asked).
// Anything else is a shape this build does not know, and it makes no claim.
// THE FIFTH WORD IS THE CONSOLE'S OWN "NO OFFER" (user walk run 59, NEW-59-A, 2026-12-20):
// pc-control answers 404 {"error":"There is no update to offer this piercloud right now."} for
// a release it has withdrawn, and that is an ANSWER about the offer, not a read that failed.
// Read as a failure (the "http" unknown), the card kept drawing the offer its own staged tree
// carried: "Update available: 0.3.175 -> 0.3.183" with a live Approve nineteen minutes after
// the withdraw, beside a console that said it had nothing. Every other non-answer stays
// unknown, which makes no claim at all.
//
// THE SIXTH WORD IS THE CONSOLE'S ANSWER ABOUT A RELEASE IT TOOK BACK (user walk NEW-75-C,
// 2026-12-21, tutto; the word is pc-control's pcUpdateIntentWithdrawn since NEW-69-C, and since
// #2833 that answer travels in a 200 with the release and its sentence). This reader's closed
// set did not carry it, so the answer every client that ASKS about a withdrawal gets was read
// here as "unknown" -- a read that did not happen -- and an unknown makes no claim: the card
// went on drawing the release the slice's own record still held. The 404 arm below closed that
// hole for the console's "there is no update to offer"; the withdrawn arm is the same fact said
// in the console's own words, and a set that knows one and not the other reopens it.
const UPDATE_INTENT_STATES = ["available", "current", "updating", "unavailable", "none", "withdrawn"];
// pc-control's own alias rule (internal/web/pc_update.go aliasRE, the signup alias
// shape), so a name this build cannot read never becomes a URL it composes.
const TENANT_ALIAS = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

/** updateIntentUnknown is one answer for every read that did not happen: no state, no
 * release names, and the reason kept for a log or a test, never for the card. */
function updateIntentUnknown(reason: any = "") {
  return { state: "unknown", from: "", to: "", offer: "", reason: typeof reason === "string" ? reason : "",
    said: "", attempt: null, signed_by: "", since: "", approved_at: "", step: "", step_started_at: "" };
}

// WHO SIGNED THE RELEASE THE CONSOLE OFFERS (user walk run 74, NEW-74-B, tenant test,
// 2026-12-21 03:00Z). pc-control's answer says it in one word -- updateSignedByPlatform,
// "piercloud", on the available state only: the executor admits a release only under the
// platform's key, so every offer this endpoint makes is a platform-signed one. This
// reader rebuilt the answer out of four fields and dropped it, and the pane drew a live
// "Approve the update" with no signer line over a release the console had said was
// signed. The staged block beside it, reading the slice's own document, said "Signed by
// piercloud." for exactly the same fact.
//
// ONE WORD, READ AS A CLOSED SET: a console that names another signer, or none, makes no
// claim here, and the card then draws no signer line (the same rule signedLine follows).
const UPDATE_INTENT_SIGNERS = ["piercloud"];

// THE ATTEMPT THE PLATFORM RECORDED, READ OFF THE SAME ANSWER (user-walk run 60, N60-1,
// 2026-12-20, tutto). The console knew that the owner's 0.3.179 attempt had failed at 17:57Z
// while his own piercloud's card said one dead sentence: "We cannot show your piercloud's
// updates right now." The platform's answer carried the fact all along --
// last_attempt: {state: "failed", at: "2026-12-20T17:57:16Z", retry: true, to: "0.3.179"} --
// and nothing on the slice read it, so a document its own build could not parse was the whole
// story the owner got. This is that read: the same public answer, one more field, and the
// card can say the attempt a person made and what stands behind it.
//
// STRICT, LIKE EVERY OTHER FIELD OF THIS ANSWER: the two words pc-control's own record uses
// ("failed", "done"), a release in the platform's own three-part shape, an instant only when
// it parses, and a tri-state retry (true, false, null) because "a new tap cannot change the
// outcome" is a claim -- a body that does not say it leaves this card with no word for it
// rather than a guessed no.
const UPDATE_ATTEMPT_STATES = ["failed", "done"];
const UPDATE_ATTEMPT_AT_BYTES = 64;
function updateAttemptView(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!UPDATE_ATTEMPT_STATES.includes(raw.state)) return null;
  const to = updateVersion(raw.to);
  if (to === "") return null;
  const at = typeof raw.at === "string" && raw.at.length <= UPDATE_ATTEMPT_AT_BYTES && Number.isFinite(Date.parse(raw.at))
    ? raw.at : "";
  const retry = raw.retry === true ? true : raw.retry === false ? false : null;
  return { state: raw.state, to, at, retry };
}

/**
 * boundedStory is the console's composed account as a slice may print it: an array of plain
 * sentences, each one line, at most six of them, at most 240 characters each. Anything else is not
 * this build's sentence — a field of another shape, a line carrying a control character or markup
 * angle, a sentence over the cap — and an entry that fails is DROPPED rather than truncated: the
 * console already bounds its own list, so an entry that does not fit here is not a sentence it
 * wrote, and half of one is not a sentence either.
 */
function boundedStory(raw: any = undefined) {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (out.length >= 6) break;
    if (typeof entry !== "string") continue;
    const plain = entry.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
    if (plain === "" || plain.length > 240) continue;
    if (plain.includes("<") || plain.includes(">")) continue;
    out.push(plain);
  }
  return out;
}

/** updateIntentRead reads the console's answer strictly: the four states, the two
 * release names in the document's own shape, and nothing else. A body this build cannot
 * vouch for is not an offer (it is not "no offer" either -- it is "unknown", which makes
 * no claim about any release). */
function updateIntentView(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return updateIntentUnknown("not-an-object");
  if (!UPDATE_INTENT_STATES.includes(raw.state)) return updateIntentUnknown("state");
  const to = updateVersion(raw.to);
  // AN OFFER WHOSE RELEASE THIS BUILD CANNOT READ IS NOT AN OFFER (and not "no offer"
  // either): the console's one offer state has to name the release, so a body that says
  // "available" and no readable version is a shape this build does not know.
  if (raw.state === "available" && to === "") return updateIntentUnknown("release");
  // A WITHDRAWAL WHOSE RELEASE THIS BUILD CANNOT READ IS NOT A WITHDRAWAL (and not "no offer"
  // either): the answer exists to say WHICH release was taken back, so a body that says
  // "withdrawn" and no release in this build's own three-part shape is a shape it does not
  // know. The console always names it (pc-control's withdrawn arm carries the release the
  // platform took back), and the card's own sentence from that answer names it too.
  if (raw.state === "withdrawn" && to === "") return updateIntentUnknown("release");
  // THE APPROVAL INSTANT AND THE STEP'S OWN CLOCK, ON THE ONE STATE THAT CARRIES THEM
  // (pc-control #3020, main ruling 2026-12-21 20:56Z). pc-control's updating answer carries
  // since (kept for compatibility), approved_at (the same consent instant: when the tenant
  // tapped) and step_started_at (when the executor began the current step), beside the step
  // name. Read strictly like every other instant here: bounded, and kept only when it parses.
  // The consent instant is NEVER the step's start.
  const stepInstant = (value: any) => raw.state === "updating" && typeof value === "string"
    && value.length <= 64 && Number.isFinite(Date.parse(value)) ? value : "";
  const since = stepInstant(raw.since);
  const approvedAt = stepInstant(raw.approved_at);
  const stepStartedAt = stepInstant(raw.step_started_at);
  // The step's name is read as a bounded identifier from the executor's own vocabulary; the
  // card numbers it from the host's release-update step order and draws no machinery word.
  const step = raw.state === "updating" && typeof raw.step === "string" && raw.step.length <= 64
    && /^[a-z0-9][a-z0-9._-]*$/.test(raw.step) ? raw.step : "";
  // AN ATTEMPT THIS BUILD CANNOT READ IS NO ATTEMPT, AND IT DOES NOT SINK THE OFFER: the two
  // facts ride on one answer and neither is a reason to drop the other (the fallback a
  // malformed field earns is the word "no claim", not "unreadable").
  return { state: raw.state, from: updateVersion(raw.from), to, offer: "", reason: "",
    // THE CONSOLE'S OWN SENTENCE ABOUT THE RELEASE IT TOOK BACK, carried verbatim (bounded like
    // every other text this reader keeps). It is drawn instead of this card composing a second
    // account of the same fact -- the rule withdrawalOverFailure already follows for the slice's
    // own record -- and it is the only field of the answer that NAMES the release as taken back,
    // so a card that composed its own sentence would have to guess which release it is about.
    // Read on the one state that has it.
    // ... AND BOUNDED LIKE A LABEL, because it is drawn as one (a card's headline): over the cap,
    // carrying a control character or a bidi override, it is no sentence this build will print,
    // and the card then falls back to its own words about the release the console named.
    said: raw.state === "withdrawn" ? boundedLabel(raw.detail) : "",
    // THE ONE ACCOUNT OF AN UPDATE THAT STOPPED (pc-control #3204, main's ruling 2026-12-23):
    // the console composes it — "The update to version X stopped." / the piercloud's own reason
    // verbatim / "Your piercloud keeps version Y." / "Version X was withdrawn, so nothing offers
    // it again." / "Nothing for you to do: the next version arrives by itself." — and every surface
    // here prints THOSE BYTES instead of composing its own, so a withdrawal stops replacing the
    // failure it followed (user walk run 226, NEW-226-A). Bounded again here (a slice prints it as
    // text and the console's build may not be this one's), and read on EVERY answer state, absent
    // where the console composed none: a release that stopped while a NEWER one is on offer is
    // answered state=available with the same account (there is something to do, and the failure
    // must not vanish behind it), and a state this build does not know carries no claim either way
    // — boundedStory([]) is [] and the card draws what it always drew.
    story: boundedStory(raw.story),
    attempt: updateAttemptView(raw.last_attempt),
    // ... READ ON THE ONE STATE THE CONSOLE WRITES IT ON (available): an answer with no
    // offer has no release whose signature it could be naming.
    signed_by: raw.state === "available" && UPDATE_INTENT_SIGNERS.includes(raw.signed_by) ? raw.signed_by : "",
    // ... THE MOVE'S OWN INSTANT, read on the state that has one and "" everywhere else.
    since, approved_at: approvedAt, step, step_started_at: stepStartedAt };
}

// THE NEWEST ANSWER AND WHEN IT WAS READ, AS ONE OBJECT (NEW-92-B, user walk run 92, tenant tutto,
// 2026-12-21 08:18-08:25Z). The plugin's server half outlives every page, so this is what a second
// load draws from -- and it is a PAIR for a measured reason: the two facts are one. The card drew
// "Checked for a new piercloud version 9:17:48 AM" at 08:18:01Z, "9:00:03 AM (21/22/23 minutes
// ago)" at 08:21:28-08:23:07Z and "9:23:17 AM" again at 08:23:22Z, renaming its one press from
// "Try again with your passkey" to "Approve the update" and back -- because the answer and its
// instant were read from two different places (the value this call returned, the write instant of
// whatever read landed last), so a read that did not happen could date an answer it had not made
// and could REPLACE an answer with the unknown state. One object cannot say the second thing about
// the first.
let updateIntentAnswer: any = { at: 0, value: null, staged: "" };
// When a read was last STARTED, so a console that is not answering is asked at a bounded pace
// instead of once per load: a refused read no longer resets the answer's own clock, so that clock
// can no longer pace the asks. The floor is the page's OWN fastest poll while an install runs
// (app.ts's APPLY_POLL_MS, 5 s): a slice may ask the console no faster than a page could change its
// mind, which bounds a console that is down at twelve attempts a minute and not one per load.
const UPDATE_INTENT_RETRY_MS = 5_000;
let updateIntentTriedAt = 0;
let updateIntentTriedFor = "";
let updateIntentPending: any = null;
let updateIntentPendingFor = "";
// THE FIVE ANSWERS THIS CARD CAN DATE (see UPDATE_INTENT_STATES): the console's four about an offer
// plus its own "no offer". "unknown" is a read that did not happen and "unavailable" is the console
// saying its executor could not be asked -- neither is an answer about a release, and neither may
// stand where an answer already does (app.ts's platformAnswered and releaseCheckLine draw the same
// five, which is why this list is the one both halves read).
const UPDATE_INTENT_ANSWERS = ["available", "current", "updating", "none", "withdrawn"];
function updateIntentIsAnswer(value: any) {
  return value !== null && typeof value === "object" && UPDATE_INTENT_ANSWERS.includes(value.state);
}

/** updateIntentStamp is the instant a read happened, in the stamp shape the view carries, or "".
 * It is only ever asked of a pair whose value is an ANSWER: a read that did not answer dates
 * nothing (the card then dates the look the slice recorded, app.ts's releaseCheckLine). */
function updateIntentStamp(at: any) {
  return Number.isFinite(at) && at > 0 ? new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
}

/** updateIntentFetch is one read of the console's answer, bounded and total: every way it
 * can fail answers the unknown view, so no rejection reaches the card.
 *
 * EXPORTED FOR THE ONE RULE IT CARRIES (main's ruling 2026-12-23): a question to the platform
 * that failed may never become "your piercloud is up to date". The three failures a person
 * meets -- a timeout, a 5xx and a body this build cannot read -- are exercised through this
 * function in test/run.ts, because a view built by hand cannot prove how the reader maps them.
 */
export async function updateIntentFetch(staged: string = "") {
  const alias = (typeof process.env.PC_TENANT_USER === "string" ? process.env.PC_TENANT_USER : "").trim();
  if (!TENANT_ALIAS.test(alias)) return updateIntentUnknown("no-alias");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPDATE_INTENT_TIMEOUT_MS);
  timer.unref?.();
  try {
    // THE RELEASE THIS SLICE HOLDS TRAVELS AS staged=, so the console's own withdrawal
    // gate answers about the release the slice actually holds rather than only about the
    // release configure today (pc-control's withdrawnRelease, and pc-tenant's own door
    // asks the same question the same way).
    const url = UPDATE_INTENT_URL + (UPDATE_INTENT_URL.includes("?") ? "&" : "?") + "alias=" + encodeURIComponent(alias)
      + (staged !== "" ? "&staged=" + encodeURIComponent(staged) : "");
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept: "application/json" },
    });
    if (response.ok !== true) {
      // A 404 THAT CARRIES THE CONSOLE'S OWN REFUSAL IS THE CONSOLE ANSWERING (see
      // UPDATE_INTENT_STATES): the body is read with the same bound as an offer, and anything
      // that is not that shape (an HTML error page, a 5xx, a proxy's page) stays a read that
      // did not happen.
      if (response.status === 404) {
        const refused = await updateIntentRefusal(response);
        if (refused !== "") return { state: "none", from: "", to: "", offer: "", reason: refused, said: "", attempt: null };
      }
      return updateIntentUnknown("http");
    }
    const text = await response.text();
    if (text.length > UPDATE_INTENT_BYTES) return updateIntentUnknown("too-big");
    let raw: any = null;
    try {
      raw = JSON.parse(text);
    } catch {
      return updateIntentUnknown("not-json");
    }
    return updateIntentView(raw);
  } catch (error: any) {
    return updateIntentUnknown(error?.name === "AbortError" ? "timeout" : "unreachable");
  } finally {
    clearTimeout(timer);
  }
}

/** updateIntentRefusal is the console's own "there is no update to offer" sentence, or "".
 * Bounded like every other read of that answer, and shape-checked: a JSON object with an
 * "error" string and nothing else is the refusal; anything else is a page this card cannot
 * read, which is not the same claim. */
async function updateIntentRefusal(response: any): Promise<string> {
  let text = "";
  try {
    text = await response.text();
  } catch {
    return "";
  }
  if (typeof text !== "string" || text.length > UPDATE_INTENT_BYTES) return "";
  let raw: any = null;
  try {
    raw = JSON.parse(text);
  } catch {
    return "";
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return "";
  const error = typeof raw.error === "string" ? raw.error.trim().slice(0, 160) : "";
  return error;
}

/** updateIntentRead is the platform's answer for this card, AS THE PAIR IT IS: the newest answer
 * the console gave and the instant this server read it. Three arms, and each one is a fact about
 * what happened:
 *
 *   - the newest answer, while a fresh read is not due (the common case: two loads inside
 *     UPDATE_INTENT_TTL_MS are one read);
 *   - the newest answer, with a refresh running beside it, when one is due (a read that is late is
 *     never a card that waits -- the money rule the platform read has always had);
 *   - and, only when the console has never answered, the read itself, which the handler awaits
 *     BESIDE the document rather than after it.
 *
 * WHAT IS NEVER RETURNED AS AN ANSWER (NEW-92-B): a read that did not happen. It cannot replace the
 * answer already held, so it cannot re-date the check line backwards (app.ts's releaseCheckLine
 * dates the answer with this pair's instant) and it cannot take the platform's last_attempt off the
 * card -- which is the whole difference between "Try again with your passkey" and "Approve the
 * update" on one unchanged state (retryOfOffered, and the same rename the walk measured).
 *
 * WHY A REFUSED READ MAY NOT REPLACE ONE: the answer is the console's, the age printed beside it is
 * the read's, and both are true of the same moment. A card that swapped an answer for "I could not
 * ask" would be reporting its own plumbing as news about the piercloud -- and a card that kept the
 * answer WITHOUT its instant would be claiming a fresher check than it made, which is why the pair
 * travels together instead of the value alone (the handler used to read the cache's write instant
 * for the stamp and the returned value for the facts, so a failed read at 08:20:05 made the card
 * date an 08:17:48 answer with 08:20:05).
 *
 * AND A PAGE THAT OPENS ASKS ITS OWN QUESTION (open, 376-A): the cache's window is a minute of
 * LOADS, and a person opening the page is the one load that is a question. An open read is answered
 * from memory only while that memory is younger than UPDATE_INTENT_OPEN_MS, and otherwise it is the
 * read itself (still bounded by UPDATE_INTENT_TIMEOUT_MS, so a console that is not answering costs
 * the page its ceiling and no more), because the answer it would have drawn is the answer from
 * before it asked. An open read never waits for a second read: a read already in flight for this
 * question is returned, and the retry floor below still bounds how often one page can ask. */
function updateIntentRead(now: number = Date.now(), staged: string = "", open: boolean = false) {
  const want = updateVersion(staged);
  const held = updateIntentAnswer;
  // THE CACHE IS ONE QUESTION'S ANSWER: the console's answer is about the release the
  // slice named, so a new held release is a new question and may not be answered by the
  // previous release's answer (a withdrawal of 0.3.199 must not sit unasked behind an
  // "available 0.3.198" read, and vice versa).
  const sameQuestion = held.value !== null && held.staged === want;
  // AN OPEN READ'S MEMORY IS FIVE SECONDS, NOT A MINUTE (376-A): the page was opened to ask.
  const fresh = sameQuestion && now - held.at < (open === true ? UPDATE_INTENT_OPEN_MS : UPDATE_INTENT_TTL_MS);
  if (fresh) return Promise.resolve(held);
  const start = () => {
    updateIntentTriedAt = now;
    updateIntentTriedFor = want;
    const promise: any = updateIntentFetch(want)
      .then((value: any) => {
        // ONLY AN ANSWER IS KEPT, and it is kept with the instant it was read.
        if (!updateIntentIsAnswer(value)) return { at: 0, value, staged: want };
        updateIntentAnswer = { at: Date.now(), value, staged: want };
        return updateIntentAnswer;
      })
      .finally(() => {
        if (updateIntentPending === promise) {
          updateIntentPending = null;
          updateIntentPendingFor = "";
        }
      });
    updateIntentPending = promise;
    updateIntentPendingFor = want;
    return promise;
  };
  const pendingHere = updateIntentPending !== null && updateIntentPendingFor === want ? updateIntentPending : null;
  if (sameQuestion) {
    // ... AND THE PAGE THAT OPENED WAITS FOR ITS OWN READ (376-A): a stale answer may not stand
    // while a refresh runs BESIDE it when the refresh is what the page's open was for. The read is
    // the one the console's own budget and the retry floor already allow, and a console that does
    // not answer resolves it to "unknown", which the caller draws as it draws it today (the
    // slice's own document, never a claim).
    if (now - updateIntentTriedAt >= UPDATE_INTENT_RETRY_MS && pendingHere === null) {
      if (open === true) return start();
      start();
    }
    return Promise.resolve(held);
  }
  if (pendingHere !== null) return pendingHere;
  // A failed read of this same question keeps its retry floor, and returns the unknown
  // answer (a read that did not happen) rather than waiting on a promise nobody started.
  if (updateIntentTriedFor === want && updateIntentTriedAt !== 0
    && now - updateIntentTriedAt < UPDATE_INTENT_RETRY_MS) {
    return Promise.resolve({ at: 0, value: updateIntentUnknown("throttled"), staged: want });
  }
  return start();
}

/** updatePlatformOnScreen is the platform's answer plus the ONE decision this slice makes
 * with it: the release it offers that this piercloud does not run yet. That comparison is
 * here, on the server, because compareVersions is here and one reader per fact is this
 * plugin's rule -- the card then draws the answer, never its own arithmetic.
 *
 * The running release is the VIEW's, not the document's: the handler rewrites it when a
 * converge ended (an install whose document still says "applying" runs what it installed),
 * and an offer equal to the release a person runs is not an offer. */
/** updateIntentStaged is the release THIS slice holds that the console's withdrawal gate
 * should be asked about: the same candidates pc-tenant's own door asks with
 * (?staged=: the held approval first, then the staged/attempted release), read from the
 * document and the decider's story facts. Only a release above what this piercloud runs
 * is an offer whose withdrawal matters. */
function updateIntentStaged(doc: any = undefined, story: any = undefined, running: any = "") {
  const candidates: any[] = [];
  const facts = story !== null && typeof story === "object"
    && story.facts !== null && typeof story.facts === "object" && !Array.isArray(story.facts)
    ? story.facts : null;
  if (facts !== null) candidates.push(facts.approved, facts.staged);
  if (story !== null && typeof story === "object") candidates.push(story.version);
  if (doc !== null && typeof doc === "object") {
    const staged = updateOffer(doc.staged, "release");
    if (staged !== null) candidates.push(staged.version);
    if (doc.attempt !== null && typeof doc.attempt === "object") candidates.push(doc.attempt.version);
    if (doc.last_result !== null && typeof doc.last_result === "object") candidates.push(doc.last_result.version);
  }
  const runs = updateVersion(running);
  for (const candidate of candidates) {
    const version = updateVersion(candidate);
    if (version === "") continue;
    if (runs !== "" && compareVersions(version, runs) <= 0) continue;
    return version;
  }
  return "";
}

/** updateStoryAboutRelease is whether a decider story is about this release: the release
 * it names, or any release its facts recorded as held, approved, applying or unapplied. */
function updateStoryAboutRelease(story: any = undefined, version: any = undefined) {
  if (story === null || typeof story !== "object") return false;
  const named = updateVersion(version);
  if (named === "") return false;
  if (updateVersion(story.version) === named) return true;
  const facts = story.facts !== null && typeof story.facts === "object" && !Array.isArray(story.facts)
    ? story.facts : null;
  if (facts === null) return false;
  for (const key of ["staged", "approved", "applying", "running", "approval_unused"]) {
    if (updateVersion(facts[key]) === named) return true;
  }
  const notApplied = facts.not_applied !== null && typeof facts.not_applied === "object"
    ? updateVersion(facts.not_applied.version) : "";
  return notApplied === named;
}

/** updateStorySupersededByWithdrawal is whether the console's own withdrawal answer makes
 * the persisted story stale: a story about the release the console just said was taken
 * back cannot go on drawing "did not finish" or "approved and starts next run" over it
 * (NEW-132-A/B). A story that is already the withdrawal is kept. */
function updateStorySupersededByWithdrawal(story: any = undefined, platform: any = undefined) {
  if (story === null || typeof story !== "object" || story.state === "withdrawn") return false;
  if (platform === null || typeof platform !== "object" || platform.state !== "withdrawn") return false;
  return updateStoryAboutRelease(story, platform.to);
}

/**
 * updateStoryFromConsole is THE CONSOLE'S OWN ACCOUNT OF A STOPPED UPDATE, as this card draws it,
 * or null where the console composed none.
 *
 * A WITHDRAWAL ADDS AND NEVER REPLACES, AND THE ADDITION IS THE CONSOLE'S (user walk run 257,
 * NEW-257-B, and run 258's NEW-258-A). This card had exactly two behaviours for a release the
 * console took back, and each lost half of the truth:
 *
 *   - the persisted story was dropped (updateStorySupersededByWithdrawal, NEW-132-A/B), so test's
 *     card read "Version 0.3.229 was withdrawn. Your piercloud still runs version 0.3.225. Your
 *     piercloud keeps version 0.3.225." -- the failed attempt eight minutes earlier and its reason
 *     ("your agent could not be set up") gone;
 *   - the persisted story was drawn (NEW-226-A), so the same card said "did not finish" and never
 *     said the release was withdrawn, while the console said both.
 *
 * pc-control composes the ONE account that carries both facts in the order a person reads them --
 * what stopped, the piercloud's own reason verbatim, what is kept, that the release was taken
 * back, and what is owed (release_stop_story.go) -- and hands it to the slice in the intent
 * answer this plugin already reads. So where that list is here, THE LIST is the story: one
 * composer, three surfaces (the console's card, this card, Settings > Updates), and no surface
 * composing over another. Where the console composed none -- an older console, a read that
 * failed -- the slice's own persisted story stands exactly as it did.
 *
 * The shape is this file's own story shape, so updateStory reads it and the pane, the home pill
 * and the door draw it with no second reader: the console's first sentence is the headline, the
 * rest are the sentences under it, and there is no control (the console decided what is owed).
 */
export function updateStoryFromConsole(platform: any = undefined) {
  if (platform === null || typeof platform !== "object") return null;
  const list = Array.isArray(platform.story)
    ? platform.story.filter((said: any) => typeof said === "string" && said !== "") : [];
  if (list.length === 0) return null;
  return {
    state: typeof platform.state === "string" && platform.state !== "" ? platform.state : "failed",
    version: updateVersion(platform.to),
    headline: list[0],
    sentences: list.slice(1),
    action: null,
  };
}

/**
 * accountWithPartial is one account of a stopped update WITH the fact the slice's own record holds
 * about it: part of the release may be in place (user walk runs 280 and 281, NEW-280-B, tenant
 * test, 2026-12-23). The record said "A pass of it ran on this piercloud and stopped before the
 * switch, so part of version 0.3.238 may be in place." and home, the card and Settings > Updates
 * all drew the console's account instead, which cannot know it: only this machine knows whether a
 * pass ran here. So the account a surface draws is never allowed to lose it, whoever composed it.
 *
 * The words are the slice's: the record's own sentence right after the withdrawal it speaks about
 * ("it" is the release that line names), and pc-install's self-naming one everywhere else, under
 * the line that says what still runs. An account that already says it is returned as it is.
 *
 * ONE ACCOUNT IS ABOUT ONE RELEASE (NEW-263-E, main's ruling 2026-12-23): `about` is the release
 * the account is for, and a partial of ANOTHER release is not put under it. An account of what
 * already runs is about no other release, so it carries the fact too.
 */
export function accountWithPartial(said: string[], partial: any, running: any = "", about: any = "", recorded: any = ""): string[] {
  const release = updateVersion(partial);
  if (release === "" || said.length === 0) return said;
  const names = (line: string) => ((line.match(/\d+(?:\.\d+)+/gu) ?? []) as string[]).includes(release);
  const inPlace = (line: string) => names(line) && /\bin place\b/u.test(line);
  if (said.some(inPlace)) return said;
  if (about !== "" && about !== release && about !== running && !said.some(names)) return said;
  const taken = said.findIndex((line) => line.startsWith("Version " + release + " was withdrawn"));
  const own = taken < 0 || typeof recorded !== "string" ? undefined
    : recorded.split(/(?<=\.)\s+/u).find(inPlace);
  const runs = said.findIndex((line) => updateStoryRestatesRuns(line, running));
  const after = taken >= 0 ? taken : runs >= 0 ? runs : 0;
  return [...said.slice(0, after + 1), own ?? "Part of version " + release + " may already be in place.", ...said.slice(after + 1)];
}

function updatePlatformOnScreen(platform: any, view: any) {
  const base = platform !== null && typeof platform === "object" ? platform : updateIntentUnknown();
  // The state is the reader's own answer and is not re-judged here: updateIntentView is the
  // ONE strict reader of the console's body (and the one cache writer), so a second list of
  // the four states here would be a rule no test could reach and two readers could disagree
  // about. What this function adds is the comparison, nothing else.
  const state = typeof base.state === "string" ? base.state : "unknown";
  const to = updateVersion(base.to);
  const running = view !== null && typeof view === "object" && typeof view.running === "string" ? view.running : "";
  // A WITHDRAWAL OF THE RELEASE THIS PIERCLOUD ALREADY RUNS IS NOT AN OFFER IT LOST:
  // the same guard the door keeps (pc-tenant update_page.html withdrawnHere/consoleWithdrawnHere).
  // A console answer naming the running release withdraws nothing this card may claim.
  if (state === "withdrawn" && to !== "" && running !== "" && compareVersions(to, running) <= 0) {
    // ... AND THE REASON SAYS WHICH FACT IT IS (user walk 227-A, 2026-12-23, second sighting): this
    // arm used to leave reason "" -- the word the card reserves for a console that said nothing --
    // so an ANSWER that named an older release reached the page as "piercloud's own answer about a
    // new release has not come back" (tutto, 07:21Z: the console had said 0.3.221 was withdrawn
    // while the slice ran 0.3.222). The answer is real and the card may say what it is.
    return { state: "unknown", from: updateVersion(base.from), to: "", offer: "", reason: "runs-offered", attempt: null, signed_by: "", said: "", since: "", approved_at: "", step: "", step_started_at: "", story: [] };
  }
  const above = state === "available" && to !== "" && compareVersions(to, running) > 0;
  // The attempt is the READER's answer and is not re-judged here either: updateAttemptView is
  // the one strict reader of that field, so this carries it as it was read.
  const attempt = base.attempt !== null && typeof base.attempt === "object" ? base.attempt : null;
  // The signer is the READER's answer too, carried as it was read: a console that named no
  // signer leaves "" here, and "" is what the pane draws nothing for.
  const signed = typeof base.signed_by === "string" ? base.signed_by : "";
  // The console's sentence travels as it was read, on the one state that carries one: this
  // function adds the comparison, never a second account of the fact.
  const said = state === "withdrawn" && typeof base.said === "string" ? base.said : "";
  // The move's start travels as it was read: updateIntentView is the one strict reader of that
  // answer (it is the one that knows which state carries an instant), and a second gate here would
  // be a rule no test could reach and two readers could disagree about -- the rule this function's
  // own comment above already follows for the state word.
  const since = typeof base.since === "string" ? base.since : "";
  const approvedAt = typeof base.approved_at === "string" ? base.approved_at : "";
  const step = typeof base.step === "string" ? base.step : "";
  const stepStartedAt = typeof base.step_started_at === "string" ? base.step_started_at : "";
  // THE ACCOUNT TRAVELS AS IT WAS READ, ON EVERY STATE THAT CARRIES ONE (console-offer, 2026-12-23):
  // a release that stopped while a NEWER one is on offer is answered state=available with the same
  // story list, and this rebuild used to be the second gate that dropped it -- the card drew the
  // offer and said nothing about the failure beside it. The reader already bounded it
  // (updateIntentView's boundedStory) and an absent list is [], which is what every answer before
  // this one carries.
  const story = Array.isArray(base.story) ? base.story : [];
  return { state, from: updateVersion(base.from), to, offer: above ? to : "", reason: typeof base.reason === "string" ? base.reason : "", attempt, signed_by: signed, said, since, approved_at: approvedAt, step, step_started_at: stepStartedAt, story };
}

/**
 * updateDocumentOffer is the console's answer AS THE SLICE WROTE IT DOWN, or null: the
 * console_offer block pc-tenant's updater writes into update-status.json (its
 * update_console_offer.go) on the read it already makes hourly and after every boot and tap.
 *
 * WHY THIS READER EXISTS (user walk 227-A, 2026-12-23, second sighting, tutto 07:21Z). Our own
 * read can have nothing -- a retry floor, a 500, a console that is down for a minute -- and the
 * card then said "piercloud's own answer about a new release has not come back" while the
 * slice's own record held that very answer with the instant of the check that got it. The slice
 * asks the same public read we do; its answer is an answer, and a card that reported our own
 * plumbing as news about the piercloud was the defect.
 *
 * THE BLOCK'S KEYS AND WORDS ARE CLOSED, like the writer's: an answer, the release it is about,
 * when this slice first saw that offer, and the instant of the last check that answered. A key
 * the writer does not write, a word this build does not know, or an OFFER with no release is no
 * block at all -- the card then says what it said before this function existed.
 *
 * ... AND A WITHDRAWAL NAMES NO RELEASE HERE, BECAUSE THE WRITER DOES NOT (244-B, measured on
 * tutto 2026-12-23 15:5xZ). pc-tenant's update_console_offer.go says so in its own field comment:
 * "Version is the release the console offers, present exactly with Answer available." So the
 * record a hosted slice actually holds for a release the platform took back is
 * {"answer":"withdrawn","checked_at":"2026-12-23T14:00:03Z"} and nothing else -- and this reader
 * refused it on the release test below. The cost was the whole check line: checked_at stayed "",
 * updateCheckAnswered stayed false, and the card and /settings/updates both drew
 * "Checking for a new piercloud version…" over a verdict they already had (run 244 through 254,
 * eleven walks), while the answer the platform gave was sitting in the slice's own record. A
 * withdrawal that names no release is still an answer: its release travels in the document's
 * withdrawn block, and the release-less state is drawn by the ONE decider
 * (updatePlatformOnScreen leaves it, app.ts platformWithdrawal refuses to compose a sentence about
 * a release this build cannot name). An OFFER with no release stays no block.
 */
const UPDATE_DOCUMENT_OFFER_KEYS = ["answer", "checked_at", "since", "version"];
const UPDATE_DOCUMENT_OFFER_WORDS = ["available", "none", "not-asked", "unavailable", "unknown", "updating", "withdrawn"];

function updateDocumentOffer(doc: any = undefined) {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
  const raw = doc.console_offer;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!UPDATE_DOCUMENT_OFFER_KEYS.includes(key)) return null;
  }
  const answer = typeof raw.answer === "string" ? raw.answer : "";
  if (!UPDATE_DOCUMENT_OFFER_WORDS.includes(answer)) return null;
  // The three words that are NOT an answer: a check that did not complete, and a machine of the
  // person's own that the platform offers nothing. Neither is drawn as one.
  if (answer === "unknown" || answer === "not-asked") return null;
  const version = updateVersion(raw.version);
  // An offer must name the release it offers; a withdrawal is named by the document's own
  // withdrawn block and the writer never repeats it here (see this function's doc comment).
  if (answer === "available" && version === "") return null;
  const at = typeof raw.checked_at === "string" ? Date.parse(raw.checked_at) : NaN;
  const since = typeof raw.since === "string" ? raw.since : "";
  const base: any = { from: "", to: "", offer: "", reason: "", said: "", attempt: null, signed_by: "",
    since, approved_at: "", step: "", step_started_at: "", story: [] };
  const value = (state: string, extra: any) => ({ at: Number.isFinite(at) && at > 0 ? at : 0,
    value: { ...base, state, ...extra } });
  if (answer === "available") return value("available", { to: version, offer: version });
  if (answer === "withdrawn") return value("withdrawn", { to: version });
  if (answer === "none") return value("none", {});
  if (answer === "updating") return value("updating", {});
  return value("unavailable", { reason: "the piercloud's own check could not be prepared" });
}

/**
 * updateDocumentLooked is WHEN THE SLICE LAST REALLY LOOKED, as its own document records it, or "":
 * the instant in console_offer.checked_at, whatever answer word stands beside it.
 *
 * WHY THIS IS NOT updateDocumentOffer's JOB (main 2026-12-29, user walk run 451). "not-asked" is not
 * an answer and that reader refuses the block, which is right for the OFFER and wrong for the
 * INSTANT. A machine of the person's own is never asked about an offer, so its block is
 * {"answer":"not-asked","checked_at":<the machine's last real look>} -- pc-tenant's updater writes
 * the instant of the look it really made, and main's rule is that the document's generated_at is
 * never the date of a check (pc-tenant #9092). Dropping the instant with the answer left the card
 * dating the check from the last WRITE of the file, which every run moves, a page's own ask
 * included: two pages of one piercloud printed two times in one minute (10:35 beside 10:52).
 *
 * The block is read under the same closed key set and word list as the answer above it, so a block
 * this build cannot vouch for dates nothing.
 */
export function updateDocumentLooked(doc: any = undefined) {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return "";
  const raw = doc.console_offer;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return "";
  for (const key of Object.keys(raw)) {
    if (!UPDATE_DOCUMENT_OFFER_KEYS.includes(key)) return "";
  }
  if (!UPDATE_DOCUMENT_OFFER_WORDS.includes(typeof raw.answer === "string" ? raw.answer : "")) return "";
  // THE TREE'S ONE WINDOW, because the instant came from the SLICE's clock (updateRunStamp's rule, and
  // the same wall app.ts's updateWhen holds): a stamp before 2026 or at 2100 and later is not a
  // reading any clock here can vouch for, and one more than a day ahead is a wrong clock, not a slow
  // one. A look this build cannot vouch for dates nothing.
  const at = typeof raw.checked_at === "string" ? Date.parse(raw.checked_at) : NaN;
  if (!Number.isFinite(at) || at < RUN_STAMP_FIRST_MS || at >= RUN_STAMP_LAST_MS) return "";
  if (at - Date.now() > LAST_RUN_AHEAD_MS) return "";
  return updateIntentStamp(at);
}

// writeRequest writes ONE spool file and nothing else. O_EXCL is the whole
// concurrency story (two taps are two files, and the root tool answers at most
// one apply per run), and a spool that is absent, read-only or foreign-owned is
// the tenant's visible "updates cannot be requested right now", never a silent
// drop.
function writeRequest(request: any = undefined) {
  const body = Buffer.from(JSON.stringify(request) + "\n", "utf8");
  let last = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const name = "tap-" + Date.now().toString(36) + "-" + randomBytes(8).toString("hex") + ".json";
    let fd;
    try {
      fd = openSync(join(UPDATE_SPOOL, name),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o640);
    } catch (error: any) {
      last = error;
      if (error && error.code === "EEXIST") continue;
      break;
    }
    try {
      writeSync(fd, body);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return;
  }
  const code = last && typeof last.code === "string" ? last.code : "unknown";
  throw new Error("updates cannot be requested right now (" + code + ")");
}

// tapRequest re-reads the document and refuses anything the browser could have
// invented: an action outside the closed set, or a version the document does not
// offer. The version a tap names must be the version this slice verified, at the
// moment of the tap.
async function tapRequest(action: any = undefined, version: any = undefined) {
  if (!UPDATE_ACTIONS.includes(action)) throw new Error("the tap named an action this piercloud does not have");
  const read = await updatesSnapshot();
  const view = updatesView(read.doc, read.problem, read.boot_id);
  if (version === "") throw new Error("the tap named no update");
  // A boot-image offer is the executor's to move, never the guest's tap: the move stops this guest before it could be granted, so
  // this door only answers a release offer (kind "release").
  if (!view.offers.some((offer) => offer.version === version && offer.kind === "release")) {
    throw new Error("your piercloud has no pending update to " + version);
  }
  writeRequest({ v: 1, action, version });
  return { ok: true };
}

// ------------------------------------------------ the check a page open asks for ----
//
// THE MEASUREMENT (user walk RUN 217, 2026-12-23 03:41-03:49Z; family 202-A/151-A, the
// seventeen walks in a row that filed it; pc-tenant issue #5099). test's console card said
// "Version 0.3.219 is ready for your approval" at 03:48:0xZ, while test's own card -- read
// three minutes earlier -- said "Checked for a new piercloud version today at 04:45. Your
// piercloud is up to date", and the slice's next check was ninety minutes out. The document
// under this card was OLD, not wrong: pc-release-update's timer runs hourly, and a person
// opening a page is none of the three things (a boot, a tap, the hour) that make it run.
//
// SO A PAGE OPEN ASKS. pc-tenant added one closed request word for it -- {"v":1,
// "action":"check"} in /run/pc-slice/update-requests, the spool this plugin already writes
// its taps into (1730 root:pc-bb, closed shapes, the path unit turns a file into a start of
// the updater's own unit). Nothing here chooses a release and nothing here installs: the
// ask carries no version, the run it starts is the one that already exists, and pc-tenant's
// take_checks answers it from the scan that run makes anyway -- and refuses to apply,
// restart or move an approval on a page's behalf.
//
// ONE ASK A MINUTE, AND THE ANSWER THAT ANSWERED. Two page opens inside a minute are one ask
// (the spool file is the ask), the root half reuses an answer younger than a minute so a
// platform outage is not read once per view, and a slice that is mid-install is not asked at
// all (the run that is moving the machine writes the document both surfaces read).
//
// AND WHAT A PAGE DRAWS WHILE IT WAITS. updateCheckAsk says whether an ask this page made is
// still pending, and a pending ask is drawn as "Checking for a new piercloud version…" for at
// most UPDATE_CHECK_BOUND_MS: the page re-reads once a second while it is true, and then
// falls back to the dated line it already had (releaseCheckLine), which dates the last GOOD
// check. A card that said "checking" for ever beside an install that never wrote would be
// the same lie as a confident "up to date".
const UPDATE_CHECK_NAME = "check.json";
export const UPDATE_CHECK_FRESH_MS = 60_000;
export const UPDATE_CHECK_BOUND_MS = 10_000;

// THE ASK IS PACED BY THE PROCESS THAT MADE IT, and not only by the document (user walk 229,
// NEW-229-A, 2026-12-23, tutto). The document guard below is the intended "one ask a minute", but a
// run that answers a check and finds NO NEW FACT does not rewrite the document, so that guard stayed
// false for ever: every read of the card asked again, every ask was drawn as "checking", and the
// word had no end -- the page, which re-reads once a second while it says "checking", asked the
// slice once a second for the twelve minutes the walk measured. When this process last asked is a
// fact about the ask itself, so it is kept here: inside the window nothing is asked and nothing is
// claimed, whatever the slice does or does not write.
let updateCheckAskedMs = 0;

/** updateCheckPending is the ask already in the spool, and how long it has waited. */
function updateCheckPending() {
  try {
    const info = statSync(join(UPDATE_SPOOL, UPDATE_CHECK_NAME));
    if (!info.isFile()) return { pending: false, age: 0 };
    return { pending: true, age: Math.max(0, Date.now() - info.mtimeMs) };
  } catch {
    return { pending: false, age: 0 };
  }
}

/**
 * updateCheckAsk asks this piercloud for its check, or says one is already on its way.
 *
 * True is "a check is pending", which is what every surface draws as "checking". The three
 * refusals are all of them the slice's own state and none of them an error: an ask waiting
 * in the spool (EXCLUSIVE create is the whole concurrency story, like writeRequest's), a
 * document written inside the last minute (the answer is already younger than anyone can
 * need), and a spool this process may not write (the tenant has masked the door, or the
 * bb uid does not hold it) -- which leaves the card exactly as it is today.
 *
 * A file older than UPDATE_CHECK_BOUND_MS is still PENDING (the run will read it on its next
 * start) and stops being drawn as "checking": the bound is the sentence's, and the ask is
 * never withdrawn by a page.
 */
export function updateCheckAsk(doc: any = undefined) {
  const waiting = updateCheckPending();
  if (waiting.pending) {
    // An ask already in the spool is one this slice made, whoever made it: the window is counted
    // from the file's own instant, so a page that opens after it was consumed is inside the same
    // minute and does not spend a second ask.
    updateCheckAskedMs = Date.now() - waiting.age;
    return waiting.age < UPDATE_CHECK_BOUND_MS;
  }
  // ONE ASK A MINUTE, COUNTED BY THE ASKER TOO (updateCheckAskedMs): a slice that answers without
  // rewriting its document is asked once, not once a page read.
  if (updateCheckAskedMs !== 0 && Date.now() - updateCheckAskedMs < UPDATE_CHECK_FRESH_MS) return false;
  const stamp = doc !== null && typeof doc === "object" && typeof doc.generated_at === "string"
    ? Date.parse(doc.generated_at) : NaN;
  if (Number.isFinite(stamp) && Date.now() - stamp < UPDATE_CHECK_FRESH_MS) return false;
  try {
    const fd = openSync(join(UPDATE_SPOOL, UPDATE_CHECK_NAME),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o640);
    try {
      writeSync(fd, Buffer.from(JSON.stringify({ v: 1, action: "check" }) + "\n", "utf8"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    updateCheckAskedMs = Date.now();
    return true;
  } catch (error: any) {
    // EEXIST is a second surface opening in the same second: the ask it is asking about is
    // already there. Anything else (EROFS, EACCES, ENOENT) is the slice's switch, and the
    // page keeps today's words rather than claiming a check it did not make.
    return error && error.code === "EEXIST" ? updateCheckPending().age < UPDATE_CHECK_BOUND_MS : false;
  }
}

// --- the rpc contract (Standard Schema v1, hand-rolled: no runtime deps) ---

function schema(validate: any = undefined) {
  return { "~standard": { version: 1, vendor: "pc-tenant", validate } };
}

function objectSchema(check: any = undefined) {
  return schema((value: any) => {
    const problem = check(value);
    if (problem !== null) return { issues: [{ message: problem }] };
    return { value };
  });
}

const emptyInput = objectSchema((value: any) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) return "unknown field " + JSON.stringify(key);
  return null;
});

/** The Updates read's ONE field (376-A): the load a page makes by opening it says so, because that
 * load is the question the console is asked for (the handler and updateIntentRead below). It is
 * declared HERE and not only in the handler: bb validates a plugin rpc's input against this
 * schema BEFORE the handler runs, so a mount read over `emptyInput` would be refused as "unknown
 * field", the handler would never run, and the two pages that open onto this question would lose
 * their whole update state (the reader's finding on #714, 2026-12-25). Absent stays the tick's
 * answer, which asks nothing. */
const updatesStatusInput = objectSchema((value: any) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "open") return "unknown field " + JSON.stringify(key);
  }
  if (value.open !== undefined && typeof value.open !== "boolean") return "open must be true or false";
  return null;
});

/** Which account of its provider a key or a sign-in is for. Absent is the first one,
 * as it always was; "new" adds one, with the person's own name for it; an account id
 * replaces that account's key or sign-in in place, so its name and its place in the
 * order stay. */
function newAccountProblem(value: any = undefined) {
  if (value.account !== undefined && (typeof value.account !== "string" || !ACCOUNT_ID.test(value.account))) return 'account must be "new" or an account id';
  if (value.nickname === undefined) return null;
  if (value.account !== "new") return "nickname is only for a new account";
  if (typeof value.nickname !== "string" || !/^[a-z0-9-]{0,32}$/.test(value.nickname)) return "nickname must be up to 32 lower-case letters, digits and dashes";
  return null;
}
function newAccountFields(input: any = undefined) {
  if (input.account === undefined) return {};
  return { slot: input.account, ...(input.nickname ? { nickname: input.nickname } : {}) };
}

const setInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["provider", "key", "account_id", "account", "nickname"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  const account = newAccountProblem(value);
  if (account !== null) return account;
  if (typeof value.provider !== "string") return "provider must be a string";
  if (!PROVIDER_PATTERN.test(value.provider)) return "provider must be a relay provider name";
  if (typeof value.key !== "string") return "key must be a string";
  if (value.key.length < MIN_KEY || value.key.length > MAX_KEY) return "key must be " + MIN_KEY + ".." + MAX_KEY + " characters";
  if (/[\u0000-\u001f\u007f]/.test(value.key)) return "key must not carry control characters";
  // The provider's own account id, for a row whose upstream carries the account
  // placeholder (Cloudflare's Workers AI origin): 32 lower-case hex digits, or
  // empty for every row that has no place for one. The relay refuses both
  // mistakes with its own sentence; this refuses them before the key is sent.
  if (value.account_id !== undefined) {
    if (typeof value.account_id !== "string") return "account_id must be a string";
    if (value.account_id !== "" && !/^[0-9a-f]{32}$/.test(value.account_id)) return "account_id must be the account's 32 lower-case hex digits, or empty";
  }
  return null;
});

function exactKeys(value: any, keys: string[]) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) return "unknown field " + JSON.stringify(key);
  }
  return null;
}

const loginStartInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["provider", "account", "nickname"]) ?? newAccountProblem(value);
  if (problem !== null) return problem;
  if (typeof value.provider !== "string" || LOGIN_PROVIDERS[value.provider] === undefined) return "provider must be one this slice can sign in to";
  return null;
});

const loginIdInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["id"]);
  if (problem !== null) return problem;
  if (typeof value.id !== "string" || !LOGIN_ID.test(value.id)) return "id must be a sign-in id";
  return null;
});

const loginFinishInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["id", "code"]);
  if (problem !== null) return problem;
  if (typeof value.id !== "string" || !LOGIN_ID.test(value.id)) return "id must be a sign-in id";
  if (typeof value.code !== "string" || value.code.trim() === "" || value.code.length > MAX_LOGIN_CODE) return "code must be 1.." + MAX_LOGIN_CODE + " characters";
  if (/[\u0000-\u001f\u007f]/.test(value.code)) return "code must not carry control characters";
  return null;
});

const loginAccountInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["account"]);
  if (problem !== null) return problem;
  if (typeof value.account !== "string" || !ACCOUNT_ID.test(value.account)) return "account must be an account id";
  return null;
});

const loginConfirmOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.on !== "boolean") return "expected {on}";
  return null;
});

const loginOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !LOGIN_STATES.includes(value.status)) return "expected a sign-in view";
  return null;
});

const statusOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  return null;
});

const setOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !Number.isInteger(value.kv_version)) return "expected {kv_version}";
  return null;
});

const okOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || value.ok !== true) return "expected {ok:true}";
  return null;
});

const approvalInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["threadId", "conversation", "requestId", "action", "name", "files", "bytes", "hash"].includes(key)) {
      return "unknown field " + JSON.stringify(key);
    }
  }
  if (typeof value.threadId !== "string" || value.threadId === "") return "threadId must be a non-empty string";
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (value.conversation !== undefined && typeof value.conversation !== "string") return "conversation must be a string";
  if (!APPROVAL_ACTIONS.includes(value.action)) return "action must be one of " + APPROVAL_ACTIONS.join(", ");
  if (typeof value.name !== "string" || value.name === "") return "name must be a non-empty string";
  for (const key of ["files", "bytes"]) {
    if (!Number.isInteger(value[key]) || value[key] < 0) return key + " must be a non-negative integer";
  }
  if (typeof value.hash !== "string" || !/^([0-9a-f]{64})?$/.test(value.hash)) return "hash must be 64 lowercase hex digits or empty";
  return null;
});

const approvalOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  if (value.outcome !== "submitted" && value.outcome !== "cancelled") return "outcome must be submitted or cancelled";
  if (value.record !== undefined && typeof value.record !== "string") return "record must be a string";
  if (value.outcome === "submitted" && value.decision !== "install" && value.decision !== "decline") {
    return "decision must be install or decline";
  }
  // A card that resolved itself names the verb's own status (#1888): the agent's
  // answer is "already done", never "declined", because nobody was asked.
  if (value.outcome === "cancelled" && value.status !== undefined
    && value.status !== "uninstalled" && value.status !== "disabled") {
    return "status must be uninstalled or disabled";
  }
  return null;
});

const listOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.providers)) return "expected {providers:[...]}";
  return null;
});

const certificatesOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.problems)) return "expected {status, subscribe, problems}";
  return null;
});

const updatesOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  if (typeof value.state !== "string" || !Array.isArray(value.offers)) return "expected {state, offers}";
  return null;
});

const tapOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || value.ok !== true) return "expected {ok:true}";
  return null;
});

// The tap's input is the action plus the version the page showed, and for the
// window one slot. Nothing here is a path, a command or a secret, and the
// version is SEMVER-checked before the handler re-reads the document.
const tapInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "version") return "unknown field " + JSON.stringify(key);
  }
  if (value.version !== undefined && (typeof value.version !== "string" || !UPDATE_SEMVER.test(value.version))) {
    return "version must be X.Y.Z";
  }
  return null;
});

// fork.choice: the thread to ask in, why it is asked (a fork icon or an edit),
// and how long the card may wait. Called by this plugin's host artifact only.
const choiceInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "threadId" && key !== "kind" && key !== "timeoutMs") return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.threadId !== "string" || value.threadId === "" || value.threadId.length > 256) return "threadId must be a thread id";
  if (value.kind !== "fork" && value.kind !== "edit") return "kind must be fork or edit";
  if (!Number.isInteger(value.timeoutMs) || value.timeoutMs < 1000 || value.timeoutMs > MAX_CHOICE_TIMEOUT_MS) return "timeoutMs must be 1000.." + String(MAX_CHOICE_TIMEOUT_MS);
  return null;
});

// The answer: pi's choice, and the focus only with a custom summary. A card
// that was dismissed or ran out of time is "none": the fork stands as it is.
const choiceOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  if (!CHOICE_MODES.includes(value.mode)) return "mode must be none, default or custom";
  if (value.mode === "custom" && (typeof value.instructions !== "string" || value.instructions.trim() === "")) return "a custom summary needs its focus";
  return null;
});

/** The person's answer, read strictly: only the three modes, a custom summary
 * only with a focus of at most MAX_CHOICE_INSTRUCTIONS characters (pc-agentd's
 * cap); anything else is No summary, never a guess at a summary. */
function choiceAnswer(answer: any = undefined) {
  if (answer === null || typeof answer !== "object" || answer.outcome !== "submitted") {
    return { mode: "none", reason: String(answer?.reason ?? "cancelled") };
  }
  const value = answer.value;
  const mode = value !== null && typeof value === "object" ? value.mode : undefined;
  if (mode === "default") return { mode: "default" };
  if (mode === "custom") {
    const focus = typeof value.instructions === "string" ? value.instructions.trim() : "";
    if (focus !== "" && focus.length <= MAX_CHOICE_INSTRUCTIONS) return { mode: "custom", instructions: focus };
  }
  return { mode: "none", reason: mode === "none" ? "chosen" : "unreadable" };
}

// The side chat (dev-zone-home ADR, 2026-12-10): the host artifact has
// already judged the folder on its side (inside the home, outside the private
// settings, a real directory) and calls this method as pc-bb over bb's loopback
// API, because bb's plugin SDK (projects, threads) lives on the server context.
const MAX_SIDE_CHAT_TITLE = 120;
const MAX_SIDE_CHAT_BRIEF = 4000;
// pc-agentd's sidechat.ts SIDE_CHAT_PREFIX, the same literal: the first words
// of every side chat's first message, which is how the daemon knows a side
// chat cannot open another (V10: tenant copy, no plumbing word).
const SIDE_CHAT_PREFIX = "Side chat from ";
const SIDE_CHAT_FALLBACK_LABEL = "your other conversation";

const sideChatInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "folder", "title", "brief"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.sourceThreadId !== "string" || value.sourceThreadId === "") return "sourceThreadId must be a non-empty string";
  if (typeof value.folder !== "string" || !value.folder.startsWith("/") || value.folder.includes("\u0000")) return "folder must be an absolute path";
  if (typeof value.title !== "string" || value.title === "" || value.title.length > MAX_SIDE_CHAT_TITLE) return "title must be 1.." + MAX_SIDE_CHAT_TITLE + " characters";
  if (typeof value.brief !== "string" || value.brief === "" || value.brief.length > MAX_SIDE_CHAT_BRIEF) return "brief must be 1.." + MAX_SIDE_CHAT_BRIEF + " characters";
  return null;
});


// The Agent tool (lane bb-agents): the child agent is a bb thread of its own,
// nested under the chat that asked for it, in that chat's own environment (the
// same folder) at "auto" notifications, so bb itself wakes the parent with the
// child's answer when its turn ends. This artifact is asked by the provider
// worker (host.ts) because bb's plugin SDK lives on the server context; it
// answers {thread} or {refused} and never both.
//
// WHICH AGENTS ARE STILL RUNNING IS READ HERE, not in pc-agentd: only bb knows
// which children are still running (thread.status), and a rule that had to trust
// the daemon's bookkeeping instead would be a second truth. HOW MANY MAY RUN IS
// THE PERSON'S OWN SETTING, and this half holds no number of its own: pc-agentd
// reads subagents.json through the shared loadSettings (the pi CLI's own file, the
// project's overriding the global one) and sends maxConcurrent with every spawn.
// PAST THAT NUMBER A SPAWN IS QUEUED, NEVER REFUSED (main's ruling 2026-12-23):
// the line below is the queue, in bb's plugin store, FIFO per main chat, and the
// "agents" service starts the head of a line as soon as that chat has a slot.
/** The frame's own cap on one list answer (pc-agent/1's MAX_AGENT_LIST_ROWS):
 * the daemon decodes at most this many rows, so reading more would be a waste of
 * a bb read and a promise the wire cannot carry. */
const MAX_AGENT_LIST_ROWS = 50;
const MAX_AGENT_TITLE_CHARS = 300;

const MAX_AGENT_PROMPT_CHARS = 20000;
const MAX_AGENT_DESCRIPTION_CHARS = 200;
const MAX_AGENT_NAME_CHARS = 64;
/** The ceiling a settings file may ask for (the shared settings.ts
 * MAX_CONCURRENT_CEILING, its own sanity bound): a number outside it cannot have
 * come out of the person's file, so it is not a cap this half would enforce. */
const MAX_CONCURRENCY_CEILING = 1024;
/** How often a waiting spawn is offered a free slot. Short enough that nobody
 * watches a queue, long enough that an idle slice does not read bb's own tree
 * twice a second. */
const AGENT_QUEUE_POLL_MS = 2000;
/** The queue's one row in bb's plugin store; see agentQueueRead. */
const AGENT_QUEUE_KEY = "agents.queue";
/** How deep a tree walk goes and how many rows it reads at each level: a chat's
 * agents are its children and their children, and the bound is what keeps one
 * broken tree from being a read that never ends. */
const AGENT_TREE_MAX_DEPTH = 6;
const AGENT_TREE_PAGE = 200;
/** The shortest id prefix a `session:` address may answer to. It is the shared
 * package's own number (MIN_AGENT_ID_PREFIX, the pi CLI's rule), repeated here only
 * because the plugin's half imports nothing from that package: shorter than four is
 * a guess at a chat, and a message is never delivered on a guess. */
const MIN_AGENT_ID_PREFIX = 4;
/** How many of the person's chats one `session:` address reads, a page at a time,
 * and the page bb's own list route takes. A name is answered out of what was read,
 * never assumed: a slice holding more live chats than this refuses in words
 * ("use the chat's id") instead of claiming there is no such chat. */
const PEER_CHATS_PAGE = 200;
const PEER_CHATS_MAX_PAGES = 5;
const AGENT_NAME_CHARS = /^[A-Za-z0-9_-]+$/;
/** A child counts against the cap until its turn is over: pending (spawned, not
 * dispatched yet) and stopping (a stop not yet confirmed) both count, because a
 * cap that lets them through is not a cap. */
const AGENT_RUNNING_STATUSES = ["pending", "starting", "active", "stopping"];

const agentOpenInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "requestId", "prompt", "description", "type", "name", "maxConcurrent", "model", "reasoningLevel", "carryRequest"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  // The cap is the caller's, never this file's: pc-agentd read it from the
  // person's subagents.json through the shared loadSettings, and a spawn that
  // named no number would be a spawn with a constant behind it again.
  if (!Number.isInteger(value.maxConcurrent) || value.maxConcurrent < 1 || value.maxConcurrent > MAX_CONCURRENCY_CEILING) {
    return "maxConcurrent must be an integer 1.." + MAX_CONCURRENCY_CEILING + ": the person's own cap, sent by the tool that asks";
  }
  for (const key of ["sourceThreadId", "requestId"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  if (typeof value.prompt !== "string" || value.prompt === "" || value.prompt.length > MAX_AGENT_PROMPT_CHARS) return "prompt must be 1.." + MAX_AGENT_PROMPT_CHARS + " characters";
  if (typeof value.description !== "string" || value.description === "" || value.description.length > MAX_AGENT_DESCRIPTION_CHARS) return "description must be 1.." + MAX_AGENT_DESCRIPTION_CHARS + " characters";
  if (typeof value.type !== "string" || value.type === "" || value.type.length > 64) return "type must be a non-empty string of at most 64 characters";
  if (value.name !== undefined) {
    if (typeof value.name !== "string" || value.name === "" || value.name.length > MAX_AGENT_NAME_CHARS || !AGENT_NAME_CHARS.test(value.name)) return "name must be 1.." + MAX_AGENT_NAME_CHARS + " characters of letters, digits, '_' or '-'";
  }
  if (value.model !== undefined && !isAgentModel(value.model)) return "model must be a provider row and a model, at most " + MAX_AGENT_MODEL_CHARS + " characters";
  if (value.reasoningLevel !== undefined && !AGENT_LEVELS.includes(value.reasoningLevel)) return "reasoningLevel must be one of " + AGENT_LEVELS.join(", ");
  if (value.carryRequest !== undefined && value.carryRequest !== true) return "carryRequest is true or absent";
  return null;
});

/** What the type's file names for the chat: a model as bb spells one, and one of the levels this provider declares. */
const MAX_AGENT_MODEL_CHARS = 200;
const AGENT_LEVELS = ["none", "low", "medium", "high", "xhigh", "max"];
function isAgentModel(value: any = undefined): boolean {
  return typeof value === "string" && value.length <= MAX_AGENT_MODEL_CHARS && /^[^/\s]+\/\S+$/.test(value);
}

const agentOpenOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  const thread = value.thread;
  const refused = value.refused;
  const queued = value.queued;
  if (typeof thread !== "string" || typeof refused !== "string" || typeof queued !== "boolean") return "expected {thread, refused, queued}";
  // A spawn that waited for a slot has no chat yet and is not a refusal: it is
  // the third answer, and the tool that asked reads it as one.
  const answers = (thread !== "" ? 1 : 0) + (refused !== "" ? 1 : 0) + (queued === true ? 1 : 0);
  if (answers !== 1) return "an open answers a thread, a refusal or a queue, exactly one";
  return null;
});

/** One spawn waiting for a free slot: the request's own fields and nothing
 * derived from them. root is the MAIN chat the cap is counted per and the line
 * is kept for, so a nested agent's spawn waits behind its own tree's work rather
 * than jumping it; cap is the number it was queued under (a person who lowers
 * the setting does not retroactively squeeze what was already waiting). */
type AgentQueueEntry = {
  requestId: string;
  sourceThreadId: string;
  root: string;
  prompt: string;
  description: string;
  type: string;
  name?: string;
  model?: string;
  reasoningLevel?: string;
  carryRequest?: true;
  /** Messages for it that came while it waited: its first turn reads them after its task. */
  messages?: AgentHeldMessage[];
  cap: number;
  at: number;
};
type AgentHeldMessage = { requestId: string; from: string; text: string };

/** The optional fields of a spawn, the same for one that starts now and one that waited. */
function agentOptions(row: any = undefined): Pick<AgentQueueEntry, "name" | "model" | "reasoningLevel" | "carryRequest"> {
  return {
    ...(typeof row.name === "string" && row.name.length <= MAX_AGENT_NAME_CHARS && AGENT_NAME_CHARS.test(row.name) ? { name: row.name } : {}),
    ...(isAgentModel(row.model) ? { model: row.model } : {}),
    ...(AGENT_LEVELS.includes(row.reasoningLevel) ? { reasoningLevel: row.reasoningLevel } : {}),
    ...(row.carryRequest === true ? { carryRequest: true } : {}),
  };
}

/** The queue in bb's own plugin storage, so a bb restart does not forget a spawn
 * the person was told is waiting. A bb that gives the plugin no store gets the
 * line in memory instead — the agents still run, and a restart forgets them — the
 * same shape (and the same one warning) the pi package cards use. */
let agentQueueMemory: AgentQueueEntry[] = [];
let agentQueueStoreWarned = false;

function agentQueueKv(bb: any = undefined) {
  const kv = bb?.storage?.kv;
  if (kv === undefined || kv === null || typeof kv.get !== "function" || typeof kv.set !== "function") {
    if (!agentQueueStoreWarned) {
      agentQueueStoreWarned = true;
      process.stderr.write("agents: this bb gives the plugin no store, so a spawn queued for a free slot is not remembered across a restart\n");
    }
    return null;
  }
  return kv;
}

function agentQueueEntry(row: any = undefined): AgentQueueEntry | null {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
  const requestId = String(row.requestId ?? "");
  const sourceThreadId = String(row.sourceThreadId ?? "");
  const root = String(row.root ?? "");
  const prompt = String(row.prompt ?? "");
  const description = String(row.description ?? "");
  const type = String(row.type ?? "");
  const cap = row.cap;
  const at = row.at;
  if (requestId === "" || sourceThreadId === "" || root === "" || prompt === "" || description === "" || type === "") return null;
  if (!Number.isInteger(cap) || cap < 1 || cap > MAX_CONCURRENCY_CEILING) return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  const messages: AgentHeldMessage[] = (Array.isArray(row.messages) ? row.messages : []).filter(
    (kept: any) => typeof kept?.requestId === "string" && typeof kept.from === "string" && typeof kept.text === "string",
  );
  return { requestId, sourceThreadId, root, prompt, description, type, ...agentOptions(row), ...(messages.length > 0 ? { messages } : {}), cap, at };
}

/** One change of the line at a time: each is a read, then a write of the whole row, and a second one in between would
 * be lost. A drain holds it for its whole pass, so a message is never kept for a spawn that is already on its way. */
let agentQueueBusy: Promise<unknown> = Promise.resolve();
function agentQueueLocked<T>(work: () => Promise<T>): Promise<T> {
  const done = agentQueueBusy.then(work, work);
  agentQueueBusy = done.catch(() => undefined);
  return done;
}

/** The line, without the spawns that already have their chat (a store that didn't take the shorter line still holds
 * them). Throws when bb can't read it: whoever changes the line must not write an empty one over it. */
async function agentQueueLoad(bb: any = undefined): Promise<AgentQueueEntry[]> {
  const kv = agentQueueKv(bb);
  if (kv === null) return agentQueueMemory.slice();
  const row = await kv.get(AGENT_QUEUE_KEY);
  const entries = row !== null && typeof row === "object" && Array.isArray(row.entries) ? row.entries : [];
  // A row that is not the shape this file wrote is dropped, never started: half
  // a spawn is not a spawn.
  return entries
    .map((entry: any) => agentQueueEntry(entry))
    .filter((entry: AgentQueueEntry | null) => entry !== null && !agentStarted.has(entry.requestId)) as AgentQueueEntry[];
}

/** The line for a caller that only looks: empty when bb can't read it. */
async function agentQueueRead(bb: any = undefined): Promise<AgentQueueEntry[]> {
  try {
    return await agentQueueLoad(bb);
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("agents: the queue could not be read: " + String(error?.message ?? error) + "\n");
    return [];
  }
}

/** The last write of the line failed. */
let agentQueueUnsaved = false;

/** Whether the store took it. */
async function agentQueueWrite(bb: any = undefined, entries: AgentQueueEntry[] = []): Promise<boolean> {
  const kv = agentQueueKv(bb);
  if (kv === null) {
    agentQueueMemory = entries.slice();
    return true;
  }
  try {
    await kv.set(AGENT_QUEUE_KEY, { v: 1, entries });
    agentQueueUnsaved = false;
    return true;
  } catch (error: any) {
    agentQueueUnsaved = true;
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("agents: the queue could not be written: " + String(error?.message ?? error) + "\n");
    return false;
  }
}

/** The most the line's row may hold once a message is kept in it. bb takes 256 KB for one value, and the rest is for
 * the spawns that still come. */
const MAX_AGENT_QUEUE_BYTES = 180 * 1024;

/** The waiting spawns that got their chat, with the messages kept for them: a message that comes in that moment goes to
 * the chat. The newest hundred, in memory. */
const agentStarted = new Map<string, { thread: string; messages: string[] }>();
function noteAgentStarted(entry: AgentQueueEntry, thread: string) {
  agentStarted.set(entry.requestId, { thread, messages: (entry.messages ?? []).map((kept) => kept.requestId) });
  if (agentStarted.size > 100) agentStarted.delete(agentStarted.keys().next().value as string);
}

/** Keep one message for an agent that waits for a free place. Once per request. */
function agentHold(bb: any, input: { requestId: string; sourceThreadId: string; waiting: string; text: string }): Promise<{ held: boolean; thread: string; reason: string }> {
  return agentQueueLocked(async () => {
    let queue: AgentQueueEntry[];
    try {
      queue = await agentQueueLoad(bb);
    } catch {
      return { held: false, thread: "", reason: "it has not started, and bb could not read what is waiting just now." };
    }
    const entry = queue.find((row) => row.requestId === input.waiting);
    if (entry === undefined) {
      const started = agentStarted.get(input.waiting);
      if (started?.messages.includes(input.requestId)) return { held: true, thread: "", reason: "" };
      if (started !== undefined) return { held: false, thread: started.thread, reason: "" };
      // Not known: it was stopped, or bb started again since. The host says so.
      return { held: false, thread: "", reason: "" };
    }
    const kept = entry.messages ?? [];
    if (kept.some((message) => message.requestId === input.requestId)) return { held: true, thread: "", reason: "" };
    const messages = [...kept, { requestId: input.requestId, from: input.sourceThreadId, text: input.text }];
    const next = queue.map((row) => (row === entry ? { ...entry, messages } : row));
    if (Buffer.byteLength(JSON.stringify(next)) > MAX_AGENT_QUEUE_BYTES) {
      return { held: false, thread: "", reason: "it has not started, and bb has no room to keep a message this long for it. Send it once it runs, or send a shorter one." };
    }
    if (!(await agentQueueWrite(bb, next))) return { held: false, thread: "", reason: "it has not started, and bb could not keep the message for it." };
    return { held: true, thread: "", reason: "" };
  });
}

/** The main chat of a thread's tree: the top of its parent chain. That is the
 * chat a cap is counted per and a line is kept for, whichever member of the tree
 * asked (a nested agent's spawn waits in its tree's line, not in a second one). */
async function agentMainChat(sdk: any, threadId: string): Promise<string> {
  let id = threadId;
  for (let step = 0; step < AGENT_TREE_MAX_DEPTH + 16; step += 1) {
    let row: any = null;
    try {
      row = await sdk.threads.get({ threadId: id });
    } catch {
      return id;
    }
    const parent = row !== null && typeof row === "object" && typeof row.parentThreadId === "string" ? row.parentThreadId : "";
    if (parent === "" || parent === id) return id;
    id = parent;
  }
  return id;
}

/** An agent chat's title, empty when bb has none or does not answer. */
async function agentTitle(sdk: any, threadId: string): Promise<string> {
  try {
    const row = await sdk.threads.get({ threadId });
    return typeof row?.title === "string" ? row.title.slice(0, 100) : "";
  } catch {
    return "";
  }
}

/** How many agents run in this chat's tree: its children and THEIR children,
 * counted by bb's own status word. An idle chat holds no slot — a parent waiting
 * on its own child has released its place, which is the CLI's rule too. */
async function agentTreeRunning(sdk: any, root: string): Promise<number> {
  let running = 0;
  let level: string[] = [root];
  for (let depth = 0; depth < AGENT_TREE_MAX_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const id of level) {
      let rows: any = [];
      try {
        rows = await sdk.threads.list({ parentThreadId: id, limit: AGENT_TREE_PAGE });
      } catch {
        continue;
      }
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row === null || typeof row !== "object") continue;
        if (AGENT_RUNNING_STATUSES.includes(String(row.status))) running += 1;
        if (typeof row.id === "string" && row.id !== "") next.push(row.id);
      }
    }
    level = next;
  }
  return running;
}

/** The rows under one chat, at EVERY depth, nearest level first: the agents a stop
 * can reach ("an agent you spawned, or any agent below it"). Bounded exactly like
 * the cap's count, so one broken tree cannot make a stop read forever. Each row
 * keeps bb's own parentThreadId, which is how the subtree of one agent among these
 * is read without a second walk. */
async function agentDescendants(sdk: any, root: string): Promise<any[]> {
  const found: any[] = [];
  let level: string[] = [root];
  for (let depth = 0; depth < AGENT_TREE_MAX_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const id of level) {
      let rows: any = [];
      try {
        rows = await sdk.threads.list({ parentThreadId: id, limit: AGENT_TREE_PAGE });
      } catch {
        continue;
      }
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row === null || typeof row !== "object" || typeof row.id !== "string" || row.id === "") continue;
        found.push(row);
        next.push(row.id);
      }
    }
    level = next;
  }
  return found;
}

/** Whether a chat is an agent's: started by the chat above it and owned by it. A chat a person nested or forked there
 * has the same parent and another owner, or none. */
function isAgentRow(row: any): boolean {
  return typeof row?.parentThreadId === "string" && row.parentThreadId !== "" && row.lifecycleOwnerThreadId === row.parentThreadId;
}

/** Whether a name is meant by a pattern. A copy of matchesPattern in the subagents package (src/shared/delivery-text.ts),
 * because this plugin imports nothing from it: change both. */
export function matchesPattern(pattern: string, name: string): boolean {
  const asked = pattern.trim();
  if (asked === "*") return true;
  if (name === "") return false;
  const said = name.toLowerCase();
  const [first = "", ...rest] = asked.toLowerCase().split("*");
  const last = rest.pop();
  if (last === undefined) return said === first;
  if (!said.startsWith(first)) return false;
  let at = first.length;
  for (const part of rest) {
    const found = said.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  return said.length - last.length >= at && said.endsWith(last);
}

type AgentMatch = { thread: string; waiting: string; name: string; type: string; status: string; matched: boolean };

/** SEVERAL AGENTS AT ONCE: every running or waiting agent of the asking chat's own tree, each with whether the pattern
 * means it. The tree is one chat with the agents it started and theirs. Another chat of the person is never read, also
 * not one that hangs under this one: the way up stops at the first chat that is no agent's, and the way down follows
 * agents only. A read that fails throws, because a list with a hole would say nothing about the agents in it. */
async function agentsMeant(bb: any, sourceThreadId: string, pattern: string): Promise<AgentMatch[]> {
  const sdk = pluginSdk(bb);
  const seen = new Set<string>();
  let root = sourceThreadId;
  for (;;) {
    const row = await sdk.threads.get({ threadId: root });
    if (row === null || typeof row !== "object") throw new Error("bb does not know the chat " + root);
    if (!isAgentRow(row) || seen.has(root)) break;
    seen.add(root);
    root = row.parentThreadId;
  }
  const agents: any[] = [];
  const inTree = new Set<string>([root]);
  for (const id of inTree) {
    for (let offset = 0; ; offset += AGENT_TREE_PAGE) {
      const rows = await sdk.threads.list({ parentThreadId: id, limit: AGENT_TREE_PAGE, offset });
      if (!Array.isArray(rows)) throw new Error("bb answered no list of the agents of " + id);
      for (const row of rows) {
        if (!isAgentRow(row) || row.parentThreadId !== id || typeof row.id !== "string" || inTree.has(row.id)) continue;
        if ((row.archivedAt ?? null) !== null || (row.deletedAt ?? null) !== null) continue;
        inTree.add(row.id);
        agents.push(row);
      }
      if (rows.length < AGENT_TREE_PAGE) break;
    }
  }
  const waiting = (await agentQueueLoad(bb)).filter((entry) => inTree.has(entry.sourceThreadId));
  // An agent whose turn is over but whose own agents still work is not finished: the CLI holds it running until they are.
  const working = new Set<string>(waiting.map((entry) => entry.sourceThreadId));
  for (const row of agents) if (AGENT_RUNNING_STATUSES.includes(String(row.status))) working.add(row.parentThreadId);
  // From the deepest up: a parent stands before its children in this list.
  for (const row of agents.slice().reverse()) if (working.has(row.id)) working.add(row.parentThreadId);
  const meant = (id: string, name: string) => id !== sourceThreadId && matchesPattern(pattern, name);
  return [
    ...agents
      .filter((row) => String(row.status) !== "stopping" && (AGENT_RUNNING_STATUSES.includes(String(row.status)) || working.has(row.id)))
      .map((row) => {
        const name = agentNameInTitle(row.title);
        return { thread: row.id, waiting: "", name, type: "", status: String(row.status), matched: meant(row.id, name) };
      }),
    ...waiting.map((entry) => ({ thread: "", waiting: entry.requestId, name: entry.name ?? "", type: entry.type, status: "waiting", matched: meant("", entry.name ?? "") })),
  ];
}

/** ANOTHER OF THE PERSON'S OWN CHATS, for SendMessage's `session:` arm and for a
 * bare address this tree did not answer (lane bb-agents-3). bb is one person's
 * slice, so "another chat" is another thread of this bb and there is no second
 * fact to check: a chat here IS the person's. Read out of bb, never assumed —
 * the exact id first, by a direct read so it is found however many chats exist,
 * then a whole title (case-insensitive), then the start of an id of at least
 * MIN_AGENT_ID_PREFIX characters. None found and more than one found both refuse
 * in words: a message is never delivered to a chat picked by a coin toss.
 *
 * The addresses the OTHER arm owns are not answered here — @parent, main and a
 * wildcard never leave the tree — because a name the tree did answer is never
 * re-read outside it. Only the plain miss that ends agent.resolve's own search
 * arrives with a bare name. */
async function agentPeerChat(sdk: any, sourceThreadId: string, wanted: any = undefined): Promise<{ thread: string; refused: string }> {
  const said = String(wanted ?? "").trim();
  if (said === "") return { thread: "", refused: "session: needs a chat name or an id after it, so nothing was sent." };
  const at = (row: any) => {
    const id = String(row?.id ?? "");
    return id === ""
      ? { thread: "", refused: "This slice has no chat called or starting with \"" + said + "\", so nothing was sent." }
      : id === String(sourceThreadId)
        ? { thread: "", refused: "\"" + said + "\" is this chat itself, so there is nowhere to send it. Name another chat, or drop session: to message this chat's own tree." }
        : { thread: id, refused: "" };
  };
  // An exact id: one direct read, so no page of chats can hide it.
  let exact: any = null;
  try {
    exact = await sdk.threads.get({ threadId: said });
  } catch {
    exact = null;
  }
  if (exact !== null && typeof exact === "object" && String(exact.id ?? "") !== "") return at(exact);
  const rows: any[] = [];
  let more = false;
  for (let page = 0; page < PEER_CHATS_MAX_PAGES; page += 1) {
    let answer: any = [];
    try {
      answer = await sdk.threads.list({ limit: PEER_CHATS_PAGE, offset: page * PEER_CHATS_PAGE });
    } catch {
      return { thread: "", refused: "bb could not read this slice's chats just now, so nothing was sent. Try again." };
    }
    const pageRows = Array.isArray(answer) ? answer : [];
    for (const row of pageRows) {
      if (row !== null && typeof row === "object" && typeof row.id === "string" && row.id !== "") rows.push(row);
    }
    // A short page is the end of the list; PEER_CHATS_MAX_PAGES full pages means
    // there may be more, and that is said rather than searched forever.
    if (pageRows.length < PEER_CHATS_PAGE) {
      more = false;
      break;
    }
    more = true;
  }
  const lowered = said.toLowerCase();
  const titled = rows.filter((row: any) => String(row.title ?? "").trim().toLowerCase() === lowered);
  if (titled.length === 1) return at(titled[0]);
  if (titled.length > 1) {
    return { thread: "", refused: "\"" + said + "\" titles " + String(titled.length) + " of this slice's chats (" + titled.map((row: any) => String(row.id)).join(", ") + "), so nothing was sent. Use the chat's id." };
  }
  const prefixed = said.length >= MIN_AGENT_ID_PREFIX ? rows.filter((row: any) => String(row.id).startsWith(said)) : [];
  if (prefixed.length === 1) return at(prefixed[0]);
  if (prefixed.length > 1) {
    return { thread: "", refused: "\"" + said + "\" starts more than one of this slice's chats (" + prefixed.map((row: any) => String(row.id)).join(", ") + "), so nothing was sent. Use more of the id." };
  }
  if (more) {
    return { thread: "", refused: "This slice has more chats than one search reads and none of them is called or starts with \"" + said + "\". Use the chat's id." };
  }
  return { thread: "", refused: "This slice has no chat called or starting with \"" + said + "\", so nothing was sent." };
}

/** THE ONE PLACE A CHILD CHAT IS CREATED, so an agent that starts at once and one
 * that waited for a slot are the same spawn: the parent's project, the parent's
 * own environment (the same folder), nested under the parent and owned by it, at
 * "auto" notifications — bb core then wakes the parent with the child's answer,
 * which is the whole of "the agent reports back". */
async function spawnAgentThread(sdk: any, request: any = undefined): Promise<string> {
  const parent = await sdk.threads.get({ threadId: request.sourceThreadId });
  if (parent === null || typeof parent !== "object" || typeof parent.projectId !== "string" || parent.projectId === "") {
    throw new Error("bb does not know the chat that asked for this agent");
  }
  const title = typeof request.name === "string" && request.name !== "" ? request.name + ": " + request.description : request.description;
  const environment = typeof parent.environmentId === "string" && parent.environmentId !== ""
    ? { type: "reuse", environmentId: parent.environmentId }
    : { type: "project-default" };
  const thread = await sdk.threads.spawn({
    projectId: parent.projectId,
    providerId: "pi-durable",
    environment,
    parentThreadId: request.sourceThreadId,
    lifecycleOwnerThreadId: request.sourceThreadId,
    parentNotifications: "auto",
    title,
    ...(request.model === undefined ? {} : { model: request.model }),
    ...(request.reasoningLevel === undefined ? {} : { reasoningLevel: request.reasoningLevel }),
    // The hidden part is the request's id and nothing else: the host artifact takes it out of the message and names
    // the request on the chat's first submit (src/host.ts, AGENT_REQUEST_MARKER).
    input: [
      { type: "text", text: request.prompt },
      // What came while it waited, in the words bb puts above a message from another chat.
      ...(request.messages ?? []).map((kept: AgentHeldMessage) => ({ type: "text", text: "[bb message from thread:" + kept.from + "]\n\n" + kept.text })),
      ...(request.carryRequest === true ? [{ type: "text", text: "pc-agent-request:" + request.requestId, visibility: "agent-only" }] : []),
    ],
  });
  if (thread === null || typeof thread !== "object" || typeof thread.id !== "string" || thread.id === "") throw new Error("bb answered no thread");
  return thread.id;
}

/** ONE DRAIN PASS. The head of each main chat's line is offered a slot, in the
 * order the spawns were queued, and a line whose head cannot start does not start
 * its second entry (FIFO, or the queue overtakes itself). An entry that bb
 * refuses outright is dropped with a log rather than retried forever: a spawn bb
 * said no to twice is a spawn bb will say no to again, and a line that never moves
 * is a line that never moves. */
async function agentQueueDrain(bb: any = undefined): Promise<void> {
  // The store still holds a spawn that has its chat: after a restart it would start again.
  if (agentQueueUnsaved) await agentQueueLocked(async () => agentQueueWrite(bb, await agentQueueLoad(bb)));
  if ((await agentQueueRead(bb)).length === 0) return;
  await agentQueueLocked(() => agentQueuePass(bb));
}

async function agentQueuePass(bb: any = undefined): Promise<void> {
  const entries = await agentQueueLoad(bb);
  const sdk = pluginSdk(bb);
  const running = new Map<string, number>();
  const blocked = new Set<string>();
  const waiting: AgentQueueEntry[] = [];
  let dropped = false;
  for (const entry of entries) {
    if (blocked.has(entry.root)) {
      waiting.push(entry);
      continue;
    }
    if (!running.has(entry.root)) running.set(entry.root, await agentTreeRunning(sdk, entry.root));
    const count = running.get(entry.root) as number;
    if (count >= entry.cap) {
      blocked.add(entry.root);
      waiting.push(entry);
      continue;
    }
    try {
      const thread = await spawnAgentThread(sdk, entry);
      noteAgentStarted(entry, thread);
      running.set(entry.root, count + 1);
      dropped = true;
      // Taken out of the line at once: a bb that stops in the middle of a pass must not start it a second time.
      await agentQueueWrite(bb, entries.filter((other) => !agentStarted.has(other.requestId)));
      bb?.log?.info?.("agents: a queued agent started in " + thread + " (" + entry.description + ")");
    } catch (error: any) {
      dropped = true;
      blocked.add(entry.root);
      bb?.log?.warn?.("agents: a queued agent could not start: " + String(error?.message ?? error));
    }
  }
  if (dropped) await agentQueueWrite(bb, waiting);
}

/** THE QUEUE'S ENGINE, as a bb background service: a queued spawn must start
 * without anyone asking again, because the parent was already told it is waiting
 * and has no second call to make. One pass per AGENT_QUEUE_POLL_MS, and no pass
 * at all while the line is empty. */
function agentQueueAtStart(bb: any = undefined): void {
  if (typeof bb?.background?.service !== "function") return;
  bb.background.service("agents", {
    async start(signal: any) {
      while (signal?.aborted !== true) {
        try {
          await agentQueueDrain(bb);
        } catch (error: any) {
          if (process.env.PC_AGENT_DEBUG) process.stderr.write("agents: a drain pass failed: " + String(error?.message ?? error) + "\n");
        }
        await sleepMs(AGENT_QUEUE_POLL_MS, signal);
      }
    },
  });
}

// ListAgents (lane bb-agents, piece 2): called by this plugin's host artifact only,
// from the agent.list.request event; the answer is bb's own children, read from
// its tree. No request id is echoed beyond input checking: the bridge holds it,
// and the op that carries the answer names it.
const agentListInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "requestId"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  for (const key of ["sourceThreadId", "requestId"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  return null;
});

// The address a SendMessage names, resolved to a thread (lane bb-agents, piece 2):
// called by this plugin's host artifact only, from the agent.send.request event.
// The model's `to` is NEVER a thread id the bridge trusts: it is a name this chat
// gave a child, an id or the start of one, @parent, main, or session:<chat> — and
// this op says which chat that is, or refuses in words the model can act on. bb is
// the only place the answer exists, because the chats are bb's own.
//
// TWO ARMS, and which one answered is a fact the wake needs (lane bb-agents-3):
// the tree arm is "a chat it started or the chat that started it"
// (threadFamily), and the ADDRESSED arm is a chat the model named outright — the
// top of this tree (`main`) or another of the person's chats (`session:<chat>`,
// and a bare name nothing in the tree answered). The addressed arm answers
// external:true, and that is the one thing the wake does differently: it skips the
// tree rule (a chat two levels up, or a chat in another project, is not one level
// each way). The person's stop rule, the idempotency marker and bb's own /send are
// the wake's for both arms.
const agentResolveInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "requestId", "to"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  for (const key of ["sourceThreadId", "requestId"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  if (typeof value.to !== "string" || value.to === "" || value.to.length > 256) return "to must be a non-empty string of at most 256 characters";
  return null;
});

/** `external` is REQUIRED rather than optional (lane bb-agents-3): an answer that
 * forgot to say which arm it came from would send the wake back through the tree
 * rule and quietly refuse the chat the caller just named. A refusal is never
 * external — there is no thread to be outside the tree. */
const agentResolveOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  const thread = value.thread;
  const refused = value.refused;
  if (typeof thread !== "string" || typeof refused !== "string") return "expected {thread, refused, external}";
  if (thread !== "" && refused !== "") return "a resolve answers a thread or a refusal, never both";
  if (thread === "" && refused === "") return "a resolve answers a thread or a refusal";
  if (typeof value.external !== "boolean") return "external must be true or false";
  if (refused !== "" && value.external === true) return "a refusal is never external: there is no chat to name";
  return null;
});

/** The most agents one pattern may mean: pc-agent/1's MAX_AGENT_SEND_ROWS. */
const MAX_AGENT_MATCHES = 200;

/** What a SendMessage to a pattern would reach. Called by this plugin's host artifact only. */
const agentMatchOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.refused !== "string" || !Array.isArray(value.agents)) return "expected {agents, refused}";
  for (const row of value.agents) {
    for (const key of ["thread", "waiting", "name", "type", "status"]) if (typeof row?.[key] !== "string") return "an agent's " + key + " must be a string";
    if ((row.thread === "") === (row.waiting === "")) return "an agent has a chat or waits for one, exactly one";
    if (typeof row.matched !== "boolean") return "matched must be true or false";
  }
  return null;
});

const agentHoldInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) if (!["sourceThreadId", "requestId", "waiting", "text"].includes(key)) return "unknown field " + JSON.stringify(key);
  for (const key of ["sourceThreadId", "requestId", "waiting"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  return typeof value.text === "string" && value.text !== "" ? null : "text must be a non-empty string";
});

const agentHoldOutput = objectSchema((value: any) => {
  if (typeof value?.held !== "boolean" || typeof value.thread !== "string" || typeof value.reason !== "string") return "expected {held, thread, reason}";
  return null;
});

/** The name this plugin gave a child, read out of the title it wrote: the spawn
 * writes "name: description", and only a head that passes the name rules is a name
 * (a description holding ": " is not one). The daemon reads the same convention
 * back the same way (pc-agentd's agentlist.ts). */
function agentNameInTitle(title: any): string {
  const said = String(title ?? "");
  const at = said.indexOf(": ");
  if (at <= 0) return "";
  const head = said.slice(0, at);
  return AGENT_NAME_CHARS.test(head) && head.length <= MAX_AGENT_NAME_CHARS ? head : "";
}

// A stop (lane bb-agents-3, TaskStop): called by this plugin's host artifact only,
// from the agent.stop.request event. The ADDRESS is the same one SendMessage takes
// (a name this chat gave a child, an id or the start of one), and the tree is read
// here because it is bb's: the stop itself is bb's own threads.stop, which
// interrupts the turn the way the person's Stop button does. A spawn still waiting
// in this chat's line has no chat, so it is withdrawn from the queue by the name it
// was given and never starts.
const agentStopInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "requestId", "to"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  for (const key of ["sourceThreadId", "requestId"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  if (typeof value.to !== "string" || value.to === "" || value.to.length > 256) return "to must be a non-empty string of at most 256 characters";
  return null;
});

const agentStopOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  const { thread, refused, message } = value as any;
  if (typeof thread !== "string" || typeof refused !== "string" || typeof message !== "string") return "expected {thread, refused, message}";
  const answers = (thread !== "" ? 1 : 0) + (refused !== "" ? 1 : 0) + (message !== "" ? 1 : 0);
  if (answers !== 1) return "a stop answers a stopped chat, a withdrawn wait or a refusal, exactly one";
  return null;
});

const agentListOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  const threads = value.threads;
  if (!Array.isArray(threads)) return "expected {threads}";
  if (threads.length > MAX_AGENT_LIST_ROWS) return "threads carries at most " + MAX_AGENT_LIST_ROWS + " rows";
  for (const row of threads) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) return "every thread row must be an object";
    for (const key of Object.keys(row)) {
      if (!["id", "title", "status"].includes(key)) return "unknown thread row field " + JSON.stringify(key);
    }
    if (typeof row.id !== "string" || row.id === "" || row.id.length > 256) return "a row's id must be a non-empty string of at most 256 characters";
    if (typeof row.title !== "string" || row.title.length > MAX_AGENT_TITLE_CHARS) return "a row's title must be a string of at most " + MAX_AGENT_TITLE_CHARS + " characters";
    if (typeof row.status !== "string" || row.status.length > 256) return "a row's status must be a string of at most 256 characters";
  }
  return null;
});

const sideChatOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.thread !== "string" || value.thread === "") return "expected {thread}";
  return null;
});

// A helper's chat (design B, 2026-12-22): called by this plugin's host artifact
// from the helper.open event, never by the model. It spawns the child thread
// under the parent (bb's own nesting, no double answer: parentNotifications off,
// lifecycleOwnerThreadId the parent) with the task as its visible message and
// the request id as an agent-only part the opening turn hands back to adopt.
const MAX_HELPER_TASK_CHARS = 8192;

const helperOpenInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["sourceThreadId", "requestId", "conversation", "name", "task"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  for (const key of ["sourceThreadId", "requestId", "conversation", "name"]) {
    if (typeof value[key] !== "string" || value[key] === "" || value[key].length > 256) return key + " must be a non-empty string of at most 256 characters";
  }
  if (typeof value.task !== "string" || value.task.length > MAX_HELPER_TASK_CHARS) return "task must be a string of at most " + MAX_HELPER_TASK_CHARS + " characters";
  return null;
});

const helperOpenOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.thread !== "string" || value.thread === "") return "expected {thread}";
  return null;
});

/** bb's plugin SDK, which is where the projects, hosts and threads the side
 * chat needs live: the API root a plugin's factory is handed (`BbPluginApi` on
 * bb 0.51.1) carries no `projects`, no `threads` and no `hosts.list` — its
 * `hosts` is the host CONTROL PLANE (`declareSharedPorts` and friends), not the
 * host list. Reading the old shape is a TypeError ("Cannot read properties of
 * undefined (reading 'list')") that bb answers as HTTP 500, which is what a
 * side chat in any folder did on 0.51.1 until this was measured; a bb that binds
 * no SDK at all (an isolated harness) gets the sentence instead. */
function pluginSdk(bb: any = undefined) {
  const sdk = bb?.sdk;
  if (sdk === undefined || sdk === null) {
    throw new Error("this bb does not bind its plugin SDK (bb.sdk), so a side chat cannot open here");
  }
  return sdk;
}

/** The bb project whose source is exactly this folder, created when there is
 * none: bb places a thread in a project, and a new project for a routed folder
 * is how the side chat shows up under that folder's name in the sidebar. The
 * host is the one the existing projects use (a slice's bb has one host, the
 * local daemon), else the first host bb lists. */
async function projectFor(bb: any = undefined, folder: any = undefined) {
  const sdk = pluginSdk(bb);
  const projects = await sdk.projects.list({});
  const found = projects.find((project: any) => (project.sources ?? []).some((source: any) => source.path === folder));
  if (found) return found;
  let hostId = projects.flatMap((project: any) => project.sources ?? []).find((source: any) => typeof source.hostId === "string")?.hostId;
  if (hostId === undefined) hostId = (await sdk.hosts.list())[0]?.id;
  if (typeof hostId !== "string" || hostId === "") throw new Error("bb has no host to place the folder on");
  const name = folder.split("/").filter((part: any) => part !== "").pop() ?? "home";
  return sdk.projects.create({ name, source: { hostId, type: "local_path", path: folder } });
}

/** The first message: the fixed prefix, a mention of the source thread (the
 * link back, rendered by bb as a thread chip), and the agent's brief. */
async function sideChatMessage(bb: any = undefined, input: any = undefined) {
  let label = SIDE_CHAT_FALLBACK_LABEL;
  try {
    const listed = await pluginSdk(bb).threads.list({ threadIds: [input.sourceThreadId], limit: 1 });
    const title = Array.isArray(listed) ? listed[0]?.title : undefined;
    if (typeof title === "string" && title.trim() !== "") label = title.trim().slice(0, 80);
  } catch {
    // The label is decoration; the mention's threadId is the link.
  }
  const start = SIDE_CHAT_PREFIX.length;
  return {
    type: "text",
    text: SIDE_CHAT_PREFIX + label + ":\n\n" + input.brief,
    mentions: [{ start, end: start + label.length, resource: { kind: "thread", threadId: input.sourceThreadId, label } }],
  };
}

// --- the pi package card (t875, owner ruling 2026-12-18) -------------------
//
// The agent asks its harness to install ONE pi package, by exact version, into
// the person's own ~/.pi/agent. The host artifact resolves the registry
// document and the tarball (that is the side that can fetch and hash), stages
// the bytes, and asks here; this artifact is where bb's UI lives, so this is
// where the question is raised.
//
// RAISE AND RETURN, then POLL (the sites card's shape, and the plugin card's
// own fix, #54): bb's CLI transport is undici, whose DEFAULT headers timeout is
// 300 s, while a card lives ten minutes. A handler that AWAITED its card could
// only ever answer into a request that had already died, and the failure was
// reported to the agent as if it were the owner's answer. So
// "pi.package.approval" raises, records and returns; "pi.package.approvalState"
// answers what the card did, and every call is short by construction.
const PI_PACKAGE_RENDERER = "pi-package-approval";
const PI_PACKAGE_TIMEOUT_MS = 600000;
const PI_PACKAGE_CARD_KEY = "pi-package-card/";
const PI_PACKAGE_CARD_STATES = ["pending", "submitted", "cancelled", "refused"];
const PI_PACKAGE_CLOSED_REASONS = ["expired", "dismissed", "interrupted", "refused"];

/** The owner's copy: the same question and the same facts Pi Roam's package card shows, from the one place the
 * two apps' words live (src/package-card.ts), which is also where the digest is spelled out for a person.
 *
 * NOTHING HERE IS COMPUTED. The size, the publisher, how many packages come with it, what it replaces and the
 * fingerprint are all pc-acts' answer (src/acts.ts' package-check, read off npm by the side that can read it), so
 * the card cannot promise bytes nobody has looked at: this artifact has not touched the registry since 2026-12-24. */
function piPackageHeadline(input: any = undefined) {
  return PACKAGE_COPY.ask(String(input.name ?? ""), String(input.version ?? ""));
}

function piPackagePayload(input: any = undefined) {
  const facts = packageFactsFrom(input);
  return {
    requestId: input.requestId,
    name: input.name,
    version: input.version,
    integrity: input.integrity,
    title: PACKAGE_COPY.title,
    ask: piPackageHeadline(input),
    // The card's body: Pi Roam's three facts, in its own sentences (size and publisher, what it may do once it is
    // loaded, the fingerprint of these bytes and of nothing else).
    facts: facts === null ? [] : packageFactLines(facts),
    install: PACKAGE_COPY.install,
    decline: PACKAGE_COPY.decline,
    notNow: PACKAGE_COPY.notNow,
  };
}

// The epoch this process stamps on the cards it raises. A stored card still
// pending under another epoch was up when that server generation went away: it
// is answered as interrupted, never raised a second time. Nanoseconds inside
// this process, so two generations can never agree on one (a millisecond is not
// a unique key: two loads in the same millisecond stamped the same epoch on the
// sites card and each read the other's card as its own).
const PI_PACKAGE_EPOCH = String(process.pid) + "-" + String(process.hrtime.bigint());
const piPackageCards = new Map();
let piPackageStoreWarned = false;

/** This plugin's own store, or null on a bb that gives a server artifact none
 * (the read-only arms in the suite, and any older bb). A store-less server
 * still raises cards; what it cannot do is remember one across a restart. */
function piPackageCardStore(bb: any = undefined) {
  const storage = bb === undefined || bb === null ? undefined : bb.storage;
  const kv = storage === undefined || storage === null ? undefined : storage.kv;
  if (kv === undefined || kv === null || typeof kv.get !== "function" || typeof kv.set !== "function") {
    if (!piPackageStoreWarned) {
      piPackageStoreWarned = true;
      process.stderr.write("pi package card: this bb gives the plugin no store, so a card cannot be remembered across a restart\n");
    }
    return null;
  }
  return kv;
}

/** The card's one answer shape, from the record: a pending card says pending and
 * carries its expiry, a closed one carries the reason it closed. */
function piPackageCardAnswer(requestId: any = undefined, card: any = undefined) {
  const answer: any = {
    requestId,
    state: card.state,
    expiresAt: Number.isInteger(card.expiresAt) && card.expiresAt > 0 ? card.expiresAt : 0,
  };
  if (card.state === "submitted") {
    answer.decision = card.decision === "install" ? "install" : "decline";
    if (card.record) answer.record = card.record;
  }
  if (card.state === "cancelled" || card.state === "refused") {
    answer.reason = PI_PACKAGE_CLOSED_REASONS.includes(card.reason) ? card.reason : "interrupted";
  }
  return answer;
}

async function persistPiPackageCard(bb: any = undefined, requestId: any = undefined, card: any = undefined) {
  const kv = piPackageCardStore(bb);
  if (kv === null) return;
  try {
    await kv.set(PI_PACKAGE_CARD_KEY + requestId, {
      record: card.record,
      state: card.state,
      reason: card.reason,
      decision: card.decision,
      expiresAt: card.expiresAt,
      epoch: card.epoch,
    });
  } catch (error: any) {
    // A record that could not be written costs a second card after a restart,
    // which is the re-ask this record exists to stop: never swallow it.
    process.stderr.write("pi package card: the card for " + String(requestId) + " could not be recorded: " + String(error?.message ?? error) + "\n");
  }
}

/** The card this request already has, if it has one. A second
 * pi.package.approval for the same requestId answers THIS card's state and
 * raises nothing: the host retries the raise after a transport failure, and the
 * card may well exist. */
async function piPackageCardFor(bb: any = undefined, requestId: any = undefined) {
  let card = piPackageCards.get(requestId) ?? null;
  if (card === null) {
    const kv = piPackageCardStore(bb);
    if (kv !== null) {
      let row;
      try {
        row = await kv.get(PI_PACKAGE_CARD_KEY + requestId);
      } catch (error: any) {
        process.stderr.write("pi package card: the record for " + String(requestId) + " could not be read: " + String(error?.message ?? error) + "\n");
        row = undefined;
      }
      if (row !== undefined && row !== null && typeof row === "object" && typeof row.state === "string") {
        card = {
          state: PI_PACKAGE_CARD_STATES.includes(row.state) ? row.state : "cancelled",
          record: typeof row.record === "string" ? row.record : "",
          reason: typeof row.reason === "string" ? row.reason : "",
          decision: typeof row.decision === "string" ? row.decision : "",
          expiresAt: Number.isInteger(row.expiresAt) ? row.expiresAt : 0,
          epoch: typeof row.epoch === "string" ? row.epoch : "",
        };
      }
    }
  }
  if (card === null) return null;
  if (card.state === "pending" && card.epoch !== PI_PACKAGE_EPOCH) {
    // Raised by a generation that is gone. The card existed and closed with no
    // answer, so it is answered as exactly that — and never raised again.
    // An answer given in another app before that still counts.
    card.epoch = PI_PACKAGE_EPOCH;
    settlePiPackageCard(bb, requestId, card, card.record ? await lostCard(askQueue, card.record, "install") : { outcome: "cancelled", reason: "interrupted" });
  }
  piPackageCards.set(requestId, card);
  return card;
}

/** The card settled: recorded before anything can read it back, so a poll never
 * sees a verdict that is not durable. */
function settlePiPackageCard(bb: any = undefined, requestId: any = undefined, card: any = undefined, answer: any = undefined) {
  if (answer !== null && typeof answer === "object" && answer.outcome === "submitted") {
    card.state = "submitted";
    card.reason = "";
    card.decision = answer.value !== null && typeof answer.value === "object" && answer.value.decision === "install"
      ? "install"
      : "decline";
  } else {
    // bb's own word for an expired card is "timeout"; the host and pc-agentd
    // read "expired", so the normalization happens here, once.
    const raw = String(answer?.reason ?? "cancelled");
    card.state = "cancelled";
    card.decision = "";
    card.reason = raw === "timeout" || raw === "expired" ? "expired" : refusedCard(raw) ? "dismissed" : "interrupted";
  }
  void persistPiPackageCard(bb, requestId, card);
}

/** bb.ui.requestInput, RAISED and not awaited. Returns the card's own promise,
 * or null when no card could be raised at all (a thread the UI cannot reach, a
 * server that refuses the request) — the one refusal the host may report as "no
 * card was shown", and it is answered as a state, never thrown through a
 * transport the host cannot read. */
function askPiPackageCard(bb: any = undefined, spec: any = undefined, question: any = undefined) {
  try {
    return askEverywhere((signal) => bb.ui.requestInput(spec, { signal }), askQueue, question);
  } catch (error: any) {
    process.stderr.write("pi package card: the card for " + String(spec?.payload?.requestId ?? "") + " was not raised: " + String(error?.message ?? error) + "\n");
    return null;
  }
}

const piPackageApprovalInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["threadId", "conversation", "requestId", "name", "version", "integrity", "bytes", "needs", "by", "replaces"].includes(key)) {
      return "unknown field " + JSON.stringify(key);
    }
  }
  if (typeof value.threadId !== "string" || value.threadId === "") return "threadId must be a non-empty string";
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (typeof value.name !== "string" || value.name === "") return "name must be a non-empty string";
  if (value.conversation !== undefined && typeof value.conversation !== "string") return "conversation must be a string";
  if (typeof value.version !== "string" || value.version === "") return "version must be a non-empty string";
  // The digest the card shows IS the approval: a card without one is a card
  // about a name, which is the thing this flow exists not to be.
  if (typeof value.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(value.integrity)) {
    return "integrity must be the registry's sha512 integrity string";
  }
  // THE REST OF THE FACTS ARE pc-acts' (its package-check answer), not this artifact's: it is the side that read
  // them off npm. A card is drawn with what the door said or it is not drawn at all.
  if (!Number.isInteger(value.bytes) || value.bytes <= 0) return "bytes must be a positive integer";
  if (!Number.isInteger(value.needs) || value.needs < 0) return "needs must be a count";
  if (typeof value.by !== "string" || value.by.length > 64) return "by must be at most 64 characters (may be empty)";
  if (typeof value.replaces !== "string" || value.replaces.length > 64) return "replaces must be at most 64 characters (may be empty)";
  return null;
});

const piPackageApprovalOutput = objectSchema((value: any) => piPackageCardProblem(value, false));
const piPackageStateInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "requestId") return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  return null;
});
const piPackageStateOutput = objectSchema((value: any) => piPackageCardProblem(value, true));

/** One checker for both methods, because two copies could disagree about one
 * card. */
function piPackageCardProblem(value: any = undefined, allowUnknown: any = false) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["requestId", "state", "expiresAt", "decision", "reason", "record"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (!Number.isInteger(value.expiresAt) || value.expiresAt < 0) return "expiresAt must be a non-negative integer";
  if (value.record !== undefined && (value.state !== "submitted" || typeof value.record !== "string")) return "only a submitted card names its question";
  const states = allowUnknown ? PI_PACKAGE_CARD_STATES.concat(["unknown-request"]) : PI_PACKAGE_CARD_STATES;
  if (!states.includes(value.state)) return "state must be one of " + states.join(", ");
  if (value.state === "submitted") {
    if (value.decision !== "install" && value.decision !== "decline") return "a submitted card carries its decision";
  } else if (value.decision !== undefined) {
    return "only a submitted card carries a decision";
  }
  if (value.state === "cancelled" || value.state === "refused") {
    if (!PI_PACKAGE_CLOSED_REASONS.includes(value.reason)) return "a closed card carries its reason";
  } else if (value.reason !== undefined) {
    return "only a closed card carries a reason";
  }
  return null;
}

// --- the model route card (lane classifier-models, 2026-12-18) -------------
//
// The agent asked its harness to add or edit ONE of the owner's own model
// provider rows. host.ts is the side that dry-runs the row against the relay,
// reads the table and writes nothing until the owner taps; this artifact is where
// bb's UI lives, so this is where the question is raised. It is the pi package
// card's shape (raise and RETURN, then poll: bb's transport cannot hold a request
// open for a card's ten minutes, #54) and its record, so a raise the host retries
// after a lost answer is the SAME question, and a card raised by a server
// generation that is gone is answered as interrupted instead of being asked a
// second time.
//
// What the card is allowed to know: the row the relay accepted, the two facts the
// dry run answered (whether a key is held, whether approving would clear it) and
// where the key goes. NEVER a key. A row has no key field, this card's answer is
// one word, and the key a person types afterwards is typed in the Models form,
// straight to the relay (model.set).
const MODEL_ROUTE_RENDERER = "model-route";
const MODEL_ROUTE_TIMEOUT_MS = 600000;
const MODEL_ROUTE_CARD_KEY = "model-route-card/";
const MODEL_ROUTE_CARD_STATES = ["pending", "submitted", "cancelled", "refused"];
const MODEL_ROUTE_CLOSED_REASONS = ["expired", "dismissed", "interrupted", "refused"];
/** The schema's own cap on a row (protocol/pc-agent-1.json), the relay's
 * tenant-row id shape (config.go's customRE), and the one placeholder the relay
 * substitutes a person's account id into. */
const MODEL_ROUTE_ROW_MAX = 16384;
const MODEL_ROUTE_ID = /^custom-[a-z0-9][a-z0-9._-]{0,56}$/;
const ACCOUNT_PLACEHOLDER = "{account_id}";

/** The one canonical form of a row (host.ts's canonicalRowJson, and
 * pc-agentd's): JSON with every object's keys sorted and no spaces. This artifact
 * re-hashes what it was handed before it raises a card about it, so the bytes on
 * the card are the bytes that were committed. */
function canonicalRowJson(value: any = undefined): string {
  if (value === null || typeof value !== "object") {
    const text = JSON.stringify(value);
    return text === undefined ? "null" : text;
  }
  if (Array.isArray(value)) return "[" + value.map((item: any) => canonicalRowJson(item)).join(",") + "]";
  const object: any = value;
  return "{" + Object.keys(object).sort().map((key) => JSON.stringify(key) + ":" + canonicalRowJson(object[key])).join(",") + "}";
}

function modelRouteFingerprint(action: any = undefined, rowText: any = undefined) {
  return createHash("sha256").update(String(action) + "\n" + String(rowText), "utf8").digest("hex");
}

/** The three parts of an upstream a person reads apart: the scheme (is this
 * TLS), the host (where the key goes) and the path (which of the provider's
 * doors). A string that does not parse keeps its own text and fills nothing
 * else, so the card says less rather than something wrong. */
function upstreamParts(upstream: any = undefined) {
  const text = typeof upstream === "string" ? upstream : "";
  try {
    const url = new URL(text);
    return { upstream: text, scheme: url.protocol.replace(/:$/, ""), host: url.host, path: url.pathname };
  } catch {
    return { upstream: text, scheme: "", host: upstreamHost(text), path: "" };
  }
}

/** The model ids a row offers, its default first: what a person needs to see
 * before a chat model or a classifier is added. */
function modelIdsOf(row: any = undefined) {
  const ids: string[] = [];
  const add = (id: any) => {
    if (typeof id === "string" && id !== "" && !ids.includes(id)) ids.push(id);
  };
  add(row?.default_model);
  for (const model of Array.isArray(row?.models) ? row.models : []) {
    if (model !== null && typeof model === "object") add(model.id);
  }
  return ids;
}

/** Whether a row's upstream carries the account placeholder, which is what makes
 * the account id part of keying it (the relay's HasAccountPlaceholder: exactly
 * one placeholder segment, and the key form asks for the id with the key). */
function rowNeedsAccount(row: any = undefined) {
  return typeof row?.upstream === "string" && row.upstream.includes(ACCOUNT_PLACEHOLDER);
}

/** The facts one row means for a person, in ONE shape: the agent's card and the
 * Models form's editor both hand this to app.ts's providerSummaryLines, which is
 * the one place the sentences are spelled, so the tenant reads exactly the same
 * words whether an agent asked or they did. Nothing here is a credential: a row
 * is public by construction, which is what the relay's ValidateRow enforces. */
function providerRowView(row: any = undefined, facts: any = undefined) {
  const source = row !== null && typeof row === "object" ? row : {};
  const parts = upstreamParts(source.upstream);
  const headers: any[] = [];
  if (source.headers !== null && typeof source.headers === "object" && !Array.isArray(source.headers)) {
    for (const [name, value] of Object.entries(source.headers as any)) headers.push({ name, value: String(value) });
  }
  const factsRow = facts !== null && typeof facts === "object" ? facts : {};
  const host = typeof factsRow.host === "string" && factsRow.host !== "" ? factsRow.host : parts.host;
  const previousHost = typeof factsRow.previous_host === "string" ? factsRow.previous_host : "";
  const action = factsRow.action === "edit" ? "edit" : "add";
  return {
    action,
    id: typeof source.id === "string" ? source.id : "",
    label: boundedLabel(source.label, 64),
    upstream: parts.upstream,
    scheme: parts.scheme,
    host,
    path: parts.path,
    api: typeof source.api === "string" ? source.api : "",
    role: source.role === "classifier" ? "classifier" : "chat",
    auth_header: typeof source.auth_header === "string" ? source.auth_header : "",
    auth_prefix: typeof source.auth_prefix === "string" ? source.auth_prefix : "",
    models: modelIdsOf(source),
    headers,
    // The key's name IS the row's id: the relay's store is keyed by provider, so
    // there is one key per row and no second name for it.
    key_name: typeof source.id === "string" ? source.id : "",
    holds_key: factsRow.holds_key === true,
    clears_key: factsRow.clears_key === true,
    account_required: rowNeedsAccount(source),
    exists: factsRow.exists === true,
    // The egress sentence's tense: an add, or an edit that moves the destination,
    // starts sending requests somewhere; an edit that keeps it does not.
    starts_sending: action === "add" || previousHost !== host,
    previous_host: previousHost,
  };
}

// The epoch this process stamps on the cards it raises: a record still pending
// under another epoch was raised by a generation that is gone, so it is answered
// as interrupted and never asked a second time (the pi package card's rule, and
// the reason it exists: two loads agreed once on a millisecond, and each read the
// other's card as its own).
const MODEL_ROUTE_EPOCH = String(process.pid) + "-" + String(process.hrtime.bigint());
const modelRouteCards = new Map();
let modelRouteStoreWarned = false;

/** This plugin's own store, or null on a bb that gives a server artifact none (a
 * store-less server still raises cards; it just cannot remember one across a
 * restart). */
function modelRouteCardStore(bb: any = undefined) {
  const storage = bb === undefined || bb === null ? undefined : bb.storage;
  const kv = storage === undefined || storage === null ? undefined : storage.kv;
  if (kv === undefined || kv === null || typeof kv.get !== "function" || typeof kv.set !== "function") {
    if (!modelRouteStoreWarned) {
      modelRouteStoreWarned = true;
      process.stderr.write("model route card: this bb gives the plugin no store, so a card cannot be remembered across a restart\n");
    }
    return null;
  }
  return kv;
}

/** The card's own answer shape, from the record: a pending card says pending and
 * carries its expiry, a closed one carries the reason it closed, and a submitted
 * one carries the button the owner pressed. */
function modelRouteCardAnswer(requestId: any = undefined, card: any = undefined) {
  const answer: any = {
    requestId,
    state: card.state,
    expiresAt: Number.isInteger(card.expiresAt) && card.expiresAt > 0 ? card.expiresAt : 0,
  };
  if (card.state === "submitted") {
    answer.decision = card.decision === "approve" ? "approve" : "decline";
    if (card.record) answer.record = card.record;
  }
  if (card.state === "cancelled" || card.state === "refused") {
    answer.reason = MODEL_ROUTE_CLOSED_REASONS.includes(card.reason) ? card.reason : "interrupted";
  }
  return answer;
}

async function persistModelRouteCard(bb: any = undefined, requestId: any = undefined, card: any = undefined) {
  const kv = modelRouteCardStore(bb);
  if (kv === null) return;
  try {
    await kv.set(MODEL_ROUTE_CARD_KEY + requestId, {
      record: card.record,
      state: card.state,
      reason: card.reason,
      decision: card.decision,
      expiresAt: card.expiresAt,
      epoch: card.epoch,
    });
  } catch (error: any) {
    // A record that could not be written costs a second card after a restart,
    // which is the re-ask this record exists to stop: never swallow it.
    process.stderr.write("model route card: the card for " + String(requestId) + " could not be recorded: " + String(error?.message ?? error) + "\n");
  }
}

/** The card this request already has, if it has one. A second raise for the same
 * requestId answers THIS card's state and raises nothing: the host retries the
 * raise after a transport failure, and the card may well exist. */
async function modelRouteCardFor(bb: any = undefined, requestId: any = undefined) {
  let card = modelRouteCards.get(requestId) ?? null;
  if (card === null) {
    const kv = modelRouteCardStore(bb);
    if (kv !== null) {
      let row;
      try {
        row = await kv.get(MODEL_ROUTE_CARD_KEY + requestId);
      } catch (error: any) {
        process.stderr.write("model route card: the record for " + String(requestId) + " could not be read: " + String(error?.message ?? error) + "\n");
        row = undefined;
      }
      if (row !== undefined && row !== null && typeof row === "object" && typeof row.state === "string") {
        card = {
          state: MODEL_ROUTE_CARD_STATES.includes(row.state) ? row.state : "cancelled",
          record: typeof row.record === "string" ? row.record : "",
          reason: typeof row.reason === "string" ? row.reason : "",
          decision: typeof row.decision === "string" ? row.decision : "",
          expiresAt: Number.isInteger(row.expiresAt) ? row.expiresAt : 0,
          epoch: typeof row.epoch === "string" ? row.epoch : "",
        };
      }
    }
  }
  if (card === null) return null;
  if (card.state === "pending" && card.epoch !== MODEL_ROUTE_EPOCH) {
    // Raised by a generation that is gone: the card existed and closed with no
    // answer, so it is answered as exactly that and never raised again.
    // An answer given in another app before that still counts.
    card.epoch = MODEL_ROUTE_EPOCH;
    settleModelRouteCard(bb, requestId, card, card.record ? await lostCard(askQueue, card.record, "approve") : { outcome: "cancelled", reason: "interrupted" });
  }
  modelRouteCards.set(requestId, card);
  return card;
}

/** The card settled: recorded before anything can read it back, so a poll never
 * sees a verdict that is not durable. */
function settleModelRouteCard(bb: any = undefined, requestId: any = undefined, card: any = undefined, answer: any = undefined) {
  if (answer !== null && typeof answer === "object" && answer.outcome === "submitted") {
    card.state = "submitted";
    card.reason = "";
    // The owner's click is one word: Approve or Decline, and a value that is
    // neither is a decline, never an approval.
    card.decision = answer.value !== null && typeof answer.value === "object" && answer.value.decision === "approve" ? "approve" : "decline";
  } else {
    // bb's own word for an expired card is "timeout"; the host and pc-agentd read
    // "expired", so the normalization happens here, once.
    const raw = String(answer?.reason ?? "cancelled");
    card.state = "cancelled";
    card.decision = "";
    card.reason = raw === "timeout" || raw === "expired" ? "expired" : refusedCard(raw) ? "dismissed" : "interrupted";
  }
  void persistModelRouteCard(bb, requestId, card);
}

/** bb.ui.requestInput, RAISED and not awaited. Returns the card's own promise, or
 * null when no card could be raised at all — the one refusal the host may report
 * as "no card was shown", and it is answered as a state, never thrown through a
 * transport the host cannot read. */
function askModelRouteCard(bb: any = undefined, spec: any = undefined, question: any = undefined) {
  try {
    return askEverywhere((signal) => bb.ui.requestInput(spec, { signal }), askQueue, question);
  } catch (error: any) {
    process.stderr.write("model route card: the card for " + String(spec?.payload?.requestId ?? "") + " was not raised: " + String(error?.message ?? error) + "\n");
    return null;
  }
}

/** The fields a row of the tenant's own carries: the relay's own Provider struct
 * (config.go) without auth (a custom row takes a key, never a sign-in, and the
 * relay refuses one), and with local carried through, because an edit of a row
 * the tenant already had must not silently make it public. An unknown field is
 * refused HERE, in the form's own words, rather than by the relay's
 * DisallowUnknownFields. */
const PROVIDER_ROW_FIELDS = [
  "id", "label", "upstream", "auth_header", "auth_prefix", "api", "default_model", "default_model_name",
  "thinking_level", "context_window", "max_tokens", "models", "headers", "compat", "local", "role",
];
const PROVIDER_ROW_MAX_CHARS = 16384;

/** The fields of one model a row offers, in pi's own names (the relay copies
 * them into the generated document), and the compatibility flags it carries, by
 * the type each takes (config.go's ProviderCompat). These are the SAME rules
 * host.ts's copy holds for the agent's path: the two artifacts are separate
 * bundles, so each carries the check rather than importing one, and the sentences
 * are the same on both sides. */
const ROW_MODEL_FIELDS = ["id", "name", "reasoning", "context_window", "max_tokens"];
const COMPAT_BOOL_FIELDS = [
  "supportsStore", "supportsDeveloperRole", "supportsReasoningEffort", "supportsUsageInStreaming",
  "supportsFinishReason", "requiresToolResultName", "requiresAssistantAfterToolResult", "requiresThinkingAsText",
  "requiresReasoningContentOnAssistantMessages", "supportsStrictTools", "supportsEagerToolInputStreaming",
  "supportsTemperature", "sendSessionAffinityHeaders", "supportsLongCacheRetention", "supportsMidConvoSystemMessages",
];
const COMPAT_STRING_FIELDS = ["maxTokensField", "thinkingFormat", "cacheControlFormat", "sessionAffinityFormat"];
/** The headers a key is ever written to, plus the request's cookie (config.go's
 * credentialHeaders) and the name TOKENS that make a header a credential's home:
 * WHOLE tokens, never a substring, so x-title and http-referer pass while x-api-key
 * and api_key do not. A substring rule here refused every row carrying
 * max_tokens as a "credential" (main's finding, 2026-12-19). */
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "x-api-key", "x-goog-api-key", "cookie"];
const CREDENTIAL_HEADER_TOKENS = ["key", "apikey", "token", "secret", "password", "passphrase", "credential", "authorization"];
/** The shapes a key starts with (config.go's credentialValuePrefixes). */
const CREDENTIAL_VALUE_PREFIXES = ["sk-", "sk_", "bearer ", "token ", "ghp_", "gho_", "ghs_", "github_pat_", "xoxb-", "xoxp-", "aiza", "akia", "asam_"];

/** A header name's WHOLE tokens: split on dashes, underscores, dots and at
 * camelCase transitions, so apiKey, api-key and API_KEY are the same tokens and
 * max_tokens is max + tokens. */
function headerNameTokens(name: any = undefined) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[-_.\s]+/)
    .map((token: string) => token.toLowerCase())
    .filter((token: string) => token !== "");
}

/** Why a row may not send this header name, or null: the four headers a key is
 * written to, and any name whose whole tokens say credential. */
function headerNameProblem(name: any = undefined) {
  if (CREDENTIAL_HEADERS.includes(String(name).toLowerCase())) {
    return "is where a key goes: a row's header is public, the key is not";
  }
  for (const token of headerNameTokens(name)) {
    if (CREDENTIAL_HEADER_TOKENS.includes(token)) return "names a credential: a row's header is public, the key is not";
  }
  return null;
}

/** Why a row may not send this header value, or null: it opens with the shape a
 * key has. */
function headerValueProblem(value: any = undefined) {
  const lower = String(value).toLowerCase();
  for (const prefix of CREDENTIAL_VALUE_PREFIXES) {
    if (lower.startsWith(prefix)) return "looks like a key: a row's header is public, the key is not";
  }
  return null;
}

/** Every model entry a row offers: pi's five fields and nothing else, the id
 * required, the two counts whole numbers. */
function rowModelsProblem(models: any = undefined) {
  if (!Array.isArray(models)) return "'models' must be a list of models, each an object with an id";
  for (const [index, entry] of models.entries()) {
    const at = "'models[" + String(index) + "]'";
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return at + " must be an object with an id";
    for (const field of Object.keys(entry as any)) {
      if (!ROW_MODEL_FIELDS.includes(field)) return at + " carries '" + field + "', which is not one of " + ROW_MODEL_FIELDS.join(", ");
    }
    if (typeof (entry as any).id !== "string") return at + " must carry its model id as a string";
    if ((entry as any).name !== undefined && typeof (entry as any).name !== "string") return at + ".name must be a string";
    if ((entry as any).reasoning !== undefined && typeof (entry as any).reasoning !== "boolean") return at + ".reasoning must be true or false";
    for (const field of ["context_window", "max_tokens"]) {
      const value = (entry as any)[field];
      if (value !== undefined && (!Number.isInteger(value) || value < 0)) return at + "." + field + " must be a whole number";
    }
  }
  return null;
}

/** The row's compatibility flags: the relay's own ProviderCompat names, a boolean
 * where the relay takes a flag and a string where it takes a choice. */
function rowCompatProblem(compat: any = undefined) {
  if (compat === null || typeof compat !== "object" || Array.isArray(compat)) {
    return "'compat' must be an object of pi compatibility flags";
  }
  for (const [field, value] of Object.entries(compat as any)) {
    if (COMPAT_BOOL_FIELDS.includes(field)) {
      if (typeof value !== "boolean") return "'compat." + field + "' must be true or false";
    } else if (COMPAT_STRING_FIELDS.includes(field)) {
      if (typeof value !== "string") return "'compat." + field + "' must be a string";
    } else {
      return "'compat." + field + "' is not one of the compatibility flags this relay carries: " + COMPAT_BOOL_FIELDS.concat(COMPAT_STRING_FIELDS).join(", ");
    }
  }
  return null;
}

/** The row's own extra headers: public by construction, so a credential's name or
 * a credential's shape is refused here as the relay refuses it. */
function rowHeadersProblem(headers: any = undefined) {
  if (headers === null || typeof headers !== "object" || Array.isArray(headers)) {
    return "'headers' must be an object of header name to header value";
  }
  for (const [name, value] of Object.entries(headers as any)) {
    if (typeof value !== "string") return "'headers." + name + "' must be a string";
    const nameProblem = headerNameProblem(name);
    if (nameProblem !== null) return "'headers." + name + "' " + nameProblem;
    const valueProblem = headerValueProblem(value);
    if (valueProblem !== null) return "'headers." + name + "' " + valueProblem;
  }
  return null;
}


/** What the form must have filled in before anything is sent: the relay decides
 * whether the row can be SERVED (ValidateRow, behind the dry run), and this is
 * only the shape of a row at all. */
function providerRowProblem(row: any = undefined) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return "a provider row is one object";
  for (const field of Object.keys(row)) {
    if (!PROVIDER_ROW_FIELDS.includes(field)) {
      return "'" + field + "' is not a field of a provider row. The fields are: " + PROVIDER_ROW_FIELDS.join(", ");
    }
  }
  if (typeof row.id !== "string" || !MODEL_ROUTE_ID.test(row.id)) {
    return "the id must be custom- followed by lower-case letters, digits, dots, dashes or underscores: the shipped provider rows are the release's";
  }
  for (const field of ["label", "upstream", "api", "default_model", "thinking_level"]) {
    if (typeof row[field] !== "string" || row[field] === "") return field + " must be a non-empty string";
  }
  for (const field of ["auth_header", "auth_prefix", "default_model_name", "role"]) {
    if (row[field] !== undefined && typeof row[field] !== "string") return field + " must be a string";
  }
  for (const field of ["context_window", "max_tokens"]) {
    if (row[field] !== undefined && (!Number.isInteger(row[field]) || row[field] < 0)) return field + " must be a whole number";
  }
  if (row.local !== undefined && typeof row.local !== "boolean") return "local must be true or false";
  if (row.models !== undefined) {
    const problem = rowModelsProblem(row.models);
    if (problem !== null) return problem;
  }
  if (row.headers !== undefined) {
    const problem = rowHeadersProblem(row.headers);
    if (problem !== null) return problem;
  }
  if (row.compat !== undefined) {
    const problem = rowCompatProblem(row.compat);
    if (problem !== null) return problem;
  }
  const text = canonicalRowJson(row);
  if (text.length > PROVIDER_ROW_MAX_CHARS) {
    return "that row is " + String(text.length) + " bytes of JSON, over the " + String(PROVIDER_ROW_MAX_CHARS) + " one row may be";
  }
  return null;
}

/** One admin request against the relay for a ROW, answered with its status and
 * its sentence. adminRequest above is the KEY path and forwards no text at all,
 * because a relay could echo the key it was sent; a row request carries the
 * tenant's own row and no key, and the relay's ValidateRow sentence ("provider
 * "x" upstream "y" is not https") is what tells them which field to fix. One
 * line, bounded, no control characters. */
function adminRowRequest(method: any = undefined, path: any = undefined, body: any = undefined): Promise<any> {
  // The same switch the key path answers to (see adminRequest): no relay, no row call.
  if (relayOff()) return Promise.resolve({ status: 0, doc: null, message: KEYS_IN_SECRETS });
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(body, "utf8");
    const req = request({
      socketPath: ADMIN_SOCKET,
      path,
      method,
      headers: payload === null ? {} : { "Content-Type": "application/json", "Content-Length": String(payload.length) },
      timeout: 30000,
    }, (res: any) => {
      const chunks: any = [];
      let size = 0;
      res.on("data", (chunk: any) => {
        size += chunk.length;
        if (size > MAX_ANSWER) { req.destroy(); return; }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let doc: any = null;
        try { doc = raw === "" ? null : JSON.parse(raw); } catch { doc = null; }
        const message = doc !== null && typeof doc === "object" && doc.error !== null && typeof doc.error === "object" ? doc.error.message : undefined;
        resolve({
          status: Number(res.statusCode ?? 0),
          doc: doc !== null && typeof doc === "object" ? doc : null,
          message: typeof message === "string"
            ? message.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 400)
            : "",
        });
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", (error: any) => resolve({ status: 0, doc: null, message: "cannot reach the relay's admin socket: " + String(error?.message ?? error) }));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

/** The refusal one row verb shows: the relay's own sentence when it has one,
 * else what it answered. Never the request body (a row is public, but a sentence
 * is not a place to paste a document). */
function relayRowRefusal(answer: any = undefined, after: any = undefined) {
  const sentence = answer !== null && typeof answer === "object" && typeof answer.message === "string" ? answer.message : "";
  if (sentence !== "") return sentence;
  const status = answer !== null && typeof answer === "object" ? Number(answer.status) : 0;
  return "the relay answered " + String(status) + (after === undefined || after === "" ? "" : " " + after);
}

/** The tenant's own row with that id, or undefined: the relay answers its custom
 * rows whole (relay.go's rowJSON), which is what an editor needs and what a
 * PRESET must never be edited as. */
function customRowOf(doc: any = undefined, id: any = undefined) {
  const rows = doc !== null && typeof doc === "object" && Array.isArray(doc.custom) ? doc.custom : [];
  return rows.find((row: any) => row !== null && typeof row === "object" && row.id === id);
}

function rowsVersionOf(doc: any = undefined) {
  const version = doc !== null && typeof doc === "object" ? Number(doc.rows_version) : 0;
  return Number.isInteger(version) && version > 0 ? version : 0;
}

/** The plan for one row: PUT ?dry_run=1 runs the relay's own rules and writes
 * nothing, and the answer is the view the editor shows before anybody taps Save.
 * The rows version it carries is the version the SAVE is a compare-and-set on, so
 * a table that moved between the review and the save refuses the write instead of
 * applying it over a table nobody read. */
async function providerDryrun(row: any = undefined) {
  const problem = providerRowProblem(row);
  if (problem !== null) throw new Error(problem);
  const dry = await adminRowRequest("PUT", "/v1/providers?dry_run=1", JSON.stringify(row));
  if (dry.status !== 200) throw new Error(relayRowRefusal(dry, "and nothing was written"));
  const list = await adminRowRequest("GET", "/v1/providers", undefined);
  if (list.status !== 200) throw new Error(relayRowRefusal(list, "so the rows could not be read"));
  const existing = customRowOf(list.doc, row.id);
  return {
    rows_version: rowsVersionOf(list.doc),
    view: providerRowView(row, {
      action: existing === undefined ? "add" : "edit",
      exists: existing !== undefined,
      holds_key: dry.doc.holds_key === true,
      clears_key: dry.doc.clears_key === true,
      host: typeof dry.doc.host === "string" ? dry.doc.host : "",
      previous_host: existing === undefined ? "" : upstreamHost(existing.upstream),
    }),
  };
}

/** One row written, against the version the editor showed. A 409 here is the
 * relay's compare-and-set doing its job: the rows moved, so the form's plan is a
 * plan for a table that is gone. */
async function providerPut(row: any = undefined, rowsVersion: any = undefined) {
  const problem = providerRowProblem(row);
  if (problem !== null) throw new Error(problem);
  if (!Number.isInteger(rowsVersion) || rowsVersion < 0) throw new Error("the save must name the rows version the form showed");
  const answer = await adminRowRequest("PUT", "/v1/providers?rows_version=" + String(rowsVersion), JSON.stringify(row));
  if (answer.status !== 200) throw new Error(relayRowRefusal(answer, "and the row was not written"));
  return {
    ok: true,
    provider: String(row.id),
    host: typeof answer.doc.host === "string" ? answer.doc.host : "",
    rows_version: Number.isInteger(answer.doc.rows_version) ? Number(answer.doc.rows_version) : 0,
  };
}

/** A row of the tenant's own, removed. The TENANT may do this and the agent may
 * not (modelroute.ts has no delete): a form is a person's own hand, and the
 * relay refuses a row that is the default or still holds a key with a sentence
 * that says which. */
async function providerDelete(id: any = undefined) {
  if (typeof id !== "string" || !MODEL_ROUTE_ID.test(id)) {
    throw new Error("only a row of your own can be removed here: the shipped provider rows are the release's");
  }
  const answer = await adminRowRequest("DELETE", "/v1/providers?id=" + encodeURIComponent(id), undefined);
  if (answer.status !== 200) throw new Error(relayRowRefusal(answer, "and the row was not removed"));
  return {
    ok: true,
    provider: id,
    rows_version: Number.isInteger(answer.doc.rows_version) ? Number(answer.doc.rows_version) : 0,
  };
}

/** The raise's input: the committed request's own facts, and nothing a card
 * could not have been asked about. The row travels as the canonical JSON the
 * fingerprint covers, so the server re-hashes exactly what the host hashed. */
const modelRouteApprovalInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["threadId", "conversation", "requestId", "action", "row", "fingerprint", "host", "previous_host", "exists", "holds_key", "clears_key"].includes(key)) {
      return "unknown field " + JSON.stringify(key);
    }
  }
  if (typeof value.threadId !== "string" || value.threadId === "") return "threadId must be a non-empty string";
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (value.conversation !== undefined && typeof value.conversation !== "string") return "conversation must be a string";
  if (value.action !== "add" && value.action !== "edit") return "action must be add or edit";
  if (typeof value.row !== "string" || value.row === "" || value.row.length > MODEL_ROUTE_ROW_MAX) return "row must be the row's canonical JSON";
  if (typeof value.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(value.fingerprint)) return "fingerprint must be 64 lower-case hex digits";
  if (typeof value.host !== "string" || value.host === "" || value.host.length > 256) return "host must be the host the row's requests go to";
  if (typeof value.previous_host !== "string" || value.previous_host.length > 256) return "previous_host must be the host the row sends to today, or empty";
  for (const key of ["exists", "holds_key", "clears_key"]) {
    if (typeof value[key] !== "boolean") return key + " must be true or false";
  }
  return null;
});

/** One checker for both of the card's verbs, because two copies could disagree
 * about one card. */
function modelRouteCardProblem(value: any = undefined, allowUnknown: any = false) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["requestId", "state", "expiresAt", "decision", "reason", "record"].includes(key)) return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (!Number.isInteger(value.expiresAt) || value.expiresAt < 0) return "expiresAt must be a non-negative integer";
  if (value.record !== undefined && (value.state !== "submitted" || typeof value.record !== "string")) return "only a submitted card names its question";
  const states = allowUnknown ? MODEL_ROUTE_CARD_STATES.concat(["unknown-request"]) : MODEL_ROUTE_CARD_STATES;
  if (!states.includes(value.state)) return "state must be one of " + states.join(", ");
  if (value.state === "submitted") {
    if (value.decision !== "approve" && value.decision !== "decline") return "a submitted card carries its decision";
  } else if (value.decision !== undefined) {
    return "only a submitted card carries a decision";
  }
  if (value.state === "cancelled" || value.state === "refused") {
    if (!MODEL_ROUTE_CLOSED_REASONS.includes(value.reason)) return "a closed card carries its reason";
  } else if (value.reason !== undefined) {
    return "only a closed card carries its reason";
  }
  return null;
}

const modelRouteApprovalOutput = objectSchema((value: any) => modelRouteCardProblem(value, false));
const modelRouteStateInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "requestId") return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  return null;
});
const modelRouteStateOutput = objectSchema((value: any) => modelRouteCardProblem(value, true));

/** The row the Models form writes, checked by the same rules the agent's card
 * path applies to a row it is handed (the relay's field list, the tenant's own
 * id shape, one row's size). */
const providerRowInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "row") return "unknown field " + JSON.stringify(key);
  }
  return providerRowProblem(value.row);
});

const providerPutInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "row" && key !== "rows_version") return "unknown field " + JSON.stringify(key);
  }
  if (!Number.isInteger(value.rows_version) || value.rows_version < 0) return "rows_version must be the whole number the form showed";
  return providerRowProblem(value.row);
});

const providerDryrunOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  if (!Number.isInteger(value.rows_version) || typeof value.view !== "object" || value.view === null) return "expected {rows_version, view}";
  return null;
});

const providerWriteOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || value.ok !== true) return "expected {ok:true}";
  if (typeof value.provider !== "string" || !Number.isInteger(value.rows_version)) return "expected {ok, provider, rows_version}";
  return null;
});

/** The delete's input: the row's own id, and nothing else. */
const providerDeleteInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "id") return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.id !== "string" || !MODEL_ROUTE_ID.test(value.id)) {
    return "only a row of your own can be removed here: an id is custom- followed by lower-case letters, digits, dots, dashes or underscores";
  }
  return null;
});

/** The keep-warm switch's input: one provider row's id and the bool to store.
 * Exact keys and the relay's own provider-id rule, so nothing else reaches the
 * admin socket. */
const providerWarmInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["provider", "warm"]);
  if (problem !== null) return problem;
  if (typeof value.provider !== "string" || !PROVIDER_PATTERN.test(value.provider)) return "provider must be a relay provider name";
  if (typeof value.warm !== "boolean") return "warm must be a boolean";
  return null;
});

const providerWarmOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  if (value.ok !== true) return "expected {ok:true}";
  if (typeof value.provider !== "string" || typeof value.warm !== "boolean") return "expected {ok, provider, warm}";
  return null;
});

/** The card's headline: what the agent asks for, named the way the Models form
 * names a row. The rest of the sentences are app.ts's providerSummaryLines, so
 * the card and the form cannot drift apart. */
function modelRouteHeadline(view: any = undefined) {
  const action = view !== null && typeof view === "object" && view.action === "edit" ? "change" : "add";
  const label = typeof view?.label === "string" && view.label !== "" ? view.label : String(view?.id ?? "");
  return "Your agent asks to " + action + " the model provider " + label + " (" + String(view?.id ?? "") + ").";
}

// --- a provider's accounts (accounts.ts has the words) ---------------------
const AGENT_SOCKET = process.env.PC_AGENT_SOCKET || "/run/pc-agent/agent.sock";
const AGENT_TIMEOUT_MS = 5000;
const AGENT_MAX_FRAME = 1024 * 1024;
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ACCOUNTS_ZONE_KEY = "accounts:zone";
const ACCOUNTS_EMAILS_KEY = "accounts:emails";
const ACCOUNTS_SIGNED_OUT_KEY = "accounts:signed-out";

const questionsOutput = objectSchema((value: any) =>
  (typeof value !== "object" || value === null || !Array.isArray(value.questions) ? "expected {questions}" : null));
/** The press's own shape, once for both places it is read: the card's answer on the plugin's route (question-answer.ts,
 *  which is where a person's press arrives now that it has to be named) and the no-op case below. */
function questionAnswerProblem(value: any) {
  const problem = exactKeys(value, ["record", "fingerprint", "decision"]);
  if (problem !== null) return problem;
  if (typeof value.record !== "string" || !/^apr-[0-9a-f]{32}$/.test(value.record)) return "record must be a question's id";
  if (typeof value.fingerprint !== "string" || value.fingerprint === "") return "fingerprint must be what the card showed";
  if (value.decision !== "yes" && value.decision !== "no") return "decision must be yes or no";
  return null;
}
const questionAnswerShape = (value: unknown): AnswerInput | null =>
  (questionAnswerProblem(value) === null ? (value as AnswerInput) : null);

const accountsOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.rows)) return "expected {rows}";
  return null;
});
const accountsSetInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["row", "order", "auto", "wake"]);
  if (problem !== null) return problem;
  if (typeof value.row !== "string" || !PROVIDER_PATTERN.test(value.row)) return "row must be a relay provider name";
  if (value.order === undefined && value.auto === undefined && value.wake === undefined) return "nothing to set";
  if (value.order !== undefined && (!Array.isArray(value.order) || value.order.length > 64
    || !value.order.every((id: any) => typeof id === "string" && ACCOUNT_ID.test(id)))) return "order must be up to 64 account ids";
  if (value.auto !== undefined && typeof value.auto !== "boolean") return "auto must be a boolean";
  if (value.wake !== undefined && (typeof value.wake !== "string" || !ACCOUNT_ID.test(value.wake))) return "wake must be an account id";
  return null;
});
const accountsRemoveInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["id", "kind"]);
  if (problem !== null) return problem;
  if (value.kind !== undefined && value.kind !== "subscription" && value.kind !== "key") return "kind must be subscription or key";
  // Never empty: a delete that names no account is the relay's "forget every key".
  if (typeof value.id !== "string" || !ACCOUNT_ID.test(value.id)) return "id must be an account id";
  return null;
});
const accountsZoneInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["zone"]);
  if (problem !== null) return problem;
  return knownZone(value.zone) === "" ? "zone must be a time zone name" : null;
});
const accountsLineInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  if (value.type !== "account.switched" && value.type !== "accounts.resting" && value.type !== "accounts.exhausted") return "expected an account event";
  return null;
});
const accountsLineOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.text !== "string" || value.text === "") return "expected {text}";
  return null;
});
const noticePlaceInput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  if (typeof value.threadId !== "string" || value.threadId === "") return "expected a threadId";
  if (typeof value.line !== "string" || value.line === "") return "expected a line";
  return null;
});
const noticePlaceOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || typeof value.show !== "boolean") return "expected {show}";
  return null;
});
// The model walk's one verb: no fields reads the person's list and its switch
// (with the models the slice's rows offer, which is what the page's picker
// draws); `order` and/or `auto` writes them. The grammar is accounts.ts's
// MODEL_ENTRY, the narrowest of the two rules already on the slice, and the cap
// is the relay's own, so nothing this page accepts can be an entry one of the two
// readers silently drops.
const accountsModelsInput = objectSchema((value: any) => {
  const problem = exactKeys(value, ["order", "auto"]);
  if (problem !== null) return problem;
  if (value.order === undefined && value.auto === undefined) return null;
  if (value.order !== undefined && (!Array.isArray(value.order) || value.order.length > MAX_MODEL_ORDER
    || !value.order.every((entry: any) => typeof entry === "string" && MODEL_ENTRY.test(entry)))) {
    return "order must be up to " + String(MAX_MODEL_ORDER) + " models, each <row>/<model-id>";
  }
  if (value.auto !== undefined && typeof value.auto !== "boolean") return "auto must be a boolean";
  return null;
});
const modelsOutput = objectSchema((value: any) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.choices)) return "expected {models, choices}";
  const models = value.models;
  if (typeof models !== "object" || models === null || !Array.isArray(models.order) || typeof models.auto !== "boolean") return "expected {models: {order, auto}}";
  return null;
});

/** One pc-agent/1 request on its own connection: hello, the op, the answer. null
 * when this daemon cannot do it: an older one that does not know the op, or a slice
 * with no account list for that row. host.ts keeps the long-lived client; this side
 * asks a question when a person opens a page, and holds no socket between two. */
function agentRequest(op: string, params: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(AGENT_SOCKET);
    let buffer = Buffer.alloc(0);
    const send = (id: number, frame: any) => {
      const body = Buffer.from(JSON.stringify({ v: "pc-agent/1", id, ...frame }), "utf8");
      const head = Buffer.alloc(4);
      head.writeUInt32BE(body.length, 0);
      socket.write(Buffer.concat([head, body]));
    };
    const end = (settle: () => void) => { clearTimeout(timer); socket.destroy(); settle(); };
    const fail = (message: string) => end(() => reject(new Error(message)));
    const timer = setTimeout(() => fail("Your piercloud's agent did not answer. Try again in a moment."), AGENT_TIMEOUT_MS);
    socket.on("error", () => fail("Your piercloud's agent is not running. Try again when it is back."));
    socket.on("close", () => fail("Your piercloud's agent closed the connection. Try again in a moment."));
    socket.on("connect", () => send(1, { op: "hello" }));
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const size = buffer.readUInt32BE(0);
        if (size > AGENT_MAX_FRAME) { fail("Your piercloud's agent gave an answer this page cannot read."); return; }
        if (buffer.length < 4 + size) return;
        let frame: any = null;
        try { frame = JSON.parse(buffer.subarray(4, 4 + size).toString("utf8")); } catch { frame = null; }
        buffer = buffer.subarray(4 + size);
        if (frame?.id === 1) {
          if (frame.ok !== true || frame.result?.proto !== 1) { fail("Your piercloud's agent speaks a version this page does not know."); return; }
          send(2, { ...params, op });
        } else if (frame?.id === 2) {
          if (frame.ok === true) { end(() => resolve(frame.result)); return; }
          if (["unknown-op", "not-found", "bad-frame"].includes(frame.error?.code)) { end(() => resolve(null)); return; }
          fail("Your piercloud's agent refused the change (" + String(frame.error?.code ?? "unknown") + ").");
          return;
        }
      }
    });
  });
}

/** The queue of questions every app reads (questions.ts). */
const askQueue = queueCaller(AGENT_SOCKET);

const NOTICES_SHOWN_KEY = "notices:shown";
const NOTICES_SHOWN_KEPT = 500;
/** One at a time: two notices that read the list together would each write it without the other. */
let noticesTail: Promise<unknown> = Promise.resolve();

/** Whether this chat has not drawn this line yet; from now on it has. A bb without a store draws it. */
function firstNotice(bb: any, threadId: string, line: string): Promise<boolean> {
  const answer = noticesTail.then(async () => {
    const kv = accountsStore(bb);
    if (kv === null) return true;
    const held = await kv.get(NOTICES_SHOWN_KEY);
    const shown = Array.isArray(held) ? held : [];
    const mark = threadId + " " + line;
    if (shown.includes(mark)) return false;
    await kv.set(NOTICES_SHOWN_KEY, [...shown, mark].slice(-NOTICES_SHOWN_KEPT));
    return true;
  });
  noticesTail = answer.catch(() => undefined);
  return answer;
}

function accountsStore(bb: any = undefined) {
  const kv = bb?.storage?.kv;
  return typeof kv?.get === "function" && typeof kv?.set === "function" ? kv : null;
}
async function personZone(bb: any = undefined) {
  try { return knownZone(await accountsStore(bb)?.get(ACCOUNTS_ZONE_KEY)); } catch { return ""; }
}
async function knownEmails(bb: any = undefined): Promise<Record<string, string>> {
  try {
    const held = await accountsStore(bb)?.get(ACCOUNTS_EMAILS_KEY);
    return held !== null && typeof held === "object" && !Array.isArray(held) ? { ...held } : {};
  } catch { return {}; }
}
/** The relay's status names the email of ONE account (the one new chats start on),
 * so the others are remembered here as their sign-ins finish. "" forgets one. */
async function rememberEmail(bb: any = undefined, id: string, email: string) {
  const kv = accountsStore(bb);
  if (kv === null) return;
  const emails = await knownEmails(bb);
  if ((emails[id] ?? "") === email) return;
  if (email === "") delete emails[id]; else emails[id] = email;
  // A name that could not be kept costs "Account 2" on a page, nothing else.
  try { await kv.set(ACCOUNTS_EMAILS_KEY, emails); } catch { /* see above */ }
}

async function signedOutAccounts(bb: any = undefined): Promise<string[]> {
  try {
    const held = await accountsStore(bb)?.get(ACCOUNTS_SIGNED_OUT_KEY);
    return Array.isArray(held) ? held.filter((id: any) => typeof id === "string") : [];
  } catch { return []; }
}
async function markSignedOut(bb: any = undefined, id: string, out: boolean) {
  const held = await signedOutAccounts(bb);
  if (held.includes(id) === out) return;
  try { await accountsStore(bb)?.set(ACCOUNTS_SIGNED_OUT_KEY, out ? [...held, id] : held.filter((other) => other !== id)); } catch { /* the page then says it rests */ }
}
/** An account got a new sign-in or key: nothing it was refused for still holds, so
 * its rest ends too. A harness that cannot do that lets the rest run out. */
async function accountRenewed(bb: any = undefined, row: string, id: string) {
  await markSignedOut(bb, id, false);
  await agentRequest("accounts", { row, wake: id }).catch(() => null);
}

/** The person's order and auto switch, from the harness (accountsetting.ts), or null
 * when the agent is down. ONE place: an agent that is down must not take the accounts
 * with it, on either kind of piercloud -- they are still the person's, they just cannot
 * be ordered until it is back. */
function harnessAccounts(): Promise<any> {
  return agentRequest("accounts").catch(() => null);
}

async function accountsView(bb: any = undefined, asked: modelgate.GateAccounts | undefined = undefined) {
  // WITHOUT THE RELAY the list is the secret gate's own (model-accounts), in the shape
  // this module's accountRows already draws: which accounts exist, what each is, and
  // whether a chat may use it now. A gate that does not answer is an empty card, never
  // a card of somebody else's accounts.
  if (relayOff()) {
    const [list, harness]: any = await Promise.all([asked ?? modelgate.accounts(), harnessAccounts()]);
    return accountRows(modelgate.statusOf(list), harness, await knownEmails(bb), Object.keys(LOGIN_PROVIDERS), await signedOutAccounts(bb));
  }
  const [relays, harness, signIns]: any = await Promise.all([
    adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }),
    harnessAccounts(),
    gate.onGate() ? gate.kept() : [],
  ]);
  const status = gate.withKept(relays, signIns);
  if (status?.auth === "subscription" && typeof status.provider === "string" && Array.isArray(status.keys)) {
    const inUse = status.keys.find((held: any) => held?.slot === status.provider && held?.state === "in use");
    const email = boundedLabel(status.account);
    if (inUse !== undefined && email !== "") await rememberEmail(bb, inUse.provider, email);
  }
  return accountRows(status, harness, await knownEmails(bb), Object.keys(LOGIN_PROVIDERS), await signedOutAccounts(bb));
}

/** The person's MODEL walk: the list and its switch, from the relay's own two
 * answers, and the models the rows offer so the page's picker needs no second read.
 *
 * WHY THE RELAY AND NOT THE HARNESS'S SETTING: the account order and its switch are
 * pc-agentd's (agentRequest("accounts")), but the model walk is READ FROM A FILE by
 * both halves -- /etc/pi/accounts.json, the slice's copy pc-agentd hands the half
 * (host.modelScope, src/main.ts) and the zone's copy Pi Roam's half reads. That file
 * has ONE writer, pc-model-relay accounts-json, which renders it from the relay's own
 * document a second after every write. So the relay's document is the only place the
 * list can live and be the same list in both apps: a copy kept in pc-agentd's
 * document would be bb-only in effect, exactly what this page may not be. */
async function modelsView() {
  const [status, providers]: any = await Promise.all([
    adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }),
    adminRequest("GET", "/v1/providers", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }),
  ]);
  return modelWalk(status, providers);
}

// Which accounts a provider had when a sign-in for a NEW one started, by sign-in id:
// the relay's answer names the email but not the account it made, so the one that
// was not there before is it.
// A sign-in that replaces one names it (account), and there is nothing to look for.
const accountLogins = new Map<string, { account: string; before: Promise<string[] | null> }>();
function heldAccounts(provider: string): Promise<string[] | null> {
  return adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }).then(
    (status: any) => Array.isArray(status?.keys)
      ? status.keys.filter((held: any) => held?.slot === provider && typeof held.provider === "string").map((held: any) => held.provider)
      : null,
    () => null,
  );
}
function startedLogin(input: any, view: any) {
  if (input.account !== undefined && view.id !== "") {
    // Bounded: a sign-in nobody finished must not be kept for ever.
    if (accountLogins.size >= 16) accountLogins.delete([...accountLogins.keys()][0]);
    accountLogins.set(view.id, { account: input.account, before: input.account === "new" ? heldAccounts(input.provider) : Promise.resolve(null) });
  }
  return view;
}
async function finishedLogin(bb: any, id: string, view: any) {
  const started = accountLogins.get(id);
  if (view.status === "pending") return view;
  accountLogins.delete(id);
  if (view.status !== "done" || view.provider === "") return view;
  if (started?.account !== "new") {
    const account = started?.account ?? view.provider;
    if (view.account !== "") await rememberEmail(bb, account, view.account);
    await accountRenewed(bb, view.provider, account);
    return view;
  }
  if (view.account === "") return view;
  const [had, has] = [await started.before, await heldAccounts(view.provider)];
  const added = had === null || has === null ? [] : has.filter((held) => !had.includes(held));
  if (added.length === 1) await rememberEmail(bb, added[0], view.account);
  return view;
}

// --- sign-ins on the secret gate (gatesignins.ts) -----------------------------

/** The sign-ins started here, by id: the gate's answer doesn't name the account. `end` is the last step, once. */
type GateLogin = { provider: string; account: string; isNew: boolean; end?: Promise<any> };
const gateLogins = new Map<string, GateLogin>();

/** Where each sign-in was started, by id: the gate's door, or "" for the relay. The switch file can come or go while one
 * is open, and its code belongs only there. */
const loginDoors = new Map<string, string>();

function startedAt(door: string, view: any) {
  if (view.id === "") return view;
  if (loginDoors.size >= 64) loginDoors.delete([...loginDoors.keys()][0]);
  loginDoors.set(view.id, door);
  return view;
}

/** The door of an open sign-in, or null for one the relay had when it was switched off. One this process doesn't know
 * (the plugin started again) is looked for at the door of now. */
function doorOf(id: string): string | null {
  const door = loginDoors.get(id) ?? gate.doorSocket();
  return door === "" && relayOff() ? null : door;
}

const LOGIN_OVER = { status: "failed", message: "This sign-in is over. Sign in again." };

/** Ask an open sign-in's door: how it stands, or with `code` finish it. */
async function askLogin(bb: any, id: string, code: string | undefined = undefined, door = doorOf(id)): Promise<any> {
  if (door === null) return loginView(LOGIN_OVER);
  // A code is sent only to a door that has this sign-in: one this process doesn't know is asked for first.
  if (code !== undefined && !loginDoors.has(id)) {
    const view = await askLogin(bb, id, undefined, door);
    if (view.status !== "pending") return view;
    startedAt(door, { id });
  }
  const [method, body, wait]: [string, any, number | undefined] = code === undefined ? ["GET", undefined, undefined] : ["POST", { code }, gate.EXCHANGE_MS];
  if (door !== "") return finishedOnGate(bb, door, id, gate.door(method, "/v1/login/" + id, body, wait, door));
  return finishedLogin(bb, id, loginView(await adminRequest(method, "/v1/login/" + id, body === undefined ? undefined : JSON.stringify(body))));
}

/** Every account and whether it is a sign-in. Two stores hold accounts now and the relay numbers from its own alone, so a
 * new sign-in and a new key both get their number here. The agent also knows a key that only the gate has. */
async function knownAccounts(): Promise<Map<string, "subscription" | "key">> {
  const [status, signIns, harness]: any = await Promise.all([
    // WITHOUT THE RELAY the same list the Accounts card draws, so a sign-in the gate holds
    // still gets its number (and "Sign in again" is not refused with a keys sentence).
    relayOff() ? modelgate.accounts().then((list: any) => modelgate.statusOf(list)) : adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }),
    gate.kept(),
    harnessAccounts(),
  ]);
  return new Map([
    ...(harness?.rows ?? []).flatMap((row: any) => (row?.accounts ?? []).map((one: any) => [one?.id, "key"])),
    ...(status?.keys ?? []).map((held: any) => [held?.provider, held?.auth === "subscription" ? "subscription" : "key"]),
    ...signIns.map((one: any) => [one.id, "subscription"]),
  ].filter(([id]) => typeof id === "string"));
}

/** The words for one of the person's accounts that is signed in as somebody the other one is too. */
async function nameOf(bb: any, twin: any): Promise<string> {
  const all = (await accountsView(bb).catch(() => [])).flatMap((row) => row.accounts);
  return accountName(all.find((account) => account.id === twin.id), all);
}

async function startOnGate(door: string, input: any) {
  for (let round = 1; ; round += 1) {
    const known = await knownAccounts();
    // No account named is the first one. A key that has its name keeps it: the two under one name would switch the key off.
    const named = input.account ?? (known.get(input.provider) === "subscription" ? input.provider : "new");
    const isNew = named === "new";
    const account = isNew ? gate.newAccount(input.provider, input.nickname ?? "", new Set(known.keys())) : named;
    if (account.length > gate.MAX_ACCOUNT) throw new Error("This name is too long. Use a shorter one.");
    let answer: any;
    try {
      answer = await gate.door("POST", "/v1/login", { provider: input.provider, account, ...(isNew ? { new: true } : {}) }, gate.EXCHANGE_MS, door);
    } catch (error) {
      // Another sign-in took this number while the provider was asked: take the next one.
      if (isNew && round < 3 && (await gate.kept(door)).some((one) => one.id === account)) continue;
      throw error;
    }
    const view = loginView(answer);
    if (view.id !== "") {
      if (gateLogins.size >= 16) gateLogins.delete([...gateLogins.keys()][0]);
      gateLogins.set(view.id, { provider: input.provider, account, isNew });
    }
    return view;
  }
}

async function finishedOnGate(bb: any, door: string, id: string, request: Promise<any>) {
  const answer = await request.catch((error) => {
    if (error.unknown !== true) throw error;
    return { status: "failed", message: error.message };
  });
  const view = loginView(answer);
  const started = gateLogins.get(id);
  if (view.status !== "done" || started === undefined) return view;
  // A last step that failed can be tried again.
  started.end ??= endOnGate(bb, door, started, view, answer).catch((error) => { started.end = undefined; throw error; });
  return started.end;
}

/** The gate stored it. Two accounts of one person at one provider share one plan, so a new one is taken back (the gate only
 * knows who signed in once it is stored). After "Sign in again" nothing is taken back: it is only said. One that is still
 * on the relay isn't compared, or a person could not move it. Then the passkey, unless the person said yes before. */
async function endOnGate(bb: any, door: string, started: GateLogin, view: any, answer: any) {
  const signIns = view.account === "" ? [] : await gate.kept(door).catch(() => []);
  const twin = signIns.find((one) => one.provider === started.provider && one.id !== started.account
    && one.person.toLowerCase() === view.account.toLowerCase());
  if (twin !== undefined && started.isNew) {
    await gate.drop(String(answer.secret));
    const name = await nameOf(bb, twin);
    const who = twin.person + (name === "" || name === twin.person ? "" : " (" + name + ")");
    const message = twin.on && !twin.ended ? "You are already signed in as " + who + ", so nothing was added."
      : "You already have an account for " + who + ". " + (twin.ended ? "Sign in again there." : "Finish signing in there.") + " Nothing was added.";
    return { ...view, status: "failed", message };
  }
  if (twin !== undefined) view.message = twin.person + " is also signed in as " + (await nameOf(bb, twin) || "another account") + ", so both accounts use the same plan.";
  await markSignedOut(bb, started.account, false);
  if (answer.on === true) await accountRenewed(bb, started.provider, started.account);
  // confirm: the account whose passkey step is left.
  return answer.on === true ? view : { ...view, confirm: started.account };
}

async function keptSignIn(account: string) {
  const one = gate.onGate() ? (await gate.kept()).find((entry) => entry.id === account) : undefined;
  if (one === undefined) throw new Error("This sign-in is gone. Sign in again.");
  return one;
}

const contract = {
  "certificates.status": { input: emptyInput, output: certificatesOutput },
  "model.status": { input: emptyInput, output: statusOutput },
  "model.set": { input: setInput, output: setOutput },
  "model.delete": { input: emptyInput, output: okOutput },
  "provider.list": { input: emptyInput, output: listOutput },
  // Sign in with a subscription (cad0p/pc-tenant#1778): the relay runs the
  // sign-in; these verbs start it, hand it the pasted code, read a device
  // sign-in's state and cancel it. No answer carries a token.
  "login.start": { input: loginStartInput, output: loginOutput },
  "login.finish": { input: loginFinishInput, output: loginOutput },
  "login.poll": { input: loginIdInput, output: loginOutput },
  "login.cancel": { input: loginIdInput, output: okOutput },
  // The last step of a sign-in on the gate: the page for the person's passkey, and whether they said yes.
  "login.confirm": { input: loginAccountInput, output: loginConfirmOutput },
  "login.confirmed": { input: loginAccountInput, output: loginConfirmOutput },
  // A provider's accounts: the list, one row's order / switch / "use it anyway",
  // a removal, the browser's time zone, and the chat line host.ts asks for.
  // The questions agents ask in the piercloud's other apps, and the person's answer to one (other-apps.ts).
  "questions.list": { input: emptyInput, output: questionsOutput },
  // questions.answer WAS HERE, and is not an op any more: an op is handed its input alone, so it can tell the
  // question from a member's press only by asking, and the answer spends the owner's authority. The press is the
  // plugin's own HTTP route now, where the gate's identity is on the request (question-answer.ts).
  "accounts.list": { input: emptyInput, output: accountsOutput },
  "accounts.models": { input: accountsModelsInput, output: modelsOutput },
  "accounts.set": { input: accountsSetInput, output: accountsOutput },
  "accounts.remove": { input: accountsRemoveInput, output: accountsOutput },
  "accounts.zone": { input: accountsZoneInput, output: okOutput },
  "accounts.line": { input: accountsLineInput, output: accountsLineOutput },
  "notice.place": { input: noticePlaceInput, output: noticePlaceOutput },
  "plugin.approval": { input: approvalInput, output: approvalOutput },
  // The pi package card (t875): the raise that returns, and the read the host
  // polls. Two calls where one held RPC would be the shape that cannot survive
  // a card's life (see the note above PI_PACKAGE_RENDERER).
  "pi.package.approval": { input: piPackageApprovalInput, output: piPackageApprovalOutput },
  "pi.package.approvalState": { input: piPackageStateInput, output: piPackageStateOutput },
  // The model route card (lane classifier-models): the raise that returns and the
  // read the host polls, beside the three row verbs the Models form writes
  // through. The agent reaches none of them: its row arrives as a committed
  // request, and the owner's tap is what turns one into a write.
  ...QUESTION_CONTRACT,
  "model.route.approval": { input: modelRouteApprovalInput, output: modelRouteApprovalOutput },
  "model.route.approvalState": { input: modelRouteStateInput, output: modelRouteStateOutput },
  "provider.dryrun": { input: providerRowInput, output: providerDryrunOutput },
  "provider.put": { input: providerPutInput, output: providerWriteOutput },
  "provider.delete": { input: providerDeleteInput, output: providerWriteOutput },
  "provider.warm.list": { input: emptyInput, output: listOutput },
  "provider.warm.set": { input: providerWarmInput, output: providerWarmOutput },
  // The side chat (dev-zone-home ADR): called by this plugin's host artifact
  // only, never by the model; the answer is the new thread's id.
  "sidechat.open": { input: sideChatInput, output: sideChatOutput },
  "agent.spawn": { input: agentOpenInput, output: agentOpenOutput },
  // The children of the thread that asked, for pc-agentd's ListAgents tool: bb's
  // own id, title and status per row, read from its tree and nothing inferred.
  "agent.list": { input: agentListInput, output: agentListOutput },
  // The address a SendMessage names, resolved against this chat's own tree: a name
  // it gave a child, an id or the start of one, or @parent. It reads and answers;
  // sending is the host's (the wake it already has).
  "agent.resolve": { input: agentResolveInput, output: agentResolveOutput },
  // A pattern: the agents it means, and a message kept for one that has not started.
  "agent.match": { input: agentResolveInput, output: agentMatchOutput },
  "agent.hold": { input: agentHoldInput, output: agentHoldOutput },
  // The stop (TaskStop): the chat it names and the agents under it are stopped
  // through bb's own threads.stop, or the waiting spawn of that name is withdrawn
  // from this chat's line. Refusals are answers here, not throws.
  "agent.stop": { input: agentStopInput, output: agentStopOutput },
  // A helper's chat (design B): called by this plugin's host artifact only, from
  // the helper.open event; the answer is the new child thread's id.
  "helper.open": { input: helperOpenInput, output: helperOpenOutput },
  // The rate-limit card's read (V14, an earlier fix): the snapshot pc-seen
  // writes, normalized. No input, no side effect.
  "seen.status": { input: emptyInput, output: statusOutput },
  // The updates card (T-C, an earlier fix): the read of the root tool's
  // document and the one tap that writes the spool it already answers.
  "updates.status": { input: updatesStatusInput, output: updatesOutput },
  "updates.apply": { input: tapInput, output: tapOutput },
  // pi's three choices for the branch a fork leaves: called by this plugin's
  // host artifact only, after bb's fork icon or its Edit message forked.
  "fork.choice": { input: choiceInput, output: choiceOutput },
};

/** The press on a question to piercloud, handed to the host artifact: pc-agentd's socket is on that side. A computer the
 * person connected is a host too and has no pc-agentd, so the first host that reached one has the answer. */
async function questionAnswer(bb: any = undefined, input: any = undefined) {
  const hosts = bb?.hosts ?? bb?.experimental?.hosts;
  try {
    const client = hosts.experimental_client({ contract: QUESTION_CONTRACT });
    for (const host of await pluginSdk(bb).hosts.list()) {
      if (host.status !== "connected") continue;
      try {
        const answer = await client.call("question.answer", input, { hostId: host.id, timeoutMs: QUESTION_ANSWER_TIMEOUT_MS });
        if (answer.state !== "away") return answer;
      } catch (error: any) {
        bb.log?.warn?.("question to piercloud: host " + host.id + ": " + String(error?.message ?? error));
      }
    }
  } catch (error: any) {
    bb.log?.warn?.("question to piercloud: " + String(error?.message ?? error));
  }
  return { state: "away" };
}

const QUESTION_ANSWER_TIMEOUT_MS = 15_000;

/** THE PRESS ON ANOTHER APP'S QUESTION, named: `who` is the account the plugin's own route read from the request's
 *  gate headers (question-answer.ts), so the queue's record says WHO answered instead of "app:bb" — and the door that
 *  spends the yes can hold that name to the owner. The route is its only caller; nothing here is reachable from a page,
 *  an op or an agent.
 *
 *  OLDER SLICES KEEP WORKING: a daemon that does not advertise 'question-who' refuses a field it has never read, so the
 *  account travels only to one that says it can carry it. On an older one the press is exactly what it was, and the
 *  record says "app:bb" — which the new doors read as a name-less yes, not as somebody's. */
async function answerQuestion(input: AnswerInput, who: string) {
  const asked = (await askQueue("question", { do: "look", record: input.record }))?.questions?.[0];
  // bb's own questions are answered on bb's own cards, and an answer counts only for the words that were read.
  if (asked === undefined || asked.app === "bb" || asked.state !== "open" || asked.fingerprint !== input.fingerprint) return { taken: false };
  const frame: any = { do: input.decision, record: input.record };
  if (await askQueue.namesPresser()) frame.who = who;
  const after = (await askQueue("question", frame))?.questions?.[0];
  return { taken: after?.state === (input.decision === "yes" ? "answered" : "declined") };
}

function handlers(bb: any = undefined) {
  return {
    "question.answer": (input: any) => questionAnswer(bb, input),
    // The card. bb.ui.requestInput resolves from bb's UI only, so assistant text
    // and tool calls cannot answer it; a cancelled card (the owner dismissed it,
    // or the ten-minute bound ran out) is a decline, never an approval.
    "plugin.approval": async (input: any) => {
      // The premise first: an action bb's table already shows as done raises no
      // card at all — nobody is asked to decide finished work (#1888).
      // Only the two verbs that can be already done are read at all: an install
      // or an update of the same bytes is still a question, and paying a table
      // read under every card would buy nothing.
      const canBeSettled = input.action === "uninstall" || input.action === "disable";
      const settledBefore = canBeSettled ? alreadySettled(input, await pluginRows(bb)) : null;
      if (settledBefore !== null) return { outcome: "cancelled", reason: "already-done", status: settledBefore };
      // And while the card is up, one read on a bound: a card whose target
      // disappears is withdrawn (bb cancels the interaction when this signal
      // aborts) and answers "already done" instead of sitting there.
      const withdrawn = new AbortController();
      let settledWhileWaiting: string | null = null;
      const poll = setInterval(() => {
        if (!canBeSettled) return;
        void pluginRows(bb).then((rows) => {
          const now = alreadySettled(input, rows);
          if (now !== null && settledWhileWaiting === null) {
            settledWhileWaiting = now;
            withdrawn.abort();
          }
        }).catch(() => undefined);
      }, PREMISE_POLL_MS);
      if (typeof (poll as any).unref === "function") (poll as any).unref();
      const answer: any = await askEverywhere((signal) => bb.ui.requestInput({
        threadId: input.threadId,
        rendererId: APPROVAL_RENDERER,
        title: "Your agent asks about a plugin",
        payload: approvalPayload(input),
        timeoutMs: APPROVAL_TIMEOUT_MS,
        presentation: {
          label: { pending: "Waiting for your answer", completed: "Answered" },
          icon: { glyph: "Plug" },
        },
        describeSubmission: (value: any) => ({
          title: (value && value.decision === "install" ? "Approved " : "Declined ") + '"' + input.name + '"',
          detail: approvalHeadline(input),
        }),
      }, { signal }), askQueue, {
        conversation: input.conversation ?? "",
        requestId: input.requestId,
        kind: "bb-plugin",
        headline: approvalHeadline(input),
        lines: [approvalPayload(input).body, ...(input.hash === "" ? [] : ["The fingerprint of its files is " + input.hash + "."])],
        yes: approvalPayload(input).install,
        approve: "install",
        expiresAt: Date.now() + APPROVAL_TIMEOUT_MS,
      }, withdrawn.signal).finally(() => { clearInterval(poll); });
      if (settledWhileWaiting !== null) return { outcome: "cancelled", reason: "already-done", status: settledWhileWaiting };
      if (answer === null || typeof answer !== "object" || answer.outcome !== "submitted") {
        return { outcome: "cancelled", reason: String(answer?.reason ?? "cancelled") };
      }
      const decision = answer.value !== null && typeof answer.value === "object" && answer.value.decision === "install"
        ? "install"
        : "decline";
      return { outcome: "submitted", decision, ...(answer.record ? { record: answer.record } : {}) };
    },
    // The pi package card, raised and RETURNED: the answer comes from bb's UI
    // only, the card lives on its own clock, and this handler has answered
    // before the owner has read it. Idempotent per requestId, so the host's
    // retry after a lost answer never becomes a second question.
    "pi.package.approval": async (input: any) => {
      const known = await piPackageCardFor(bb, input.requestId);
      if (known !== null) return piPackageCardAnswer(input.requestId, known);
      const payload = piPackagePayload(input);
      const headline = piPackageHeadline(input);
      const card: any = {
        state: "pending",
        reason: "",
        decision: "",
        epoch: PI_PACKAGE_EPOCH,
        expiresAt: Date.now() + PI_PACKAGE_TIMEOUT_MS,
      };
      const pending = askPiPackageCard(bb, {
        threadId: input.threadId,
        rendererId: PI_PACKAGE_RENDERER,
        title: payload.title,
        payload,
        timeoutMs: PI_PACKAGE_TIMEOUT_MS,
        presentation: {
          label: { pending: "Waiting for your answer", completed: "Answered" },
          icon: { glyph: "Package" },
        },
        describeSubmission: (value: any) => ({
          title: (value && value.decision === "install" ? "Approved " : "Declined ") + '"' + input.name + '" ' + input.version,
          detail: headline,
        }),
      }, {
        conversation: input.conversation ?? "",
        requestId: input.requestId,
        // THE QUEUE'S KIND, which is the word pc-acts reads: a record of another kind is one it will not install
        // from (a plain sentence, not a broken yes). The extension kind this plugin draws the line with is
        // PACKAGE_NAME and is a different thing.
        kind: PACKAGE_QUEUE_KIND,
        headline,
        lines: payload.facts,
        yes: payload.install,
        // The bytes a yes acts on, in the record the door reads — the same three fields the card above is drawn
        // from (payload.name/version/integrity), never a second copy.
        facts: { name: String(input.name ?? ""), version: String(input.version ?? ""), integrity: String(input.integrity ?? "") },
        approve: "install",
        expiresAt: card.expiresAt,
        shown: (record: string) => { card.record = record; void persistPiPackageCard(bb, input.requestId, card); },
      });
      if (pending === null) {
        // No card exists and none was raised. This answer — a state, not a
        // throw — is the only thing the host may read as "nothing was shown".
        const refused = { state: "refused", reason: "refused", decision: "", epoch: PI_PACKAGE_EPOCH, expiresAt: 0 };
        piPackageCards.set(input.requestId, refused);
        await persistPiPackageCard(bb, input.requestId, refused);
        return piPackageCardAnswer(input.requestId, refused);
      }
      piPackageCards.set(input.requestId, card);
      // Recorded before the host can read it back through a poll, so a poll
      // never sees a state that would not survive a restart.
      await persistPiPackageCard(bb, input.requestId, card);
      pending.then(
        (answer: any) => settlePiPackageCard(bb, input.requestId, card, answer),
        (error: any) => {
          process.stderr.write("pi package card: the card for " + input.requestId + " closed without an answer: " + String(error?.message ?? error) + "\n");
          settlePiPackageCard(bb, input.requestId, card, { outcome: "cancelled", reason: "interrupted" });
        },
      );
      return piPackageCardAnswer(input.requestId, card);
    },
    // The host's poll: one record read, no card, no thread, no clock. A
    // requestId this plugin never raised is its own answer, so the host can tell
    // "the raise never landed" from "the card is still pending".
    "pi.package.approvalState": async (input: any) => {
      const known = await piPackageCardFor(bb, input.requestId);
      if (known === null) return { requestId: input.requestId, state: "unknown-request", expiresAt: 0 };
      return piPackageCardAnswer(input.requestId, known);
    },
    // The side chat: one project lookup (or create), one spawn. The thread
    // runs on this plugin's own provider, so the side chat is a pc-agentd
    // conversation in the routed folder, started on the source thread's behalf.
    // A helper's chat (design B): the child thread in the parent's project,
    // nested under the parent with bb's own hierarchy, no parent notice (the
    // engine's own report is the only one), started with the task visible and
    // the request id as an agent-only part the opening turn adopts by.
    "helper.open": async (input: any) => {
      const sdk = pluginSdk(bb);
      let projectId: any;
      let environmentId: any;
      try {
        const listed = await sdk.threads.list({ threadIds: [input.sourceThreadId], limit: 1 });
        const parent = Array.isArray(listed) ? listed[0] : undefined;
        projectId = parent?.projectId;
        environmentId = parent?.environmentId;
      } catch {
        projectId = undefined;
      }
      if (typeof projectId !== "string" || projectId === "") {
        const projects = await sdk.projects.list({});
        const first = Array.isArray(projects) ? projects[0] : undefined;
        if (first && typeof first.id === "string" && first.id !== "") projectId = first.id;
      }
      if (typeof projectId !== "string" || projectId === "") throw new Error("bb has no project for the parent thread");
      const parts: any[] = [];
      const task = input.task.trim();
      if (task !== "") parts.push({ type: "text", text: task });
      parts.push({ type: "text", text: "pc-helper:" + input.requestId, visibility: "agent-only" });
      const title = input.name.length > 80 ? input.name.slice(0, 80) : input.name;
      const thread = await sdk.threads.spawn({
        projectId,
        providerId: "pi-durable",
        // The parent's own folder, as spawnAgentThread does. bb's default for a child
        // of a chat in a git repo is a new worktree, which runs the repo's setup
        // script as bb's user, and a slice has that plugin off: bb then answers 409.
        environment: typeof environmentId === "string" && environmentId !== ""
          ? { type: "reuse", environmentId }
          : { type: "project-default" },
        parentThreadId: input.sourceThreadId,
        lifecycleOwnerThreadId: input.sourceThreadId,
        parentNotifications: "off",
        title,
        input: parts,
      });
      if (thread === null || typeof thread !== "object" || typeof thread.id !== "string") throw new Error("bb answered no thread");
      return { thread: thread.id };
    },
    "sidechat.open": async (input: any) => {
      const sdk = pluginSdk(bb);
      const project = await projectFor(bb, input.folder);
      // No startedOnBehalfOf: bb 0.51.1 refuses it unless the sender thread is
      // in the SAME project as the new one and an originKind rides along, and a
      // side chat's whole point is a different folder (a different project, or a
      // new one). The link back is the thread mention in the first message, which
      // bb renders as the source thread's chip (dev-zone-home ADR, Decision 2).
      const thread = await sdk.threads.spawn({
        projectId: project.id,
        providerId: "pi-durable",
        environment: { type: "project-default" },
        title: input.title,
        input: [await sideChatMessage(bb, input)],
      });
      if (thread === null || typeof thread !== "object" || typeof thread.id !== "string") throw new Error("bb answered no thread");
      return { thread: thread.id };
    },
    // The Agent tool: ONE child bb thread, nested under the chat that asked for
    // it. The child runs on this plugin's own provider, so the agent IS a
    // pc-agentd conversation in the parent's folder — its own instructions, tools
    // and guards, the same ones the parent has — and bb core wakes the parent
    // with the child's answer when its turn ends (parentNotifications auto).
    // Refusals are answers here, not throws: the cap, a name already running in
    // this chat, a chat bb does not know.
    "agent.list": async (input: any) => {
      const sdk = pluginSdk(bb);
      // The same read the spawn's cap check makes, with the same limit, so a list
      // and a refusal never disagree about how many children a chat has. bb
      // answers the rows it has; an unreadable parent answers an empty list rather
      // than an error, because "no children" and "bb forgot the parent" are the
      // same fact to the model and the second one is bb's to say elsewhere.
      const rows = await sdk.threads.list({ parentThreadId: input.sourceThreadId, limit: MAX_AGENT_LIST_ROWS });
      const list = Array.isArray(rows) ? rows : [];
      const threads = list
        .map((row: any) => ({
          id: String(row?.id ?? ""),
          title: String(row?.title ?? "").slice(0, MAX_AGENT_TITLE_CHARS),
          status: String(row?.status ?? "").slice(0, 256),
        }))
        .filter((row: any) => row.id !== "")
        .slice(0, MAX_AGENT_LIST_ROWS);
      return { threads };
    },
    "agent.resolve": async (input: any) => {
      const sdk = pluginSdk(bb);
      const said = String(input.to ?? "").trim();
      // This op answers ONE chat; a pattern is agent.match's. session: goes first, as in the CLI: it takes no pattern.
      if (said.includes("*") && !/^session:/i.test(said)) {
        return { thread: "", refused: "A pattern means several agents, and this names one chat. Nothing was sent.", external: false };
      }
      // main: the top chat of this tree. The CLI's "main session"; a bb chat's tree
      // has a top, and a nested agent cannot reach it through the tree rule (two
      // levels up is not one), so it is answered as an ADDRESSED chat.
      if (said === "main") {
        const root = await agentMainChat(sdk, String(input.sourceThreadId));
        return { thread: root, refused: "", external: true };
      }
      // session:<chat>: the other arm, forced. Nothing in this tree is looked at,
      // which is the CLI's rule ("session: is what forces the other session").
      if (said.toLowerCase().startsWith("session:")) {
        const peer = await agentPeerChat(sdk, String(input.sourceThreadId), said.slice("session:".length));
        if (peer.refused !== "") return { thread: "", refused: peer.refused, external: false };
        return { thread: peer.thread, refused: "", external: true };
      }
      // @parent: the chat that started this one. The one address the CLI spells
      // rather than naming, and the one a child most often needs.
      if (said === "@parent") {
        const own = await sdk.threads.get({ threadId: input.sourceThreadId });
        const parent = String(own?.parentThreadId ?? "");
        if (parent === "") return { thread: "", refused: "This chat is the top of its tree, so there is no parent chat to message.", external: false };
        return { thread: parent, refused: "", external: false };
      }
      const rows = await sdk.threads.list({ parentThreadId: input.sourceThreadId, limit: MAX_AGENT_LIST_ROWS });
      const children = (Array.isArray(rows) ? rows : []).filter((row: any) => typeof row?.id === "string" && row.id !== "");
      // A name this chat gave a child at spawn.
      const named = children.filter((row: any) => agentNameInTitle(row.title) === said);
      if (named.length === 1) return { thread: String(named[0].id), refused: "", external: false };
      if (named.length > 1) {
        return { thread: "", refused: said + " names more than one agent in this chat (" + named.map((row: any) => String(row.id)).join(", ") + "), so nothing was sent. Use the id.", external: false };
      }
      // An id, or the start of one.
      const exact = children.find((row: any) => String(row.id) === said);
      if (exact !== undefined) return { thread: String(exact.id), refused: "", external: false };
      const prefixed = children.filter((row: any) => String(row.id).startsWith(said));
      if (prefixed.length === 1) return { thread: String(prefixed[0].id), refused: "", external: false };
      if (prefixed.length > 1) {
        return { thread: "", refused: said + " starts more than one agent's id in this chat (" + prefixed.map((row: any) => String(row.id)).join(", ") + "), so nothing was sent. Use more of the id.", external: false };
      }
      // The chat that started this one, by its own id: still family, and a child
      // that needs to answer its parent should be able to name it.
      const own = await sdk.threads.get({ threadId: input.sourceThreadId });
      const parent = String(own?.parentThreadId ?? "");
      if (parent !== "" && (parent === said || parent.startsWith(said))) return { thread: parent, refused: "", external: false };
      // NOTHING HERE ANSWERED. Now — and only now — the address leaves this tree:
      // the CLI's own order ("a bare name is resolved in this process first"), so a
      // name this tree gave an agent can never be stolen by a chat of the person's
      // that happens to share it. @parent, main and a wildcard were answered above
      // and never reach this line.
      const peer = await agentPeerChat(sdk, String(input.sourceThreadId), said);
      if (peer.refused !== "") return { thread: "", refused: peer.refused, external: false };
      return { thread: peer.thread, refused: "", external: true };
    },
    "agent.match": async (input: any) => {
      let agents: AgentMatch[];
      try {
        agents = await agentsMeant(bb, input.sourceThreadId, input.to);
      } catch (error: any) {
        bb?.log?.warn?.("agents: the agents a message is for could not be read: " + String(error?.message ?? error));
        return { agents: [], refused: "bb could not read this chat's agents just now, so nothing was sent. Try again." };
      }
      const meant = agents.filter((row) => row.matched);
      if (meant.length > MAX_AGENT_MATCHES) {
        return { agents: [], refused: "\"" + input.to + "\" means " + meant.length + " agents, and one message goes to " + MAX_AGENT_MATCHES + " at most. Nothing was sent. Use a narrower pattern." };
      }
      return { agents: [...meant, ...agents.filter((row) => !row.matched)].slice(0, MAX_AGENT_MATCHES), refused: "" };
    },
    "agent.hold": async (input: any) => agentHold(bb, input),
    "agent.stop": async (input: any) => {
      const sdk = pluginSdk(bb);
      const said = String(input.to ?? "").trim();
      const root = await agentMainChat(sdk, input.sourceThreadId);
      // THE LINE FIRST. A spawn still waiting for a free place has no chat, so no
      // thread can be stopped: what a stop takes is the entry, and the name the
      // spawn was given is what addresses it. Only the main chat's own line is
      // looked at, because that is the queue the wait lives in.
      const waiting = await agentQueueLocked(async () => {
        const queue = await agentQueueRead(bb);
        const named = queue.filter((entry) => entry.root === root && entry.name === said);
        if (named.length > 0) await agentQueueWrite(bb, queue.filter((entry) => !named.includes(entry)));
        return named;
      });
      if (waiting.length > 0) {
        bb?.log?.info?.("agents: withdrew the queued " + said + " from " + root + " (" + waiting.length + ")");
        return { thread: "", refused: "", message: "it was still waiting for a free place" };
      }
      // THE TREE SECOND, at every depth: an agent this chat started, or one of ITS
      // agents. Not this chat itself and not its parent: a stop reaches downward,
      // which is the CLI's "you spawned, or any agent below it".
      const under = await agentDescendants(sdk, input.sourceThreadId);
      const label = (row: any) => {
        const name = agentNameInTitle(row.title);
        return name !== "" ? name : String(row.title ?? "").slice(0, 80);
      };
      const byName = under.filter((row: any) => agentNameInTitle(row.title) === said);
      if (byName.length > 1) {
        return {
          thread: "",
          refused: said + " names more than one agent in this chat (" + byName.map((row: any) => String(row.id)).join(", ") + "), so nothing was stopped. Use the id.",
          message: "",
        };
      }
      let target: any = byName[0];
      if (target === undefined) {
        // An id, or the start of one. The CLI's prefix rule, four characters at
        // least: a two-character prefix matches half a tree and stops the wrong one.
        target = under.find((row: any) => String(row.id) === said);
        if (target === undefined && said.length >= 4) {
          const prefixed = under.filter((row: any) => String(row.id).startsWith(said));
          if (prefixed.length > 1) {
            return {
              thread: "",
              refused: said + " starts more than one agent's id in this chat (" + prefixed.map((row: any) => String(row.id)).join(", ") + "), so nothing was stopped. Use more of the id.",
              message: "",
            };
          }
          target = prefixed[0];
        }
      }
      if (target === undefined) {
        const stoppable = under.filter((row: any) => AGENT_RUNNING_STATUSES.includes(String(row.status)));
        const list = stoppable.length > 0 ? " Agents you can stop: " + stoppable.map((row: any) => label(row) + " (" + String(row.id) + ")").join(", ") + "." : " Nothing under this chat is running.";
        return {
          thread: "",
          refused: "This chat has no agent called or starting with \"" + said + "\", so nothing was stopped." + list,
          message: "",
        };
      }
      // A chat that is already done is not stopped: the CLI says the same, and a
      // "stopped" answer about an idle chat would tell the model its work ended
      // when it had finished on its own.
      if (!AGENT_RUNNING_STATUSES.includes(String(target.status))) {
        return {
          thread: "",
          refused: "Agent \"" + label(target) + "\" (id " + String(target.id) + ") is not running (status: " + String(target.status) + "). Nothing was stopped.",
          message: "",
        };
      }
      // The agent AND its own agents, which is what "its children stop with it"
      // means once a child is a chat of its own: a descendant left running would
      // report to a chat nobody is listening to. The subtree is read BEFORE the
      // first stop, so a stop cannot change the list it is walking.
      const below = await agentDescendants(sdk, String(target.id));
      const failed: string[] = [];
      for (const id of [String(target.id), ...below.map((row: any) => String(row.id))]) {
        try {
          await sdk.threads.stop({ threadId: id });
        } catch (error: any) {
          failed.push(id);
          bb?.log?.warn?.("agents: stopping " + id + " failed: " + String(error?.message ?? error));
        }
      }
      if (failed.includes(String(target.id))) {
        return { thread: "", refused: "bb would not stop that agent just now, so nothing was stopped. Try again in a moment.", message: "" };
      }
      bb?.log?.info?.("agents: stopped " + String(target.id) + " (" + label(target) + ")" + (below.length > 0 ? " and " + below.length + " of its own" : ""));
      return { thread: String(target.id), refused: "", message: "" };
    },
    "agent.spawn": async (input: any) => {
      const sdk = pluginSdk(bb);
      const parent = await sdk.threads.get({ threadId: input.sourceThreadId });
      if (parent === null || typeof parent !== "object" || typeof parent.projectId !== "string" || parent.projectId === "") {
        throw new Error("bb does not know the chat that asked for this agent");
      }
      const root = await agentMainChat(sdk, input.sourceThreadId);
      const queue = await agentQueueRead(bb);
      const line = queue.filter((entry) => entry.root === root);
      // A name belongs to the chat that gave it: the ones running in THIS chat now
      // (one level, never the tree) and the ones already waiting here. A name the
      // queue holds is taken, or two agents would answer to it when both start.
      if (typeof input.name === "string" && input.name !== "") {
        const children = await sdk.threads.list({ parentThreadId: input.sourceThreadId, limit: AGENT_TREE_PAGE });
        const rows = Array.isArray(children) ? children : [];
        const takenBy = (row: any) =>
          AGENT_RUNNING_STATUSES.includes(String(row?.status)) &&
          typeof row?.title === "string" &&
          row.title.startsWith(input.name + ": ");
        if (rows.some(takenBy) || line.some((entry) => entry.name === input.name)) {
          return { thread: "", refused: "Agent name \"" + input.name + "\" is already used by an agent running in this chat. Pick another name, or wait for that agent to finish.", queued: false };
        }
      }
      // THE PERSON'S CAP, counted over this chat's whole tree (nested children
      // included, a waiting parent released). A line that already waits is served
      // first — the CLI's rule, and without it the FIFO is unfair: a newcomer that
      // took the slot a waiting agent was queued for has overtaken it.
      const running = await agentTreeRunning(sdk, root);
      if (line.length > 0 || running >= input.maxConcurrent) {
        const entry: AgentQueueEntry = {
          requestId: input.requestId,
          sourceThreadId: input.sourceThreadId,
          root,
          prompt: input.prompt,
          description: input.description,
          type: input.type,
          ...agentOptions(input),
          cap: input.maxConcurrent,
          at: Date.now(),
        };
        const kept = await agentQueueLocked(async () => agentQueueWrite(bb, [...(await agentQueueLoad(bb)), entry])).catch(() => false);
        if (!kept) return { thread: "", refused: "Every place for an agent is taken, and bb could not keep this one waiting. Nothing was started. Try again when an agent has finished.", queued: false };
        bb?.log?.info?.("agents: queued " + entry.requestId + " behind " + line.length + " in " + root + " (" + running + "/" + entry.cap + " running)");
        return { thread: "", refused: "", queued: true };
      }
      const thread = await spawnAgentThread(sdk, input);
      return { thread, refused: "", queued: false };
    },
    // The Certificates card's only verb: a read of the witness's documents.
    "certificates.status": async () => witnessView(),
    // THE TWO READS A SETTINGS PAGE DRAWS WAIT ON A READ'S BOUND, NOT A WRITE'S
    // (NEW-115-B): see ADMIN_READ_TIMEOUT_MS. One line of copy may not hold a page for
    // thirty seconds, and on tutto it held one for as long as the socket would wait.
    // WITHOUT THE RELAY there is no status to read: the answer carries relay_off, the card
    // draws where the keys are, and no field of a relay is invented.
    "model.status": async () => relayOff()
      ? { ...statusView({}), relay_off: true }
      : statusView(await gate.withSignIn(await adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS }))),
    "model.set": async (input: any) => {
      // The key is used once, here, and dropped with this stack frame. The
      // provider and the key always change together: the relay binds the
      // stored key to that row's upstream, so it is never sent to another
      // row's origin. The account id rides WITH the key (lane classifier-models)
      // because the relay requires one exactly for a row whose upstream carries
      // the account placeholder and refuses one everywhere else: it is sent
      // empty for every other row, and it is sent only when there IS one: a
      // relay that predates the field refuses an unknown one (its decoder
      // disallows them), and keying a row with no placeholder must not start
      // failing on such a piercloud.
      const body: any = { provider: input.provider, key: input.key, ...newAccountFields(input) };
      // A row of the person's own keeps one key. Elsewhere a key never takes a sign-in's name: no chat would use it.
      if (gate.onGate() && !input.provider.startsWith("custom-") && (input.account ?? "new") === "new") {
        const known = await knownAccounts();
        if (input.account === "new" || known.get(input.provider) === "subscription") {
          body.slot = "new";
          // The relay takes a number in the name ("3-work") as it stands.
          body.nickname = gate.newAccount(input.provider, input.nickname ?? "", new Set(known.keys())).slice(input.provider.length + 1) || "1";
        }
      }
      if (typeof input.account_id === "string" && input.account_id !== "") body.account_id = input.account_id;
      const answer: any = await adminRequest("PUT", "/v1/model", JSON.stringify(body));
      if (!Number.isInteger(answer.kv_version)) throw new Error("the relay stored the key without a version");
      if (body.slot !== "new") await accountRenewed(bb, input.provider, input.account ?? input.provider);
      return { kv_version: answer.kv_version };
    },
    "model.delete": async () => {
      await adminRequest("DELETE", "/v1/model");
      return { ok: true };
    },
    // A piercloud's providers come from its own release without the relay: no row is
    // added or edited here, and the answer says so rather than drawing an empty form.
    "provider.list": async () => relayOff()
      ? { providers: [], logins: [], relay_off: true }
      : providersView(await adminRequest("GET", "/v1/providers", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS })),
    // The Models form's three row verbs (lane classifier-models, #2815 item 7).
    // The agent has no route to any of them: an agent's row reaches this socket
    // through the owner's card and nothing else, and a delete is not something an
    // agent can ask for at all.
    "provider.dryrun": async (input: any) => providerDryrun(input.row),
    "provider.put": async (input: any) => providerPut(input.row, input.rows_version),
    "provider.delete": async (input: any) => providerDelete(input.id),
    // The per-provider keep-warm switch in the Models form (owner ruling
    // 2026-12-21): on by default, read live by pc-agentd at each turn end and wake,
    // so a change needs no restart. The relay keeps it in its own document and drops the
    // provider's captured request bodies when it turns off; without the relay the
    // secrets broker keeps it. A read of its own, so a slow broker holds up only this switch.
    "provider.warm.list": async () => relayOff()
      ? { providers: modelgate.warmRows(await modelgate.accounts()) }
      : providersView(await adminRequest("GET", "/v1/providers", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS })),
    "provider.warm.set": async (input: any) => {
      if (relayOff()) {
        await modelgate.keepWarm(input.provider, input.warm);
        return { ok: true, provider: input.provider, warm: input.warm };
      }
      const answer: any = await adminRequest("PUT", "/v1/providers/keep-warm", JSON.stringify({ provider: input.provider, keep_warm: input.warm }));
      if (answer?.provider !== input.provider || answer?.keep_warm !== input.warm) {
        throw new Error("the relay did not confirm the keep-warm setting");
      }
      return { ok: true, provider: input.provider, warm: input.warm };
    },
    // The model route card: the raise that returns, and the read the host polls.
    // Two calls where one held RPC would be the shape that cannot survive a
    // card's life (the pi package card's note, #54).
    "model.route.approval": async (input: any) => {
      const known = await modelRouteCardFor(bb, input.requestId);
      if (known !== null) return modelRouteCardAnswer(input.requestId, known);
      // The row must still be the bytes it says it is. host.ts refused a
      // mismatch before asking; this side re-hashes what it was handed, because
      // this is the side that turns the bytes into the sentences the owner acts
      // on.
      let row: any = null;
      try { row = JSON.parse(input.row); } catch { row = null; }
      const refusedCard = { state: "refused", reason: "refused", decision: "", epoch: MODEL_ROUTE_EPOCH, expiresAt: 0 };
      if (row === null || typeof row !== "object" || Array.isArray(row)
        || canonicalRowJson(row).length > MODEL_ROUTE_ROW_MAX
        || modelRouteFingerprint(input.action, canonicalRowJson(row)) !== input.fingerprint) {
        process.stderr.write("model route card: the row for " + String(input.requestId) + " is not the bytes its fingerprint names, so no card was raised\n");
        modelRouteCards.set(input.requestId, refusedCard);
        await persistModelRouteCard(bb, input.requestId, refusedCard);
        return modelRouteCardAnswer(input.requestId, refusedCard);
      }
      const view = providerRowView(row, input);
      const card: any = { state: "pending", reason: "", decision: "", epoch: MODEL_ROUTE_EPOCH, expiresAt: Date.now() + MODEL_ROUTE_TIMEOUT_MS };
      const pending = askModelRouteCard(bb, {
        threadId: input.threadId,
        rendererId: MODEL_ROUTE_RENDERER,
        title: "Your agent asks to change a model provider",
        payload: {
          ...view,
          requestId: input.requestId,
          headline: modelRouteHeadline(view),
          approve: "Approve",
          decline: "Decline",
        },
        timeoutMs: MODEL_ROUTE_TIMEOUT_MS,
        presentation: {
          label: { pending: "Waiting for your answer", completed: "Answered" },
          icon: { glyph: "Plug" },
        },
        describeSubmission: (value: any) => ({
          title: (value && value.decision === "approve" ? "Approved " : "Declined ") + view.label + " (" + view.id + ")",
          detail: modelRouteHeadline(view),
        }),
      }, {
        conversation: input.conversation ?? "",
        requestId: input.requestId,
        kind: "model-provider",
        headline: modelRouteHeadline(view),
        lines: [...providerSummaryLines(view), "You can set its key in bb's settings afterwards."],
        yes: "Approve",
        approve: "approve",
        expiresAt: card.expiresAt,
        shown: (record: string) => { card.record = record; void persistModelRouteCard(bb, input.requestId, card); },
      });
      if (pending === null) {
        // No card exists and none was raised: the only answer the host may read
        // as "nothing was shown".
        modelRouteCards.set(input.requestId, refusedCard);
        await persistModelRouteCard(bb, input.requestId, refusedCard);
        return modelRouteCardAnswer(input.requestId, refusedCard);
      }
      modelRouteCards.set(input.requestId, card);
      // Recorded before the host can read it back through a poll, so a poll never
      // sees a state that would not survive a restart.
      await persistModelRouteCard(bb, input.requestId, card);
      pending.then(
        (answer: any) => settleModelRouteCard(bb, input.requestId, card, answer),
        (error: any) => {
          process.stderr.write("model route card: the card for " + input.requestId + " closed without an answer: " + String(error?.message ?? error) + "\n");
          settleModelRouteCard(bb, input.requestId, card, { outcome: "cancelled", reason: "interrupted" });
        },
      );
      return modelRouteCardAnswer(input.requestId, card);
    },
    "model.route.approvalState": async (input: any) => {
      const known = await modelRouteCardFor(bb, input.requestId);
      if (known === null) return { requestId: input.requestId, state: "unknown-request", expiresAt: 0 };
      return modelRouteCardAnswer(input.requestId, known);
    },
    "login.start": async (input: any) => {
      const door = gate.doorSocket();
      if (door !== "") return startedAt(door, await startOnGate(door, input));
      return startedAt("", startedLogin(input, loginView(await adminRequest("POST", "/v1/login", JSON.stringify({ provider: input.provider, ...newAccountFields(input) })))));
    },
    // The pasted code is used once, here, and dropped with this stack frame.
    "login.finish": async (input: any) => askLogin(bb, input.id, input.code.trim()),
    "login.poll": async (input: any) => askLogin(bb, input.id),
    "login.cancel": async (input: any) => {
      const door = doorOf(input.id);
      if (door === null) return { ok: true };
      if (door !== "") await gate.door("DELETE", "/v1/login/" + input.id, undefined, undefined, door);
      else await adminRequest("DELETE", "/v1/login/" + input.id);
      return { ok: true };
    },
    "login.confirm": async (input: any) => {
      const page = await gate.askYes((await keptSignIn(input.account)).secret);
      return { page, on: page === "" };
    },
    "login.confirmed": async (input: any) => {
      const one = await keptSignIn(input.account);
      if (one.on) await accountRenewed(bb, one.provider, one.id);
      return { on: one.on };
    },
    // The accounts block (accounts.ts): who the relay holds, joined with the
    // order, the switch and the rests the harness holds.
    "questions.list": async () => {
      const answer: any = await askQueue("question", { do: "list" });
      return answer === null ? { supported: false, questions: [] } : { supported: true, questions: answer.questions };
    },
    // questions.answer is NOT an op (question-answer.ts): the press has to be named, and an op is handed no request.
    // relay_off rides the list so a control that cannot work is not drawn: the model walk's
    // own settings live with the relay (modelsView), and its switch would answer the sentence.
    // relay_off rides the list so a control that cannot work is not drawn; signins_on_gate rides
    // it too, because the two forms have different homes: a pasted key's save is the RELAY's
    // (model.set) and has no client here without it, while a sign-in's is the GATE's own verbs
    // (login.confirm and friends), which answer without the relay wherever the piercloud says
    // the gate keeps them (gate.onGate(), the switch #682 reads).
    // own_off is what to say of the providers the person added themselves that don't count (modelaccounts.ts).
    "accounts.list": async () => {
      if (!relayOff()) return { rows: await accountsView(bb) };
      const list = await modelgate.accounts();
      return { rows: await accountsView(bb, list), relay_off: true, signins_on_gate: gate.onGate(), own_off: list.off };
    },
    // The model walk: pi's half reads it from the accounts document, so this verb
    // writes the relay's own document (PUT /v1/models, whose one client is the
    // owner's page: the admin socket admits root and group pc-model-admin, and
    // pc-agent is refused there however it is grouped) and reads it back from the
    // same two answers the page drew. No credential is read or written by it.
    "accounts.models": async (input: any) => {
      if (input.order === undefined && input.auto === undefined) return modelsView();
      const body: any = {};
      if (input.order !== undefined) body.order = input.order;
      if (input.auto !== undefined) body.auto = input.auto;
      await adminRequest("PUT", "/v1/models", JSON.stringify(body));
      return modelsView();
    },
    // The setting is the HARNESS's (pc-agentd's accounts op), never the relay's
    // admin verb: the relay is going away, and the pi CLI reads the same one.
    "accounts.set": async (input: any) => {
      if (await agentRequest("accounts", input) === null) {
        throw new Error("Your piercloud needs an update before it can keep this setting.");
      }
      return { rows: await accountsView(bb) };
    },
    "accounts.remove": async (input: any) => {
      // WITHOUT THE RELAY an account IS a secret in Secrets: the removal is the broker's
      // own delete of that secret (modelaccounts.drop), named by the account's id, and
      // the account beyond it is read fresh so a stale page cannot remove another one.
      if (relayOff()) {
        const list = await modelgate.accounts();
        const one = list.providers.flatMap((row) => row.accounts).find((entry) => entry.id === input.id);
        const kind = one === undefined ? "" : one.kind === "signin" ? "subscription" : "key";
        // A sign-in and a key can have one name, and the person pressed on the one their page showed.
        if (one === undefined || input.kind !== kind) {
          return { rows: await accountsView(bb), error: "This account has changed, so nothing was removed. Look again." };
        }
        await modelgate.drop(one.secret);
        await rememberEmail(bb, input.id, "");
        await markSignedOut(bb, input.id, false);
        return { rows: await accountsView(bb) };
      }
      let relays = true;
      if (gate.onGate()) {
        const [signIns, status]: any = await Promise.all([gate.kept(), adminRequest("GET", "/v1/status", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS })]);
        const signIn = signIns.find((one: any) => one.id === input.id);
        const auth = (status?.keys ?? []).find((held: any) => held?.provider === input.id)?.auth === "subscription" ? "subscription" : "key";
        // A sign-in and a key can have one name, and the person pressed on the one their page showed.
        if (input.kind !== (signIn === undefined ? auth : "subscription")) {
          return { rows: await accountsView(bb), error: "This account has changed, so nothing was removed. Look again." };
        }
        // The relay's sign-in of that name goes too, or the chats would go back to it. A key of that name is another account.
        relays = signIn === undefined || auth === "subscription";
        if (signIn !== undefined) await gate.drop(signIn.secret);
      }
      // ?provider= names ONE account: without it the relay forgets every key.
      if (relays) await adminRequest("DELETE", "/v1/model?provider=" + encodeURIComponent(input.id));
      await rememberEmail(bb, input.id, "");
      await markSignedOut(bb, input.id, false);
      return { rows: await accountsView(bb) };
    },
    "accounts.zone": async (input: any) => {
      const zone = knownZone(input.zone);
      const kv = accountsStore(bb);
      if (zone !== "" && kv !== null && await personZone(bb) !== zone) await kv.set(ACCOUNTS_ZONE_KEY, zone);
      return { ok: true };
    },
    // The chat line, composed here because this side can name an account and knows
    // the person's zone; host.ts asks for it when the harness reports a switch.
    "accounts.line": async (input: any) => {
      // The harness's rest says until when, not why: this event is the one place that
      // says an account needs a new sign-in, so the page can offer it.
      if (input.why === "signed-out" && typeof input.from === "string" && ACCOUNT_ID.test(input.from)) await markSignedOut(bb, input.from, true);
      const [rows, zone] = await Promise.all([accountsView(bb), personZone(bb)]);
      const at = Date.now();
      const text = input.type === "account.switched" ? switchedLine(rows, input, at, zone)
        : input.type === "accounts.exhausted" ? exhaustedLine(rows, input, at, zone)
          : restingLine(rows, input, at, zone);
      return { text };
    },
    // Where a quiet line of the agent goes (host.ts sayNotice): nowhere when this chat drew it already, and also to the
    // main chat when this one is an agent's.
    "notice.place": async (input: any) => {
      if (!(await firstNotice(bb, input.threadId, input.line))) return { show: false };
      const main = await agentMainChat(bb.sdk, input.threadId);
      if (main === input.threadId) return { show: true };
      const title = await agentTitle(bb.sdk, input.threadId);
      const name = agentNameInTitle(title) || title;
      return { show: true, main, ...(name === "" ? {} : { name }) };
    },
    // seen.status reads the card's file and nothing else: a missing file is
    // never_fetched, an unreadable one is unavailable, and a file older than
    // the fetch interval (or one whose last fetch failed) is stale.
    "seen.status": async () => seenView(await seenSnapshot(), Date.now()),
    // updates.status reads the document and nothing else. A tap re-reads it
    // (tapRequest) so a version the document no longer offers cannot be
    // applied by a stale page.
    "updates.status": async (input: any = undefined) => {
      // THE OFFER IS READ BESIDE THE RECORD, NEVER AFTER IT: the platform's answer is a
      // second source for the same card, and a card that waited for one before starting
      // the other would pay both (see the platform's-offer block above).
      const [read, story, move, passSchedule] = await Promise.all([updatesSnapshot(), storySnapshot(), moveSnapshot(), installPassRead()]);
      const view = updatesView(read.doc, read.problem, read.boot_id, passSchedule);
      // THE SLICE'S ONE POSITION, BESIDE ITS ONE STORY (NEW-238-A / NEW-240-A): validated
      // here and drawn by the facts route and the card, never recomputed.
      (view as any).move = updateMoveView(move);
      // THE DECIDER'S STORY IS THE CARD'S ONE UPDATE-STATE ACCOUNT (main's ruling 2026-12-21):
      // it is attached whole from the file pc-install persists, validated and unmapped, so
      // home, the Updates pane, the badge and the sidebar icon render the same bytes the
      // door draws. Absent or malformed is null and the card fails closed.
      const storyView = updateStoryView(story);
      (view as any).story = storyView;
      // THE CONSOLE'S OWN WITHDRAWAL GATE IS ASKED ABOUT THE RELEASE THIS SLICE HOLDS,
      // with the same ?staged= the door sends (NEW-132-A/B, 2026-12-21 20:17Z): the
      // slice's own document/story still names 0.3.199 after the platform took it back.
      // ... AND WHETHER THIS READ IS A PAGE'S OPEN (input.open, 376-A): the page of bb's and the
      // piercloud's own Settings > Updates ask with it, the ticks that follow them do not, so one
      // open costs the console one read and no poll ever does.
      const platform = await updateIntentRead(Date.now(), updateIntentStaged(read.doc, storyView, view.running),
        input !== null && typeof input === "object" && input.open === true);
      // THE ENDING THE SLICE PERSISTED FOR THIS CARD (NEW-91-A): the document's own run_end first,
      // and pc-install's record of the ending the door is drawing where the document has none. Read
      // through the same validator the document's block goes through (updateRunEnd), so a file this
      // card cannot vouch for says nothing -- and read only where the document did not answer, so a
      // document that speaks is never overruled by a fallback.
      if ((view as any).run === null || (view as any).run === undefined) {
        (view as any).run = updateRunEnd(await runEndSnapshot());
      }
      if (view.state === "applying") (view as any).progress = convergeProgress();
      // AND WHEN THAT CONVERGE HAS ENDED, THE DOCUMENT'S "applying" IS THE STALE WORD:
      // the release the document says it is applying is the release release.current
      // names, so it converged green and the one act left is the restart (the same
      // state the card draws after a reload, and the state its own restart_owed
      // sentence is for). Nothing is invented: this is the state the updater's next run
      // writes for itself, and the release it runs is the one it just installed.
      const ended = view.state === "applying" ? convergeEnded((view as any).applying) : "";
      if (ended !== "") {
        view.state = "up_to_date";
        view.running = ended;
        view.restart_owed = true;
        view.offers = [];
        (view as any).applying = "";
        (view as any).progress = null;
      }
      // THE CONVERGE'S OWN RECORD OUTRANKS THE DOCUMENT'S FAILURE (U1, lane
      // byoh-approve-b, measured 2026-12-20T03:22:58Z on pier's own BYOH card): the card
      // said "The update to version 0.3.170002 did not finish … approve it again" and
      // offered [Approve the update] while the door said "Installing 0.3.170002 … about
      // 2 minutes left" and the progress line read step 18 of 32 pass 1 of 2. The
      // document had not been rewritten since the attempt BEFORE it (03:00:52Z) — the
      // 04:00 window's converge is the EXECUTOR's, and pc-release-update never ran — so
      // the document's "failed" was a fact about a run that had ended while the slice
      // was applying the same release again.
      //
      // THE ORDER IS pc-install's (update_serve.go's updateInstalling, then
      // updateRunOnScreen, then "a run that says it is under way is not the run a failure
      // record can be about"): the document answers first, the converge's own record is
      // judged against THAT answer, and a run that survives the judgement is the newest
      // fact either file carries. scripts/002-converge writes this record as its play
      // starts and deletes it as the run exits, so nothing else on this slice knows
      // better which release is being applied this minute — and a run in flight is never
      // drawn as a failure.
      const run = convergeRunOnScreen(convergeRun(), view.running, view.state);
      if (run !== null) {
        view.state = "applying";
        (view as any).applying = run.version;
        (view as any).progress = convergeProgress();
      }
      Object.assign(view, updateFigures(view, (view as any).progress ?? null, convergeTimes()));
      // THE RUN UNDER WAY IS A FACT OF THE SLICE, NOT OF THE DOCUMENT (2026-12-19).
      // scripts/002-converge writes it at the play's start and removes it on every
      // exit, whichever half started the run, so it is the one record that answers
      // "is something being installed right now" on a converge the EXECUTOR runs --
      // the path that leaves the document saying "failed" from the attempt before.
      (view as any).converge_running = convergeRun();
      // A PAGE OPEN ASKS FOR THE CHECK (see updateCheckAsk): this handler is the ONE answer
      // about the slice's update state -- the Updates page's card, the sidebar's door and the
      // release facts a page of bb's draws all come through it -- so the ask is made here,
      // once, and each of them draws the same word about it.
      //
      // NOT DURING A MOVE (main's rule 2, 2026-12-23): while a release is being applied the
      // page draws the install, the run that is moving the machine writes the document, and a
      // second start would be answered by the updater's own "a move is already running".
      //
      // ... AND WHETHER THE PAGE MAY SAY "CHECKING" IS DECIDED AT THE END OF THIS HANDLER, once the
      // answer this view already has is drawn (updateCheckAnswered): the ASK is made on every open
      // and is not in question -- an answer ends the WORD, not the look (user walk 229, 2026-12-23).
      const asked = view.state === "applying" ? false : updateCheckAsk(read.doc);
      // THE STEP A FAILED ATTEMPT STOPPED AT comes from the converge's own two
      // records, never from this reader's reasoning, and it is read only for an
      // attempt the document itself says ended: a run that is under way is not
      // the run a failure record can be about.
      //
      // ... AND THE STATE WORD IS ONLY ONE OF THE WAYS A DOCUMENT NAMES ONE (user-walk run 71,
      // NEW-71-B, 2026-12-21). pc-tenant's updater rewrites the word long after the attempt:
      // on test, its 01:00:02Z run retired the withdrawn 0.3.184 stage and wrote
      // "up_to_date" while last_result still named the attempt that failed at 00:23:13Z. A
      // reader gated on "failed" alone then held the failure with no record to date it with,
      // and the card's foot line fell back to last_result.at -- the instant the run BEGAN --
      // while home, reading the same document from the converge record, said
      // "It failed at 1:23:13 AM". The record is therefore read for THE ATTEMPT THE DOCUMENT
      // HOLDS, whatever word the state carries: the attempt ended without switching anything.
      const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
      const attempted = last !== null && typeof last.version === "string" && last.version !== ""
        ? last.version : view.offers.length > 0 ? view.offers[0].version : "";
      const endedWithoutSwitch = last !== null
        && (last.outcome === "failed" || last.outcome === "interrupted");
      if (view.state === "failed" || endedWithoutSwitch) {
        (view as any).converge = await convergeStep(attempted);
      }
      // THE RELEASE WHOSE PASS RAN AND STOPPED ABOVE THE ONE THIS PIERCLOUD RUNS (run 71,
      // NEW-71-B): the fact "what it had already set up may be left switched off" turns on,
      // read from the same record the step is read from and by pc-tenant's own rule. It is
      // attached with no state word's permission and drawn only where a sentence is about
      // that release, so a slice whose record names another release says nothing new.
      (view as any).partial = await convergePartial(view.running);
      // THE PLATFORM'S OFFER, judged against the release this view says it runs (which the
      // arms above may have just rewritten): the card's own two surfaces read this one
      // field, so the home line, the Updates page and the sidebar's door cannot answer it
      // two ways.
      // ... AND WHERE OUR OWN READ HAS NOTHING, THE SLICE'S OWN CHECK IS THE ANSWER (user walk
      // 227-A, 2026-12-23, second sighting, tutto 07:21Z): the updater asks the same public read
      // hourly and after every boot and tap and writes the answer into the document, so a card
      // whose own read was throttled or failed draws THAT answer, with the instant of that check --
      // never with our own failed read's. An answer of ours always wins: it is the newer one.
      const storedOffer = updateIntentIsAnswer(platform.value) ? null : updateDocumentOffer(read.doc);
      const platformValue = storedOffer !== null ? storedOffer.value : platform.value;
      const platformAt = storedOffer !== null ? storedOffer.at : platform.at;
      (view as any).platform = updatePlatformOnScreen(platformValue, view);
      // A STALE STORY CANNOT OUTRANK THE CONSOLE'S WITHDRAWAL: a story about the release
      // the console just said was taken back is dropped here, so the card draws the
      // withdrawal sentence and offers no "Try again"/"starts next run" over it.
      // THE CONSOLE'S ACCOUNT IS THE ONE THE CARD DRAWS WHERE IT COMPOSED ONE (NEW-257-B,
      // NEW-258-A): it carries the failure AND the withdrawal, in the console's words, so this
      // card cannot print one half, print the other twice, or print a version twice in one
      // paragraph (that last one was consoleWithdrawnSays' own clause, now gone).
      //
      // ... AND NO ACCOUNT LOSES WHAT ONLY THIS MACHINE KNOWS (NEW-280-B): the slice's record says
      // part of a release may be in place, so the console's list, its one-sentence withdrawal and
      // the slice's own story each carry it (accountWithPartial). Here, once, before any surface
      // reads them; not while a pass is running, whose own position is the business.
      if (view.state !== "applying") {
        const drawn = (view as any).platform;
        const recorded = (view as any).withdrawn?.version === (view as any).partial ? (view as any).withdrawn?.said : "";
        const kept = (said: string[], about: any) =>
          accountWithPartial(said, (view as any).partial, view.running, about, recorded);
        if (Array.isArray(drawn.story)) drawn.story = kept(drawn.story, updateVersion(drawn.to));
        if (drawn.state === "withdrawn" && typeof drawn.said === "string" && drawn.said !== "") {
          drawn.said = kept([drawn.said], updateVersion(drawn.to)).join(" ");
        }
        const own = (view as any).story;
        if (own !== null && own !== undefined) {
          own.sentences = kept([own.headline, ...own.sentences], updateVersion(own.version)).slice(1);
        }
      }
      // THE PIERCLOUD'S OWN STORY, HELD BEFORE THE CONSOLE MAY SPEAK OVER IT (main, 2026-12-29): it
      // is the account the plain fact below is composed from where no check backs a claim.
      const sliceStory = (view as any).story;
      const composed = updateStoryFromConsole((view as any).platform);
      // ... AND AN ACCOUNT THAT DOES NOT KNOW DOES NOT OUTRANK IT (main, 2026-12-29; RUN 472-C): the
      // console's story is its own account, composed where it answered something. A platform answer
      // this reader does not vouch for (state "unknown", the failed read) carries no sentence a card
      // may draw over the slice's, so the slice's story stands.
      if (composed !== null && UPDATE_INTENT_ANSWERS.includes((view as any).platform?.state)) {
        (view as any).story = composed;
      } else if (updateStorySupersededByWithdrawal((view as any).story, (view as any).platform)) {
        // A console that composed nothing: the old rule, unchanged -- a story about the release
        // the console said was taken back cannot go on drawing "did not finish" over it.
        (view as any).story = null;
      }

      // ... AND ONE FACT BEATS BOTH READS (NEW-68-A): this piercloud's own record saying the
      // release was taken back. The document is the record the withdrawal is written into
      // (updateWithdrawn), so the offer and the press fall away HERE, once, rather than in
      // each surface's own arithmetic: no offer for a release the slice says is withdrawn, and
      // no approval for it, whether or not the console answered this minute.
      const withdrawn = (view as any).withdrawn;
      if (withdrawn !== null) {
        view.offers = view.offers.filter((offer: any) => offer.version !== withdrawn.version);
        if ((view as any).platform.offer === withdrawn.version) {
          // The console's offer of that release is not an offer -- and its own sentence is
          // replaced by the writer's, in ONE place, so the card cannot word it twice.
          (view as any).platform = { state: "none", from: "", to: "", offer: "", reason: withdrawn.said, said: "", attempt: null, signed_by: "" };
        }
      }
      // THE CHECK LINE'S OWN INSTANT (NEW-68-A): the answer drawn above, when the console
      // answered it. A platform that did not answer leaves this "", and the card then dates
      // the document's own last run -- the check the slice itself made.
      // ... AND EVERY ANSWER OF THE CONSOLE'S IS ONE OF THEM, which is why the list gains the
      // withdrawal too (review of #299, 2026-12-21): a state this line does not know leaves
      // checked_at "" and the card then dates the DOCUMENT's last write as "the check",
      // which is the whole defect NEW-68-A closed -- reintroduced through a word the reader
      // had just learned. One list, and the states that are an answer are the ones in it.
      // THE INSTANT IS THE ONE THAT CAME WITH THE ANSWER (NEW-92-B): platform.at is when THIS
      // pair's answer was read, never the write instant of whatever read landed last, so the
      // check line cannot claim a check the answer above it did not make -- and, because only an
      // answer is ever kept, it cannot move backwards either (updateIntentRead).
      // ... AND THE SLICE'S OWN ANSWER DATES THE LINE TOO: when the platform drawn above came from
      // the document's console_offer, the instant that check was made is the one the card's check
      // line owes (the same rule, one source over). A read that did not answer dates nothing.
      // ... AND A BLOCK THAT IS NOT AN ANSWER STILL DATES THE LOOK IT RECORDED (main 2026-12-29,
      // user walk run 451): see updateDocumentLooked. A machine of the person's own is never asked
      // about an offer, so its block is "not-asked" WITH the instant of its last real look; refusing
      // the offer must not throw the instant away, because the card's only other date was the
      // document's last write. Where there is no such block the line dates nothing (app.ts).
      (view as any).checked_at = storedOffer !== null
        || UPDATE_INTENT_ANSWERS.includes((view as any).platform.state)
        ? updateIntentStamp(platformAt) : updateDocumentLooked(read.doc);
      // A VERDICT IS SAID ONLY WHEN A FINISHED CHECK SAYS IT (main, 2026-12-29; RUN 472-C): see
      // updateStoryVerdictBacked. One gate, after both composers and after the check line's own
      // instant, so the card, the settings page and every other surface read one answer.
      //
      // THE STORY'S OWN CLAIM IS THE ONE GATED HERE, and a document with no story keeps every arm it
      // had: the story is the decider's account, and app.ts's own up-to-date arm already asks the
      // console whether it answered before it says anything (updateVersionLines).
      if (updateStoryClaimsVerdict((view as any).story) && !updateStoryVerdictBacked(view, read.doc)) {
        (view as any).story = updateStoryPlainFact(view, sliceStory);
        // ... AND WHERE NO CHECK ANSWERED AT ALL, THE LINE DATES THIS PIERCLOUD'S OWN LAST LOOK: a
        // card that says what runs and nothing about being current says when THIS piercloud last
        // looked, and its own record is the only clock for that. An answer that exists -- of any
        // word -- keeps its own instant, which is what the line already draws.
        if (!updateReleaseCheckAnswered(view, read.doc)) (view as any).checked_at = updateDocumentLooked(read.doc);
      }
      // AN ANSWER ENDS THE CHECKING WORD (user walk 229, NEW-229-A, 2026-12-23, tutto 07:43-07:55Z).
      // The card said "Checking for a new piercloud version…" for twelve minutes, one line above the
      // withdrawal that was the answer to that very check, and never printed the dated line; on
      // /settings/updates the same word REPLACED "Your piercloud runs version 0.3.222.", so the page
      // named no release at all. "Checking" is what a page says when it has NOTHING to say about the
      // check; a dated check (the console's answer, the slice's stored one, or the slice's own last
      // run) is that something, and the word stands down. The ask above is unchanged.
      (view as any).checking = asked && !updateCheckAnswered(view, read.doc);
      return view;
    },
    "updates.apply": async (input: any) => tapRequest("apply", input.version ?? ""),
    // The card. Resolved from bb's UI only; a dismissed or expired card is No
    // summary, so the fork the person already has stands.
    "fork.choice": async (input: any) => {
      const answer = await bb.ui.requestInput({
        threadId: input.threadId,
        rendererId: CHOICE_RENDERER,
        title: CHOICE_COPY.title,
        payload: { kind: input.kind, ...CHOICE_COPY, body: input.kind === "edit" ? CHOICE_COPY.edit : CHOICE_COPY.fork },
        timeoutMs: input.timeoutMs,
        presentation: {
          label: { pending: "Waiting for your choice", completed: "Chosen" },
          icon: { glyph: "Fork" },
        },
        describeSubmission: (value: any) => ({
          title: value?.mode === "default" ? "Summarize the branch left" : value?.mode === "custom" ? "Summarize the branch left, with a focus" : "No summary of the branch left",
          detail: value?.mode === "custom" && typeof value.instructions === "string" ? value.instructions.slice(0, 200) : "",
        }),
      });
      return choiceAnswer(answer);
    },
  };
}

/**
 * THE PAGE OF bb's THAT SHOWS THE PIERCLOUD ITS OWN RELEASE READS IT HERE
 * (user-walk 2026-12-21, NEW-111-A and NEW-112-B).
 *
 * bb owns /settings/updates and draws bb's server, the machine's CLIs and the
 * plugins on it; none of those is this piercloud's release. On slice test the
 * page read "Up to date" over "Nothing to update on slice-…" in the same minute
 * the door on id.<alias> read "Installing 0.3.194: step 2 of 6", and nothing on
 * the page named the release the slice runs at all. The truthful surface has
 * always been this plugin's own Updates page; the gap is that a page of bb's
 * cannot import a plugin's app bundle to ask it, and the slice's home origin has
 * no route to the door's document (/pc-update/progress is served on id.<alias>,
 * behind that name's own gate).
 *
 * So this plugin answers on bb's own plugin HTTP surface, which is same-origin,
 * behind the slice gate and behind bb's session, and which a route registered
 * here can read: GET /api/v1/plugins/<id>/http<path>. It publishes the facts the
 * card on that page draws -- which release runs, whether one is installing, and
 * the converge's own step -- in the DOOR's vocabulary ("running", "state",
 * "version", "step", "of", "applying": pc-tenant's progress-state contract),
 * because two surfaces naming one fact must use one word for it.
 *
 * ONE COMPUTATION, READ TWICE: the handler is "updates.status" -- this plugin's
 * one answer about the slice's update state, the same answer its Updates page
 * draws -- and this route publishes a narrow projection of it
 * (updateReleaseFacts). A second read of the document here would be a second
 * answer to the same question, free to disagree with the card beside it.
 *
 * The route is auth "local" (bb's own default): the answer is the tenant's, and a
 * slice's update state is not a public read. A bb that does not carry the plugin
 * HTTP surface at all is not an error -- the route is simply not offered, and the
 * page keeps whatever it drew before, which is what lets this ship before the pin
 * carrying it.
 */
export const UPDATE_RELEASE_ROUTE = "/update-release";

/**
 * updateReleaseFacts is what a page that cannot reach this plugin's Updates page
 * may draw, and nothing more: every field is one this plugin's own card already
 * draws, in the door's words, and a fact the slice does not carry is the empty
 * string or zero rather than a guess. A version this build cannot stand behind
 * (updateVersion) is no version at all, so no surface names a release the slice
 * did not write.
 *
 * ... AND THE THREE FACTS A ONE-LINE SUMMARY OWES (main's item, 2026-12-22):
 * what runs (running), what is waiting (staged), and how the last try ended
 * (ended). "staged" is the release this piercloud HOLDS and has not run -- the
 * one offer its own card draws -- and it is "" while a run is under way, because
 * then the card's line is "Installing X" (applying) and a page that draws one
 * sentence says that one and never both. "ended" is ONE
 * WORD, the card's own, and never a version, a reason or an instant: the card
 * carries those in its own sentence and this projection is for a page that has
 * one line to spend.
 */
/**
 * ownStorySentences is the SLICE'S OWN account of what happened to its last update: the decider
 * story's sentences, or its headline when it has none. It is the same story app.ts's updateStory draws
 * (that file's own bound, and the door's), never a second composition, and it is the only account
 * left when the console cannot be reached: the console holds the withdraw row and this slice does
 * not, so the withdrawn line is not here and cannot be invented here.
 *
 * BOUNDED BY THE SAME READER AS THE CONSOLE'S LIST (boundedStory): a sentence with a control
 * character, an angle bracket or past the cap is no sentence this build prints, and the story is
 * then the shorter account rather than an escaped one. A story whose HEADLINE this build will not
 * print is no story at all -- the sentences under it are the detail of a sentence that is not
 * there, and a page that printed them alone would start in the middle.
 */
function ownStorySentences(raw: any = undefined) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const sentences = Array.isArray(raw.sentences) ? raw.sentences : [];
  // THE HEADLINE IS THIS BUILD'S GATE AND NOT THIS PAGE'S SENTENCE (user walk runs 257 and
  // 258, main's ruling 2026-12-23). pc-tenant's Settings > Updates draws facts.story as ONE
  // PARAGRAPH after "Your piercloud runs version Y.", and the headline is the CARD's title
  // ("Your piercloud's update", "The update to version 0.3.229 stopped"): published first it
  // read as a sentence with no full stop -- "...0.3.225. Your piercloud's update Version
  // 0.3.227 was withdrawn..." -- or said the failure twice. A story whose headline this build
  // will not print is still no story at all (the sentences under it are the detail of a
  // sentence that is not there), so the check stays and only the published list changes.
  if (boundedStory([raw.headline]).length === 0) return [];
  // ALL OF ITS SENTENCES (user walk run 320, 2026-12-24): a cut at two dropped the line about the
  // last good backup and the one that says when the next try runs. boundedStory caps the list at six.
  const spoken = boundedStory(sentences);
  // A STORY WITH NO SENTENCE UNDER IT STILL HAS ITS HEADLINE: the up-to-date account is one
  // line ("Your piercloud is running version 0.3.222."), and dropping it would leave the page
  // with the release line alone where it used to say it was up to date.
  return spoken.length > 0 ? spoken : boundedStory([raw.headline]);
}

/**
 * updateStoryRestatesRuns is whether one sentence of an account is exactly "what this piercloud
 * runs", in the shared words pc-control composes it with (release_stop_story.go) or the slice's
 * own record uses (pc-tenant scripts/pc-release-update): the page this projection feeds says that
 * fact itself, as its first sentence, so carrying it here prints it twice.
 *
 * It is an EQUALITY over three known sentences and never a search for a version number: a
 * sentence about another version ("part of version X may already be in place") is the account
 * and stays, and a sentence this build does not recognise is never dropped.
 */
function updateStoryRestatesRuns(said: any, running: any) {
  if (typeof said !== "string" || running === "") return false;
  const plain = said.replace(/\s+/gu, " ").trim();
  return plain === "Your piercloud still runs version " + running + "."
    || plain === "Your piercloud keeps version " + running + "."
    || plain === "Your piercloud keeps the version it runs.";
}

/**
 * updateCheckAnswered is whether this page already has something to say about the check, in the ONE
 * field the card dates it from (app.ts releaseCheckLine): checked_at, which is the console's answer
 * or the instant of the look the slice itself recorded. A card that has one draws a dated check, and
 * a dated check is never replaced by "Checking for a new piercloud version…" (user walk 229,
 * NEW-229-A).
 *
 * THE DOCUMENT'S generated_at IS NOT ONE OF THOSE ANY MORE (main 2026-12-29, user walk run 451): it is
 * the last WRITE of the file, which every run moves and which dated two pages of one piercloud
 * differently. Where this asked generated_at, a card whose console was down drew no dated line AND
 * was held out of the asking word -- nothing to say about the check at all. It asks the look now,
 * through updateDocumentLooked, which is what releaseCheckLine prints.
 */
function updateCheckAnswered(view: any, doc: any = undefined) {
  if (view !== null && view !== undefined && typeof view === "object"
    && typeof view.checked_at === "string" && view.checked_at !== "") return true;
  return doc !== null && doc !== undefined && typeof doc === "object"
    && updateDocumentLooked(doc) !== "";
}

// ------------------------------------------------------ a verdict and the check behind it ----
//
// A VERDICT IS SAID ONLY WHEN A FINISHED CHECK SAYS IT, AT ITS OWN TIME (main, 2026-12-29; user
// walk RUN 472-C, tenant tutto). The card read "Your piercloud is up to date / Your piercloud runs
// version 0.3.260 and nothing newer is offered / Checked for a new piercloud version just now" over
// a record whose own check had answered NOTHING 32 minutes earlier (console_offer: answer "unknown",
// checked_at 16:28:57Z), one hour after 0.3.261 was withdrawn under it (RUN 471-B). The slice's own
// decider had said so honestly -- its story that minute was state "unchecked", headline "Your
// piercloud runs version 0.3.260" -- and the account on screen was one that claimed more than the
// record did.
//
// SO THE CLAIM IS GATED HERE, ONCE, WHERE THE STORY EVERY SURFACE DRAWS IS DECIDED: the words that
// say a piercloud is current survive only where this piercloud's own record holds a check that
// ANSWERED, whose instant is not older than the last thing that happened here (an install, a
// withdrawal, an ending). Everywhere else the story becomes THE PLAIN FACT -- what runs, and the
// last good backup -- which is the decider's own word for a check it could not make (pc-install's
// updateStoryConsoleUnread), so no surface invents a sentence either.
//
// A MACHINE OF THE PERSON'S OWN IS NEVER ASKED about an offer (pc-tenant #3418): its own record is
// the whole truth, so the claim stands on the document's own word -- the exemption app.ts's
// up-to-date arm already keeps.
const UPDATE_VERDICT_STATES = ["up_to_date"];
// The sentences this product composes for that claim, in both composers' own words ("Your piercloud
// is up to date", "...and nothing newer is offered", app.ts's "the current release"). A closed list,
// because a claim has words and a word this list does not know is not one this build may vouch for.
const UPDATE_VERDICT_WORDS = [/\bup to date\b/iu, /\bnothing newer is\b/iu, /\bthe current release\b/iu];
// ... AND THE ANSWERS THAT MAY BACK IT: the console's two words for "there is nothing newer to
// offer" (updateDocumentOffer's "none", the intent reader's "current"). Every other answer either
// says something is waiting or says the check did not finish.
const UPDATE_VERDICT_ANSWERS = ["none", "current"];

/** updateStoryClaimsVerdict is whether a story claims this piercloud is current. */
export function updateStoryClaimsVerdict(story: any) {
  if (story === null || typeof story !== "object" || Array.isArray(story)) return false;
  if (UPDATE_VERDICT_STATES.includes(story.state)) return true;
  const said = [typeof story.headline === "string" ? story.headline : "",
    ...(Array.isArray(story.sentences) ? story.sentences.filter((line: any) => typeof line === "string") : [])].join(" ");
  return UPDATE_VERDICT_WORDS.some((word) => word.test(said));
}

/** updateReleaseLastEventMs is WHEN SOMETHING LAST HAPPENED ON THIS PIERCLOUD, from the record's own
 * instants -- the run's ENDING (updateRunEnd, never last_result.at, which is when a run BEGAN:
 * src/server.ts's own reader and app.ts's updateFailure both say so), the withdrawal, the release
 * that went in, the attempt that began -- or 0. A check older than this cannot be the check that
 * speaks for the piercloud today. */
function updateReleaseLastEventMs(view: any) {
  const seen = [view?.run?.ended_at, view?.withdrawn?.at, view?.updated?.at, view?.fell_back?.at,
    view?.attempt_started]
    .map((one: any) => (typeof one === "string" && one !== "" ? Date.parse(one) : NaN))
    .filter((ms: number) => Number.isFinite(ms));
  return seen.length === 0 ? 0 : Math.max(...seen);
}

/**
 * updateStoryVerdictBacked is whether the claim may be said (see the block above): this piercloud's
 * own record holds a check that ANSWERED, and nothing that happened here is newer than it.
 *
 * THREE SHAPES, AND ONE ANSWER EACH. A block the reader vouches for (updateDocumentOffer) is an
 * answer with its instant: the claim survives only while no event is newer. A block that answered
 * NOTHING -- "unknown", or "not-asked" on a hosted slice -- is a check that did not finish: it backs
 * no claim, whatever the document's state word still says, and that is the shape RUN 472-C found.
 * No block at all is an updater older than console_offer: the slice's own state word is then the
 * only record of its check, and the card goes on saying what it said before this gate existed.
 */
export function updateStoryVerdictBacked(view: any, doc: any) {
  if (view !== null && typeof view === "object" && view.own_machine === true) return true;
  const fresh = (at: number) => Number.isFinite(at) && at > 0 && at >= updateReleaseLastEventMs(view);
  // THE CHECK THIS CARD WOULD DATE (app.ts releaseCheckLine): the console's own answer where this
  // page got one -- its instant is checked_at -- and the record's block otherwise. ONLY AN ANSWER
  // THAT SAYS NOTHING NEWER BACKS A VERDICT: "available" and "updating" say the opposite, and
  // "unavailable" is the console saying its own check could not be prepared (updateDocumentOffer's
  // words), so none of the three is a check that found nothing.
  const live = view !== null && typeof view === "object" && view.platform !== null
    && typeof view.platform === "object" ? view.platform.state : "";
  if (typeof live === "string" && UPDATE_INTENT_ANSWERS.includes(live)) {
    if (!UPDATE_VERDICT_ANSWERS.includes(live)) return false;
    const at = typeof view.checked_at === "string" ? Date.parse(view.checked_at) : NaN;
    return fresh(at);
  }
  const raw = doc !== null && typeof doc === "object" && !Array.isArray(doc) ? doc.console_offer : null;
  const block = raw !== null && typeof raw === "object" && !Array.isArray(raw);
  const answered = updateDocumentOffer(doc);
  if (answered !== null) {
    if (!UPDATE_VERDICT_ANSWERS.includes(answered.value.state)) return false;
    return fresh(Number.isFinite(answered.at) ? answered.at : 0);
  }
  if (block) return false;
  return true;
}

/**
 * updateReleaseCheckAnswered is whether ANY check answered this page: the console's own answer where
 * this page got one, or the record's block. It is not "the answer says nothing newer"
 * (updateStoryVerdictBacked, which is the claim's question): it is "there is an instant on the page
 * that a check made", which is what the card's own line dates.
 */
function updateReleaseCheckAnswered(view: any, doc: any) {
  const live = view !== null && typeof view === "object" && view.platform !== null
    && typeof view.platform === "object" ? view.platform.state : "";
  if (typeof live === "string" && UPDATE_INTENT_ANSWERS.includes(live)) return true;
  return updateDocumentOffer(doc) !== null;
}

/**
 * updateStoryPlainFact is the one story a card may draw where no check stands behind a claim (main,
 * 2026-12-29): the release this piercloud runs, the last good backup, and nothing else. It is the
 * decider's own word for a check that could not ask, composed here because the account on screen is
 * one that claims more than the record does -- and it is composed from the RECORD's facts, never
 * from the claim's sentences, so no half of the old account survives in it.
 *
 * "Last good backup" is pc-install's own sentence (updateStoryBackup), carried verbatim from the
 * slice's account where it has one, because it is a fact about this machine and not a claim about
 * its version. When a check was last made is not here: the card dates that line itself (app.ts
 * releaseCheckLine, off the record's own instant).
 */
export function updateStoryPlainFact(view: any, own: any = undefined) {
  const running = updateVersion(view?.running);
  const headline = running === "" ? "Update your piercloud" : "Your piercloud runs version " + running;
  // ONE BACKUP SENTENCE, THE SLICE'S OWN FIRST: the account on screen may be the console's and
  // the slice's story is the one written by the machine that made the backup. Two of them (one
  // from each) would date one backup twice, which is the stutter this projection already refuses
  // for the running release (updateStoryRestatesRuns).
  let backup = "";
  for (const said of [own, view?.story]) {
    if (backup !== "") break;
    const lines = said !== null && typeof said === "object" && Array.isArray(said.sentences) ? said.sentences : [];
    const found = lines.find((line: any) => typeof line === "string" && /^Last good backup(:| is from)/u.test(line));
    if (typeof found === "string") backup = found;
  }
  return { state: "unchecked", headline, sentences: backup === "" ? [] : [backup], action: null };
}

export function updateReleaseFacts(view: any = undefined) {
  const source = view !== null && typeof view === "object" ? view : {};
  const progress = source.progress !== null && typeof source.progress === "object" ? source.progress : null;
  // THE COUNT IS THE CONVERGE'S OWN, read only while a run is under way: a
  // progress line left by the previous run is not this install's position (the
  // card's own rule, updateFigures' step-at), so a finished or absent run
  // publishes no step.
  const step = Number.isInteger(progress?.step) && progress.step > 0 ? progress.step : 0;
  const of = step > 0 && Number.isInteger(progress?.of) && progress.of >= step ? progress.of : 0;
  // THE ONE ACCOUNT OF AN UPDATE THAT STOPPED, republished for the page that has one line to
  // spend (pc-tenant's Settings > Updates, whose pcReleaseSentence printed nothing about a
  // failure at all — user walk run 225, NEW-225-A). It is the CONSOLE's list, unchanged and
  // bounded again by the reader that took it, and it is empty wherever the console composed
  // nothing: a page with no story says what it says today and invents nothing.
  const platform = source.platform !== null && typeof source.platform === "object" ? source.platform : null;
  const consoleStory = platform !== null && Array.isArray(platform.story)
    ? platform.story.filter((said: any) => typeof said === "string" && said !== "").slice(0, 7) : [];
  // ... AND WHERE THE CONSOLE COMPOSED NONE, THE SLICE'S OWN ACCOUNT (main, 2026-12-23): the
  // console's read is bounded at 2 s and answers "unknown" when it fails, so the pane was silent
  // about a stopped update EXACTLY when the console could not be reached — while the card beside
  // it went on drawing the slice's own record. The decider's story is that account already
  // (app.ts updateStory draws it, and the console never composes over it), so this publishes its
  // FIRST THREE SENTENCES — what stopped, why, what is kept — and none of the withdrawn line,
  // which only the console can compose. One function for both, so a page never has to know which
  // of the two composers spoke.
  // ... AND THE FACT THAT PART OF A RELEASE MAY BE IN PLACE IS NEVER THE SENTENCE THAT IS CUT
  // (NEW-280-B): the slice's own account publishes its first sentences here, and that one can be
  // the next, so it is carried in the slice's own words.
  const spoken = consoleStory.length > 0 ? consoleStory : ownStorySentences(source.story);
  const kept = Array.isArray(source.story?.sentences) ? boundedStory(source.story.sentences.filter((said: any) =>
    typeof said === "string" && /\bin place\b/u.test(said))) : [];
  const partial = updateVersion(source.partial);
  const composed = partial === "" || kept.length === 0 || !kept[0].includes(partial)
    || spoken.some((said: any) => /\bin place\b/u.test(said)) ? spoken : [...spoken, kept[0]];
  // THE RUNNING VERSION IS SAID ONCE PER PARAGRAPH (user walk run 257, NEW-257-B, one page down).
  // The console's account carries "Your piercloud still runs version Y." as its third sentence,
  // and this projection feeds pc-tenant's Settings > Updates, whose ONE paragraph OPENS with
  // "Your piercloud runs version Y." -- so the page read the same version twice, two clauses
  // apart, which is the stutter the walk filed against the card. The account sentence that
  // restates the running version is dropped here, in the projection that knows the page's own
  // first sentence; every other sentence is the console's and is carried unchanged.
  const runningSaid = updateVersion(source.running);
  const story = composed.filter((said: any) => !updateStoryRestatesRuns(said, runningSaid));
  // A CHECK NEVER REPLACES AN ANSWER THIS PAGE ALREADY HAS (user walk runs 257 and 258,
  // NEW-257-C and NEW-258-D). pc-tenant's Settings > Updates draws the checking word INSTEAD
  // of this line for the ten seconds its own ask is pending, so on test the page read "Your
  // piercloud runs version 0.3.225. Checking for a new piercloud version…" and nothing else
  // while a failed attempt and a withdrawal were in the slice's own record, and on pier the
  // same word sat over an up-to-date answer on every load. The word is for a page with nothing
  // to say yet; a page with a settled account says it (the rule updateCheckAnswered already
  // keeps for a DATED check, one fact wider: the account is the answer too).
  const checking = source.checking === true && story.length === 0;
  // A STATE THIS BUILD DOES NOT KNOW IS NOT A VERDICT (main, 2026-12-29; user walk RUN 472-C, tenant
  // tutto). The document said state "up_to_date" while the slice's own story said "unchecked" -- the
  // console's read had failed 32 minutes earlier -- and this projection published the DOCUMENT's word,
  // so the card asserted "Your piercloud is up to date / nothing newer is offered" over a check that
  // did not answer, while the page one URL away printed the story's own "Your piercloud runs version
  // 0.3.260" and no verdict at all.
  //
  // THE STORY IS THE SLICE'S ONE DECIDER (pc-install's updateStoryFor), so its state is the word to
  // publish wherever it has one; the document's state is the fallback for a document that carries no
  // story (every build before the story existed). A story state this build does not know -- today
  // "unchecked", and any word a later pc-tenant adds -- publishes NO state, and the story's own
  // HEADLINE goes beside it so the page has something true to say: the words of the one composer
  // instead of a verdict nobody formed.
  const storyState = typeof source.story?.state === "string" ? source.story.state : "";
  const storyHeadline = typeof source.story?.headline === "string" ? source.story.headline.trim() : "";
  const knownStoryState = UPDATE_STATES.includes(storyState) ? storyState : "";
  // ... AND THE DOCUMENT'S OWN WORD STILL STANDS WHERE THERE IS NO STORY, because this field is the
  // DOOR'S VOCABULARY and not a sentence: pc-tenant's progress-state contract (this file's route
  // comment) is what the page reads, and the page composes no claim out of it but "applying"
  // (pc-onboarding's pcReleaseSentence). The claim a PERSON reads is gated in the story above, and
  // the card's own up-to-date arm asks the console whether it answered before it says anything.
  const state = storyState === "" ? (UPDATE_STATES.includes(source.state) ? source.state : "") : knownStoryState;
  const facts: any = {
    running: updateVersion(source.running),
    state,
    // A CHECK THIS PAGE'S OWN OPEN ASKED FOR, and asked for less than ten seconds ago
    // (updateCheckAsk): the one fact a page draws as "checking" instead of the dated line it
    // already had. False for every page a slice is not currently checking for, which is what
    // makes this additive for a reader that does not know the word — and false wherever the view
    // carries a dated check, because a page that already has its answer keeps its words (user walk
    // 229: pc-tenant's Settings > Updates draws this word IN THE PARAGRAPH the version sentence goes
    // in, so a true here is the version sentence's loss).
    checking,
    // The release the run is applying. This view has no "version" of its own --
    // the staged release IS "applying" for as long as an apply runs -- so a page
    // that asked for one would be asking this plugin for a name it does not use.
    applying: updateVersion(source.applying),
    step,
    of,
    staged: updateReleaseStaged(source),
    ended: updateReleaseEnded(source),
  };
  // ... AND IT IS ABSENT, NOT EMPTY, WHERE THE CONSOLE COMPOSED NO ACCOUNT: this projection's shape
  // is what every page and every test of it reads exactly, and "no story" is the answer every build
  // before this one gave. A field that appears only when it has something to say is additive in the
  // strict sense, and a reader that does not know the word draws what it drew before.
  if (story.length > 0) facts.story = story;
  // ... AND THE INSTANT OF THE RECORD'S LAST REAL ANSWER (main, 2026-12-29; RUN 472-C). The view's
  // checked_at IS that instant and nothing else (updateDocumentLooked for a block that answered
  // nothing, the console's own pair above it), and this projection did not publish it -- so a card
  // with no date of ours wrote "Checked for a new piercloud version just now" over a check made 32
  // minutes earlier. Absent, never guessed, where the record holds no instant.
  if (typeof source.checked_at === "string" && source.checked_at !== "") facts.checked_at = source.checked_at;
  // ... AND THE ONE COMPOSER'S OWN WORDS WHERE ITS STATE IS A WORD THIS BUILD DOES NOT KNOW: the
  // card then says what the slice said ("Your piercloud runs version 0.3.260") instead of inventing
  // a verdict. Absent wherever the state is known, so every page that draws none is unchanged.
  // ... AND NEVER THE VERDICT ITSELF (main, 2026-12-29): a headline that claims this piercloud is
  // current is the one sentence a page may not inherit from an account it cannot check.
  if (storyState !== "" && knownStoryState === "" && storyHeadline !== ""
    && !updateStoryClaimsVerdict({ state: storyState, headline: storyHeadline, sentences: [] })) {
    facts.headline = storyHeadline;
  }
  // THE POSITION THE SLICE DECIDED (NEW-238-A), and only where it decided one: a count over
  // the whole update where its total can be stood behind, the part in plain words where it
  // cannot ("part 2 of 2"), and the finished moment once it ended (NEW-240-A: {done, age}).
  // A page that draws a step of its own arithmetic is the defect this field ends, and a key
  // that appears only when it has something to say is additive for every reader that does
  // not know the word (the rule the story field above already keeps).
  const move = updateMoveView((source as any).move);
  if (move !== null) facts.move = move;
  // THE ONE PRESS THAT GOES BESIDE THOSE SENTENCES (defect 3, main 2026-12-25; the user walk's
  // 374-C). pc-tenant's Settings > Updates drew the decider's own account of a stopped update --
  // "... Your piercloud will not try again by itself, because it would most likely stop at the same
  // place. You can still try it yourself." -- and offered NOTHING to press, while the card one URL
  // away offered the story's one action ("Try again with your passkey"). A page that prints the
  // invitation and no door is the defect; the fix is this field, in the card's own words and under
  // the card's own condition, so one answer says the same thing on every surface.
  //
  // IT IS THE STORY'S ACTION AND NOT THE CARD'S: updateAnswer also builds presses of its own for
  // the view's other states (an offer's approval, a boot chain, a countdown), and those are drawn
  // where the offer is read -- this projection feeds a page with one line and one door, and it may
  // only ever name the press the decider published WITH the sentences it is printing. It is absent,
  // never empty, wherever the story carries none, so every page and every test that does not know
  // the word reads exactly the shape it read before.
  // ... AND NOT BESIDE A CONSOLE'S ACCOUNT: where the console composed the story, the console
  // decided what is owed and it composes no press (updateStoryFromConsole) -- the sentences this
  // field would stand beside are the console's, not the decider's. One composer, one press.
  if (story.length > 0 && consoleStory.length === 0) {
    const press = updateReleasePress(source.story);
    if (press !== null) facts.action = press;
  }
  return facts;
}

/**
 * updateReleasePress is THE ONE PRESS a page that cannot reach the door may draw beside the
 * decider's own sentences, or null: the story's action, in the story's words, where the piercloud's
 * own update page is what takes it.
 *
 * WHAT MAKES AN ACTION A PRESS ON A PAGE OF bb's (main's condition, 2026-12-25): only the kinds
 * whose one control on this plugin's own card is a LINK to id.<alias>/pc-update/
 * (story-action.ts's "page" transport -- a boot chain's consent, a slice install, a hosted slice's
 * restart). The restart an own machine owes ("restart") is a link on the card too, and no
 * field is published for it. A kind neither list names is no press at all.
 *
 * THE SHAPE IS RE-READ, NOT TRUSTED (the discipline of every reader in this file): updateStoryView
 * is the one reader of the decider's story, so the action published here is the one that reader
 * vouched for -- a resource key bounded, a kind it knows, a label that is text -- and never a
 * second opinion about what the decider wrote. Nothing is mapped, shortened or punctuated: the
 * label is the card's, word for word, because two names for one press is how one door came to be
 * called two things (NEW-216-B).
 *
 * THE ADDRESS IS NOT HERE: the page composes id.<alias> from its own origin, the same rule the
 * card's approvalPageURL applies, because this file runs in bb's server, which has no window.
 */
export function updateReleasePress(raw: any = undefined) {
  const story = updateStoryView(raw);
  const action = story === null ? null : story.action;
  if (action === null || action === undefined) return null;
  if (storyActionTransport(action.kind) !== "page") return null;
  return { kind: "approve", label: action.label, version: action.version };
}

/**
 * updateReleaseStaged is the release this piercloud HOLDS AND IS WAITING TO
 * INSTALL, or "" where it holds none: the ONE offer the card draws for it.
 *
 * THE FIELD IS THE CARD'S OWN: primaryOffer picks that offer out of view.offers
 * (a boot-image move before a release, because a chain switch is the one card
 * the slice draws), and view.offers is what the SLICE staged -- a release a
 * converge already has on disk. It is NOT the platform's answer (view.platform),
 * which is a release the console offers and nothing on the slice carries yet;
 * a page drawing "ready to install" over that would name a release this
 * piercloud does not hold. So this reads the same list the card reads and makes
 * no second reading of the document.
 *
 * NOTHING IS WAITING WHILE A RUN IS UNDER WAY: the card draws the install
 * ("Installing 0.3.195") in place of the offer, so a release being installed is
 * not published as one waiting to be -- and a page with one sentence says the
 * installing one, never both. The gate is the card's own, sliceInstallRunning:
 * the root tool's "applying" and the converge's own run record, because on a
 * slice the executor is moving the document can still read "staged" for
 * minutes while a run is in flight.
 *
 * TWO THINGS ARE NOT A RELEASE WAITING: a word updateVersion refuses (the
 * document's own grammar, so no surface names a release the slice did not
 * write), and an offer of another kind. What is NOT re-judged here is a release
 * the slice took back: the handler has already dropped it out of view.offers
 * before this projection runs (NEW-68-A, one place), so the card and this
 * answer read one list rather than two withdrawal rules that could disagree.
 */
function updateReleaseStaged(source: any) {
  if (source.state === "applying") return "";
  const converge = source.converge_running;
  if (converge !== null && typeof converge === "object" && !Array.isArray(converge)) return "";
  const offers = Array.isArray(source.offers) ? source.offers : [];
  const readable = (offer: any) => offer !== null && typeof offer === "object" && !Array.isArray(offer);
  const one = offers.find((offer: any) => readable(offer) && offer.kind === "boot-image")
    || offers.find((offer: any) => readable(offer) && offer.kind === "release")
    || null;
  return one === null ? "" : updateVersion(one.version);
}

/**
 * updateReleaseEnded is HOW THE LAST TRY ENDED, in the card's own word for it,
 * or "" where the card draws no ending.
 *
 * THE WORDS ARE THE CARD'S COPY, ONE PER OUTCOME ITS DOCUMENT CAN RECORD
 * (src/app.ts: UPDATE_COPY.lastApplied's "installed", UPDATE_COPY.failed's
 * "did not finish", UPDATE_COPY.interrupted's "was interrupted"). The card says a
 * failed attempt TWO ways -- the foot line about the last attempt says "did not
 * install" (updateLastLine) while the block that owns the card in "failed" says
 * "did not finish" (updateFailure) -- and this publishes the block's, because it
 * is also the DOOR's word for the same record (pc-tenant's /pc-update/ page and
 * its story) and because it is true of both shapes: an attempt that did not
 * install is an attempt that did not finish. What is NOT published is everything
 * else either sentence carries about the ending: the release it names, the
 * converge's reason class, the instant, and the next step. A page with one
 * sentence says how the try ended; whose release and why are the card's and the
 * door's.
 *
 * TWO SILENCES, EACH THE CARD'S OWN RULE: a RESTART record is not an install's
 * ending (the card draws "Last restart requested" over it -- a pending act), and
 * while a run is under way the previous attempt's record is history the card
 * puts under Details (supersededFailure): its line is "Installing", not an
 * ending. An outcome this build's view does not carry answers "" too, because
 * no word of the card's says it.
 */
const UPDATE_ENDING_WORDS: Record<string, string> = {
  applied: "installed",
  failed: "did not finish",
  interrupted: "was interrupted",
};

function updateReleaseEnded(source: any) {
  // THE RUN THAT REPLACED THE RECORD (the card's own supersededFailure): what
  // ended before it is not the last try while one is applying.
  if (source.state === "applying") return "";
  const last = source.last_result !== null && typeof source.last_result === "object"
    && !Array.isArray(source.last_result) ? source.last_result : null;
  if (last === null) return "";
  return Object.prototype.hasOwnProperty.call(UPDATE_ENDING_WORDS, last.outcome)
    ? UPDATE_ENDING_WORDS[last.outcome] : "";
}

/**
 * registerUpdateReleaseRoute offers that route on a bb that has the surface, and
 * answers false on one that does not. Nothing else in this plugin changes when it
 * is absent: the Updates page is untouched, and the caller draws what it drew
 * before.
 */
export function registerUpdateReleaseRoute(bb: any = undefined, handlers: any = undefined) {
  const http = bb !== null && typeof bb === "object" ? bb.http : null;
  if (http === null || typeof http !== "object" || typeof http.route !== "function") return false;
  if (handlers === null || typeof handlers !== "object") return false;
  http.route(
    "GET",
    UPDATE_RELEASE_ROUTE,
    async () => {
      // THE CALLER OF THIS ROUTE IS A PAGE THAT HAS JUST OPENED (pc-tenant's Settings > Updates, and
      // the one read it makes on mount), so its answer is the read the console is asked for
      // (376-A). The route is also what that page's ten-second wait re-reads while a check is
      // in flight; the retry floor inside updateIntentRead keeps those re-reads to one a console
      // read, exactly as they are today.
      const view = await handlers["updates.status"]({ open: true });
      return new Response(JSON.stringify(updateReleaseFacts(view)), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    },
    { auth: "local" },
  );
  return true;
}

// --- WAKING A CHAT THE DAEMON IS STILL RUNNING (lane durable-shared) --------
//
// The owner's own case (2026-12-22, 22:14:33Z): a converge restarted bb under a
// live turn. pc-agentd is a pi-durable harness and never stopped: it kept the run,
// it resumed it, it settled the cut tool call "interrupted" and never re-ran it.
// What the person saw was a thread interred by bb ("Please retry the thread to
// continue") for an agent that was working the whole time.
//
// bb plans no resume for a SERVER restart: planRestartResumes runs once, inside
// "if (replacedSession && !sameDaemonInstance)" (apps/server/src/internal/
// session-owner-side-effects.ts:117-136), and a server restart has no replaced
// session — the hub is in memory. The disconnect path (same file:328-338) interds
// the threads with resumingThreadIds: new Set(). So nothing asks the daemon
// anything until a person presses Continue, and this half is where that one
// question can be asked from: it runs in bb's own server at start, with no page
// open, and bb's SDK has the same call the page's button makes
// (bb.sdk.threads.retry, packages/plugin-sdk/src/backend-contract.ts:396 —
// "a listener that wants another attempt asks for one with
// bb.sdk.threads.retry({ threadId, turnRequestId, sendAt })").
//
// WHAT MAKES THIS SAFE, and why a chat that failed for any other reason is never
// touched: the trigger is NOT bb's failure record, it is the DAEMON'S OWN ANSWER.
// pc-agentd's list names the conversations that have a run live right now (its
// pi.live document), and only a thread the daemon is really running is retried. A
// model error, a provider refusal, a rate limit, a person's stop: none of those
// leaves a live run, so none of them is ever woken here.
//
// ONE RETRY PER INTERRUPTION: the failed turn's own request id is the mark
// (storage.kv, so a bb restart does not lose it), and a thread already woken for
// that turn is never woken again. Two at a time, because a slice is small.
const WAKE_MARK_PREFIX = "wake:";
const WAKE_MARKS_KEPT = 128;
const WAKE_AT_ONCE = 2;
/** How long the start pass waits for the daemon to enrol, and how often it asks.
 * The tests' own values, like the start bound's two clocks: a case must not spend a
 * minute proving that a daemon that never answers wakes nothing. */
/** ONE WAKE PER THREAD PER bb START, whatever the stored mark says: the mark is
 * durable and covers the interruptions this plugin has already acted on, and this
 * latches the process, so no second pass in the same life of bb can wake a thread
 * twice (the pass runs at start and again on every turn.failed). */
const WOKEN_THIS_LIFE = new Set<string>();
const WAKE_TRIES = positive(process.env.PC_WAKE_TRIES, 30);
const WAKE_RETRY_MS = positive(process.env.PC_WAKE_RETRY_MS, 2000);
function positive(raw: any, fallback: number): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** What the daemon says is running, by the thread the conversation is bound to.
 * Null when there is nothing to ask: no daemon answer (it is still starting, or
 * older than this answer shape), in which case nothing is woken. */
async function daemonRuns(): Promise<Map<string, { turn: string | null; running: boolean; fromSeq: number | undefined; moved: boolean }> | null> {
  let answer: any;
  try {
    answer = await agentRequest("list");
  } catch {
    return null;
  }
  if (answer === null || !Array.isArray(answer.conversations)) return null;
  const runs = new Map<string, { turn: string | null; running: boolean; fromSeq: number | undefined; moved: boolean }>();
  for (const entry of answer.conversations) {
    if (entry === null || typeof entry !== "object") continue;
    if (typeof entry.thread !== "string" || entry.thread === "") continue;
    const fromSeq = Number.isInteger(entry.turnSeq) && entry.turnSeq > 0 ? entry.turnSeq : undefined;
    // moved: the journal holds events PAST the turn's start, so the run really did
    // something (a call ran, an answer was committed). A turn that only started and
    // left nothing behind is not something to wake a chat for.
    const moved = fromSeq !== undefined && Number.isInteger(entry.lastSeq) && entry.lastSeq > fromSeq;
    runs.set(entry.thread, { turn: typeof entry.turn === "string" ? entry.turn : null, running: entry.running === true, fromSeq, moved });
  }
  return runs;
}

function sleepMs(ms: number, signal: any = undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", done);
      resolve();
    }
    signal?.addEventListener?.("abort", done);
  });
}

/** The marks this half keeps for woken turns: the thread, the turn, and when. */
async function wakeMarks(bb: any = undefined): Promise<any[]> {
  try {
    const held = await accountsStore(bb)?.get(WAKE_MARK_PREFIX + "marks");
    return Array.isArray(held) ? held.filter((row: any) => typeof row?.threadId === "string" && typeof row?.requestId === "string") : [];
  } catch { return []; }
}

/** Whether this thread's failed turn was already woken. Written BEFORE the retry,
 * so a crash between the two cannot wake the same turn twice: a missed wake costs a
 * person one press, a doubled one runs the agent's work twice. */
async function markWoken(bb: any = undefined, threadId: string, requestId: string): Promise<boolean> {
  const kv = accountsStore(bb);
  if (kv === null) return true;
  const marks = await wakeMarks(bb);
  if (marks.some((row: any) => row.threadId === threadId && row.requestId === requestId)) return false;
  marks.push({ threadId, requestId, at: Date.now() });
  try { await kv.set(WAKE_MARK_PREFIX + "marks", marks.slice(-WAKE_MARKS_KEPT)); } catch { return false; }
  return true;
}

/** One pass: for each thread the daemon says is running, the thread bb holds in
 * `error` is asked to continue the turn that failed — the same call the page's
 * Continue makes. The provider then starts, its bridge asks the daemon why this
 * thread has a run, and the chat re-attaches to that run instead of prompting. */
/** Whether bb itself says this thread's newest turn was cut by a daemon restart.
 * Read from bb's PERSISTED events, because that is the only place the reason
 * survives a restart: the newest turn/completed is "interrupted" AND the newest
 * system/thread/interrupted carries reason "host-daemon-restarted". A model error,
 * a rate limit or a person's stop has neither, so no such chat is ever woken. */
async function cutByOurRestart(bb: any = undefined, threadId: string): Promise<boolean> {
  const list = bb?.sdk?.threads?.events?.list;
  if (typeof list !== "function") return false;
  let page: any;
  try {
    page = await list({ threadId, order: "desc", limit: 40, types: ["turn/completed", "turn/started", "system/thread/interrupted"] });
  } catch { return false; }
  const events = Array.isArray(page?.events) ? page.events : Array.isArray(page) ? page : [];
  let cut: string | undefined;
  for (const event of events) {
    const type = event?.type;
    if (type === "turn/started") {
      // A turn that began after the interruption: someone already acted, and this
      // half must not add a second attempt.
      if (cut !== undefined) return false;
      continue;
    }
    if (type === "system/thread/interrupted" && cut === undefined) {
      if (event?.data?.reason !== "host-daemon-restarted") return false;
      cut = String(event?.seq ?? "");
      continue;
    }
    if (type === "turn/completed" && cut !== undefined) {
      return event?.data?.status === "interrupted";
    }
  }
  return false;
}

async function wakeRunningThreads(bb: any = undefined, signal: any = undefined) {
  const sdk = bb?.sdk;
  if (sdk === undefined || sdk === null || typeof sdk.threads?.retry !== "function") return;
  const runs = await daemonRuns();
  if (runs === null || runs.size === 0) return;
  let waking = 0;
  const woken: string[] = [];
  for (const [threadId, run] of runs) {
    if (signal?.aborted === true) return;
    if (waking >= WAKE_AT_ONCE) break;
    let thread: any;
    try {
      thread = await sdk.threads.get({ threadId });
    } catch { continue; }
    if (thread === null || typeof thread !== "object") continue;
    // bb's STATUS IS NOT THE QUESTION (2026-12-23, measured in a sandbox with the real
    // bb 0.51.1 and a real pc-agentd). This gate used to skip a thread bb called
    // "active", on the belief that "its bridge re-attaches on its own". It does not:
    // bb sends a provider `initialize` when it STARTS a turn and not on a page open, so
    // a chat whose live run survived a restart keeps bb's own interrupted row, no
    // request ever reaches the bridge, and the page sits at "Turn failed / Continue"
    // over a tool that is still working -- two restarts into the same run, the second
    // one drew nothing at all (04:27Z: the interruption row and nothing else). What
    // decides is bb's own evidence, twice below: did a daemon restart cut this
    // thread's newest turn, and does the daemon still name the run? Then this LIFE of
    // bb has not attached to it, and the retry is what makes it attach (the bridge's
    // initialize rides it, and with it the line that says the run never stopped).
    const requestId = typeof thread.failedTurn?.turnRequestId === "string" ? thread.failedTurn.turnRequestId : "";
    if (requestId === "") continue;
    // TWO WAYS A CHAT IS STILL THE DAEMON'S. (1) The run is live: the harness is
    // working right now and the wake re-attaches to it. (2) The run ENDED while bb
    // was down (durable-tutto's chat 1 on 0.3.212): the answer is on the journal,
    // the chat says "please retry", and nothing else will ever tell bb. That second
    // one is woken ONLY when bb's own event says a daemon restart cut it and the
    // journal moved past that turn's start — never on a failure of any other kind.
    // BOTH ARMS ASK THE SAME QUESTION FIRST, and it is the one that cannot loop: did a
    // DAEMON RESTART cut this thread's newest turn, as bb's own event says? A retry this
    // half has already made ends as a model error (or any other failure), whose
    // turn/completed is not "interrupted" and carries no host-daemon-restarted — so the
    // SECOND failure is never woken. Without this, a retry that fails mints a new
    // requestId every time and the once-per-interruption mark can never match: a loop
    // (measured in a sandbox: fifteen retries in ten seconds).
    if (!(await cutByOurRestart(bb, threadId))) continue;
    const live = run.running === true;
    if (!live && !run.moved) continue;
    // THE LIVE ARM'S MARK IS THE LIFE, AND THE CUT ARM'S IS THE INTERRUPTION. bb mints a
    // new requestId for every retry, so a mark keyed on it would never see the same
    // interruption twice; but a stored mark for a LIVE run is wrong in the other
    // direction, and it was measured: a second restart during the same run found the
    // mark the first life had written and woke nothing, so the new life never attached
    // and the page went dead over a working tool. A new process is a new reconnection —
    // it has to ask the daemon again — and the latch below (WOKEN_THIS_LIFE) is what
    // keeps that to one wake per life. The loop #463 closed is not this mark anyway: it
    // is the interruption gate above, because a retry that fails writes a
    // turn/completed that is not "interrupted" and is never woken again.
    const mark = live ? null : threadId + ":cut:" + requestId;
    if (WOKEN_THIS_LIFE.has(threadId)) continue;
    if (mark !== null && !(await markWoken(bb, threadId, mark))) continue;
    WOKEN_THIS_LIFE.add(threadId);
    waking += 1;
    woken.push(threadId);
    try {
      await sdk.threads.retry({ threadId, turnRequestId: requestId });
      bb?.log?.info?.("woke " + threadId + " onto the run the daemon is still going" + (run.turn === null ? "" : " (" + run.turn + ")"));
    } catch (error: any) {
      bb?.log?.warn?.("wake refused for " + threadId + ": " + String(error?.message ?? error));
    }
  }
  return woken;
}

/** The wake-up at bb's start, as a service: it waits for the daemon to enrol (the
 * host daemon comes up after the server), asks through bb's first minute, and stops. A
 * service rather than a schedule because a schedule fires at bb's restart only by cron luck. */
function wakeAtStart(bb: any = undefined): void {
  if (typeof bb?.background?.service !== "function") return;
  bb.background.service("wake", {
    async start(signal: any) {
      for (let attempt = 0; attempt < WAKE_TRIES; attempt += 1) {
        if (signal?.aborted === true) return;
        const runs = await daemonRuns();
        // EVERY PASS UP TO THE BOUND, also after one that woke a chat: a pass wakes two at most, and bb's own
        // startup writes the rows this reads a moment after this service is up (measured 2026-12-23). A chat's run
        // comes back only when bb opens that chat, so a third chat left here would sit at "Turn failed" over a
        // working tool. WOKEN_THIS_LIFE keeps it to one wake for each chat.
        if (runs !== null && runs.size > 0) await wakeRunningThreads(bb, signal);
        await sleepMs(WAKE_RETRY_MS, signal);
      }
    },
  });
}

export default function plugin(bb: any = undefined) {
  const registered = bb.providers.register(declaration());
  bb.onDispose(() => registered.dispose());
  const handlersFor = handlers(bb);
  bb.rpc.register(contract, handlersFor);
  // The answer to another app's question, on the plugin's own HTTP namespace: the gate's identity is a REQUEST fact, and
  // this press is the owner's alone (question-answer.ts has why, and what a member reads).
  registerQuestionsAnswerRoute(bb, answerQuestion, { shape: questionAnswerShape });
  // The one route: a page of bb's, same origin, asking this plugin what the
  // piercloud's own card already answers. See registerUpdateReleaseRoute.
  registerUpdateReleaseRoute(bb, handlersFor);
  // The name chip's read (owner decision 2026-12-21): who the gate says is signed
  // in, on the plugin's own HTTP namespace, because the identity is a REQUEST fact
  // and only an http handler is handed the headers the gate wrote. See whoami.ts
  // for the one name it answers with, the two rulings behind it, and the console
  // page the chip links to: its origin is the one console address this slice
  // already carries, UPDATE_INTENT_URL's own origin, never a second literal.
  registerWhoamiRoute(bb, { consoleIntentUrl: UPDATE_INTENT_URL });
  // The one wake-up a chat needs after OUR restart: bb plans no resume for a server
  // restart, so at start this half asks the daemon which runs are live and continues
  // those threads the way the page's Continue does (see wakeRunningThreads).
  wakeAtStart(bb);
  // And the other service: a spawn that waited for a free slot starts itself, one
  // pass every AGENT_QUEUE_POLL_MS, from the line this half wrote to bb's store.
  agentQueueAtStart(bb);
  // And the same question, asked when bb announces a failure: a run the daemon kept
  // through it is the run the person still has, and the announcement is when the
  // thread is in `error` for it.
  if (typeof bb?.events?.on === "function") {
    bb.events.on("turn.failed", () => {
      void (async () => {
        for (let attempt = 0; attempt < 15; attempt += 1) {
          const runs = await daemonRuns();
          if (runs !== null && runs.size > 0) return wakeRunningThreads(bb);
          await sleepMs(2000);
        }
      })().catch(() => undefined);
    });
  }
}
