// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// bb-plugin-provider-pi-durable — the bb server artifact.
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
import { readFileSync, statSync } from "node:fs";

const ADMIN_SOCKET = process.env.PC_MODEL_ADMIN_SOCKET || "/run/pc-model-relay/admin.sock";
// The relay's own provider-id rule (agent/internal/modelrelay providerRE): a
// set request's provider is validated here before it is ever written to the
// socket, and the relay validates it again against the offered table.
const PROVIDER_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_ANSWER = 64 * 1024;
const MAX_KEY = 512;
const MIN_KEY = 8;

// --- the plugin approval card (W3, the private tracker #352) -------------------------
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
function approvalHeadline(input) {
  const quoted = '"' + input.name + '"';
  const staged = input.hash === "" ? "" : " (" + String(input.files) + " files, fingerprint " + input.hash.slice(0, 12) + ")";
  if (input.action === "install") return "Your agent wants to install the plugin " + quoted + staged + ".";
  if (input.action === "update") return "Your agent wants to update the plugin " + quoted + staged + ".";
  if (input.action === "disable") return "Your agent wants to turn off the plugin " + quoted + ".";
  return "Your agent wants to remove the plugin " + quoted + ".";
}

function approvalPayload(input) {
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

function declaration() {
  return {
    id: "pi-durable",
    displayName: "Pi Durable (piercloud)",
    icon: "./icons/pi-durable.svg",
    strings: {
      signInHint: "Enter the model key in this plugin's settings.",
      expiredHint: "The slice's model relay refused the key. Set a new one in this plugin's settings.",
      installUrl: "https://pcad.it",
      iconTint: { light: "#2F7D6E", dark: "#2F7D6E" },
    },
    maintenance: { health: true, usage: false, installation: false },
    env: { passthrough: [] },
    capabilities: {
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      fork: "none",
      supportsManualCompaction: false,
      supportsThreadArchive: false,
      supportsThreadRename: true,
      permissionModes: ["full"],
      // D6 (A14, every fresh slice): bb's create-thread path falls back to
      // DEFAULT_REASONING_LEVEL when the project has no remembered default
      // (server/dist/start-server.js:73304; the constant is "medium", :73495)
      // and refuses a level the provider does not declare (:73878). A fresh
      // project can never have a remembered default -- bb writes it only after
      // a successful create (:73501, :73575) -- and the composer cannot make
      // the level explicit (its only option is the declared one, already
      // selected), so the declared level must BE bb's default or the first chat
      // on every slice is a 400. The value never reaches the model: pc-agentd
      // runs the turn at the thinking level the chosen provider row sets.
      reasoningLevels: ["medium"],
    },
    // The composer's picker: the same one level, under the label a tenant sees.
    reasoningLevels: [{ id: "medium", label: "Set by the provider" }],
    composerActions: [],
  };
}

// --- the relay's admin socket ---------------------------------------------

// adminRequest sends one admin request over the unix socket and returns the
// decoded JSON answer. A non-2xx answer becomes an Error naming the relay's
// status and nothing else: the refusal body is a peer's free text, and "the key
// is never echoed, never in an error" has to be this code's guarantee rather
// than the relay's good behaviour.
function adminRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(body, "utf8");
    const req = request({
      socketPath: ADMIN_SOCKET,
      path,
      method,
      headers: payload
        ? { "Content-Type": "application/json", "Content-Length": String(payload.length) }
        : {},
      timeout: 30000,
    }, (res) => {
      const chunks = [];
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
        if (res.statusCode < 200 || res.statusCode >= 300) {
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


// --- the rate-limit card's snapshot (V14, the private tracker #158) ------------------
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
// The owner-approved monitoring line (the approved monitoring disclosure,
// approved 2026-11-05, "ok"). It is a copy pin, not a passthrough: the card
// prints its own approved constant, and a snapshot carrying any other sentence
// is not this platform's answer, so the read refuses it rather than handing a
// renderer bytes nobody approved.
const SEEN_DISCLOSURE = "Requests to /waitlist and /e on every piercloud.site address, your sites included, share one rate limit at Cloudflare. When it blocks a request, we see when it happened, which address it was for, and the visitor's connection details, such as their IP address. You see the same records for your own sites in your piercloud.";
// STAMP_RE is the platform's own timestamp grammar (the host's own seen-row
// reader), and seenRow refuses anything outside
// it. The card groups rows by the first ten characters of "at", so a row whose
// stamp is not a stamp used to vanish from a card that then showed a shorter
// list with no line — the writer refuses such a row, so the reader must too.
const STAMP_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$/;

function stringField(value) {
  return typeof value === "string" ? value : "";
}

function seenRow(row) {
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
function seenView(snapshot, now) {
  const unavailable = (reason) => ({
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
  } catch (error) {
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

function statusView(answer) {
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
    providers: Array.isArray(answer.providers)
      ? answer.providers
        .filter((row) => row !== null && typeof row === "object" && !Array.isArray(row))
        .map((row) => ({
          id: typeof row.id === "string" ? row.id : "",
          label: typeof row.label === "string" ? row.label : "",
          custom: row.custom === true,
        }))
      : [],
  };
}

// upstreamHost renders where a key would be sent — the description line's
// "sent to <host>" — and a row whose upstream does not parse is dropped rather
// than rendered with a blank destination.
function upstreamHost(upstream) {
  if (typeof upstream !== "string") return "";
  try {
    return new URL(upstream).host;
  } catch {
    return "";
  }
}

// providersView is the form's provider table: the fields the select and its
// description line render, allowlisted — a row's auth_header and auth_prefix
// shape the key transport and are never the tenant's to see here.
function providersView(answer) {
  const rows = (list, custom) => (Array.isArray(list) ? list : [])
    .filter((row) => row !== null && typeof row === "object" && !Array.isArray(row))
    .map((row) => ({
      id: typeof row.id === "string" ? row.id : "",
      label: typeof row.label === "string" ? row.label : "",
      custom,
      default_model: typeof row.default_model === "string" ? row.default_model : "",
      thinking_level: typeof row.thinking_level === "string" ? row.thinking_level : "",
      host: upstreamHost(row.upstream),
    }))
    .filter((row) => PROVIDER_PATTERN.test(row.id) && row.host !== "");
  return {
    providers: rows(answer.presets, false).concat(rows(answer.custom, true)),
    rows_version: Number.isInteger(answer.rows_version) ? answer.rows_version : 0,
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
// The two .net nodes plus every .site name the declared set can carry (the
// publication refuses more than eight) — an unread or drifting .site node the
// runner kept on the card must not be dropped by the cap.
const WITNESS_CAA = 10;
const FINDING_CLASSES = ["foreign-cert", "caa-drift", "ct-blind", "ledger-gap", "registry-unread"];
const SOURCE_STATES = ["ok", "delayed", "blind"];
const CAA_VERDICTS = ["ok", "drift", "unread"];
// The sane range the witness's own freshness bound is read inside: the card
// never invents a bound of its own — a document that carries none, a string
// or a number outside this range reads as not fresh.
const WITNESS_FRESH_MAX_SECONDS = 86400;

// witnessFresh judges the document on the slice's clock — the same host and
// clock that stamped generated_at — against the bound the witness itself
// wrote. Anything absent, malformed or ahead of now fails closed: a card
// that cannot prove freshness prints the out-of-window line, never the
// strong headline.
function witnessFresh(status, now) {
  const bound = status.freshness_seconds;
  if (!Number.isInteger(bound) || bound < 1 || bound > WITNESS_FRESH_MAX_SECONDS) return false;
  const stamp = Date.parse(typeof status.generated_at === "string" ? status.generated_at : "");
  if (!Number.isFinite(stamp) || stamp > now) return false;
  return now - stamp < bound * 1000;
}

function boundedText(value) {
  return typeof value === "string" && value !== "" ? value.slice(0, WITNESS_TEXT) : "";
}

function readWitnessFile(path) {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > WITNESS_MAX) {
      return { doc: null, problem: "a witness document is not the shape this card reads" };
    }
    return { doc: JSON.parse(readFileSync(path, "utf8")), problem: "" };
  } catch (error) {
    if (error !== null && typeof error === "object" && error.code === "ENOENT") return { doc: null, problem: "" };
    return { doc: null, problem: "a witness document could not be read" };
  }
}

function boundedArray(value, cap) {
  return Array.isArray(value) ? value.slice(0, cap) : [];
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
        }))
        .filter((row) => row.id !== ""),
      caa: boundedArray(status.caa, WITNESS_CAA).map((node) => ({
        name: boundedText(node !== null && typeof node === "object" ? node.name : ""),
        verdict: node !== null && typeof node === "object" && CAA_VERDICTS.includes(node.verdict) ? node.verdict : "unread",
        detail: boundedText(node !== null && typeof node === "object" ? node.detail : ""),
        records: boundedArray(node !== null && typeof node === "object" ? node.records : null, WITNESS_RECORDS).map((record) => ({
          flag: record !== null && typeof record === "object" && Number.isInteger(record.Flag) ? record.Flag : 0,
          tag: boundedText(record !== null && typeof record === "object" ? record.Tag : ""),
          value: boundedText(record !== null && typeof record === "object" ? record.Value : ""),
        })),
      })),
      findings: boundedArray(status.findings, WITNESS_FINDINGS).map((finding) => ({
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
function subscribeView(doc) {
  if (doc === null || typeof doc !== "object" || typeof doc.url !== "string") return null;
  if (!/^https:\/\/[^\s]+$/.test(doc.url) || doc.url.length > WITNESS_TEXT) return null;
  return { url: doc.url };
}

// --- the rpc contract (Standard Schema v1, hand-rolled: no runtime deps) ---

function schema(validate) {
  return { "~standard": { version: 1, vendor: "pc-tenant", validate } };
}

function objectSchema(check) {
  return schema((value) => {
    const problem = check(value);
    if (problem !== null) return { issues: [{ message: problem }] };
    return { value };
  });
}

const emptyInput = objectSchema((value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) return "unknown field " + JSON.stringify(key);
  return null;
});

const setInput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (key !== "provider" && key !== "key") return "unknown field " + JSON.stringify(key);
  }
  if (typeof value.provider !== "string") return "provider must be a string";
  if (!PROVIDER_PATTERN.test(value.provider)) return "provider must be a relay provider name";
  if (typeof value.key !== "string") return "key must be a string";
  if (value.key.length < MIN_KEY || value.key.length > MAX_KEY) return "key must be " + MIN_KEY + ".." + MAX_KEY + " characters";
  if (/[\u0000-\u001f\u007f]/.test(value.key)) return "key must not carry control characters";
  return null;
});

const statusOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  return null;
});

const setOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || !Number.isInteger(value.kv_version)) return "expected {kv_version}";
  return null;
});

const okOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || value.ok !== true) return "expected {ok:true}";
  return null;
});

const approvalInput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "expected an object";
  for (const key of Object.keys(value)) {
    if (!["threadId", "requestId", "action", "name", "files", "bytes", "hash"].includes(key)) {
      return "unknown field " + JSON.stringify(key);
    }
  }
  if (typeof value.threadId !== "string" || value.threadId === "") return "threadId must be a non-empty string";
  if (typeof value.requestId !== "string" || value.requestId === "") return "requestId must be a non-empty string";
  if (!APPROVAL_ACTIONS.includes(value.action)) return "action must be one of " + APPROVAL_ACTIONS.join(", ");
  if (typeof value.name !== "string" || value.name === "") return "name must be a non-empty string";
  for (const key of ["files", "bytes"]) {
    if (!Number.isInteger(value[key]) || value[key] < 0) return key + " must be a non-negative integer";
  }
  if (typeof value.hash !== "string" || !/^([0-9a-f]{64})?$/.test(value.hash)) return "hash must be 64 lowercase hex digits or empty";
  return null;
});

const approvalOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null) return "expected an object";
  if (value.outcome !== "submitted" && value.outcome !== "cancelled") return "outcome must be submitted or cancelled";
  if (value.outcome === "submitted" && value.decision !== "install" && value.decision !== "decline") {
    return "decision must be install or decline";
  }
  return null;
});

const listOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.providers)) return "expected {providers:[...]}";
  return null;
});

const certificatesOutput = objectSchema((value) => {
  if (typeof value !== "object" || value === null || !Array.isArray(value.problems)) return "expected {status, subscribe, problems}";
  return null;
});

const contract = {
  "certificates.status": { input: emptyInput, output: certificatesOutput },
  "model.status": { input: emptyInput, output: statusOutput },
  "model.set": { input: setInput, output: setOutput },
  "model.delete": { input: emptyInput, output: okOutput },
  "provider.list": { input: emptyInput, output: listOutput },
  "plugin.approval": { input: approvalInput, output: approvalOutput },
  // The rate-limit card's read (V14, the private tracker #158): the snapshot pc-seen
  // writes, normalized. No input, no side effect.
  "seen.status": { input: emptyInput, output: statusOutput },
};

function handlers(bb) {
  return {
    // The card. bb.ui.requestInput resolves from bb's UI only, so assistant text
    // and tool calls cannot answer it; a cancelled card (the owner dismissed it,
    // or the ten-minute bound ran out) is a decline, never an approval.
    "plugin.approval": async (input) => {
      const answer = await bb.ui.requestInput({
        threadId: input.threadId,
        rendererId: APPROVAL_RENDERER,
        title: "Your agent asks about a plugin",
        payload: approvalPayload(input),
        timeoutMs: APPROVAL_TIMEOUT_MS,
        presentation: {
          label: { pending: "Waiting for your answer", completed: "Answered" },
          icon: { glyph: "Plug" },
        },
        describeSubmission: (value) => ({
          title: (value && value.decision === "install" ? "Approved " : "Declined ") + '"' + input.name + '"',
          detail: approvalHeadline(input),
        }),
      });
      if (answer === null || typeof answer !== "object" || answer.outcome !== "submitted") {
        return { outcome: "cancelled", reason: String(answer?.reason ?? "cancelled") };
      }
      const decision = answer.value !== null && typeof answer.value === "object" && answer.value.decision === "install"
        ? "install"
        : "decline";
      return { outcome: "submitted", decision };
    },
    // The Certificates card's only verb: a read of the witness's documents.
    "certificates.status": async () => witnessView(),
    "model.status": async () => statusView(await adminRequest("GET", "/v1/status")),
    "model.set": async (input) => {
      // The key is used once, here, and dropped with this stack frame. The
      // provider and the key always change together: the relay binds the
      // stored key to that row's upstream, so it is never sent to another
      // row's origin.
      const answer = await adminRequest("PUT", "/v1/model", JSON.stringify({ provider: input.provider, key: input.key }));
      if (!Number.isInteger(answer.kv_version)) throw new Error("the relay stored the key without a version");
      return { kv_version: answer.kv_version };
    },
    "model.delete": async () => {
      await adminRequest("DELETE", "/v1/model");
      return { ok: true };
    },
    "provider.list": async () => providersView(await adminRequest("GET", "/v1/providers")),
    // seen.status reads the card's file and nothing else: a missing file is
    // never_fetched, an unreadable one is unavailable, and a file older than
    // the fetch interval (or one whose last fetch failed) is stale.
    "seen.status": async () => seenView(await seenSnapshot(), Date.now()),
  };
}

export default function plugin(bb) {
  const registered = bb.providers.register(declaration());
  bb.onDispose(() => registered.dispose());
  bb.rpc.register(contract, handlers(bb));
}
