// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// provider-pi-durable — the bb host artifact (the adapter lane).
//
// The provider bridge for pc-agentd (the daemon): a bb thread maps to one durable
// conversation in the slice's single pi-durable Harness, a bb turn is a
// submit whose requestId is bb's clientRequestId, streaming is the
// conversation's committed view (watch) translated into thread deltas the way
// provider-pi translates pi RPC events, and interrupt is abort.
//
// This is the plugin's host SOURCE, not a shipped artifact: bb 0.49.0 builds
// it into dist/host.js at install and at load (buildPluginHost, in place), so
// the bytes bb runs are bb's own bundle of this file. Zero imports beyond node
// builtins: the bundle must run on the slice's Node 22. The provider
// registration contract it implements is bb 0.49.0's plugins/provider-pi:
// src/host.ts (default host entry + the named experimental_providerBridge
// export) and src/bridge/bridge.ts (the JSON-RPC methods and the thread/delta
// grammar), with the frame schema vendored in this repository at
// protocol/pc-agent-1.json.
import { connect } from "node:net";
import { request as httpRequest } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, chmodSync, closeSync, constants, cpSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, watch as watchFiles, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
// The rewind card's one sentence and its two readers (see that file: the words are
// Pi Roam's, and bb takes them from the one place they live).
import { REWIND_KIND, rewindAnswer, rewindCall, rewindRefusal, rewindTitle } from "./rewind.ts";
import { QUESTION_CONTRACT, QUESTION_COPY, QUESTION_KIND, openQuestions, questionFrom } from "./question.ts";
// The pi package card's own place (src/package-card.ts): the door's answer, the facts, and every sentence the
// person or the agent reads, shared with the server and app artifacts so the card and the call cannot drift. The
// door itself is src/acts.ts, whose two ops are the same ones Pi Roam's package card asks.
import { PACKAGE_COPY, PACKAGE_KIND, packageFactsFrom, packageRefusalText } from "./package-card.ts";
import { checkPackage, installPackage } from "./acts.ts";
import { withSignIn } from "./gatesignins.ts";
import { PROVIDERS_FROM_RELEASE } from "./accounts.ts";

/** The row's own header while the rewind runs and after it lands: bb draws the label,
 * the glyph and the title (the presentation contract), this plugin draws the body. */
const REWIND_PRESENTATION = { label: { pending: "Rewinding", completed: "Rewound" }, icon: { glyph: "RotateCcw" } };

const PROTOCOL = "pc-agent/1";
const MAX_FRAME = 1024 * 1024;
const SOCKET = process.env.PC_AGENT_SOCKET || "/run/pc-agent/agent.sock";
const DELTA = "thread/delta";

// A pc-agentd that accepts the connection and then says nothing would leave
// every request pending forever: bb 0.49.0's host-daemon worker carries no
// host-RPC timeout of its own (only a 3 s shell probe), so nothing upstream
// bounds this. REQUEST_TIMEOUT_MS bounds one whole exchange — the dial, the
// hello handshake and the daemon's answer — and an exchange that runs out
// fails with AgentTimeout and drops the connection, so the next request dials
// again instead of writing into a socket nobody reads.
//
// 5 s is measured against the daemon's own answers: hello and list come from
// its journal, create and submit from the harness's in-process submit, and the
// watch ack is written before the replay starts. A harness that holds its lock
// longer than this is the wedge the bound exists for. An interrupt is the one
// request whose write IS the act: one that expires after its abort frame went
// out still stops the turn (the daemon owes an answer, not the stop), while one
// that expires during the dial or the hello never wrote a frame at all — the
// turn is NOT stopped, and bb is told that the bound ran out.
const REQUEST_TIMEOUT_MS = 5000;

// THE AGENT IS NOT THERE, IN WORDS A TENANT CAN ACT ON (2026-12-18, pier's
// agentd: with the daemon down the chat read "Command thread.start failed /
// pc-agentd connection failed" -- a transport word and the daemon's own name,
// neither of which a person can do anything with). The MESSAGE is the sentence
// the surfaces show; the transport's words stay on the error (as `raw`, and on
// stderr under PC_AGENT_DEBUG) where a person debugging their piercloud looks,
// and `code` is the class a reader can RECOGNISE rather than guess at
// ("agent-unreachable", beside AgentTimeout's "agent-timeout").
const AGENT_COPY: Record<string, any> = {
  // WHERE THE RESTART IS, IN WORDS, BECAUSE THIS SENTENCE CANNOT CARRY A LINK (2026-12-23):
  // it reaches bb's error surface as a plain string, and that row draws its text in a <pre>
  // (bb apps/app/src/components/thread/timeline/ThreadTimelineRows.tsx, TimelineSystemDetailBlock),
  // so a markdown or bare URL would arrive as characters. The console's own name for the page
  // is "your piercloud page" (pc-control, templates/console_repair.html: "open your piercloud
  // page and press Restart"), and its Restart card is /your-pc#your-pc-restart.
  notRunning: "Your piercloud's agent is not running. Send your message again when it is back; if it does not come back, restart your piercloud from your piercloud page in the console.",
  // THE END OF A WAIT THAT NEVER SAW THE AGENT (2026-12-25): a piercloud's first minutes are a start,
  // so this is not the Restart card — but it is TRUE OF A START AND OF A CRASH (a reader's finding, 2026-12-25): everReady belongs to this bridge
  // process, and bb retires an idle one, so a bridge on an old piercloud whose agent died reads exactly
  // like a piercloud whose agent is still coming. The sentence is true of both and promises neither: it
  // says what is missing (an answer), where the words are (kept here) and what to do when the agent is
  // up (press Resend). It never names a start, so it cannot be read as "this will go out by itself".
  // 83 characters: on a phone (390 px) bb's row shows about 85 per line before "Show more" cuts it, and this
  // sentence has to be read whole by a person deciding whether to press Resend (main, 2026-12-25, from the picture).
  didNotStart: "Your piercloud's agent did not answer. Your message is kept here: press Resend.",
};

function agentUnreachable(cause: any = undefined) {
  const error: any = new Error(AGENT_COPY.notRunning);
  error.name = "AgentUnreachable";
  error.code = "agent-unreachable";
  error.raw = String(cause?.message ?? cause ?? "the agent did not answer at its socket");
  if (process.env.PC_AGENT_DEBUG) process.stderr.write("agent unreachable: " + error.raw + "\n");
  return error;
}

// The typed failure of a bound: it carries the op that was waited on and
// nothing else, so an expiry can never echo a prompt, a conversation id or a
// key into bb's error surface (the plugin's pc-agent/1 side never carries a
// key at all).
class AgentTimeout extends Error {
  declare name: any;
  declare code: any;
  constructor(op: any = undefined) {
    super("pc-agentd did not answer " + op + " within " + String(REQUEST_TIMEOUT_MS) + " ms");
    this.name = "AgentTimeout";
    this.code = "agent-timeout";
  }
}

// How long a message waits for an agent that does not answer, by why it did not. pc-agentd waits up
// to 60 s for its own store (a disk stall, 2026-12-24) and then starts again, so a message that gave
// up at REQUEST_TIMEOUT_MS was shown as failed and answered anyway, and sending it again doubled it.
const MESSAGE_PATIENCE_MS: Record<string, number> = { "agent-timeout": 75000, "agent-unreachable": 30000 };
// HOW LONG A CHAT'S FIRST MESSAGE WAITS FOR AN AGENT THAT HAS NEVER BEEN UP (2026-12-25). Home opens
// about 80 s after the passkey press and the agent's first answer comes about 200 s later, so the
// minutes in between are a START and not a fault. thread/start was ONE create with no retry: the
// person read "Your piercloud's agent is not running ... restart your piercloud" over a piercloud that
// was still starting, and the message sat behind a Resend nobody had pressed. A start is tried again
// now, for this long, and its end is the plain sentence (AGENT_COPY.didNotStart), never the Restart
// card. Once this bridge has spoken to the agent (everReady) the shorter, older bounds stand, because
// there a silence means the daemon went away, not that it is coming.
//
// 100 s, NOT MORE, AND THE NUMBER IS bb's (read, 2026-12-25): bb bounds a provider's thread creation
// itself at 2 minutes — packages/agent-runtime/src/runtime.ts "DEFAULT_THREAD_CREATION_REQUEST_TIMEOUT_MS
// = 2 * 60_000", and no production caller gives options.threadCreation.requestTimeoutMs (only tests
// do) — with the same runtime's turn-start watchdog at 120 s. A longer wait here would be cut by bb,
// which is a second, worse error over the one this bridge owes the person. 75 s for a silent agent is
// under the same ceiling for the same reason. A start that needs longer than bb's own bound is a
// change in bb (a provider may ask for a longer one), not in this file.
const AGENT_START_PATIENCE_MS = 100 * 1000;
// AND IT IS THE SUITE'S TO TUNE DOWN, through tightenOnly (below, the helper the staging caps already
// use): a bound of a minute and a half cannot be waited out in a suite, and a bound no case can reach is
// a rule no case can turn red. tightenOnly may only SHORTEN a shipped number, so a slice — where the
// variable is unset, or set to nonsense — can never be told to wait longer than the 100 s here.
function agentStartPatienceMs() {
  return tightenOnly("PC_AGENT_START_PATIENCE_MS", AGENT_START_PATIENCE_MS);
}
const MESSAGE_RETRY_MS = 1000;
// How long a message waits before the chat says so.
const MESSAGE_WAIT_SAID_MS = 1500;

// The caps protocol/pc-agent-1.json puts on a request's string fields (the
// schema's maxLength on create.thread, submit.conversation / requestId / text,
// watch.conversation and abort.conversation), which pc-agentd's own decoder
// enforces with requireString (src/protocol.ts in the daemon). A frame that breaks
// one is refused HERE, before it is written: the daemon answers a bad frame by
// ending the connection, so one over-cap prompt would take every live watch on
// that connection with it.
const MAX_ID_CHARS = 256;
const MAX_TEXT_CHARS = 262144;
// The schema's maxLength on create.workspace (protocol/pc-agent-1.json).
const MAX_PATH_CHARS = 4096;
const MAX_NAME_CHARS = 128;
const MAX_HASH_CHARS = 64;
// The schema's maxLength on fork.instructions (a custom summary's focus) and
// the digits-only entry id fork.at names.
const MAX_INSTRUCTIONS_CHARS = 4096;
// The schema's maxLength on create.instructions (protocol/pc-agent-1.json): bb's
// AGENT INSTRUCTIONS for the thread, which pc-agentd keeps for the conversation
// and renders as the addendum prompt section. 32 KiB is the daemon's bound, and
// this side refuses a longer one first: a frame pc-agentd refuses ends the
// connection, taking every live watch on it with it.
const MAX_AGENT_INSTRUCTIONS_CHARS = 32768;
const ENTRY_ID = /^[0-9]{1,20}$/;
const FIELD_CAPS: Record<string, any> = {
  create: { thread: MAX_ID_CHARS, workspace: MAX_PATH_CHARS },
  // fork's optional at / summary / instructions are checked by forkFrame().
  fork: { conversation: MAX_ID_CHARS, thread: MAX_ID_CHARS, workspace: MAX_PATH_CHARS },
  // adopt (design B): bind a bb thread to a helper's existing conversation; submits nothing.
  adopt: { thread: MAX_ID_CHARS, requestId: MAX_ID_CHARS },
  submit: { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, text: MAX_TEXT_CHARS },
  // A steer carries no workspace: the run it joins already resolved its
  // environment, and the schema gives it no field for one.
  steer: { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, text: MAX_TEXT_CHARS },
  watch: { conversation: MAX_ID_CHARS },
  abort: { conversation: MAX_ID_CHARS },
  respond: { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, name: MAX_NAME_CHARS, hash: MAX_HASH_CHARS },
  "side-chat-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, thread: MAX_ID_CHARS, message: 1024 },
  // The answer to one thread.send.request (main's ruling 2026-12-23): sent names
  // the destination whose new turn was started; thread is empty otherwise, and
  // message is the bridge's one sentence for a refusal or a failure.
  "thread-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, outcome: 16, thread: MAX_ID_CHARS, message: 1024 },
  // The answer to one agent.spawn.request (the Agent tool, lane bb-agents): the
  // child bb thread's id when it started, the bridge's sentence otherwise.
  "agent-spawn-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, thread: MAX_ID_CHARS, message: 1024 },
  "bb-cli-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, code: 128, output: 60000 },
  // The answer to a pi package request (t875). Every string here is a field of
  // the schema's pi-package-result branch; version and integrity are empty on a
  // request refused before anything was resolved, which is why they are listed
  // as allowed to be empty below.
  "pi-package-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, name: MAX_NAME_CHARS, version: 64, integrity: 512 },
  // The answer to a model route request (lane classifier-models). Every string
  // here is a field of the schema's model-route-result branch: provider is the
  // row id, host the upstream's host, and all three of provider, host and reason
  // are empty on an answer that named nothing (a request refused before the row
  // was read), which is why they are listed as allowed to be empty below.
  "model-route-result": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, outcome: 16, provider: 64, host: 256, reason: 512 },
  "approval-answer": { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, fingerprint: 256 },
};

// respond is the one frame whose 'hash' may be empty (disable, uninstall and a
// declined request stage nothing), so the non-empty rule has one named
// exception rather than a second decoder.
const EMPTY_ALLOWED: Record<string, any> = { respond: ["hash"], "side-chat-result": ["thread", "message"], "thread-result": ["thread", "message"], "agent-spawn-result": ["thread", "message"], "bb-cli-result": ["code", "output"], "pi-package-result": ["version", "integrity"], "model-route-result": ["provider", "host", "reason"] };

// The typed refusal of a frame the pinned schema forbids. It names the field and
// the cap and never the value, so a refusal cannot echo a prompt or an id.
class AgentFrameError extends Error {
  declare name: any;
  declare code: any;
  constructor(field: any = undefined, detail: any = undefined) {
    super("pc-agent/1 refuses " + field + ": " + detail);
    this.name = "AgentFrameError";
    this.code = "agent-frame";
  }
}

// checkFields() is the plugin's half of the schema: every string field the file
// caps is a non-empty string inside its cap, or nothing is written at all.
function checkFields(op: any = undefined, values: any = undefined) {
  const caps = FIELD_CAPS[op];
  if (caps === undefined) return;
  for (const [field, limit] of Object.entries(caps) as [string, any][]) {
    const value = values[field];
    const emptyAllowed = (EMPTY_ALLOWED[op] ?? []).includes(field);
    if (typeof value !== "string" || (value.length === 0 && !emptyAllowed)) {
      throw new AgentFrameError(field, emptyAllowed ? "a string is required" : "a non-empty string is required");
    }
    if (value.length > limit) {
      throw new AgentFrameError(field, String(value.length) + " characters, the schema's cap is " + String(limit));
    }
  }
}

function write(message: any = undefined) {
  process.stdout.write(JSON.stringify(message) + "\n");
}
function sendResult(id: any = undefined, result: any = undefined) {
  write({ jsonrpc: "2.0", id, result });
}
// data is the bridge protocol's error channel for a typed hint: a refusal that
// carries one lets bb act on it (a staleTurn drain clears the thread's turn
// state and starts the text as a new turn) instead of surfacing a failed
// command. Absent means no hint, never an empty object.
function sendError(id: any = undefined, code: any = undefined, message: any = undefined, data: any = undefined) {
  write({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });
}
function notify(method: any = undefined, params: any = undefined) {
  write({ jsonrpc: "2.0", method, params });
}

// --- pc-agent/1 client -----------------------------------------------------
// One length-prefixed JSON frame per message: 4-byte big-endian length, then
// UTF-8 JSON. Strict decode: a duplicate key or a frame over the cap refuses
// the connection; unknown fields are ignored here, as the schema says — the
// daemon is the authority on its own frames, this side is the authority on
// ours.

function encodeFrame(value: any = undefined) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  if (body.length > MAX_FRAME) throw new Error("frame over the 1 MiB cap");
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

// rejectDuplicateKeys walks the JSON text and refuses a repeated key in one
// object. JSON.parse keeps the last value silently, so the check has to run on
// the bytes — and on the DECODED key, the one JSON.parse keeps, or an escaped
// spelling ("\u0063onversation") would smuggle a second value past the guard.
// pc-agentd's own decoder compares decoded keys the same way
// (src/protocol.ts:99-108 in the daemon).
function rejectDuplicateKeys(text: any = undefined) {
  let i = 0;
  // Each level is an object (which expects a key after '{' or ',') or an
  // array. A string is a key only when the top object expects one; a string
  // value is never compared.
  const stack = [];
  function skipString() {
    i += 1;
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") { i += 2; continue; }
      if (c === '"') { i += 1; return; }
      i += 1;
    }
    throw new Error("unterminated string");
  }
  while (i < text.length) {
    const c = text[i];
    const top = stack[stack.length - 1];
    if (c === '"') {
      const start = i;
      skipString();
      if (top && top.type === "object" && top.expectKey) {
        let key;
        try {
          key = JSON.parse(text.slice(start, i));
        } catch {
          throw new Error("frame is not valid JSON");
        }
        if (top.keys.has(key)) throw new Error("duplicate key in frame");
        top.keys.add(key);
        top.expectKey = false;
      }
      continue;
    }
    if (c === "{") { stack.push({ type: "object", keys: new Set(), expectKey: true }); i += 1; continue; }
    if (c === "[") { stack.push({ type: "array" }); i += 1; continue; }
    if (c === "}" || c === "]") { stack.pop(); i += 1; continue; }
    if (c === "," && top && top.type === "object") { top.expectKey = true; i += 1; continue; }
    i += 1;
  }
}

function decodeFrame(body: any = undefined) {
  if (body.length > MAX_FRAME) throw new Error("frame over the 1 MiB cap");
  const text = body.toString("utf8");
  rejectDuplicateKeys(text);
  const value = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("frame is not a JSON object");
  }
  return value;
}

/** The word both halves say in hello for the agent request a chat's first submit names. */
const AGENT_REQUEST_FEATURE = "agent-request";
/** And the word for a fork: its first submit is answered with another conversation than the one named, and this half
 * goes on there (followConversation). */
const AGENT_FORK_FEATURE = "agent-fork";

class AgentClient {
  declare socketPath: any;
  declare socket: any;
  declare pending: any;
  declare nextId: any;
  declare subscribers: any;
  declare onClose: any;
  declare onReady: any;
  declare handshaked: any;
  // EVER READY: has this bridge talked to the daemon at all in this process's life? A piercloud that
  // has just opened its door has its agent still to come, and the words for those minutes are not
  // the words for an agent that went away (see MESSAGE_PATIENCE_MS). One flag, set by the handshake
  // and never cleared by a later outage: it answers "has this piercloud's agent EVER been up?",
  // which is the question a message written in the first minutes is asking.
  declare everReady: any;
  declare handshake: any;
  declare features: any;
  declare dialing: any;
  declare buffers: any;
  constructor(socketPath: any = undefined) {
    this.socketPath = socketPath;
    this.socket = null;
    this.pending = new Map();
    this.nextId = 1;
    // One handler per watch, keyed by the watch id the daemon names the
    // stream with: two threads stream at once, each into its own thread.
    this.subscribers = new Map();
    this.onClose = null;
    // Called once per completed handshake, after the client is ready: the
    // bridge's chance to re-establish daemon state that a restart emptied
    //  before any request of this connection.
    this.onReady = null;
    // The hello handshake is per connection, and one dial is shared by every
    // request that arrives while it is in flight.
    this.handshaked = false;
    this.everReady = false;
    this.handshake = null;
    // What the daemon SAID it can carry: the hello answer's `features`, an
    // OPTIONAL list a daemon older than the marker does not send. Empty until a
    // handshake fills it, and emptied again on every new connection — the words
    // belong to the daemon on the other end, and a daemon that is updated while
    // this bridge lives must be able to change its answer.
    this.features = [];
    // The dial while it is in flight: { socket, promise, abandon }. One per
    // client, so requests that arrive together open ONE connection, not one
    // each.
    this.dialing = null;
    // Each connection carries its own read buffer: a socket that is no longer
    // the connection cannot splice a partial frame into the live one's stream.
    this.buffers = new WeakMap();
  }
  // dial() is the single flight: a request that arrives while a dial is in
  // flight joins that attempt, so N concurrent requests open one connection. The
  // attempt is forgotten as soon as it settles, so a failure is never cached.
  dial() {
    if (this.socket !== null) return Promise.resolve();
    if (this.dialing !== null) return this.dialing.promise;
    const socket = connect(this.socketPath);
    let refuseDial: any = () => {};
    const attempt: any = { socket };
    attempt.promise = new Promise<void>((resolve, reject) => {
      refuseDial = reject;
      const refuse = (error: any) => {
        // A dial that failed never became the connection: its socket goes here,
        // so a refused connect leaks nothing.
        socket.destroy();
        reject(error);
      };
      // The SOCKET's own error is the agent's absence (a refused connect, a path
      // with no daemon behind it), so it becomes the sentence a tenant reads.
      // The caller's own abandon below (a bound that ran out) is passed through
      // untouched: a timeout still says it timed out.
      socket.once("error", (cause: any) => refuse(agentUnreachable(cause)));
      socket.once("connect", () => {
        socket.removeListener("error", refuse);
        this.adopt(socket);
        resolve();
      });
    });
    // A bound that expires during the dial destroys this attempt's socket and
    // fails everyone waiting on it: a connect that hangs cannot wedge the client
    // for good.
    attempt.abandon = (error: any) => {
      socket.destroy();
      refuseDial(error);
    };
    this.dialing = attempt;
    const clear = () => { if (this.dialing === attempt) this.dialing = null; };
    attempt.promise.then(clear, clear);
    return attempt.promise;
  }
  // answersAgentSpawnOnThreadResult() is which op THIS connection's daemon said
  // it answers a spawn on (lane bb-fold). The word is spelled here, not imported
  // from the daemon: this plugin carries its own copy of protocol/pc-agent-1.json
  // and its own vocabulary, and the two files are held byte-identical by a test
  // rather than by a runtime dependency. True means thread-result — the op a wake,
  // a message and a stop already answer on — and false means the deprecated
  // agent-spawn-result alias an older daemon still takes.
  answersAgentSpawnOnThreadResult() {
    return Array.isArray(this.features) && this.features.includes("agent-spawn-on-thread-result");
  }
  // THE QUEUE MUST BE ABLE TO HOLD THE FACTS (main's condition, 2026-12-24): a daemon older than the facts refuses
  // the frame and closes the connection, so the question would never reach the queue and a yes would land nowhere.
  // A card is therefore raised only when the daemon says it can carry them; a piercloud that cannot says so before
  // the press, in one sentence, instead of asking a question whose answer it cannot record.
  answersQuestionFacts() {
    return Array.isArray(this.features) && this.features.includes("question-facts");
  }
  // takesAgentRequest(): the daemon gives an agent's chat the words, tools, turns and model its Agent call
  // recorded, when the chat's first submit names that call (AGENT_REQUEST_MARKER below).
  takesAgentRequest() {
    return Array.isArray(this.features) && this.features.includes(AGENT_REQUEST_FEATURE);
  }
  // takesAgentSendMany(): the daemon reads thread-result's `agents`, the answer to a message that went to several. An
  // older one refuses the frame and ends the connection.
  takesAgentSendMany() {
    return Array.isArray(this.features) && this.features.includes("agent-send-many");
  }
  // adopt() binds every handler to THIS socket: the socket is the identity, so a
  // socket that is no longer the client's connection can never null the live
  // one, reset its stream or fail the requests still owed an answer on it.
  adopt(socket: any = undefined) {
    this.socket = socket;
    this.handshaked = false;
    this.handshake = null;
    this.features = [];
    this.buffers.set(socket, Buffer.alloc(0));
    socket.on("data", (chunk: any) => this.onData(socket, chunk));
    socket.on("error", (cause: any) => this.failConnection(socket, agentUnreachable(cause)));
    socket.on("close", () => this.failConnection(socket, agentUnreachable("the agent's connection closed")));
  }
  // failConnection() is one socket reporting its own end, and it acts only while
  // that socket is still the connection: an orphan's death says nothing about
  // the live one and must not fail what the live one owes.
  failConnection(socket: any = undefined, error: any = undefined) {
    if (this.socket !== socket) return;
    this.socket = null;
    this.handshaked = false;
    this.handshake = null;
    this.features = [];
    this.buffers.delete(socket);
    this.failAll(error);
    if (this.onClose) this.onClose();
  }
  // ready() completes the pc-agent/1 handshake before a request is written:
  // hello is the protocol's own liveness/version verb (no new frame kind), and
  // a daemon that answers anything but proto 1 is refused instead of being
  // handed a turn. A daemon that never answers hello is caught by the caller's
  // REQUEST_TIMEOUT_MS bound, which drops the connection.
  async ready() {
    await this.dial();
    if (this.handshaked) return;
    if (this.handshake === null) {
      const id = this.nextId++;
      const pending = this.exchange(id, { v: PROTOCOL, id, op: "hello" }).then(async (result: any) => {
        if (result.proto !== 1) throw new Error("pc-agentd does not speak pc-agent/1: hello answered an unexpected proto");
        // The daemon's own words about what it can carry, read the once it is
        // said. A daemon that predates the marker answers no list, and that is the
        // whole point: absent means "an older daemon", so this bridge keeps
        // answering the deprecated agent-spawn-result alias instead of the fold's
        // op. Anything that is not a list of strings is treated as absent.
        this.features = Array.isArray(result.features)
          ? result.features.filter((word: any) => typeof word === "string")
          : [];
        // And this half says what IT carries, to a daemon that knows the word: an older daemon refuses a hello
        // with a field, and a daemon that never hears it refuses the Agent call in words, because an agent whose
        // chat could not name its request would run without its own limits.
        if (this.takesAgentRequest()) {
          const said = this.nextId++;
          await this.exchange(said, { v: PROTOCOL, id: said, op: "hello", features: [AGENT_REQUEST_FEATURE, AGENT_FORK_FEATURE].filter((word) => this.features.includes(word)) });
        }
        this.handshaked = true;
        this.everReady = true;
        if (this.onReady) this.onReady();
      });
      const clear = () => { this.handshake = null; };
      pending.then(clear, clear);
      this.handshake = pending;
    }
    await this.handshake;
  }
  exchange(id: any = undefined, frame: any = undefined) {
    return new Promise((resolve, reject) => {
      const socket = this.socket;
      if (socket === null) { reject(agentUnreachable("the agent's connection closed")); return; }
      // The socket is recorded with the pending request: an expiry then knows
      // which connection owed the answer, and can leave any other one alone.
      this.pending.set(id, { resolve, reject, socket });
      try { socket.write(encodeFrame(frame)); } catch (error: any) { this.pending.delete(id); reject(error); }
    });
  }
  // request() is the only way to touch the socket, so every exchange is
  // bounded as one: dial, handshake, write, the daemon's answer.
  request(op: any, params: any = {}, explicitId: any = undefined) {
    const id = explicitId ?? this.nextId++;
    const frame = { v: PROTOCOL, id, op, ...params };
    const work = (async () => {
      // The schema's caps are checked before the dial: a frame the daemon would
      // refuse with bad-frame is refused here, with nothing written and no
      // connection to lose.
      checkFields(op, frame);
      await this.ready();
      return this.exchange(id, frame);
    })();
    // The race below reports work's failure; without this handler a late
    // rejection after the bound won would be an unhandled one.
    work.catch(() => undefined);
    let timer: any = null;
    const expiry = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const owed = this.pending.get(id);
        this.pending.delete(id);
        const failure = new AgentTimeout(op);
        // Only the connection that owed this answer is torn down: a socket the
        // exchange never wrote to (the bound expired during the dial) abandons
        // the dial instead of the live connection.
        this.drop(failure, owed === undefined ? undefined : owed.socket);
        reject(failure);
      }, REQUEST_TIMEOUT_MS);
      if (typeof timer.unref === "function") timer.unref();
    });
    return Promise.race([work, expiry]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });
  }
  // drop() tears down a connection that owes an answer it did not give: its
  // pending requests fail, the socket goes, and the next request dials again.
  // Live watches resume from the last seq they saw (onClose), the way they do
  // when the daemon itself goes away. A socket that is not the current
  // connection is left alone: it is an orphan, and it owes nothing.
  drop(error: any = undefined, socket: any = undefined) {
    if (socket !== undefined && socket !== this.socket) return;
    const current = this.socket;
    if (current === null) {
      // Nothing is connected, so the bound that expired was waiting on the dial
      // itself: the attempt is abandoned so the next request can dial fresh.
      if (this.dialing !== null) this.dialing.abandon(error);
      return;
    }
    this.socket = null;
    this.handshaked = false;
    this.handshake = null;
    this.buffers.delete(current);
    this.failAll(error);
    current.destroy();
    if (this.onClose) this.onClose();
  }
  onData(socket: any = undefined, chunk: any = undefined) {
    if (this.socket !== socket) return;
    let buffer = Buffer.concat([this.buffers.get(socket) ?? Buffer.alloc(0), chunk]);
    while (buffer.length >= 4) {
      const size = buffer.readUInt32BE(0);
      if (size > MAX_FRAME) { this.drop(new Error("pc-agentd sent a frame over the 1 MiB cap")); return; }
      if (buffer.length < 4 + size) break;
      const body = buffer.subarray(4, 4 + size);
      buffer = buffer.subarray(4 + size);
      let frame;
      try { frame = decodeFrame(body); } catch (error: any) { this.drop(error); return; }
      this.onFrame(frame);
    }
    this.buffers.set(socket, buffer);
  }
  onFrame(frame: any = undefined) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("frame " + JSON.stringify(frame) + "\n");
    if (typeof frame.id === "number" && this.pending.has(frame.id)) {
      const { resolve, reject } = this.pending.get(frame.id);
      this.pending.delete(frame.id);
      if (frame.ok === true) resolve(frame.result ?? {});
      else {
        // The daemon's own code rides on the error: turn/steer answers bb's
        // staleTurn hint on "conflict" (no run to join) and reports anything
        // else as the failure it is, and the two cannot be told apart by text.
        const error: any = new Error(frame.error?.message || "pc-agentd refused the request");
        error.code = frame.error?.code;
        reject(error);
      }
      return;
    }
    if (typeof frame.watch === "number") {
      const handler = this.subscribers.get(frame.watch);
      if (handler) handler(frame);
      return;
    }
  }
  subscribe(watchId: any = undefined, handler: any = undefined) {
    this.subscribers.set(watchId, handler);
  }
  unsubscribe(watchId: any = undefined) {
    this.subscribers.delete(watchId);
  }
  failAll(error: any = undefined) {
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }
  close() {
    const socket = this.socket;
    this.socket = null;
    this.handshaked = false;
    this.handshake = null;
    if (socket !== null) { this.buffers.delete(socket); socket.destroy(); }
    this.subscribers.clear();
  }
}

// --- the bridge ------------------------------------------------------------

const state: any = {
  client: new AgentClient(SOCKET),
  threads: new Map(), // threadId -> { conversation, providerThreadId }
  open: new Set(),    // the threads bb has a session for in this process: it writes a row for any other into the one that sent it
  turns: new Map(),   // threadId -> { turn, itemOpen, itemKey, boundarySent, openThought, openTools }
  openedTurns: new Map(), // threadId -> the turn ids this bridge has opened in bb (sendDeltas)
  // There is no steer queue here and never may be again: a steer goes to the
  // running turn (turn/steer below), and the daemon admits it with whenBusy
  // "steer" so pi-durable places it after the tool call in flight. Holding the
  // text and replaying it as turns is what the owner saw ("it unblocked now and
  // continued to send all the 'continue'", #1739).
  watches: new Map(), // threadId -> the thread's one watch (see watchRecord)
  // THE RUNS THE DAEMON HAS OPEN, by thread: what its own list named when bb opened the chat and
  // what the watch then showed begin and end, kept in memory and nowhere else. The
  // run is pi-durable's (pc-agentd's pi.live document is the truth), so this map is
  // a copy of the last answer, never a claim that outlives its run: a file would
  // outlive it, which is why there is none (lane durable-shared).
  running: new Map(),
  // The plugin requests this process has already answered. A re-watch replays
  // the daemon's committed view, so the same plugin.request can arrive twice;
  // the daemon's own dedup makes the second answer harmless, and this keeps the
  // staging and the CLI from running twice as well.
  closeGuards: new Map(), // threadId -> that turn's close guard (sendTurnClose)
  pluginRequests: new Set(), // requestId, this process, answered or in flight
  // The same requestIds, but only while they hold a LIVE card: staged, on the
  // card, or installing. The sweep and the staging cap read this one and never
  // pluginRequests, which keeps every answered id forever for the dedup and so
  // cannot say whether a pending copy still has a reader .
  pluginInFlight: new Set(),
  // A pi package's line above the composer, by thread and then by request
  // (src/package-card.ts's PackageLine): "installing", then what came of it. The
  // card is gone the moment the person presses (bb replaces the composer only
  // while an interaction is pending), so THIS is where the person reads the
  // outcome. Memory only: an install lasts minutes, and a bridge that restarts
  // under one answers the request again from the daemon's own record.
  packageLines: new Map(),
  // The approval cards this process has UP, by the question they ask (#1888):
  // a thread, a verb and the id, plus the fingerprint for a staged tree. Two
  // identical requests — the owner typing the same sentence twice, which is
  // exactly what a person does when a card does not appear — are one question,
  // so the second waits on the first card instead of stacking another.
  cards: new Map(),
  // The questions to piercloud a thread waits on, by thread (src/question.ts); on disk too (questionsFile).
  questions: new Map(),
  tempDir: null, // this process's own temp dir, from start()
  dataDir: null, // this plugin's persistent data dir, from start()
  // The skills last announced by skills/configure, in the daemon's `skills`
  // frame's own shape, or null before the first announcement .
  // Held here because the daemon's list is memory and a pc-agentd restart loses
  // it: the bridge puts it back on the next handshake (client.onReady).
  skills: null,
  // pi's choice for the branch a fork leaves (#17). staged: the source and
  // point a staged rewind ("<thread>:rewind:<lease>") left, by the staged
  // conversation, until bb's second fork hands it to the real thread. choices:
  // a real thread whose card is open or whose chosen summary is being made,
  // with the promise a turn/start waits on.
  staged: new Map(), // staged conversation -> { from, at, workspace }
  choices: new Map(), // threadId -> { settled: Promise<void> }
  // How often a person pressed Stop, by thread: a message still waiting for the
  // agent (sendMessage) is given up by the Stop that came after it.
  stops: new Map(),
  // The model-catalog probe and its last answer (lane bb-model-choice). mode is
  // null before the first probe, "catalog" on a daemon and relay that can list
  // the slice's models, and "legacy" on one that cannot (an older pc-agentd
  // answers unknown-op to model-catalog, an older relay answers not-found):
  // legacy keeps the one durable harness model and never sends a choice field.
  modelCatalog: { at: 0, mode: null, answer: null },
};

// --- the model menu (lane bb-model-choice) ----------------------------------
//
// bb's model/list is drawn from pc-agentd's model-catalog: every row this slice
// holds a key for, the chat models it serves, and each model's thinking levels.
// The canonical id is "<row id>/<model id>" — the same spelling provider-pi and
// pc-agent-1.json use, so the menu entry, the create and the submit name one
// pair. The probe also decides whether the daemon takes per-chat choices at all:
// an older pc-agentd refuses the model/thinking_level fields strictly (and ends
// the connection), so in legacy mode this bridge never sends them.
const MODEL_CATALOG_FRESH_MS = 60000;
const MODEL_LIST_CAP = 1000;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/[A-Za-z0-9._:/@+~-]{1,128}$/;
const DATED_MODEL_ID = /^.*-\d{8}$/;
// bb's declared reasoning level to pi's thinking level: the one rename is
// none -> off. Any other bb level (ultracode, ultra) is not a pi level and is
// left out of the frame.
const CHOICE_LEVELS: Record<string, string> = { none: "off", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" };
const LEVEL_COPY: Record<string, string> = {
  none: "No extra thinking",
  low: "Brief thinking",
  medium: "Balanced thinking",
  high: "Deep thinking",
  xhigh: "Extra-deep thinking",
  max: "Maximum thinking",
};

function legacyModelList() {
  return {
    models: [{
      id: "durable",
      model: "durable",
      displayName: "Durable harness",
      description: "The slice's pi-durable harness through pc-model-relay",
      supportedReasoningEfforts: [{
        reasoningEffort: "medium",
        description: "pc-agentd runs the turn at the thinking level the chosen provider row sets",
      }],
      defaultReasoningEffort: "medium",
      isDefault: true,
    }],
    selectedOnlyModels: [],
  };
}

// composeModelList turns pc-agentd's model-catalog into bb's answer: each model
// once, its real name, its row as the provider qualifier, the levels the model
// supports with a readable description, exactly one default (the daemon's own,
// else the first entry), default entry first, and the provider-pi split bb's
// list caps require: alias ids in models, dated ids (-YYYYMMDD) in
// selectedOnlyModels, at most 1000 in each list, overflow moved to the other
// list while it has room.
function composeModelList(catalog: any = undefined) {
  const rows: any[] = Array.isArray(catalog?.rows) ? catalog.rows : [];
  const entries: any[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    const rowId = String(row.id ?? "");
    const label = typeof row.label === "string" && row.label !== "" ? row.label : rowId;
    for (const model of Array.isArray(row.models) ? row.models : []) {
      if (model === null || typeof model !== "object") continue;
      const canonical = rowId + "/" + String(model.id ?? "");
      if (seen.has(canonical) || !MODEL_ID.test(canonical)) continue;
      const levels: string[] = (Array.isArray(model.levels) ? model.levels : [])
        .filter((level: any) => typeof level === "string" && LEVEL_COPY[level] !== undefined)
        .map((level: any) => String(level));
      const supported: string[] = levels.length > 0 ? [...new Set<string>(levels)] : ["none"];
      const chosen = typeof model.default_level === "string" && supported.includes(model.default_level)
        ? model.default_level
        : supported[0];
      seen.add(canonical);
      entries.push({
        canonical,
        model: {
          id: canonical,
          model: canonical,
          displayName: typeof model.name === "string" && model.name !== "" ? model.name : String(model.id ?? canonical),
          description: label + " through this piercloud's model relay",
          supportedReasoningEfforts: supported.map((level: string) => ({ reasoningEffort: level, description: LEVEL_COPY[level] })),
          defaultReasoningEffort: chosen,
          isDefault: false,
          routeProviderId: rowId,
        },
      });
    }
  }
  const defaultId = typeof catalog?.default === "string" ? catalog.default : "";
  let defaultAt = entries.findIndex((entry) => entry.canonical === defaultId);
  if (defaultAt < 0 && entries.length > 0) defaultAt = 0;
  if (defaultAt >= 0) {
    entries[defaultAt].model.isDefault = true;
    if (defaultAt > 0) entries.unshift(...entries.splice(defaultAt, 1));
  }
  const aliases = entries.filter((entry) => !DATED_MODEL_ID.test(entry.canonical)).map((entry) => entry.model);
  const dated = entries.filter((entry) => DATED_MODEL_ID.test(entry.canonical)).map((entry) => entry.model);
  const models = aliases.slice(0, MODEL_LIST_CAP);
  const selectedOnlyModels = dated.slice(0, MODEL_LIST_CAP);
  // The default is first overall, so a cap keeps it in its own list; overflow
  // from a full list joins the tail of the other one while it has room.
  for (const model of aliases.slice(MODEL_LIST_CAP)) {
    if (selectedOnlyModels.length < MODEL_LIST_CAP) selectedOnlyModels.push(model);
  }
  for (const model of dated.slice(MODEL_LIST_CAP)) {
    if (models.length < MODEL_LIST_CAP) models.push(model);
  }
  return { models, selectedOnlyModels };
}

// probeModelCatalog() asks the daemon for the menu and remembers the answer (or
// the legacy fallback) for bb's own 60 s catalog freshness. ANY failure is
// legacy: an old daemon's unknown-op, an old relay's not-found, a transport
// error — in every one of them the old single-model answer and no choice fields
// is the contract that works.
async function probeModelCatalog() {
  const held = state.modelCatalog;
  if (held.mode !== null && Date.now() - held.at < MODEL_CATALOG_FRESH_MS) return held;
  let next: any;
  try {
    const catalog = await state.client.request("model-catalog", {});
    next = { at: Date.now(), mode: "catalog", answer: composeModelList(catalog) };
  } catch {
    next = { at: Date.now(), mode: "legacy", answer: legacyModelList() };
  }
  state.modelCatalog = next;
  return next;
}

async function ensureChoiceMode() {
  return (await probeModelCatalog()).mode;
}

// hasChoiceOption() says whether bb handed over a choice worth probing the
// daemon for: a canonical model or a level this bridge would send. With neither,
// the frame carries no choice field in either mode, so an old plugin's start and
// turn cost no extra round trip (and a silent daemon's first request stays the
// handshake or the create it always was).
function hasChoiceOption(options: any = undefined) {
  const model = options?.model;
  if (typeof model === "string" && MODEL_ID.test(model)) return true;
  const level = options?.reasoningLevel;
  return typeof level === "string" && CHOICE_LEVELS[level] !== undefined;
}

/** bb's level for one of pi's: bb declares no "minimal", and "low" is its nearest. */
function bbLevelOf(level: any = undefined): string | undefined {
  if (level === "minimal") return "low";
  return Object.keys(CHOICE_LEVELS).find((id) => CHOICE_LEVELS[id] === level);
}

// choiceFields() is what bb's start and turn options become on a pc-agent/1
// frame. Nothing is sent in legacy mode. A model must be a canonical pair the
// schema's pattern accepts (bb's legacy "durable" is not, so it is left out and
// the daemon keeps the conversation's stored model); a level bb declared maps
// to pi's name.
function choiceFields(options: any = undefined) {
  const out: Record<string, any> = {};
  if (state.modelCatalog?.mode !== "catalog") return out;
  const model = options?.model;
  if (typeof model === "string" && MODEL_ID.test(model)) out.model = model;
  const level = options?.reasoningLevel;
  if (typeof level === "string" && CHOICE_LEVELS[level] !== undefined) out.thinking_level = CHOICE_LEVELS[level];
  return out;
}

// A dropped socket resumes every live watch; nothing else in the bridge
// reacts to the daemon going away.
state.client.onClose = () => {
  for (const threadId of [...state.watches.keys()]) resumeWatch(threadId);
};

// Every handshake, not just the first: a pc-agentd restart is a new connection
// and an empty skill list, and the skills/configure bb sent at provider start is
// not re-sent by bb. Failing here is a log line, never a failed connection — the
// next handshake tries again.
state.client.onReady = () => {
  if (state.skills !== null) void pushSkills(state.skills);
  // A connection that came back for ANY request is the moment every stopped
  // watch is owed its stream: from the seq it last saw, so the daemon's replay is
  // exactly what bb is missing and nothing is drawn twice. Waiting for the slow
  // timer would hold a resumed run back by up to one interval for no reason.
  for (const watch of [...state.watches.values()]) {
    if (watch.stopped || watch.live || watch.opening !== null) continue;
    void openStream(watch).catch(() => undefined);
  }
};

function threadRecord(threadId: any = undefined) {
  return state.threads.get(threadId) ?? null;
}

function sendDeltas(threadId: any = undefined, deltas: any = undefined) {
  if (deltas.length === 0) return;
  for (const delta of deltas) {
    // Every turn.open this bridge sends is remembered: an input.accepted is only
    // appendable against a turn bb has already stored a start for, and bb refuses
    // the whole post with 409 when it has not ("Cannot append turn/input/accepted
    // for turn ... before turn/started is stored" — seen on this laptop 2026-12-22
    // after a daemon restart, where the acceptance rode a turn whose replay the
    // watch never delivered).
    if (delta.kind === "turn.open" && delta.providerTurnId !== undefined && delta.providerTurnId !== null) {
      let opened = state.openedTurns.get(threadId);
      if (opened === undefined) { opened = new Set(); state.openedTurns.set(threadId, opened); }
      opened.add(String(delta.providerTurnId));
    }
  }
  notify(DELTA, { threadId, deltas });
}

/** The deltas that accept a prompt against `providerTurnId`, opening the turn first when
 * bb has not been told it started. The acceptance is the fact bb binds to the turn; a
 * start it never received must ride with it, in one post and in that order. */
function acceptedAgainst(threadId: any = undefined, providerTurnId: any = undefined, clientRequestId: any = undefined) {
  const opened = state.openedTurns.get(threadId);
  const known = providerTurnId !== undefined && providerTurnId !== null && opened !== undefined && opened.has(String(providerTurnId));
  const acceptance = { kind: "input.accepted", clientRequestId, ...(providerTurnId === undefined || providerTurnId === null ? {} : { providerTurnId }) };
  return known || providerTurnId === undefined || providerTurnId === null
    ? [acceptance]
    : [{ kind: "turn.open", providerTurnId }, acceptance];
}

function sendThreadIdentity(threadId: any = undefined, providerThreadId: any = undefined) {
  state.open.add(threadId);
  notify("thread/identity", { threadId, providerThreadId, sessionRestorable: true });
}

/** An agent that is a fork of its parent runs in a conversation pc-agentd makes when it takes the chat's first message,
 * not in the empty one the chat was opened with. */
function followConversation(threadId: any = undefined, record: any = undefined, conversation: any = undefined) {
  if (typeof conversation !== "string" || conversation === "" || conversation === record.conversation) return;
  stopWatch(threadId);
  record.conversation = conversation;
  record.providerThreadId = conversation;
  sendThreadIdentity(threadId, conversation);
}

// an earlier fix: a thread with no project gets bb's personal workspace —
// environment-personal-workspace provisions it under its own host-data dir on
// the slice root, which W2 binds to the projects tree's hidden .threads area.
// The plugin has NO root setting (B0), so the bind plus this ONE fixed prefix
// entry is the whole translation: the path bb announces as the thread's
// workspace becomes the path the agent's tools see inside the dev zone.
// Every other path (a project thread's real root) passes through untouched;
// pc-agentd then decides whether it is under the workspace roots.
const PERSONAL_WORKSPACE_PREFIX = "/var/lib/pc-bb/plugins/environment-personal-workspace/host-data/workspaces";
// The tenant's home, resolved at RUNTIME (owner ruling 2026-12-10: "my home
// folder is not my alias, which it should be"). The tenant's Unix account, its
// private group and its home are named after the enrolled alias — user <alias>,
// group <alias>, home /home/<alias> — so no path in this provider is a
// constant: PC_TENANT_HOME is the unit's own statement of the account's home
// (pc-bb.service, rendered by the converge from the account it resolved),
// PC_TENANT_USER names the account for the passwd read, and HOME is what bb
// itself answers "where is the tenant's home" with (the same path). The
// placeholder `pc` is only what a slice installed before this convention has.
const TENANT_HOME =
  (process.env.PC_TENANT_HOME ?? "").trim() ||
  (process.env.HOME ?? "").trim() ||
  "/home/" + ((process.env.PC_TENANT_USER ?? "").trim() || "pc");
// Where new work goes. The unit names it (PC_BB_PROJECTS): the folder has moved once already.
const PROJECTS_ROOT = process.env.PC_BB_PROJECTS || TENANT_HOME + "/personal/pc";
const PERSONAL_WORKSPACE_ZONE = PROJECTS_ROOT + "/.threads";

function threadWorkspace(cwd: any = undefined) {
  if (typeof cwd !== "string") return cwd;
  if (cwd === PERSONAL_WORKSPACE_PREFIX) return PERSONAL_WORKSPACE_ZONE;
  if (cwd.startsWith(PERSONAL_WORKSPACE_PREFIX + "/")) {
    return PERSONAL_WORKSPACE_ZONE + cwd.slice(PERSONAL_WORKSPACE_PREFIX.length);
  }
  return cwd;
}

// checkedInstructions() is bb's AGENT INSTRUCTIONS for a thread, normalised for
// the create frame: absent, null and the empty string all mean NONE and the field
// is left out, which is the prompt pc-agentd produced before the field existed (a
// plugin that never sends it, or an older bb that composes nothing, changes
// nothing). A non-string, or one over the cap, is refused here, with the field's
// name and the cap and never the text.
function checkedInstructions(value: any = undefined) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new AgentFrameError("instructions", "a string is required");
  if (value === "") return null;
  if (value.length > MAX_AGENT_INSTRUCTIONS_CHARS) {
    throw new AgentFrameError("instructions", String(value.length) + " characters, the schema's cap is " + String(MAX_AGENT_INSTRUCTIONS_CHARS));
  }
  return value;
}

// startFrame() builds pc-agentd's create from bb's thread/start: the thread, the
// workspace (translated across the one personal-workspace prefix, like every
// other path bb sends), fresh (bb's thread/start IS a new provider session) and,
// when bb hands them over, the thread's AGENT INSTRUCTIONS from params.options.
// Without them bb's own guidance and the folder's .bb/AGENTS.md never reach the
// agent: pc-agentd renders them as its addendum prompt section, and a frame that
// leaves them out is a slice working from source alone.
function startFrame(params: any = undefined) {
  const frame: any = {
    thread: params?.threadId,
    workspace: threadWorkspace(params?.cwd),
    fresh: true,
  };
  const choice = choiceFields(params?.options);
  if (choice.model !== undefined) frame.model = choice.model;
  if (choice.thinking_level !== undefined) frame.thinking_level = choice.thinking_level;
  checkFields("create", frame);
  const instructions = checkedInstructions(params?.options?.instructions);
  if (instructions !== null) frame.instructions = instructions;
  return frame;
}

// ensureConversation creates the durable conversation for a bb thread, with
// the thread's workspace — the cwd bb's thread/start and thread/resume carry
// (the same path bb's "Using workspace" line prints), translated across the
// one personal-workspace prefix. A caller that cannot name the workspace
// (turn/start has no cwd) reaches the daemon only for a thread that already
// has a record; an unknown thread is refused by checkFields, never defaulted.
async function ensureConversation(threadId: any = undefined, workspace: any = undefined) {
  const existing = threadRecord(threadId);
  if (existing) return existing;
  const result = await state.client.request("create", { thread: threadId, workspace: threadWorkspace(workspace) });
  const record = { conversation: result.conversation, providerThreadId: result.conversation, workspace: threadWorkspace(workspace), unstarted: result.lastSeq === 0 };
  state.threads.set(threadId, record);
  return record;
}

// openAssistantItem() opens the bb item one committed assistant message is
// shown in. Every message of a turn gets its OWN providerItemId (#1594).
//
// bb 0.49.0 keys an agent message's buffered text on the quadruple kind, turn,
// parent and item id (packages/thread-view/src/buffered-text-identity.ts
// createBufferedTextInstanceKey) and drops a completed item whose key it has
// already finalized in this projection (buffered-text-projection.ts
// resolveBufferedTextMessageKey reads refs.finalizedKeys; assistant-stream-
// projection.ts sets it on every final flush). One id per TURN therefore meant:
// the model's first assistant message of a turn opened the key, its
// item/completed finalized it, and the message that carries the answer — the
// same key again — was stored by bb and never projected. That is the whole of
// the "silent answer" on the first live slice 2026-12-14: the harness had 1141 and 3147
// characters of text, bb.db had them in item/completed, and the thread showed
// no answer. The counter lives on the turn record (submitTurn resets it, and a
// watch starts at the submit's own seq), so a reconnect cannot mint a second id
// for a message already sent.
function openAssistantItem(threadId: any = undefined, turn: any = undefined, event: any = undefined) {
  if (turn.itemOpen) return;
  turn.messageCount = (turn.messageCount ?? 0) + 1;
  turn.itemOpen = true;
  turn.itemKey = { providerItemId: (event.turn || "turn") + ":message:" + turn.messageCount };
  turn.text = "";
  sendDeltas(threadId, [{
    kind: "item.open",
    key: turn.itemKey,
    item: { type: "agentMessage", text: "" },
    providerTurnId: event.turn,
  }]);
}

// closeOpenThought closes the thinking block the model BEGAN and did not finish
// (the empty-text reasoning event, see the "reasoning" case below). A turn can end
// between a block's beginning and the committed entry that carries its text — an
// abort, a failed run, a restart — and bb would otherwise hold the block open until
// its own turn-end sweep. Closed with no text, bb renders nothing for it, which is
// the truth: there was no thinking to show.
function closeOpenThought(threadId: any = undefined) {
  const turn = state.turns.get(threadId);
  if (!turn || turn.openThought === undefined) return;
  const key = turn.openThought;
  turn.openThought = undefined;
  sendDeltas(threadId, [{ kind: "item.textClose", key, channel: "reasoningText" }]);
}

function closeOpenItem(threadId: any = undefined, status: any = undefined) {
  closeOpenThought(threadId);
  const turn = state.turns.get(threadId);
  if (!turn) return;
  if (turn.itemOpen) {
    turn.itemOpen = false;
    sendDeltas(threadId, [{
      kind: "item.close",
      key: turn.itemKey,
      status,
      item: { type: "agentMessage", text: turn.text ?? "" },
      providerTurnId: turn.turn,
    }]);
  }
  // A TOOL row the turn opened and never closed is the same debt: a call cut by a
  // restart, or a turn that ended on a call's own boundary, leaves bb holding an
  // open item — and bb draws a thread with an open item as busy ("Working…") no
  // matter what the turn itself says. The daemon's own tool.interrupted closes the
  // call it can (see the tool.interrupted case); this is the door for the ones it
  // never got to say, and for a watch that stopped before the frame.
  for (const [call, kept] of [...(turn.openTools ?? new Map())]) {
    turn.openTools.delete(call);
    // A rewind's row is this plugin's own extension item, so the close that finishes a
    // turn which never got its answer has to keep that shape: bb draws a row by the
    // item it was opened with, and an extension item closed as a tool is a row with no
    // renderer. The card says the same thing the tool row would have: the result never
    // reached bb.
    if (kept.rewind === true) {
      sendDeltas(threadId, [{
        kind: "item.close",
        key: { providerItemId: call },
        status: status === "completed" ? "interrupted" : status,
        item: {
          type: "extension",
          kind: REWIND_KIND,
          payload: { ...(kept.payload ?? {}), answer: status === "completed" ? "interrupted; its result never reached bb" : "interrupted" },
        },
        presentation: REWIND_PRESENTATION,
        providerTurnId: turn.turn,
      }]);
      continue;
    }
    sendDeltas(threadId, [{
      kind: "item.close",
      key: { providerItemId: call },
      status: status === "completed" ? "interrupted" : status,
      item: { type: "tool", tool: kept.tool, title: kept.title, error: status === "completed" ? "interrupted; its result never reached bb" : "interrupted" },
      providerTurnId: turn.turn,
    }]);
  }
}

// The turn close is TWO facts and they travel together (#1505). bb settles a
// thread on the boundary and shows "Working..." until it has one, so a close
// that reached the poster as a main-run state alone, or as nothing at all,
// leaves the thread looking busy with the answer already on screen. The guard
// below makes the close the daemon commits reach bb even when the live frame
// carrying it was missed: a state idle is emitted only for a settled
// submission, so it is the daemon saying the turn is over, and one second
// later the bridge says so too if the turn.completed frame never arrived.
function sendTurnClose(threadId: any = undefined, providerTurnId: any = undefined, status: any = undefined, error: any = undefined, checkpoint: any = undefined) {
  const turn = state.turns.get(threadId);
  if (!turn || turn.boundarySent) return false;
  turn.boundarySent = true;
  clearCloseGuard(threadId);
  clearStartGuard(turn);
  sendDeltas(threadId, [
    {
      kind: "turn.boundary",
      status,
      ...(error === undefined ? {} : { error: { message: error } }),
      claimIfIdle: true,
      ...(providerTurnId === null || providerTurnId === undefined ? {} : { providerTurnId }),
      // The turn's answer entry (pc-agentd's turn.completed checkpoint): where
      // bb's Edit message forks when a LATER message is edited. A close the
      // guard sent for a missed frame has none, and that turn is then not a
      // point bb can rewind to — bb says so instead of guessing.
      ...(typeof checkpoint === "string" && checkpoint !== "" ? { providerCheckpointId: checkpoint } : {}),
    },
    { kind: "turn.mainRun", state: "idle" },
  ]);
  return true;
}
const CLOSE_GUARD_MS = 1000;
function clearCloseGuard(threadId: any = undefined) {
  const timer = state.closeGuards.get(threadId);
  if (timer === undefined) return;
  clearTimeout(timer);
  state.closeGuards.delete(threadId);
}
function armCloseGuard(threadId: any = undefined, providerTurnId: any = undefined) {
  clearCloseGuard(threadId);
  const timer = setTimeout(() => {
    state.closeGuards.delete(threadId);
    const turn = state.turns.get(threadId);
    if (!turn || turn.boundarySent || turn.turn !== providerTurnId) return;
    closeOpenItem(threadId, "completed");
    sendTurnClose(threadId, providerTurnId, "completed");
  }, CLOSE_GUARD_MS);
  if (typeof timer.unref === "function") timer.unref();
  state.closeGuards.set(threadId, timer);
}
// THE TURN THAT NEVER BEGINS (#4434's other half, 2026-12-22). A submit can be
// ACCEPTED and then never become a turn: the harness takes the input, commits
// nothing, and no turn.started is ever derived. The bridge used to say nothing
// about that at all, so the person's clock was bb's — a watchdog sentence at
// 120 s ("accepted a turn but did not start it") and "did not start the turn
// within 5 minutes, so bb stopped it" at five — with the page shimmering under
// the first sentence the whole time. The test slice's chat of 2026-12-22 00:23
// was exactly that, and the reason was the daemon's (pc-tenant #4427: a shared
// space's submit opened no turn, so events.ts derived none); this bound is what
// makes the NEXT such wedge say so in seconds instead of two minutes.
//
// It is a bound on the WAIT FOR A START, never on the turn: a turn that opens
// clears it at once (turn.started, below), and a real answer — a model call, a
// tool, a long thought — lives inside a turn that has started and so is never
// measured by it. The environment overrides exist for the tests, which cannot
// wait a minute for anything.
//
// MEASURED, NOT GUESSED (2026-12-22). A healthy start on the three live slices,
// read from their own timelines (the person's message row to the turn's own
// start, paired by turn id): n = 14, median 60 ms, p90 1.5 s, max 2.6 s
// (test 9, pier 4, tutto 1). That is a small sample and it holds no cold start
// (the first turn after a daemon restart), so the failure bound is deliberately
// far above it: 60 s, ten times the slowest start seen, because a bound that
// fails a slow-but-fine start is worse than one that waits. The person is not
// left in silence until then: the still-starting line lands at 15 s.
const DEFAULT_TURN_START_NOTICE_MS = 15000;
const DEFAULT_TURN_START_TIMEOUT_MS = 60000;
function positiveMs(asked: any, fallback: any) {
  const value = Number(asked);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}
function turnStartNoticeMs() {
  return positiveMs(process.env.PC_TURN_START_NOTICE_MS, DEFAULT_TURN_START_NOTICE_MS);
}
function turnStartTimeoutMs() {
  return positiveMs(process.env.PC_TURN_START_TIMEOUT_MS, DEFAULT_TURN_START_TIMEOUT_MS);
}

// A duration a person reads: whole seconds when they are whole, milliseconds only
// for the suite's own short bounds.
function durationWords(ms: any = undefined) {
  const value = positiveMs(ms, DEFAULT_TURN_START_TIMEOUT_MS);
  if (value % 1000 !== 0) return String(value) + " milliseconds";
  const seconds = value / 1000;
  return String(seconds) + (seconds === 1 ? " second" : " seconds");
}

// turnStartNoticeWords is the line a turn that has not begun yet shows, while it
// still may: what is true (the message was taken, nothing has started), how long
// is left, and nothing to do yet. It fails nothing.
function turnStartNoticeWords(noticeMs: any = undefined, timeoutMs: any = undefined) {
  // NO COUNTDOWN, AND THE BOUNDS ARE STILL PASSED (2026-12-23, main's ruling after Pier's
  // 390 px picture): this line STAYS in the transcript above the verdict, so "if nothing
  // starts in 45 seconds" went on promising a future that the line beneath it had already
  // spent -- two rows contradicting each other. What is true in both states is the state
  // (the message was taken, nothing has started) and the two endings, one of which is the
  // verdict. Neither argument is read any more: the callers still pass their clocks, and
  // turnStartWords is the sentence that names the bound, because it can only be drawn once
  // the bound has run out.
  void noticeMs; void timeoutMs;
  return "Your piercloud's agent has your message and has not started answering yet. "
    + "It ends either in an answer, here, or in a line that says the send was given up on.";
}

// turnStartWords is the sentence a turn that never began shows: what happened
// (the message was taken, nothing started), how long was waited, and the one move
// that helps. The number is read from the same bound the guard used, so the
// sentence can never outlive the timeout it names.
//
// NOTHING IS SAID ABOUT RESTARTING, because nothing in this state is about the
// piercloud (pier's slice, 2026-12-22): the sentence used to end "... if this
// keeps happening, restart your piercloud", and the state it fired in was a
// message the daemon had taken and queued behind a step of the run still in
// flight -- a healthy piercloud that a restart cannot help, told to the person who
// then restarted it. A restart is named only where it is the remedy: the agent
// being away has its own line (awayWords), which says the answer is paused and
// what will bring it back.
function turnStartWords(timeoutMs: any = undefined) {
  return "Your piercloud's agent took your message but did not start answering within "
    + durationWords(positiveMs(timeoutMs, turnStartTimeoutMs())) + ". "
    + "Send your message again.";
}

// turnStartStepWords is the line for the OTHER silence, and it is not a failure:
// the harness took the message while a step of the run it was already in was
// still going (a bash tool polling for up to a minute on pier's slice), so the
// daemon placed the input at that run's next boundary and nothing has been
// committed for it yet. A live run is the opposite of a wedge -- the guard exists
// to catch a submit nothing will ever start -- so this line says what is true
// (the previous step is still going), that nothing was lost, and what happens
// next, and it closes nothing.
function turnStartStepWords() {
  return "Your piercloud's agent is still finishing the previous step, so it has not started on your message yet. "
    + "It starts on your message as soon as that step ends.";
}

// keptWorkingWords is the line a reconnecting bridge says when it has taken a run
// back from the daemon (debugging note 2026-12-23, "bb tells a person to retry a run
// that never stopped"). bb writes its own row when its host daemon dies --
// "Thread interrupted because the host daemon disconnected / Please retry the thread
// to continue" -- and that row is bb's to withhold, not a provider's. What this
// bridge knows, and bb does not, is that the run never stopped: the daemon was in
// the middle of a step the whole time, and the chat has just been attached to it
// again. So the true sentence is said once, next to bb's, and it asks for nothing:
// there is no retry to press, and pressing one is what bb refuses as competing_turn.
function keptWorkingWords() {
  return "Your agent kept working. This chat has reconnected to it; nothing was lost.";
}

// ONE LIFE, ONE LINE, WHATEVER bb STARTED (measured 2026-12-23 in a sandbox): bb can
// hold TWO bridges of this plugin in one life of bb — the wake-up's retry starts one and
// the page opening the thread starts another — and each takes the run back, so each would
// say this sentence and the page would read it twice, over a turn drawn twice. The mark
// below is keyed on the RUN and on the bb LIFE (the host daemon is this process's parent,
// so a restarted bb is a different one) and lives in the plugin's data dir because the two
// bridges are two processes. A new life is a new reconnection and says it again.
function keptWorkingMarks() {
  if (state.dataDir === null) return null;
  try {
    const held = JSON.parse(readFileSync(join(state.dataDir, "kept-working.json"), "utf8"));
    return Array.isArray(held?.marks) ? held.marks.filter((row: any) => typeof row?.threadId === "string" && typeof row?.turn === "string") : [];
  } catch {
    return [];
  }
}

/** True when this life already said the line for this run. The mark is written BEFORE
 * the delta, so a crash between the two cannot say it twice. */
function keptWorkingSaid(threadId: any = undefined, turn: any = undefined) {
  if (state.dataDir === null) return false;
  const life = String(process.ppid);
  const marks = keptWorkingMarks();
  if (marks === null) return false;
  if (marks.some((row: any) => row.threadId === threadId && row.turn === String(turn ?? "") && row.life === life)) return true;
  const next = [...marks, { threadId, turn: String(turn ?? ""), life, at: Date.now() }].slice(-KEPT_WORKING_MARKS);
  try {
    const target = join(state.dataDir, "kept-working.json");
    const temp = target + "." + randomBytes(6).toString("hex");
    writeFileSync(temp, JSON.stringify({ marks: next }), { mode: 0o600 });
    renameSync(temp, target);
  } catch {
    return false;
  }
  return false;
}

// How many reconnections are remembered. A page reads one; the bound is so a slice that
// runs for a month cannot grow this file without end.
const KEPT_WORKING_MARKS = 16;

// clearStartGuard() drops the record's two timers. Called by every path that
// settles the record they were armed on, so neither can outlive its turn.
function clearStartGuard(turn: any = undefined) {
  if (!turn) return;
  if (turn.noticeTimer !== undefined) {
    clearTimeout(turn.noticeTimer);
    turn.noticeTimer = undefined;
  }
  if (turn.startTimer === undefined) return;
  clearTimeout(turn.startTimer);
  turn.startTimer = undefined;
}

// armStartGuard() gives one accepted submit its seconds, in two clocks: the
// still-starting line at 15 s, so nothing looks dead while a slow start may still
// land, and the failure at 60 s. When the FAILURE timer is the last word on a
// record that never opened, the bridge says why and CLOSES the turn itself:
//
//   input.accepted   without a providerTurnId, so it lands in bb's pending list
//                    (the daemon's turn.started carries this same acceptance when
//                    the turn really opens, and then nothing here runs)
//   turn.open        bb has no turn for this thread, so one is opened for the
//                    pending input — the shape the ACP bridge uses for a turn it
//                    drives itself
//   item.open/close  the sentence, in the thread, where the answer would be
//   turn.boundary    failed, with the same sentence: the turn ends and the
//                    thread goes idle instead of shimmering under its error
//
// Then a best-effort abort: the harness may really be holding the run (that is
// the wedge this exists for), and the invisible turn should end rather than
// spend the slice's model budget. A refusal is not news — the turn is already
// closed, and the person has their sentence.
function armStartGuard(threadId: any = undefined, turn: any = undefined) {
  clearStartGuard(turn);
  const timeoutMs = turnStartTimeoutMs();
  const noticeMs = Math.min(turnStartNoticeMs(), timeoutMs);
  // The record still waits for a start: the same turn, no close, no provider
  // turn. Both clocks read it, so neither can speak about a turn that began.
  const stillWaiting = () => state.turns.get(threadId) === turn && !turn.boundarySent && turn.turn === null;
  const noticeTimer = setTimeout(() => {
    turn.noticeTimer = undefined;
    if (!stillWaiting()) return;
    // A line, not a verdict: the turn may still start, and nothing is closed.
    // WHICH line is the difference the live run makes: "if nothing starts in 45
    // seconds, the send is given up on" is a promise this bridge cannot keep while
    // a step of another run is in flight (the daemon will place the message at
    // that run's boundary, however long the step takes), so the one thing that is
    // true is said instead, and the run's own end is what ends it.
    const step = runInFlight(threadId);
    if (step) turn.stepSaid = true;
    sendDeltas(threadId, [{
      kind: "provider.warning",
      summary: step ? turnStartStepWords() : turnStartNoticeWords(noticeMs, timeoutMs),
      category: "general",
    }]);
  }, noticeMs);
  if (typeof noticeTimer.unref === "function") noticeTimer.unref();
  turn.noticeTimer = noticeTimer;
  const expire = async () => {
    turn.startTimer = undefined;
    // The same record, still unopened: a turn.started, a close, or a newer submit
    // on this thread has already settled what this timer was armed for.
    if (!stillWaiting()) return;
    // A STEP OF ANOTHER RUN STILL IN FLIGHT IS NOT A WEDGE, and this is the state
    // pier's slice died in (2026-12-22): after a bb restart the harness carries
    // the previous run on, the person's message is queued at that run's boundary,
    // and a bash tool polling for a minute commits nothing in between. The bound
    // exists to catch a submit nothing will ever start; a run the daemon is
    // running is the opposite of that, so the wait goes on, said once in plain
    // words, and only the run's own end makes the next expiry a verdict.
    //
    // ASK, DON'T GUESS (lane durable-shared): a record this process never adopted
    // is not the daemon's word, so before speaking the verdict the daemon is asked
    // once — `list` names every live run in its store, including one this process
    // has no turn for. A verdict is only ever said about a conversation the daemon
    // says is idle, or one waiting longer than the hard bound.
    const since = typeof turn.submittedAt === "number" ? turn.submittedAt : Date.now();
    const bounded = Date.now() - since < RUN_IN_FLIGHT_MAX_MS;
    let step = runInFlight(threadId);
    if (!step && bounded) step = (await runningRuns()).some((run) => run.threadId === threadId);
    // The record may have opened or been replaced while that answer was on its way.
    if (!stillWaiting()) return;
    if (step && bounded) {
      if (turn.stepSaid !== true) {
        turn.stepSaid = true;
        sendDeltas(threadId, [{ kind: "provider.warning", summary: turnStartStepWords(), category: "general" }]);
      }
      turn.startTimer = setTimeout(() => void expire(), timeoutMs);
      if (typeof turn.startTimer.unref === "function") turn.startTimer.unref();
      return;
    }
    const words = turnStartWords(timeoutMs);
    turn.boundarySent = true;
    clearCloseGuard(threadId);
    state.turns.delete(threadId);
    const key = { providerItemId: (turn.requestId || "turn") + ":no-start" };
    sendDeltas(threadId, [
      ...(turn.requestId === null || turn.requestId === undefined
        ? []
        : [{ kind: "input.accepted", clientRequestId: turn.requestId }]),
      { kind: "turn.open" },
      { kind: "item.open", key, item: { type: "agentMessage", text: "" } },
      { kind: "item.close", key, status: "completed", item: { type: "agentMessage", text: words } },
      { kind: "turn.boundary", status: "failed", error: { message: words }, claimIfIdle: true },
    ]);
    const record = state.threads.get(threadId);
    if (record === undefined || record === null) return;
    void state.client.request("abort", { conversation: record.conversation }).catch((error: any) => {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("no-start abort: " + String(error?.message ?? error) + "\n");
    });
  };
  const timer = setTimeout(() => void expire(), timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  turn.startTimer = timer;
}

// ONE ANSWER ACROSS TWO ACCOUNTS (pc-tenant #4485). When an account runs out, the
// harness ends the turn as failed, says account.switched, and runs the next
// account's answer as a turn of its own (its requestId starts "fallback-continue:").
// The numbers already sent cannot change, so that is the only order it has. bb would
// draw a failure and then an answer nobody asked for; the person sent ONE message.
// So a model failure is HELD for a moment: a switch inside that moment prints its one
// line and the next account's turn is shown as the same bb turn. When no switch comes,
// the failure is said as it always was, that moment later.
const DEFAULT_ACCOUNT_HOLD_MS = 1500;
const ACCOUNT_LINE_TIMEOUT_MS = 2000;
const CONTINUES = /^fallback-continue:/;
const NOTICE_PLACE_TIMEOUT_MS = 5000;

/** The chat line for an account event. The server artifact words it (it knows the
 * accounts' names and the person's time zone); a line it cannot give in time is
 * said without the names, never with an account id. */
async function accountLine(event: any = undefined) {
  // An agent's own model list: the daemon's sentence names models, not accounts, and is said as it is.
  if (event.type === "model.fallback") return event.text;
  try {
    const answer = await pluginRpc(PLUGIN_ID, "accounts.line", event, ACCOUNT_LINE_TIMEOUT_MS);
    if (typeof answer?.text === "string" && answer.text !== "") return answer.text;
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("account line: " + String(error?.message ?? error) + "\n");
  }
  return event.type === "account.switched"
    ? "Switched to another of your accounts: the one in use ran out."
    : event.type === "accounts.exhausted"
      ? "Every account for this model failed this turn. To go on now, pick another model."
      : "All your accounts for this model are at their limit. To go on now, pick another model.";
}

function clearAccountHold(turn: any = undefined) {
  if (turn?.held === undefined) return null;
  const failed = turn.held.event;
  clearTimeout(turn.held.timer);
  turn.held = undefined;
  return failed;
}

/** The held failure is the turn's end after all: said in words, once. */
function failHeldTurn(threadId: any = undefined, turn: any = undefined, words: any = undefined) {
  const failed = clearAccountHold(turn);
  if (failed === null || turn.boundarySent) return;
  turn.boundarySent = true;
  clearCloseGuard(threadId);
  void explainFailedTurn(threadId, failed, words);
}

/** `own`: held because an agent goes on with its own list of models, which a stop ends. */
function holdFailedTurn(threadId: any = undefined, turn: any = undefined, event: any = undefined, ms: any = undefined, own = false) {
  clearAccountHold(turn);
  clearCloseGuard(threadId);
  const timer = setTimeout(() => {
    // A thread that was forked or discarded meanwhile has no such turn to fail.
    if (state.turns.get(threadId) === turn) failHeldTurn(threadId, turn);
  }, ms);
  if (typeof timer.unref === "function") timer.unref();
  turn.held = { event, timer, own };
}

/** Say one account event in the chat. What the harness sends meanwhile waits behind
 * it, so the next account's first words never stand above the line that explains
 * them. */
function sayAccountLine(threadId: any = undefined, turn: any = undefined, event: any = undefined, say: any = undefined) {
  turn.waiting = [];
  void accountLine(event).then((text) => {
    const waiting = turn.waiting;
    turn.waiting = undefined;
    if (state.turns.get(threadId) !== turn) return;
    say(text);
    for (const next of waiting) onEvent(threadId, { event: next });
  });
}

function sayWarning(threadId: any = undefined, summary: any = undefined) {
  sendDeltas(threadId, [{ kind: "provider.warning", summary, category: "general" }]);
}

/** A quiet line the agent stored for the person: in this chat, and with its own words in the main chat over it. The server
 * artifact says where, and that it was not drawn before: a watch that opens again replays a run, and a warning has no key
 * bb could tell a second one by. */
async function sayNotice(threadId: any = undefined, event: any = undefined) {
  let place: any = { show: true };
  try {
    place = await pluginRpc(PLUGIN_ID, "notice.place", { threadId, line: event.line }, NOTICE_PLACE_TIMEOUT_MS);
  } catch (error: any) {
    // Its own chat still hears it: a line twice is better than one lost.
    debugLine("notice " + threadId + ": " + String(error?.message ?? error));
  }
  if (place?.show !== true) return;
  sayWarning(threadId, event.text);
  // The agent knows this chat by its id alone; the name it runs under is bb's.
  if (typeof place.main !== "string" || typeof event.above !== "string") return;
  const above = event.above.replaceAll(threadId, () => place.name ?? threadId);
  if (state.open.has(place.main)) return sayWarning(place.main, above);
  leaveNotice(place.main, above);
}

/** Where a line waits for a main chat this process has no session for: a file each, in the data dir every bridge of this
 * plugin shares. bb runs a bridge for each folder, so an agent in a worktree and its main chat are two processes; and a
 * chat that rests since bb started has a session in none. */
function noticesRoot() {
  return state.dataDir === null ? null : join(state.dataDir, "notices");
}
const NOTICES_WAITING = 100;

function leaveNotice(threadId: any = undefined, text: any = undefined) {
  const root = noticesRoot();
  if (root === null) return;
  try {
    const name = String(Date.now()) + "-" + randomBytes(6).toString("hex") + ".json";
    writeFileSync(join(root, name + ".part"), JSON.stringify({ threadId, text }), { mode: 0o600 });
    renameSync(join(root, name + ".part"), join(root, name));
    for (const old of waitingNotices(root).slice(0, -NOTICES_WAITING)) rmSync(join(root, old), { force: true });
  } catch (error: any) {
    debugLine("notice " + threadId + ": " + String(error?.message ?? error));
  }
}

function waitingNotices(root: string): string[] {
  return readdirSync(root).filter((name) => name.endsWith(".json")).sort();
}

/** Say the waiting lines of the chats open here. Whoever removes the file says it, so two bridges never both do. */
function sayWaitingNotices() {
  const root = noticesRoot();
  if (root === null) return;
  let names: string[] = [];
  try { names = waitingNotices(root); } catch {}
  for (const name of names) {
    try {
      const { threadId, text } = JSON.parse(readFileSync(join(root, name), "utf8"));
      if (!state.open.has(threadId)) continue;
      unlinkSync(join(root, name));
      sayWarning(threadId, text);
    } catch {
      // Another bridge took it.
    }
  }
}

/** True when the event was part of a switch and is dealt with. */
function onAccountEvent(threadId: any = undefined, turn: any = undefined, event: any = undefined) {
  // An agent with a list of models of its own (its file's scoped_models) goes on the same way: a switch, a wait before
  // the next try, or none left.
  const own = event.type === "model.fallback" ? event.state : undefined;
  if (own === "waits") {
    if (turn.held !== undefined) holdFailedTurn(threadId, turn, turn.held.event, Math.max(0, event.until - Date.now()) + turnStartTimeoutMs(), true);
    return true;
  }
  if (event.type === "account.switched" || own === "switched") {
    if (turn.held !== undefined) {
      // The answer is coming: keep the failure as the fallback for a next turn that
      // never starts, on the bound every other start is measured by.
      holdFailedTurn(threadId, turn, turn.held.event, turnStartTimeoutMs(), own === "switched");
      sayAccountLine(threadId, turn, event, (text: any) => sayWarning(threadId, text));
    } else if (turn.boundarySent) {
      // Later than the hold: the failure is on the page already. The line opens the
      // next account's turn instead.
      turn.lateSwitch = event;
    }
    return true;
  }
  if (event.type === "accounts.resting" || event.type === "accounts.exhausted" || own === "spent") {
    // All lines are a turn's end: every account is at its limit, or every one
    // failed this turn. The held failure is said with that line, once.
    if (turn.held !== undefined) sayAccountLine(threadId, turn, event, (text: any) => failHeldTurn(threadId, turn, text));
    return true;
  }
  if (event.type === "turn.started" && CONTINUES.test(String(event.requestId ?? ""))) {
    if (turn.held !== undefined) {
      clearAccountHold(turn);
      // bb's turn goes on under its own id; only the harness's changed.
      turn.alias = event.turn;
      return true;
    }
    if (turn.boundarySent) {
      // The failure was already told: this answer is a turn of its own in bb too.
      const late = turn.lateSwitch;
      turn.lateSwitch = undefined;
      turn.alias = undefined;
      turn.boundarySent = false;
      turn.turn = event.turn;
      sendDeltas(threadId, [{ kind: "turn.open", providerTurnId: event.turn }]);
      if (late !== undefined) sayAccountLine(threadId, turn, late, (text: any) => sayWarning(threadId, text));
      return true;
    }
    return false;
  }
  if (turn.held === undefined) return false;
  // The idle between the failure and the switch is not the end of bb's turn.
  if (event.type === "state") return true;
  // Another turn begins: the failure stands, and is said before it.
  if (event.type === "turn.started") failHeldTurn(threadId, turn);
  return false;
}

function onEvent(threadId: any = undefined, frame: any = undefined) {
  const turn = state.turns.get(threadId);
  let event = frame.event;
  if (!event) return;
  // A FRAME OF ANOTHER RUN IS NOT THIS TURN'S. A record whose turn has not opened
  // is a message the daemon took and has not started, and its watch is live: the
  // run it is queued behind keeps committing (its tool's result, its answer, its
  // own turn.completed), and every one of those names a turn this record is not.
  // Drawing them here would put the previous run's answer inside the person's
  // message, and bb would refuse the post anyway (a turn-scoped event for a turn
  // it holds no turn/started for, packages/db/src/data/events.ts). What may open
  // the record is its own turn.started; state is the run's own model of the
  // conversation and is read by both.
  if (turn && turn.turn === null && event.type !== "turn.started" && event.type !== "state"
      && typeof event.turn === "string" && event.turn !== "") return;
  if (turn) {
    if (turn.waiting !== undefined) { turn.waiting.push(event); return; }
    if (onAccountEvent(threadId, turn, event)) return;
    if (turn.alias !== undefined && event.turn === turn.alias) event = { ...event, turn: turn.turn };
  }
  switch (event.type) {
    case "state":
      // No run is in flight past this frame (the daemon's own idle).
      if (event.state !== "running") forgetRun(threadId);
      // An idle that follows a close this bridge already sent says nothing new:
      // the boundary and the idle left together (sendTurnClose).
      if (event.state !== "running" && turn && turn.boundarySent) break;
      sendDeltas(threadId, [{ kind: "turn.mainRun", state: event.state === "running" ? "running" : "idle" }]);
      // The daemon settles a turn with turn.completed THEN state idle, so an
      // idle for a turn this bridge still holds open is either that pair's
      // second half (cancelled a statement later by the boundary) or the only
      // trace of a close whose frame was lost. Both are answered by the guard.
      if (event.state !== "running" && turn && !turn.boundarySent && turn.turn !== null) {
        armCloseGuard(threadId, turn.turn);
      }
      break;
    case "turn.started":
      if (!turn) return;
      clearCloseGuard(threadId);
      // The turn began: the start bound has nothing left to measure, and the
      // record is now a live turn with a provider id of its own.
      clearStartGuard(turn);
      // A watch that replays a helper's history from seq 0 carries turns that
      // closed before this bridge saw them, one after another under the same
      // thread record: each turn.started is a fresh turn for the item keys, the
      // message counter and the boundary flag, so the last one can still close.
      if (turn.turn !== null && turn.turn !== undefined && turn.turn !== event.turn) {
        turn.boundarySent = false;
        turn.itemOpen = false;
        turn.itemKey = null;
        turn.text = "";
        turn.messageCount = 0;
        turn.thoughts = 0;
        turn.openThought = undefined;
      }
      turn.turn = event.turn;
      // THE ONE FRAME THAT OPENS A RUN, and so the one that is remembered: the start
      // bound reads the same entry, so a message queued behind a live step is never
      // failed as a wedge (see runInFlight). In memory only: a later life asks the
      // daemon (see takeBackRun).
      rememberRun(threadId, {
        conversation: threadRecord(threadId)?.conversation,
        turn: event.turn,
        fromSeq: Number.isInteger(frame.seq) ? frame.seq : 1,
      });
      // The acceptance rides the TURN, not the door (#1507). Sent bare (as
      // this bridge used to, before the submit) the delta is dropped: bb keeps
      // an accepted input without a turn on a pending list it flushes only when
      // a turn opens WITHOUT a providerTurnId, and every turn here opens with
      // one (the daemon names it). So bb never stored a turn/input/accepted for
      // a prompt this harness had already taken, and every turn that did not
      // finish read "Not delivered - the agent never received this message",
      // which is the one thing that did not happen (the first live slice, 0.3.80, 2026-12-14).
      // With the providerTurnId, bb records the acceptance against the turn the
      // daemon is running, and the row tells the truth when the turn fails.
      // Guarded by the requestId so a replay of an older turn.started can never
      // accept the prompt of the turn that is actually running.
      const acceptance = turn.requestId !== null && turn.requestId !== undefined && (event.requestId === turn.requestId || turn.adopted === true)
        ? [{ kind: "input.accepted", clientRequestId: turn.requestId, providerTurnId: event.turn }]
        : [];
      if (acceptance.length > 0) turn.requestId = null;
      sendDeltas(threadId, [{ kind: "turn.open", providerTurnId: event.turn }, ...acceptance]);
      break;
    case "assistant.delta": {
      if (!turn) return;
      openAssistantItem(threadId, turn, event);
      turn.text = (turn.text ?? "") + event.text;
      sendDeltas(threadId, [{
        kind: "item.textDelta",
        key: turn.itemKey,
        channel: "agentMessage",
        text: event.text,
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "assistant.completed": {
      if (!turn) return;
      openAssistantItem(threadId, turn, event);
      turn.text = event.text ?? turn.text ?? "";
      turn.itemOpen = false;
      sendDeltas(threadId, [{
        kind: "item.close",
        key: turn.itemKey,
        status: "completed",
        item: { type: "agentMessage", text: turn.text },
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "reasoning": {
      if (!turn) return;
      // One committed thinking part is one reasoning item: the delta and its
      // close ride the reasoningText channel under a per-part key, so several
      // thinking parts in one turn join as separate blocks (#349).
      //
      // An EMPTY text is not a part: it is the daemon saying a block has BEGUN,
      // committed while the model is still writing it (pc-agentd's thinking.ts).
      // bb times "Thought for …" from the first delta of the block to its close,
      // and it stamps both with its own clock at the moment each arrived, so a
      // block opened on the committed entry — which commits when the response
      // ENDS — measured the gap between two frames that arrive together (15 ms for
      // six seconds of thinking, thread thr_jqyscbhzgw, 2026-12-14). So the
      // beginning opens the item here, unterminated, and the committed text that
      // follows closes it: the duration bb shows is the block's own length.
      // The opening delta is one space because the block's text has not arrived
      // yet and a block with no delta at all would open nothing; bb trims the
      // detail it renders, so the space is never visible.
      if (event.text === "") {
        // A block BEGINS: open its item and leave it open. A block already open
        // (its text never arrived) is closed first, so a beginning can never
        // adopt a stale one.
        closeOpenThought(threadId);
        turn.thoughts = (turn.thoughts ?? 0) + 1;
        turn.openThought = { channel: "pi-thought-" + (event.turn || "turn") + "-" + turn.thoughts };
        sendDeltas(threadId, [
          { kind: "item.textDelta", key: turn.openThought, channel: "reasoningText", text: " ", providerTurnId: event.turn },
        ]);
        break;
      }
      if (turn.openThought !== undefined) {
        // The block that began in this turn: the text lands in it and closes it.
        const openKey = turn.openThought;
        turn.openThought = undefined;
        sendDeltas(threadId, [
          { kind: "item.textDelta", key: openKey, channel: "reasoningText", text: event.text, providerTurnId: event.turn },
          { kind: "item.textClose", key: openKey, channel: "reasoningText" },
        ]);
        break;
      }
      turn.thoughts = (turn.thoughts ?? 0) + 1;
      const key = { channel: "pi-thought-" + (event.turn || "turn") + "-" + turn.thoughts };
      sendDeltas(threadId, [
        { kind: "item.textDelta", key, channel: "reasoningText", text: event.text, providerTurnId: event.turn },
        { kind: "item.textClose", key, channel: "reasoningText" },
      ]);
      break;
    }
    case "tool.started": {
      if (!turn) return;
      let args;
      try { args = JSON.parse(event.args); } catch { args = event.args; }
      const title = toolTitle(event.tool, args);
      // The close carries no args of its own (the daemon's tool.completed names the call, the tool and its output),
      // so the title the row opened with is kept here and repeated when it closes.
      turn.toolTitles = turn.toolTitles ?? new Map();
      turn.toolTitles.set(String(event.call), title);
      // The row is open until its close arrives. Remembering it is what lets the
      // turn's own close finish the row when the close never comes (closeOpenItem).
      turn.openTools = turn.openTools ?? new Map();
      // A REWIND IS THE CHAT'S ONE CARD, NOT A ROW THAT NAMES codemode. Pi Roam draws
      // the `pc.rewind` entry as a card; bb has no entry renderer, so the call IS the
      // row here, and it is opened as this plugin's own extension item: bb draws the
      // header (the card's sentence, once the answer says how much it collapsed) and
      // the app artifact draws the body (src/rewind.ts, and the renderer in app.ts).
      // Nothing is lost when this read fails: every other call — including a call whose
      // own words the emitter cap cut in half — takes the plain row below, exactly as
      // it did before this card existed.
      const rewind = rewindCall(event.tool, args);
      if (rewind !== null) {
        const payload = { anchor: rewind.name, entry: "", collapsed: 0, restored: false, summary: rewind.summary, answer: "" };
        turn.openTools.set(String(event.call), { tool: event.tool, title, rewind: true, payload });
        sendDeltas(threadId, [{
          kind: "item.open",
          key: { providerItemId: event.call },
          item: { type: "extension", kind: REWIND_KIND, payload },
          presentation: REWIND_PRESENTATION,
          providerTurnId: event.turn,
        }]);
        break;
      }
      turn.openTools.set(String(event.call), { tool: event.tool, title });
      sendDeltas(threadId, [{
        kind: "item.open",
        key: { providerItemId: event.call },
        item: { type: "tool", tool: event.tool, args, title },
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "tool.progress": {
      // A running call's retained output, as a cumulative snapshot: the daemon
      // commits what the call has written so far, at most once per call per
      // window, and only when it changed (pc-agentd's tool round). bb's
      // assembler wants one shape for it — command.outputSnapshot — and it
      // diffs the snapshot against the last one it saw, so a re-sent or shifted
      // tail is not drawn twice; it also requires an OPEN item for the key, so
      // the key is exactly the id tool.started carried. A snapshot on any other
      // key is dropped and the row stays silent, which is the mutant this
      // claims against.
      if (!turn) return;
      sendDeltas(threadId, [{
        kind: "command.outputSnapshot",
        key: { providerItemId: event.call },
        text: event.output,
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "tool.completed": {
      if (!turn) return;
      const opened = turn.openTools?.get(String(event.call)) ?? null;
      turn.openTools?.delete(String(event.call));
      const title = turn.toolTitles?.get(String(event.call)) ?? toolTitle(event.tool);
      // THE CARD'S HEADER IS THE CALL'S OWN ANSWER. The facts the sentence carries —
      // the entry the context now starts at and how many entries went — are what Pi
      // Roam's card takes from the entry's data; here they come from the answer
      // pc-tenant composed (words.ts, rewoundText), because that answer is the only
      // thing a rewind puts on the wire. A refused rewind is that same row with the
      // refusal in it: the person asked for a rewind and did not get one, and the
      // sentence says why ("would free only ~2.4k tokens").
      if (opened !== null && opened !== undefined && opened.rewind === true) {
        const facts = rewindAnswer(event.output);
        const summary = String(opened.payload?.summary ?? "");
        const said = facts !== null ? "" : rewindRefusal(event.output);
        const payload = {
          anchor: facts !== null && facts.name !== "" ? facts.name : String(opened.payload?.anchor ?? ""),
          entry: facts !== null ? facts.entry : "",
          collapsed: facts !== null ? facts.collapsed : 0,
          restored: facts !== null ? facts.restored : false,
          summary,
          answer: said,
        };
        // THE CARD ALSO STANDS ABOVE THE COMPOSER, because a finished turn is FOLDED:
        // bb draws a done turn's work as one "Worked for 54ms" row, so a card that only
        // lives in the transcript is a card nobody reads. The thread-level state is the
        // same payload, drawn by the same component (app.ts, RewindBanner); it moves
        // when the next rewind lands, and bb forgets it with the thread. A refused
        // rewind sets nothing: the context did not move.
        if (facts !== null) {
          sendDeltas(threadId, [{ kind: "extension.state", extensionKind: REWIND_KIND, payload }]);
        }
        sendDeltas(threadId, [{
          kind: "item.close",
          key: { providerItemId: event.call },
          status: facts !== null ? "completed" : "failed",
          item: { type: "extension", kind: REWIND_KIND, payload },
          presentation: {
            ...REWIND_PRESENTATION,
            // A refused rewind's sentence is the answer's own first line, drawn as the
            // row's headline; bb's own status word carries a failure that said nothing.
            ...(facts !== null ? { title: rewindTitle(payload.anchor, payload.collapsed) } : (said !== "" ? { title: said } : {})),
          },
          providerTurnId: event.turn,
        }]);
        break;
      }
      sendDeltas(threadId, [{
        kind: "item.close",
        key: { providerItemId: event.call },
        status: event.isError ? "failed" : "completed",
        item: { type: "tool", tool: event.tool, result: event.output, title, ...(event.isError ? { error: event.output } : {}) },
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "tool.interrupted": {
      if (!turn) return;
      // ONE ROW, OPENED ONCE. The daemon settles a call a restart cut as
      // interrupted, and the bridge may already hold the row: a re-attached thread
      // replays the call before its settlement (see attachRun), and a turn that
      // drew the call live holds it in openTools. Opening it a second time under
      // the same key is two starts for one row. A call this process never saw
      // (the row a restart cut before this life began) is the one case that opens
      // it here, because a settlement with no start is a row bb cannot store.
      const drawn = turn.openTools?.get(String(event.call)) ?? null;
      turn.openTools?.delete(String(event.call));
      const key = { providerItemId: event.call };
      if (drawn !== null && drawn !== undefined && drawn.rewind === true) {
        sendDeltas(threadId, [{
          kind: "item.close",
          key,
          status: "interrupted",
          item: { type: "extension", kind: REWIND_KIND, payload: { ...(drawn.payload ?? {}), answer: "interrupted by a restart; never re-sent" } },
          presentation: REWIND_PRESENTATION,
          providerTurnId: event.turn,
        }]);
        break;
      }
      const item = drawn === null
        ? { type: "tool", tool: event.tool }
        : { type: "tool", tool: drawn.tool ?? event.tool, ...(drawn.title === undefined ? {} : { title: drawn.title }) };
      sendDeltas(threadId, [
        ...(drawn === null ? [{ kind: "item.open", key, item, providerTurnId: event.turn }] : []),
        {
          kind: "item.close",
          key,
          status: "interrupted",
          item: { ...item, error: "interrupted by a restart; never re-sent" },
          providerTurnId: event.turn,
        },
      ]);
      break;
    }
    case "plugin.request": {
      // The agent asked the owner's bb for something. The staging, the card and
      // the execution happen off this event's stack: the delta stream must not
      // wait on a human.
      void handlePluginRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("plugin request: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "pi.package-request": {
      // The agent asked its harness for one pi package by exact version (t875).
      // Off this event's stack, like a plugin request: the resolve, the card and
      // the answer take minutes, and the delta stream never waits on a human.
      void handlePiPackageRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("pi package: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "pc.question-request":
      // The agent wrote to piercloud and the person has not said yes. The daemon keeps the question and carries out the
      // answer; this only draws it.
      drawQuestion(threadId, event);
      break;
    case "approval.approved":
    case "approval.settled":
      closeQuestion(threadId, event.requestId);
      break;
    case "model.route-request": {
      // The agent asked the owner to add or edit one of their own model provider
      // rows (lane classifier-models). Off this event's stack, like a plugin
      // request: the dry run, the card and the write take minutes, and the delta
      // stream never waits on a human.
      void handleModelRouteRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("model route: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "bb.cli-request": {
      // The agent asked bb to run one of its own plugins' commands (pc-tenant
      // #1787). Off this event's stack, like a plugin request: a CLI verb takes
      // seconds and the delta stream never waits on it.
      void handleBbCliRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("bb command: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "thread.send.request": {
      // A wake (main's ruling 2026-12-23). Off this event's stack, like a side
      // chat: the delta stream never waits on bb's API.
      void handleThreadSendRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("thread send: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "agent.send.request": {
      // The agent messaged another agent (SendMessage). Off this event's stack, like
      // a wake: resolving an address is bb's API and the delta stream never waits on
      // it.
      void handleAgentSendRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("agent send: " + String(error?.message ?? error) + String.fromCharCode(10));
      });
      break;
    }
    case "agent.stop.request": {
      // The agent asked to stop an agent it started (TaskStop). Off this event's
      // stack, like the spawn: stopping a chat is bb's API, and the delta stream
      // never waits on it.
      void handleAgentStopRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("agent stop: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "agent.list.request": {
      // The agent asked which children this chat has (ListAgents). Off this
      // event's stack, like the spawn: reading bb's tree is bb's API and the
      // delta stream never waits on it.
      void handleAgentListRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("agent list: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "agent.spawn.request": {
      // The agent asked for a child agent (the Agent tool, the pi CLI's subagents
      // extension is the reference). Off this event's stack, like a plugin
      // request: creating a thread is bb's API and the delta stream never waits
      // on it.
      void handleAgentSpawnRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("agent spawn: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "side-chat.request": {
      // The agent asked for a side chat (dev-zone-home ADR). Off this event's
      // stack, like a plugin request: the delta stream never waits on bb's API.
      void handleSideChatRequest(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("side chat: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "subagent.report": {
      // A helper's report to the chat that started it (lane subagents, design B): it opened this turn (Pi Roam placed
      // it as an input in this conversation), and bb has no message of its own for it — the person typed nothing. Drawn
      // as that helper's words, named, so the answer below it is clearly an answer to the helper and never to the
      // person. The text already says how the helper ended (its report's own shape).
      if (!turn) break;
      const said = String(event.name ?? "") + ": " + String(event.text ?? "");
      const key = { providerItemId: "subagent-report-" + String(event.conversation ?? "") + "-" + String(event.turn ?? "") };
      sendDeltas(threadId, [
        { kind: "item.open", key, item: { type: "agentMessage" }, providerTurnId: event.turn },
        { kind: "item.close", key, status: "completed", item: { type: "agentMessage", text: said }, providerTurnId: event.turn },
      ]);
      break;
    }
    case "notice":
      // Of no turn: it may come after the run's end, in a chat that is idle.
      void sayNotice(threadId, event);
      break;
    case "helper.open": {
      // A helper got its first message (design B): open its own chat under this one. Off this event's stack, like
      // side chat: the spawn waits on bb's API and the delta stream never waits on bb.
      void handleHelperOpen(threadId, event).catch((error) => {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("helper open: " + String(error?.message ?? error) + "\n");
      });
      break;
    }
    case "turn.completed": {
      forgetRun(threadId);
      if (!turn || turn.boundarySent) return;
      closeOpenItem(threadId, event.status === "completed" ? "completed" : "interrupted");
      // Only a model failure can be an account that ran out; every other reason is
      // told at once.
      if (event.status === "failed" && event.error === "model_error") {
        holdFailedTurn(threadId, turn, event, positiveMs(process.env.PC_ACCOUNT_HOLD_MS, DEFAULT_ACCOUNT_HOLD_MS));
        break;
      }
      if (event.status === "failed") {
        turn.boundarySent = true;
        clearCloseGuard(threadId);
        // A failed turn is told in words the owner can act on, in the thread
        // itself: bb shows a failed turn only as "Not delivered / The agent
        // never received this message", which on a slice with no model key is
        // the whole story of a first message (the first live slice, 2026-12-14) and says none
        // of it. The relay's own status names the cause; the key is never read.
        void explainFailedTurn(threadId, event);
        break;
      }
      sendTurnClose(threadId, event.turn, event.status, event.error ? event.error : undefined, event.checkpoint);
      // A steer needs nothing done here. It was handed to the daemon when bb
      // asked for it, the run that was live consumed it at its own boundary,
      // and a run that ended before the boundary (an interrupt, a failure)
      // settles it unanswered — pc-agentd opens with afterFailedRun "withdraw"
      // — so nothing is kept for a turn that does not exist.
      break;
    }
    default:
      break;
  }
}

// The relay's admin socket, read-only here: GET /v1/status answers whether a
// key is set and the last upstream status, never the key. pc-bb (this host's
// user) is the pc-model-admin member the socket admits.
const MODEL_ADMIN_SOCKET = process.env.PC_MODEL_ADMIN_SOCKET || "/run/pc-model-relay/admin.sock";
const MODEL_KEY_PLACE = "Settings → Pi (durable) → Model key";

// A PIERCLOUD WITHOUT THE MODEL RELAY (pc-tenant's slice_agent_model_relay_off): the
// same switch src/server.ts answers on. There is no unit on this socket at all, so this
// side reads nothing and says so, instead of drawing a relay's silence over a piercloud
// that has none: the person would read "the model relay did not answer" while the truth
// is that the keys are in Secrets and bb cannot see them from here.
const MODEL_RELAY_OFF = process.env.PC_MODEL_RELAY_OFF_FILE || "/etc/pc/model-relay-off";
function relayOff(): boolean {
  try {
    statSync(MODEL_RELAY_OFF);
    return true;
  } catch {
    return false;
  }
}

function relayStatus() {
  if (relayOff()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = httpRequest({ socketPath: MODEL_ADMIN_SOCKET, path: "/v1/status", method: "GET", timeout: 3000 }, (res) => {
      const chunks: any = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > 64 * 1024) {
          // destroy() alone never settles this promise (a reader's finding,
          // 2026-12-24: an over-size answer left it pending for ever, and every
          // caller then waits for its own timeout with a socket already gone).
          // The answer is unusable, so say so now, with the same null every
          // other unusable answer gives.
          resolve(null);
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) { resolve(null); return; }
        try {
          const doc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          resolve(doc !== null && typeof doc === "object" ? doc : null);
        } catch { resolve(null); }
      });
      // A BODY THAT STOPS MIDWAY IS NOT AN ANSWER EITHER (a reader's finding,
      // 2026-12-24: a stalled or cut body left this pending, and the caller then
      // waited out its own timeout). 'close' fires for a finished body, a
      // destroyed socket and a timeout alike, so it is the one place that always
      // settles; a resolve() after one has already happened is a no-op.
      res.on("close", () => resolve(null));
    });
    req.on("timeout", () => {
      resolve(null);
      req.destroy();
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

// WHAT READY MEANS, IN bb'S OWN VOCABULARY (fault 7 of the gen1create walk,
// 2026-12-24). bb validates this answer against providerHealthSchema
// (server/dist/start-server.js: status is one of ready, not_installed,
// unauthenticated, expired, unsupported_version, unknown; every other field is
// nullable and required) and its setup guide draws the green "Ready" for the raw
// status "ready" ALONE. So "ready" is a claim about this piercloud, and the
// claim is true only when a credential is HELD and the relay's last answer from
// the provider was a success:
//
//   no relay answer          unknown          bb cannot say, and does not
//   store not open           unknown          a read that failed is not an empty
//   no credential            unauthenticated  no key, no sign-in: add one
//   keys held, none chosen   unauthenticated  a key is there; no provider is
//   local / classifier row   unauthenticated  the row the agent cannot spend
//   held, last answer 2xx    ready            proven by a real turn
//   held, last answer 401/403 expired          the provider refused the key
//   held, nothing sent yet   unauthenticated  a key is set, nothing proved it
//   held, last answer NNN    unauthenticated  a key is set; the provider said NNN
//
// WHICH WORD, AND WHY NOT "unknown" (a reader's finding, 2026-12-24): bb draws
// "unknown" as a LOAD FAILURE -- with one agent it is "Couldn't load agent" plus
// a Retry that cannot fix a provider's 500, and with no other agent the whole
// list becomes "Couldn't load agents". "unauthenticated" draws a bare row,
// which is what a key nothing has proven is: not a broken plugin. "unknown" is
// kept for the two states that ARE reads failing (the socket, the store), the
// ones a retry really answers.
//
// A held credential is key_set alone: it is the relay's own "the record a new
// conversation starts on is servable", true for a pasted key AND for a plan
// sign-in, and false for a key whose binding no longer matches its row. keys[]
// is every account the slice holds, each with its own servable flag, so it is
// not the same question: a person whose default was cleared (the last key of
// the row in use deleted, store.go) still has keys[] and no row to start on.
// A local row is neither: the agent's socket refuses it. The numbers and
// ids read here are the relay's own fields, never free text from a provider,
// and no key or token is in this document to begin with.
function providerHealth(status: any = undefined) {
  const base = {
    accountEmail: null,
    planLabel: null,
    installedVersion: null,
    minimumSupportedVersion: null,
    canInstall: false,
    canUpdate: false,
    loginCommand: null,
  };
  if (status === null || typeof status !== "object") {
    // The switch's own sentence: not "a read failed", which is what "unknown" draws (and
    // what a person then retries forever). "unauthenticated" is the bare row a key
    // nothing has proven gets, and the line says what is true of THIS piercloud.
    if (relayOff()) {
      return {
        ...base,
        status: "unauthenticated",
        statusMessage: "Your piercloud keeps its AI keys in Secrets now, so bb cannot read here whether your agent can answer a turn. Start a chat: it answers, or says what it needs.",
      };
    }
    return {
      ...base,
      status: "unknown",
      statusMessage: "Your piercloud's model relay did not answer just now, so bb cannot say yet whether your agent can answer a turn.",
    };
  }
  const reason = typeof status.reason === "string" ? status.reason : "";
  if (status.store_ok === false || reason === "store") {
    // A STORE THAT COULD NOT BE READ IS NOT "THERE IS NO KEY" (fault 312-A, the
    // relay's own rule): the status says store_ok with the reason "store", so
    // this asks it instead of reading key_set === false as an empty store. A
    // reader's finding, 2026-12-24: without this, a relay that restarted before
    // its store answered told every person they had no key.
    return {
      ...base,
      status: "unknown",
      statusMessage: "Your piercloud has not opened its model key store yet, so bb cannot say whether a key is set. It tries again by itself.",
    };
  }
  // key_set IS the relay's "the record a new conversation starts on is
  // servable": true for a pasted key AND for a plan sign-in, false for a key
  // whose binding no longer matches its row. keys[] is NOT the credential: it
  // lists every account the slice holds, each with its own servable flag, and a
  // person whose default was cleared while other keys remain has keys[] non
  // empty and no row a new conversation starts on -- a state with its own
  // sentence below, never "ready" and never "no key".
  const held = status.key_set === true
    // Belt and braces, not a second rule: the relay sets key_set for a servable
    // record of EITHER kind (relay.go: keySet := reason == ""), so a
    // subscription document answers key_set true too. This clause keeps a
    // sign-in counted if a relay ahead of this plugin ever reports the
    // subscription and not the boolean.
    || (status.auth === "subscription" && typeof status.account === "string" && status.account !== "");
  if (!held) {
    if (reason === "local") {
      // A model running on the person's own machine. It is not a missing key and
      // it is not readiness: the agent's socket refuses a local row.
      return {
        ...base,
        status: "unauthenticated",
        statusMessage: "Your piercloud's model relay is set to a model on this machine, which your agent cannot use. Choose a model provider in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model.",
      };
    }
    if (reason === "classifier") {
      // The active row answers classification calls only and never a chat: not a
      // missing key, and not a load failure either.
      return {
        ...base,
        status: "unauthenticated",
        statusMessage: "Your piercloud's model relay is set to a row that only classifies, so your agent cannot answer a turn. Choose a model provider in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model.",
      };
    }
    // NO PROVIDER CHOSEN IS NOT THE SAME AS NO KEY (a reader's finding, 2026-12-24):
    // deleting the last key of the provider in use clears the default while other
    // providers' keys remain (store.go's own rule), and answering "No model key is
    // set" there sends a person to re-enter a key they already have.
    const keys = Array.isArray(status.keys) ? status.keys : [];
    return {
      ...base,
      status: "unauthenticated",
      // main's ruling (2026-12-24): the sentence names WHERE to set it, in the
      // words the home banner uses for the same page ("Settings -> Pi (durable) ->
      // Configuration -> Model"): the walk found "Model key" names a row the page
      // never shows.
      // ONLY reason "none" is "nothing is chosen": "rebind" (a key whose destination
      // moved) and "account" (a row that names an origin this relay cannot reach)
      // have a provider chosen and a key that cannot be used, and telling those
      // people to choose one sends them to a page that already shows one chosen.
      statusMessage: reason === "none" && keys.length > 0
        ? "This piercloud holds a model key but no provider is chosen, so your agent cannot answer a turn. Choose one in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model."
        : reason === "rebind" || reason === "account"
          ? "A model key is held on this piercloud, and it cannot be used: the provider's destination changed, or the row does not name one. Add it again in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model."
          : "No model key is set on this piercloud yet, so your agent cannot answer a turn. Add one in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model.",
    };
  }
  const last = Number.isInteger(status.last_upstream_status) ? status.last_upstream_status : 0;
  if (last >= 200 && last < 300) {
    // A success is the only thing that proves a key works: the code is the
    // provider's own answer to a request the relay really made.
    return { ...base, status: "ready", statusMessage: null };
  }
  if (last === 401 || last === 403) {
    // The provider refused the credential this piercloud holds: the honest word
    // is a credential that no longer works, and bb draws no control for it.
    return {
      ...base,
      status: "expired",
      statusMessage: "The model provider refused the key this piercloud holds (it answered " + last + "), so your agent cannot answer a turn. Add a new one in Settings \u2192 Pi (durable) \u2192 Configuration \u2192 Model.",
    };
  }
  // A credential nobody has proven yet: nothing has used it, or the provider's
  // last answer was a failure that is not about the key. bb draws nothing for
  // this status, which is the point: "ready" was a claim nothing had checked,
  // and "unknown" draws bb's load failure ("Couldn't load agent" with a Retry
  // that cannot help a 500 from the provider).
  return {
    ...base,
    status: "unauthenticated",
    statusMessage: last === 0
      ? "A model key is set on this piercloud, and no message has used it yet, so bb cannot say that it works until one does."
      : "A model key is set on this piercloud, and the model provider's last answer was " + last + ".",
  };
}

// failedTurnWords is the sentence a failed turn shows: the cause the relay can
// name, else the daemon's own reason. Only booleans, a provider id and a status
// number are read from the status, so no free text from the relay is shown.
//
// A status that says a key IS set and the provider's last answer WAS a 2xx never
// speaks about the key (owner report on the test slice, 2026-12-20: a turn in
// thr_7qja3jhpgn ended model_error while key_set was true and the provider had
// answered HTTP 200, and the page told the person to go and check a key that was
// set — twice wrong, since the key was fine and the sentence pointed at the one
// thing that was not the cause). The status document is slice-wide, so it says
// what happened elsewhere a moment ago, never what this turn's own call did:
// those words hand back the fact and the next move and no address at all.
function failedTurnWords(reason: any = undefined, status: any = undefined) {
  const code = String(reason || "model_error");
  // The limit of the agent's own type (max_turns in its file), so nothing about a model or a key.
  if (code === "turn_limit") {
    return "This agent reached its turn limit before it was done. Send it a message to let it go on.";
  }
  // an earlier fix: the daemon retried a completion that carried no answer and
  // gave up. That is not the model key and not the network: say what the person
  // saw, and what their next move is. (An empty completion is what the harness
  // now repairs; when the repair is spent the turn fails with this code.)
  if (code === "empty_answer") {
    return "The agent stopped without answering. Ask it what happened.";
  }
  if (status && status.key_set !== true) {
    return "No model key is set on this piercloud yet, so the agent cannot answer. "
      + "Add one in " + MODEL_KEY_PLACE + ", then send your message again.";
  }
  const provider = status && typeof status.provider === "string" && /^[a-z0-9-]{1,64}$/.test(status.provider)
    ? status.provider : "";
  const upstream = status && Number.isInteger(status.last_upstream_status) ? status.last_upstream_status : 0;
  if (upstream === 401 || upstream === 403) {
    return "The model provider" + (provider ? " (" + provider + ")" : "") + " refused the key (HTTP " + upstream
      + "). Check it in " + MODEL_KEY_PLACE + ", then send your message again.";
  }
  if (upstream === 429) {
    return "The model provider" + (provider ? " (" + provider + ")" : "") + " is rate-limiting this key (HTTP 429). "
      + "Wait a moment, then send your message again.";
  }
  // The provider answered and the key was accepted: the answer, not the key, is
  // what was unusable. Say that, and send the person back to their message.
  if (upstream >= 200 && upstream < 300) {
    return "The model answered (HTTP " + upstream + ") but the agent could not use its answer (" + code + "). "
      + "Your key is fine — send your message again.";
  }
  if (upstream >= 500) {
    return "The model provider" + (provider ? " (" + provider + ")" : "") + " failed (HTTP " + upstream + "). "
      + "Your key is fine; send your message again in a moment.";
  }
  // A key IS set and the relay has not reported an upstream status yet: the
  // daemon's own reason is all there is, and nothing here contradicts the key.
  if (status !== null && status !== undefined && status.key_set === true) {
    return "The agent's model call failed (" + code + "). A key is set, so this is not the place to fix it — "
      + "send your message again.";
  }
  // The relay's admin socket did not answer at all: no sentence about the key can
  // be drawn from a document nobody read, so the pointer is conditional and last.
  return "The agent's model call failed (" + code + "). Send your message again; if it keeps failing, check "
    + MODEL_KEY_PLACE + ".";
}

// Exported for the test harness only: the sentences are the claim (run.ts's
// failed-turn and never-started cases read them through these names, the way the
// app cases read connectedLine). Nothing else imports them.
export { agentStartPatienceMs, awayWords, backWords, messageWaitsWords, startEndWords, failedTurnWords, keptWorkingWords, providerHealth, turnStartNoticeMs, turnStartNoticeWords, turnStartStepWords, turnStartTimeoutMs, turnStartWords };

async function explainFailedTurn(threadId: any = undefined, event: any = undefined, said: any = undefined) {
  const status = said === undefined && /model/.test(String(event.error || "")) ? await withSignIn(await relayStatus()) : null;
  const words = said ?? failedTurnWords(event.error, status);
  const key = { providerItemId: (event.turn || "turn") + ":failure" };
  sendDeltas(threadId, [
    { kind: "item.open", key, item: { type: "agentMessage", text: "" }, providerTurnId: event.turn },
    { kind: "item.close", key, status: "completed", item: { type: "agentMessage", text: words }, providerTurnId: event.turn },
    { kind: "turn.boundary", status: event.status, error: { message: words }, claimIfIdle: true, providerTurnId: event.turn },
    // The SECOND fact of a close, exactly as sendTurnClose sends it (#1505): bb
    // shows "Working..." until the main run is idle, and a failed turn that ends
    // without it leaves the thread busy under the sentence that says it is over.
    { kind: "turn.mainRun", state: "idle" },
  ]);
}

// A watch is per THREAD, not per turn: pc-agentd keeps a watcher until the
// client closes the connection or the stream ends with done=true, and the pinned
// schema has no unwatch verb (protocol/pc-agent-1.json; the daemon server.ts:232-233),
// so a watch per turn would leave one live watcher per turn behind — each one a
// full conversationEvents read per commit and a copy of every event on the wire.
// One stream is reused by every turn of its thread and (re)opened only when
// there is none, when the last one ended or failed to open, or when the
// connection dropped: the daemon's view is committed, so a re-watch replays
// exactly what was missed and a turn a pc-agentd restart cut is still closed
// instead of staying "running" in bb forever.
//
// A watch NEVER gives up while bb runs. pc-agentd is restarted by every update and
// every converge, and its own durability is what carries a cut turn to its answer
// (the daemon resumes the run and commits the rest); a bridge that abandons the
// thread after a few seconds closes the person's turn over a run that is still
// coming, and the resumed answer is then never drawn. Measured on this laptop
// 2026-12-22 and on a slice in user walk 175 (NEW-175-A): about six seconds of an
// absent daemon — MAX_REWATCH 30 x REWATCH_DELAY_MS 200 — froze the chat's turn row
// on "Working…" for good.
const MAX_REWATCH = 30;
const REWATCH_DELAY_MS = 200;
// Past the fast burst the daemon may be away for an update's minutes, so the tries
// go on slowly and the INTERVAL is capped, not the count: a daemon that comes back
// is watched again within one interval (and at once, on the next handshake, see
// client.onReady below). Two seconds is deliberate: a slice's daemon is restarted
// by every update, so this is the loop that runs while a person waits, and it must
// cost the box nothing to sit in it.
const SLOW_REWATCH_DELAY_MS = 2000;

// awayWords is the line a chat shows while the agent it runs on is not there. A
// bare "Working…" over an absent daemon is a promise nothing is keeping, and the
// person cannot tell a slow answer from a dead one. It claims only what is true
// (the answer is paused, not lost), names no error a person cannot act on, and
// says what will happen: the chat picks up where it stopped.
function awayWords() {
  return "Your piercloud's agent is not running at the moment, so this answer is paused, not lost: "
    + "it picks up where it stopped as soon as the agent is back.";
}

// backWords CLOSES the line above (main's ruling, 2026-12-23, after a picture on tutto:
// an update's restart showed "paused, not lost" over a tool that had been running again
// for a minute and a half). The warning stays in the transcript -- bb's rows are not
// ours to withdraw -- so what has to change is the tense under it: once the watch is
// live again, one quiet line says the outage is over and how long it was. Nothing to do,
// nothing failed, and the answer that carried on is the run's own ending, not this line.
function backWords(outageMs: any = undefined) {
  return "Your piercloud's agent was away for " + durationWords(Math.max(1000, Number(outageMs) || 0)) + " while it restarted. "
    + "This answer carried on from where it stopped.";
}

// watchRecord() is a thread's one watch: its stream, the last seq it saw, its
// reconnect budget, and whether that stream is open on the current connection.
function watchRecord(threadId: any = undefined, record: any = undefined, fromSeq: any = undefined) {
  const watch = {
    threadId,
    record,
    lastSeq: fromSeq,
    attempts: 0,
    saidAt: undefined,
    // Whether this outage has been said in words (sayAway): one line per outage,
    // cleared by the stream that ends it.
    said: false,
    // The one retry this watch has in flight (resumeWatch): a failure reaches the
    // bridge twice — the connection's own close, and the request that was owed an
    // answer — and one retry per watch per outage is what keeps a dead daemon from
    // being dialled by two chains at once.
    retry: undefined,
    id: null,
    stopped: false,
    live: false,
    failed: false,
    opening: null,
  };
  state.watches.set(threadId, watch);
  return watch;
}

// openWatch() hands a turn the stream its thread already has: a live watch is
// reused as it stands, because it carries this turn too. Only a thread with no
// watch, or with one that ended (done=true) or never opened, gets a new stream.
async function openWatch(threadId: any = undefined, record: any = undefined, fromSeq: any = undefined) {
  let watch = state.watches.get(threadId);
  if (watch !== undefined && (watch.stopped || watch.failed)) {
    // What the old stream already drew is not drawn again: a message that was sent twice asks for
    // its turn from the start, and this chat may have shown part of it, or all of it.
    if (watch.record?.conversation === record?.conversation && watch.lastSeq > fromSeq) fromSeq = watch.lastSeq;
    state.watches.delete(threadId);
    watch = undefined;
  }
  if (watch === undefined) watch = watchRecord(threadId, record, fromSeq);
  watch.record = record;
  if (watch.live) return watch.id;
  return openStream(watch);
}

// openStream() writes one watch frame for one watch record. One attempt at a
// time: a turn that arrives while the stream is being (re-)opened joins that
// attempt instead of opening a second stream on the same thread.
function openStream(watch: any = undefined) {
  if (watch.opening !== null) return watch.opening;
  const threadId = watch.threadId;
  // No bare connect here: request() owns the dial, the hello handshake and the
  // bound on the watch ack, so an open watch cannot hang before it is bounded.
  // The daemon names the stream with the watch request's own id, so the id is
  // allocated here and handed to request().
  const watchId = state.client.nextId++;
  if (watch.id !== null) state.client.unsubscribe(watch.id);
  watch.id = watchId;
  watch.stopped = false;
  state.watches.set(threadId, watch);
  debugLine("watch " + threadId + ": open " + watchId + " from seq " + watch.lastSeq + " (pid " + process.pid + ")");
  state.client.subscribe(watchId, (frame: any) => {
    if (watch.stopped || watch.id !== watchId) return;
    if (frame.done === true) { stopWatch(threadId); return; }
    if (typeof frame?.event?.type === "string" && frame.event.type.endsWith(".request")) {
      debugLine("watch " + threadId + ": " + frame.event.type + " " + String(frame.event.requestId ?? "") + " at seq " + String(frame.seq) + " on watch " + watchId);
    }
    if (typeof frame.seq === "number" && frame.seq > watch.lastSeq) watch.lastSeq = frame.seq;
    onEvent(threadId, frame);
  });
  let attempt: any = null;
  attempt = state.client.request("watch", { conversation: watch.record.conversation, fromSeq: watch.lastSeq }, watchId)
    .then(() => {
      watch.live = true;
      watch.failed = false;
      // The outage is over: the fast burst is owed to the next one, and a retry
      // that was waiting is done with. The line that said "paused, not lost" gets
      // its past tense in the same breath, for the chat it was said over and only
      // while that chat still has a turn to carry on.
      const wasAway = watch.said === true;
      const awaySince = watch.saidAt;
      watch.attempts = 0;
      watch.said = false;
      watch.saidAt = undefined;
      if (wasAway) {
        const turn = state.turns.get(threadId);
        if (turn && !turn.boundarySent) sayWarning(threadId, backWords(Date.now() - (typeof awaySince === "number" ? awaySince : Date.now())));
      }
      if (watch.retry !== undefined) clearTimeout(watch.retry);
      watch.retry = undefined;
      return watchId;
    })
    .catch((error: any) => {
      watch.live = false;
      watch.failed = true;
      state.client.unsubscribe(watchId);
      throw error;
    })
    .finally(() => {
      if (watch.opening === attempt) watch.opening = null;
    });
  watch.opening = attempt;
  return attempt;
}

function stopWatch(threadId: any = undefined) {
  const watch = state.watches.get(threadId);
  if (!watch) return;
  watch.stopped = true;
  watch.live = false;
  if (watch.retry !== undefined) clearTimeout(watch.retry);
  watch.retry = undefined;
  if (watch.id !== null) state.client.unsubscribe(watch.id);
  state.watches.delete(threadId);
}

// sayAway draws the one line an outage gets: only for a chat with a turn in
// flight (a thread with no turn open has nothing to be paused), and once per
// outage — the watch remembers it spoke, and the stream that ends the outage
// clears the flag. The warning is a LINE, never a verdict: nothing is closed, and
// the resumed run still closes its own turn when the daemon commits the rest.
function sayAway(threadId: any = undefined, watch: any = undefined) {
  if (watch.said === true) return;
  const turn = state.turns.get(threadId);
  if (!turn || turn.boundarySent) return;
  watch.said = true;
  watch.saidAt = Date.now();
  sayWarning(threadId, awayWords());
}

function resumeWatch(threadId: any = undefined) {
  const watch = state.watches.get(threadId);
  if (!watch || watch.stopped) return;
  // The connection this watch was streaming on is gone.
  watch.live = false;
  // A retry is already in flight for this watch: the same outage, one chain.
  if (watch.retry !== undefined) return;
  watch.attempts += 1;
  // The fast burst is for the blinks: a socket that dropped, a daemon restarting
  // this second. Past it the daemon may be away for an update's minutes, so the
  // tries go on slowly (SLOW_REWATCH_DELAY_MS) for as long as this process runs,
  // and the chat is told in plain words rather than sat out under "Working…".
  const slow = watch.attempts > MAX_REWATCH;
  if (slow) sayAway(threadId, watch);
  const timer = setTimeout(() => {
    watch.retry = undefined;
    const current = state.watches.get(threadId);
    if (!current || current !== watch || watch.stopped) return;
    // A turn may have re-opened the stream while this timer waited.
    if (watch.live || watch.opening !== null) return;
    void openStream(watch).catch(() => resumeWatch(threadId));
  }, slow ? SLOW_REWATCH_DELAY_MS : REWATCH_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
  watch.retry = timer;
}


// --- THE RUN A RESTART LEFT IN FLIGHT (re-attach, 2026-12-22) ---------------
//
// A bb restart takes this bridge with it and never pc-agentd: the harness keeps
// the run and the tool call it was inside, and the frames it commits while
// nothing is connected are on the journal. bb has already interred the thread by
// the time this process starts ("Thread interrupted because the host daemon
// disconnected"), so the chat ended under a sentence that told the person to
// retry -- and the retry then queued behind the run that was still going (pier's
// slice, thr_tpihdcactt: a 330 s bash tool, and the click that could not work).
//
// The end that needs no second prompt is re-attach. When bb opens a chat here,
// this process ASKS THE DAEMON which runs are live -- pc-agentd's list, which
// names the thread, the conversation, the turn and the seq that turn started at --
// and takes that chat's own run back: the watch reopened at the turn's own first
// frame, and then the replay carries what bb never saw, the tool call the restart cut and its
// result included, and the boundary that closes the turn. bb's own status table
// accepts exactly that (packages/domain/src/thread-lifecycle.ts: error -> run.started
// -> active), so a thread bb interred a second ago goes back to working instead of
// asking for a click that would queue behind the live run.
//
// NOTHING ABOUT A RUN IS WRITTEN DOWN HERE (lane durable-shared, owner ask
// 2026-12-22: "don't reinvent the wheel, pi durable gives us that for free"). The
// run is pi-durable's own pi.live document, present exactly while the conversation
// is busy; the daemon reads it and answers. A file of ours could outlive the run it
// describes and name work nobody is doing -- and it would only ever cover the runs
// THIS process happened to watch, where the daemon knows every one in its store.
const RUN_IN_FLIGHT_MAX_MS = 30 * 60 * 1000;

/** THE DAEMON'S OWN ANSWER ABOUT WHAT IS RUNNING (lane durable-shared, 2026-12-22).
 *
 * A run in flight belongs to the daemon, not to this process: pi-durable keeps it
 * in the conversation's own `pi.live` document, and pc-agentd's `list` reports it as
 * `running` with the daemon's turn id and the seq that turn started at. So the
 * question "is this thread's conversation busy, and where does its turn begin" is
 * asked, never remembered: nothing about a run is written to a file of ours, because
 * a file survives the run it describes.
 *
 * A daemon too old to answer this shape (no running/turnSeq) or one that cannot
 * answer at all has told us nothing, and the answer is "no run" — which is exactly
 * what this bridge did before it could ask.
 */
async function daemonRuns() {
  let answer;
  try {
    answer = await state.client.request("list", {});
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("list refused: " + String(error?.message ?? error) + "\n");
    return [];
  }
  const runs = [];
  for (const entry of Array.isArray(answer?.conversations) ? answer.conversations : []) {
    if (entry === null || typeof entry !== "object") continue;
    if (typeof entry.thread !== "string" || entry.thread === "") continue;
    if (typeof entry.conversation !== "string" || entry.conversation === "") continue;
    const fromSeq = Number.isInteger(entry.turnSeq) && entry.turnSeq > 0 ? entry.turnSeq : undefined;
    runs.push({
      threadId: entry.thread,
      conversation: entry.conversation,
      running: entry.running === true,
      turn: typeof entry.turn === "string" ? entry.turn : undefined,
      fromSeq,
    });
  }
  return runs;
}

/** The conversations a run is live on, right now: what a re-attach and the start
 * bound read. A daemon that names none has told us nothing to do. */
async function runningRuns() {
  return (await daemonRuns()).filter((run) => run.running === true);
}

/** rememberRun() takes the daemon's word about a run: from its list at start, or
 * from the turn.started that opened it on a watch. A record already held for the
 * thread is the same run restated (a re-watch replaying it) and keeps the seq it had
 * first, so a re-attach lands on the turn's own first frame. */
function rememberRun(threadId: any = undefined, entry: any = undefined) {
  if (typeof threadId !== "string" || threadId === "") return;
  if (entry === null || typeof entry !== "object" || typeof entry.turn !== "string" || entry.turn === "") return;
  const held = state.running.get(threadId);
  if (held !== undefined && held.turn === entry.turn) return;
  state.running.set(threadId, {
    conversation: String(entry.conversation ?? ""),
    turn: entry.turn,
    fromSeq: Number.isInteger(entry.fromSeq) && entry.fromSeq > 0 ? entry.fromSeq : 1,
  });
}

/** forgetRun() is the run ending, whatever ended it: a turn.completed, an idle, a
 * close this bridge sent, or a daemon that no longer names it. */
function forgetRun(threadId: any = undefined) {
  if (typeof threadId !== "string") return;
  state.running.delete(threadId);
}

/** runInFlight() is this thread having a run the daemon opened and did not end, as
 * this process last heard it: the entry it took back (see takeBackRun) or one
 * it saw begin on a watch. The start bound reads it, so a message queued behind a live
 * step is never failed as a wedge; and because an entry can be missing (a watch that
 * never opened, a run another process started), the bound's own expiry ASKS the daemon
 * once before it would speak. */
function runInFlight(threadId: any = undefined) {
  return state.running.has(threadId);
}

/** takeBackRun() asks the daemon whether the chat bb just opened here has a run going, and takes that run back:
 * the watch opens one frame before the turn's own turn.started, so the replay opens the turn in bb (turn.open with
 * the daemon's turn id), draws the tool call a restart cut and its settlement, the answer, and the boundary -- and
 * keeps streaming if the run is still going. An adopted record has the shape a helper's adopted turn has, so a steer
 * the person types lands in the live run.
 *
 * ONLY THE CHAT bb OPENED, never every run the daemon names. bb runs a bridge for each folder, and it writes a row of
 * a chat it has no session for into the one chat that bridge serves (its runtime-thread-identity.ts): a new chat then
 * showed another chat's work and its own message got no answer (2026-12-24). After a bb restart nobody is left out:
 * the server half's wake opens each chat whose run is still going.
 *
 * A daemon too old to know list, or one that refuses it, names no run: the chat then stays as it is. */
async function takeBackRun(threadId: any = undefined, record: any = undefined) {
  const held = () => state.turns.has(threadId) || state.watches.has(threadId);
  if (held()) return;
  const run = (await runningRuns()).find((candidate) => candidate.threadId === threadId && candidate.conversation === String(record.conversation));
  if (run === undefined || held()) return;
  state.turns.set(threadId, {
    turn: null,
    itemOpen: false,
    itemKey: null,
    text: "",
    messageCount: 0,
    openThought: undefined,
    boundarySent: false,
    requestId: null,
    adopted: true,
    submittedAt: Date.now(),
    stepSaid: false,
    noticeTimer: undefined,
    startTimer: undefined,
  });
  await openWatch(threadId, record, Math.max(0, Number(run.fromSeq) - 1));
  rememberRun(threadId, run);
  // AND THE PERSON IS TOLD THE RUN DID NOT STOP (debugging note 2026-12-23, "bb tells a person to retry a run that
  // never stopped"). A bb restart during a run leaves bb's OWN error row above the work that carried on -- "Thread
  // interrupted because the host daemon disconnected / Please retry the thread to continue" -- and that row is bb's,
  // so it stays. The one fact beside it is said here, once per reconnect (keptWorkingSaid), and only for a run the
  // daemon names as live: a run that ended while bb was away is not in its list, so nothing is claimed.
  //
  // NOT THE MODEL'S: a delta goes to bb's thread and to nobody else, so it cannot enter the conversation the harness
  // holds or move the prompt cache around it.
  if (!keptWorkingSaid(threadId, run.turn)) {
    sendDeltas(threadId, [{ kind: "provider.warning", summary: keptWorkingWords(), category: "general" }]);
  }
}

// --- plugin requests (W3, an earlier fix) ----------------------------------
//
// The agent asks for a plugin action; the OWNER decides. This half runs inside
// bb as pc-bb, so it is the only code that touches bb's own plugin table, and it
// does so in one order that cannot be reordered without failing the tests:
//
//   stage   copy the tree at the requested path into a private directory named
//           by the tree's own sha256, so what the owner approves is a fixed
//           fingerprint: an edit after the approval changes nothing, and the
//           next update is a new request with a new hash.
//   ask     raise a card in the thread through the plugin's own server artifact
//           (bb.ui.requestInput, reached over bb's loopback API as pc-bb). The
//           answer comes from bb's UI and never from the model: assistant text
//           and tool calls cannot approve anything.
//   execute only after the answer is Install, run bb's own CLI as pc-bb.
//   respond tell pc-agentd what happened, so the agent's tool result is the
//           truth about the owner's bb and not what the agent hoped.
//
// Nothing here installs before the answer. Install happens only after approval,
// so whether bb runs plugin code at install time does not matter.
const BB_CLI = process.env.PC_BB_CLI || "/usr/local/bin/bb";
// WHERE BB IS, when this host was given no word for it. On a slice the daemon's
// environment names both (pc-bb, loopback 38886, /var/lib/pc-bb), and a test
// harness names them with PC_BB_*. A bb that started a provider host without them
// — the pinned bb on a laptop does exactly that — leaves bb's own runtime file as
// the one place its URL is written down: <data-dir>/bb-app-runtime.json, whose
// serverUrl is the port bb really bound. Without this fallback every CLI call
// from the bridge (a helper's chat, the approval cards) dialled 38886 and failed.
function bbRuntime(): { url: string; dataDir: string } | undefined {
  const dirs = [process.env.PC_BB_DATA_DIR, process.env.BB_DATA_DIR, join(process.env.HOME ?? "", ".bb-data")].filter(
    (dir): dir is string => typeof dir === "string" && dir !== "",
  );
  for (const dir of dirs) {
    try {
      const doc = JSON.parse(readFileSync(join(dir, "bb-app-runtime.json"), "utf8"));
      if (typeof doc?.serverUrl === "string" && doc.serverUrl !== "") return { url: doc.serverUrl, dataDir: dir };
    } catch {
      // No runtime file there: the next place, or the default below.
    }
  }
  return undefined;
}
const RUNTIME = process.env.PC_BB_SERVER_URL === undefined ? bbRuntime() : undefined;
const BB_SERVER_URL = process.env.PC_BB_SERVER_URL || RUNTIME?.url || "http://127.0.0.1:38886";
const BB_DATA_DIR = process.env.PC_BB_DATA_DIR || RUNTIME?.dataDir || "/var/lib/pc-bb";
const STAGED_ROOT = process.env.PC_BB_STAGED_PLUGINS || join(BB_DATA_DIR, "staged-plugins");
// dev-zone-home ADR 2026-12-10: bb plugin and UI work is routed to ~/.bb, so a
// tree there may be staged too (pc-agentd's plugin.ts PLUGIN_ROOTS, the same
// list). Both are in the tenant home, which pc-bb reads through group pc.
const BB_AREA_ROOT = process.env.PC_BB_AREA || TENANT_HOME + "/.bb";
const PLUGIN_ROOTS = [PROJECTS_ROOT, BB_AREA_ROOT];
const PLUGIN_ID = "provider-pi-durable";
// The rendererId the app artifact registers as its pendingInteraction slot: the
// card only renders when the two agree (frontend-core-slots.md).
const APPROVAL_RENDERER = "plugin-approval";
// The caps one staged tree may take. A plugin is source plus assets; a tree over
// these is not one, and the caps are what keeps a staging copy from being a way
// to fill the slice's data volume — together with the root cap below, since a
// request stages before the owner answers.
// A cap may be TIGHTENED for a fixture and never loosened: the four staging
// caps read PC_BB_MAX_STAGED_* only when the value is below the shipped
// default, so a slice without an override keeps exactly the numbers below and
// no environment can raise one. The mutation harness proves the same rules on a
// 64-entry, 64 KiB tree instead of a 2048-entry, 8 MiB one, because the case's
// own IO — 72 MiB of payload trees, hashed and copied per run — was what reached
// the harness's per-case bound under the gate's load .
const tightenOnly = (name: any, shipped: any) => {
  const asked = Number(process.env[name] ?? "");
  return Number.isFinite(asked) && asked > 0 && asked < shipped ? asked : shipped;
};
const MAX_STAGED_FILES = tightenOnly("PC_BB_MAX_STAGED_FILES", 2048);
const MAX_STAGED_BYTES = tightenOnly("PC_BB_MAX_STAGED_BYTES", 8 * 1024 * 1024);
const MAX_STAGED_DEPTH = 16;
const MAX_STAGED_PATH = 240;
// The caps above bound ONE tree, in ENTRIES: a directory spends an inode and
// a path just as a regular file does, so it counts as one too (r2 RT3/F3).
// The staging root is bounded too, because a request stages before the owner
// answers: without a root cap, N requests nobody clicks would leave N x 8 MiB
// under the data dir (r1 RT3).
const MAX_STAGED_ROOT_FILES = tightenOnly("PC_BB_MAX_STAGED_ROOT_FILES", 8192);
const MAX_STAGED_ROOT_BYTES = tightenOnly("PC_BB_MAX_STAGED_ROOT_BYTES", 32 * 1024 * 1024);
// The reason a status carries is the ONE sentence the agent gets for it
// : a status word alone made every refusal look alike, so an
// agent retried a refused call for eighteen minutes. respond.reason is
// optional in the schema, so an older daemon ignores it and an older host sends
// none; the cap here is the schema's own maxLength.
const MAX_REASON_CHARS = 512;
const reasonText = (reason: any) => {
  const text = String(reason ?? "").replace(/\s+/g, " ").trim();
  return text.length > MAX_REASON_CHARS ? text.slice(0, MAX_REASON_CHARS) : text;
};
const mib = (bytes: any) => (bytes / (1024 * 1024)).toFixed(1);
// The staging root holds two kinds of tree, in two places (r2 F2):
//   .pending/<requestId>/  the copy the owner is being asked about. Keyed by
//                          the request, not by the fingerprint, so two
//                          requests for identical bytes never share one copy.
//   <name>-<hash>/         a tree the owner approved. bb 0.49.0 installs a
//                          path plugin IN PLACE and builds dist/ inside it, so
//                          this directory is the installed plugin's home for
//                          as long as bb's row lives: nothing here may delete
//                          or rename over it.
const PENDING_DIR = ".pending";
// The card's own bound (bb's default is ten minutes; the cap is seven days).
const APPROVAL_TIMEOUT_MS = 600000;
// One CLI call's bound: longer than the card, so an unanswered card answers
// declined instead of the CLI being killed underneath it.
const CLI_TIMEOUT_MS = 660000;

// What the agent may never touch, without a prompt. Two classes, both the
// release's: the plugins the converge installs and manages (the durable provider
// and every environment-* plugin), and the ones the slice role disables
// (the deployment role defaults/main.yml: the slice role_disabled_plugins). The
// second list is a copy, and the deployment's own test holds it EQUAL to the
// role's default, so a release that adds an id fails CI here instead of letting
// an agent re-enable it on a slice.
const CONVERGE_MANAGED = ["provider-pi-durable", "sites"];
const CONVERGE_MANAGED_PREFIXES = ["environment-"];
const CONVERGE_DISABLED = [
  "provider-pi",
  "provider-claude-code",
  "provider-codex",
  "provider-acp",
  "connect",
  "bb-account",
  "push-notifications",
  // bb's own harness (bb-plugin-bb--harness) behind the bbHarness experiment:
  // the slice disables it and forces the experiment off, so an agent may not
  // re-enable the provider that runs an agent inside the bb server on the slice
  // root. Its 0.49.0 predecessor in this list, bb--connect-next, left bb in
  // 0.51 and is gone with it.
  "bb--harness",
  // The browser the slice does not have : the plugin needs
  // a host with Chrome, so an agent may not re-enable it and promise a page it
  // cannot render.
  "browser-automation",
];
/** True when the agent may never touch this plugin id, with no card: one of
 * the release's own plugins (the durable provider, every environment-* one) or
 * one the release disables. The id tested is always the one the staged
 * package.json declares — the id bb installs under — never the directory name
 * the agent chose, so a renamed tree cannot slip a managed id past the list.
 * The tenant copy for this refusal is the tool description's own sentence
 * ("Plugins that are part of piercloud ... are refused without asking the
 * owner"), and since #1592 the answer also carries its own reason, so the agent
 * learns which guard stopped it instead of reading one sentence over four
 * classes. */
function refused(id: any = undefined) {
  return CONVERGE_MANAGED.includes(id)
    || CONVERGE_MANAGED_PREFIXES.some((prefix) => id.startsWith(prefix))
    || CONVERGE_DISABLED.includes(id);
}

/** The tree the request names, or null when it is not one this side may read:
 * absolute, inside one of PLUGIN_ROOTS, and a real directory (never a symlink, so a
 * planted link cannot make the staged copy read something else). */
function treeRoot(raw: any = undefined) {
  if (typeof raw !== "string" || raw === "" || raw.includes("\u0000")) return null;
  if (!raw.startsWith("/")) return null;
  if (raw.split("/").includes("..")) return null;
  const cleaned = raw.replace(/\/+$/, "");
  if (!PLUGIN_ROOTS.some((root) => cleaned.startsWith(root + "/"))) return null;
  try {
    if (!lstatSync(cleaned).isDirectory()) return null;
  } catch {
    return null;
  }
  return cleaned;
}

/** Walk the source tree once, copying every entry into 'dest' and building
 * the manifest of the COPIED bytes in the same read: "<kind> <sha256 of the
 * bytes, or -> <relative path>", entries sorted by the UTF-8 bytes of the
 * relative path. The fingerprint is the sha256 of that manifest — the same
 * definition bb's own artifactDigest uses (a sha256 over the built tree)
 * applied to the staged copy. One read serves the copy and the digest, so the
 * fingerprint always describes the bytes bb installs; the source is never
 * read a second time, so a writer of ~/projects cannot land bytes the
 * approved fingerprint does not name (r1 RT2/TM-1).
 *
 * lstat refuses a symlink or a special file before the open; O_NOFOLLOW on the
 * open refuses a link swapped in after the lstat (ELOOP) instead of following
 * it, O_NONBLOCK keeps a FIFO swapped in over the same window from blocking the
 * open — measured: openSync(fifo, O_RDONLY|O_NOFOLLOW) never returns, the same
 * open with O_NONBLOCK returns at once — and fstat on the descriptor then
 * refuses it, as it refuses every other non-file (r2 RT7).
 *
 * Every entry counts toward MAX_STAGED_FILES, a directory as much as a file:
 * the resource is an inode and a path, not a byte (r2 RT3/F3). */
function copyManifest(root: any = undefined, dest: any = undefined) {
  const lines: any = [];
  let bytes = 0;
  const walk = (dir: any, out: any, prefix: any, depth: any) => {
    if (depth > MAX_STAGED_DEPTH) throw new Error("the tree is nested deeper than " + String(MAX_STAGED_DEPTH) + " levels");
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      Buffer.compare(Buffer.from(a.name, "utf8"), Buffer.from(b.name, "utf8")),
    );
    for (const entry of entries) {
      // node_modules is the BUILD's, never the author's source: npm puts its
      // .bin shims there as symlinks, and a tree on a slice can carry the whole
      // directory as a link into a store, so a tree that installs perfectly was
      // refused for entries that are not part of what the author wrote. It is
      // skipped by NAME, before anything about it is read or followed: the
      // staged copy is the SOURCE, and the fingerprint describes exactly the
      // bytes bb is handed. Measured 2026-12-20 on the owner's slice: a plugin
      // tree with its own node_modules was refused (the four .bin shims are
      // symlinks), the same tree without it installed, loaded and rendered, so
      // the directory is not what a plugin needs from a staged copy.
      if (entry.name === "node_modules") continue;
      const relative = prefix === "" ? entry.name : prefix + "/" + entry.name;
      if (relative.length > MAX_STAGED_PATH) throw new Error("a path in the tree is longer than " + String(MAX_STAGED_PATH) + " characters");
      const full = join(dir, entry.name);
      // lstat, not stat: a symlink is refused here rather than followed, and a
      // device, socket or fifo is refused for the same reason.
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error("the tree carries a symlink at " + relative + "; a plugin tree may hold regular files and directories only");
      if (stat.isDirectory()) {
        if (lines.length >= MAX_STAGED_FILES) throw new Error("the tree holds more than " + String(MAX_STAGED_FILES) + " entries");
        lines.push({ kind: "d", digest: "-", relative });
        mkdirSync(join(out, entry.name), { mode: 0o700 });
        walk(full, join(out, entry.name), relative, depth + 1);
        continue;
      }
      if (!stat.isFile()) throw new Error("the tree carries something that is not a regular file at " + relative);
      bytes += stat.size;
      if (bytes > MAX_STAGED_BYTES) throw new Error("the tree is larger than " + String(MAX_STAGED_BYTES) + " bytes");
      if (lines.length >= MAX_STAGED_FILES) throw new Error("the tree holds more than " + String(MAX_STAGED_FILES) + " entries");
      let fd;
      try {
        fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      } catch (error: any) {
        if (error && error.code === "ELOOP") {
          throw new Error("the tree carries a symlink at " + relative + "; a plugin tree may hold regular files and directories only");
        }
        throw error;
      }
      let content;
      try {
        if (!fstatSync(fd).isFile()) throw new Error("the tree carries something that is not a regular file at " + relative);
        content = readFileSync(fd);
      } finally {
        closeSync(fd);
      }
      // A file that grew past its listed size lands more bytes than the cap
      // was checked against; count what was read, not what was listed.
      bytes += Math.max(0, content.length - stat.size);
      if (bytes > MAX_STAGED_BYTES) throw new Error("the tree is larger than " + String(MAX_STAGED_BYTES) + " bytes");
      writeFileSync(join(out, entry.name), content, { mode: 0o600 });
      lines.push({ kind: "f", digest: createHash("sha256").update(content).digest("hex"), relative });
    }
  };
  walk(root, dest, "", 0);
  if (lines.length === 0) throw new Error("the tree is empty");
  const text = lines.map((line: any) => line.kind + " " + line.digest + " " + line.relative + "\n").join("");
  // entries is the cap's unit; files is the card's ("N files", the design's
  // V10 sentence), which counts regular files only.
  return {
    hash: createHash("sha256").update(text).digest("hex"),
    entries: lines.length,
    files: lines.filter((line: any) => line.kind === "f").length,
    bytes,
  };
}

/** The id a staged copy declares — the id bb installs it under: the final
 * package-name component minus the bb-plugin- prefix (bb 0.49.0's own rule,
 * the plugin-authoring reference's "Plugin id"). Read from the staged copy,
 * never the source: the source can be rewritten between staging and the
 * install, the staged copy cannot (r1 RT1/TM-2). */
function declaredPluginId(dir: any = undefined) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  } catch {
    return null;
  }
  const name = manifest !== null && typeof manifest === "object" && typeof manifest.name === "string" ? manifest.name : "";
  const component = name.slice(name.lastIndexOf("/") + 1);
  const id = component.startsWith("bb-plugin-") ? component.slice("bb-plugin-".length) : component;
  return id === "" ? null : id;
}

/** A pending copy that no request in this process is holding. The cap and the
 * sweep below both read it: a copy whose request already answered (a failure is
 * one) is residue, and counting it charged the next request for a card nobody
 * could see (#1592). "In flight" and "answered" are two different sets on
 * purpose — markAnswered keeps the id forever for the dedup, and that set
 * cannot say whether a copy still has a reader. */
/** What the staging root's PENDING area already holds, in entries, bytes and
 * pending copies.
 * One entry is one lstat'd child of any kind, a directory included: a
 * directory spends an inode and a path, and counting only regular files left
 * the cap blind to a tree of empty directories (r2 RT3/F3).
 *
 * Approved trees are NOT counted. Each one needed the owner's own click, so
 * the agent cannot use them to fill the root, and counting them refused a
 * request with "they have not answered earlier requests" after a string of
 * requests the owner HAD answered (r2 RT6). */
function stagedUsage() {
  const held = { files: 0, bytes: 0, copies: 0 };
  const pendingRoot = join(STAGED_ROOT, PENDING_DIR);
  let requests;
  try {
    requests = readdirSync(pendingRoot, { withFileTypes: true });
  } catch {
    return held; // no pending area yet: nothing is held
  }
  for (const request of requests) {
    if (!request.isDirectory()) continue;
    held.copies += 1;
    const walk = (at: any) => {
      for (const child of readdirSync(at, { withFileTypes: true })) {
        const full = join(at, child.name);
        const stat = lstatSync(full);
        held.files += 1;
        if (stat.isDirectory()) {
          walk(full);
          continue;
        }
        held.bytes += stat.size;
      }
    };
    walk(join(pendingRoot, request.name));
  }
  return held;
}

/** Copy the tree into <STAGED_ROOT>/.pending/<requestId>, pc-bb only 0700,
 * and return the pending path, the path the approved bytes would occupy, the
 * fingerprint and the id the copy declares. The copy is built under a private
 * name and renamed once complete, so a pending copy is always a whole tree,
 * and the owner's approval names bytes that cannot change afterwards.
 *
 * The pending copy is keyed by the request, not by the fingerprint: two
 * requests for identical bytes are two copies, so one decline cannot delete
 * the other's pending tree before its approval installs it. */
function stage(name: any = undefined, path: any = undefined, requestId: any = undefined) {
  const root = treeRoot(path);
  if (root === null) throw new Error("the plugin tree must be a directory under " + PLUGIN_ROOTS.join(" or "));
  mkdirSync(STAGED_ROOT, { recursive: true, mode: 0o700 });
  chmodSync(STAGED_ROOT, 0o700);
  const pendingRoot = join(STAGED_ROOT, PENDING_DIR);
  mkdirSync(pendingRoot, { recursive: true, mode: 0o700 });
  chmodSync(pendingRoot, 0o700);
  // Residue, never a staged tree: a copy interrupted before its rename, and a
  // pending copy whose request is not in flight in this process (a dead
  // process's leftovers — a restarted bridge restages any request it replays,
  // so the sweep loses nothing).
  for (const entry of readdirSync(STAGED_ROOT, { withFileTypes: true })) {
    if (entry.name.startsWith(".staging-")) rmSync(join(STAGED_ROOT, entry.name), { recursive: true, force: true });
  }
  for (const entry of readdirSync(pendingRoot, { withFileTypes: true })) {
    // A copy whose request is not in flight has no live card: the request that
    // staged it answered (installed, refused, declined or failed) and the
    // answer drops the copy. What is left is residue — a bridge that died
    // between the rename and its answer — and sweeping it BEFORE the cap below
    // is what keeps a run of failures from charging the next request (#1592).
    if (state.pluginInFlight.has(entry.name)) continue;
    rmSync(join(pendingRoot, entry.name), { recursive: true, force: true });
  }
  const tmp = join(STAGED_ROOT, ".staging-" + randomBytes(8).toString("hex"));
  mkdirSync(tmp, { mode: 0o700 });
  try {
    const tree = copyManifest(root, tmp);
    // The root's own cap, counted over the pending copies already held. A
    // request that would push the root past it is refused before the card, not
    // after N of them.
    const held = stagedUsage();
    // The counts are IN the refusal: the agent's tree passed every per-tree cap
    // and this one is not a property of the tree at all (#1592), so the two
    // numbers and the number of copies are the only way it can tell.
    const copies = String(held.copies) + (held.copies === 1 ? " pending copy" : " pending copies") + " they have not answered";
    if (held.files + tree.entries > MAX_STAGED_ROOT_FILES) {
      throw new Error("the staging area holds more than " + String(MAX_STAGED_ROOT_FILES) + " entries: " + String(held.files) + " are held by " + copies + ", so this tree of " + String(tree.entries) + " does not fit");
    }
    if (held.bytes + tree.bytes > MAX_STAGED_ROOT_BYTES) {
      throw new Error("the staging area is larger than " + mib(MAX_STAGED_ROOT_BYTES) + " MB: " + mib(held.bytes) + " of " + mib(MAX_STAGED_ROOT_BYTES) + " MB is held by " + copies + ", so this tree of " + mib(tree.bytes) + " MB does not fit");
    }
    const pending = join(pendingRoot, requestId);
    // Only this request's own pending copy, and only under .pending: nothing
    // installed ever lives there.
    rmSync(pending, { recursive: true, force: true });
    renameSync(tmp, pending);
    return {
      pending,
      approved: join(STAGED_ROOT, name + "-" + tree.hash),
      hash: tree.hash,
      files: tree.files,
      bytes: tree.bytes,
      pluginId: declaredPluginId(pending),
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true }); // a no-op once renamed away
  }
}

/** Promote an approved pending copy to the tree bb installs: one rename on the
 * same filesystem, so the approved bytes are the hashed bytes.
 *
 * A tree for these bytes already exists when an earlier request installed
 * them — the fingerprint is deterministic, so <name>-<hash> is the same path.
 * bb 0.49.0 installs a path plugin in place and builds dist/ inside it, so the
 * existing tree is the LIVE plugin's home: it is kept, and only this request's
 * pending copy is removed (r2 F2). Nothing here ever removes or renames over
 * an approved tree. */
function promote(tree: any = undefined) {
  if (existsSync(tree.approved)) {
    rmSync(tree.pending, { recursive: true, force: true });
    return tree.approved;
  }
  renameSync(tree.pending, tree.approved);
  return tree.approved;
}

/** The home the bb CLI resolves its own data dir from (see bbCli). */
function cliHome(): string {
  const home = process.env.HOME;
  if (typeof home === "string" && home !== "" && BB_DATA_DIR.startsWith(home + "/")) return home;
  return BB_DATA_DIR;
}

/** One bb CLI call as pc-bb against loopback. Kept for the plugin rpc call
 * that raises the approval card; the install/enable/disable/uninstall verbs
 * moved to bbApi below, because this same CLI silently no-ops for them in
 * pc-bb's sandboxed environment (#450). */
function bbCli(args: any = undefined, timeoutMs: any = undefined, cwd: any = undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      BB_CLI,
      args,
      {
        // HOME is where bb's own data lives: the data dir itself on a slice
        // (pc-bb's home is /var/lib/pc-bb), and the user's home when the data dir
        // sits under it (a laptop's ~/.bb-data), because that is where the CLI
        // looks for it and for the local access token.
        env: { ...process.env, HOME: cliHome(), BB_SERVER_URL },
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
        // The thread's own workspace when a caller has one: bb's plugins resolve
        // the project and the task tracker from the directory they run in, so a
        // command lands where the agent's work is instead of in the server's cwd.
        ...(typeof cwd === "string" && cwd !== "" ? { cwd } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message).trim().split("\n").slice(-3).join(" ");
          reject(new Error("bb " + args.slice(0, 2).join(" ") + " failed: " + detail));
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

/** bb's own plugin table — the ids bb has and whether each is on — read the
 * way the verbs are written, over its own HTTP API. null means the read did not
 * answer, which is never the same claim as "the plugin is gone": a request is
 * never answered or refused because a read failed. */
async function pluginRows(): Promise<any[] | null> {
  let listed: any;
  try {
    listed = await bbApi("GET", "/api/v1/plugins");
  } catch {
    return null;
  }
  if (listed === null || typeof listed !== "object" || !Array.isArray(listed.plugins)) return null;
  return listed.plugins
    .filter((row: any) => row !== null && typeof row === "object")
    .map((row: any) => ({ id: String(row.id ?? ""), enabled: row.enabled === true }));
}

/** The status a request would answer if its action were ALREADY DONE in bb's
 * table, or null when the action still has work in it. Removing an id bb does
 * not have, and turning off an id that is absent or already off, change
 * nothing: a card for those asks the owner to decide work that is finished,
 * and it used to sit there for its whole ten-minute bound (#1888 — the tenant
 * removed the plugin over the API while the card was up). The read is bb's own
 * table, so every route to it counts, the plugin panel and bb's API included. */
function alreadySettled(action: string, name: string, rows: any[] | null): string | null {
  if (rows === null) return null;
  const row = rows.find((entry: any) => entry.id === name);
  if (action === "uninstall") return row === undefined ? "uninstalled" : null;
  if (action === "disable") return row === undefined || row.enabled === false ? "disabled" : null;
  return null;
}

/** Ask the owner, through the plugin's own server artifact. The card is raised
 * by bb.ui.requestInput there (the host context has no ui), reached over bb's
 * loopback API by the plugin's own rpc method: one hop, as pc-bb, and the answer
 * comes back to this call. */
async function askOwner(threadId: any = undefined, request: any = undefined, tree: any = undefined) {
  const input = {
    threadId,
    conversation: threadRecord(threadId)?.conversation ?? "",
    requestId: request.requestId,
    action: request.action,
    name: request.name,
    files: tree === null ? 0 : tree.files,
    bytes: tree === null ? 0 : tree.bytes,
    hash: tree === null ? "" : tree.hash,
  };
  // The wait is the card's own: pluginRpc holds the socket for CLI_TIMEOUT_MS, which is longer than
  // the card's ten minutes. The CLI used to carry this call and died at undici's 300 s default, so a
  // tap that came five minutes late failed the install (#54).
  try {
    let answer: any = await pluginRpc(PLUGIN_ID, "plugin.approval", input, CLI_TIMEOUT_MS);
    if (answer === null || typeof answer !== "object") throw new Error("the approval call answered nothing");
    if (answer.outcome === "cancelled") {
      // A card the artifact withdrew because its target was already gone is not
      // a decline: nobody was asked, and the status it names is the verb's own
      // answer (#1888).
      const settled = answer.status === "uninstalled" || answer.status === "disabled" ? answer.status : null;
      return { approved: false, reason: String(answer.reason ?? "cancelled"), status: settled, interrupted: answer.reason === "interrupted" };
    }
    return { approved: answer.decision === "install", reason: String(answer.decision ?? "declined"), record: answer.record };
  } catch (error: any) {
    // Whatever went wrong, the agent's whole view of it is this message: no transport detail is
    // dressed up as an answer about the plugin.
    throw new Error(String(error && error.message ? error.message : error));
  }
}

/** One bb API call as pc-bb against the same loopback surface the CLI
 * reached: the API bb's own UI drives, admitted for this uid by the same nft
 * table. bb 0.49.0's CLI silently no-ops for the plugin verbs in pc-bb's
 * sandboxed environment — RC 0, zero output, nothing installed (#450) — so an
 * approved card installed nothing at all. A non-2xx is thrown, never read as
 * a success. */
async function bbApi(method: any = undefined, url: any = undefined, body: any = undefined) {
  const response = await fetch(BB_SERVER_URL + url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error("bb API " + method + " " + url + " answered " + response.status + ": " + text.slice(0, 200));
  try { return JSON.parse(text); } catch { return text; }
}

/** How an approved act ended, for the queue every app reads (questions.ts). Best effort: the agent gets its own answer. */
async function tellOutcome(decision: any, worked: boolean, text: string) {
  if (typeof decision.record !== "string" || decision.record === "") return;
  const said = reasonText(text).slice(0, 512);
  await state.client.request("question", {
    do: worked ? "done" : "failed",
    record: decision.record,
    text: said !== "" ? said : worked ? "Done." : "It did not work.",
  }).catch(() => undefined);
}

/** The card that is up for this question, or the one `raise` puts up. A card can end because the request it was raised for
 * is over (the agent asked again, and only the newer request counts): whoever joined it then asks on a card of its own. */
async function oneCard(key: string, raise: () => Promise<any>): Promise<any> {
  for (let up = state.cards.get(key); up !== undefined; up = state.cards.get(key)) {
    const decision: any = await up;
    if (decision.interrupted !== true) return decision;
  }
  const card = raise().finally(() => {
    if (state.cards.get(key) === card) state.cards.delete(key);
  });
  state.cards.set(key, card);
  return card;
}

/** Run the action bb's plugin API performs, once the owner has said Install.
 * The install names the PROMOTED tree (tree.installed), never the pending
 * copy: the pending copy is gone by then, and the promoted tree is the one
 * the fingerprint describes. */
async function execute(request: any = undefined, tree: any = undefined) {
  const name = request.name;
  if (request.action === "install" || request.action === "update") {
    await bbApi("POST", "/api/v1/plugins/install", { source: "path:" + tree.installed });
    await bbApi("POST", "/api/v1/plugins/" + encodeURIComponent(name) + "/enable", {});
    return;
  }
  if (request.action === "disable") {
    await bbApi("POST", "/api/v1/plugins/" + encodeURIComponent(name) + "/disable", {});
    return;
  }
  if (request.action === "uninstall") {
    await bbApi("DELETE", "/api/v1/plugins/" + encodeURIComponent(name));
    return;
  }
  throw new Error("no such action " + request.action);
}

/** One plugin RPC call as pc-bb against loopback, with a bound of its own.
 *
 * "bb plugin rpc call" cannot carry the approval card's wait: the CLI's HTTP client is undici, whose
 * DEFAULT headers timeout is 300 s, while the card's own window is ten minutes
 * (APPROVAL_TIMEOUT_MS) and this file's CLI bound is eleven (CLI_TIMEOUT_MS). An owner who taps
 * between five and ten minutes after the card appears therefore failed the whole install with
 * "Error: fetch failed: Headers Timeout Error" and NOTHING installed — measured on tutto 2026-12-18,
 * twice, 5 m 35 s and 6 m 16 s after the card was raised. The wait belongs to the card, not to a
 * client, so the call is made here over the same loopback surface bbApi already uses for the verbs,
 * with the socket held open for as long as the card itself may last. */
function pluginRpc(pluginId: string, method: string, input: any, timeoutMs: number = CLI_TIMEOUT_MS): Promise<any> {
  return new Promise((resolve, reject) => {
    const url = BB_SERVER_URL + "/api/v1/plugins/" + encodeURIComponent(pluginId) + "/rpc/" + encodeURIComponent(method);
    const body = JSON.stringify(input === undefined ? null : input);
    const req = httpRequest(
      url,
      {
        method: "POST",
        timeout: timeoutMs,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      (res: any = undefined) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          const status = Number(res.statusCode || 0);
          if (status < 200 || status >= 300) {
            reject(new Error("bb answered " + method + " with " + status + ": " + text.slice(0, 200)));
            return;
          }
          let parsed: any;
          try {
            parsed = JSON.parse(text);
          } catch {
            reject(new Error("the " + method + " call did not answer JSON"));
            return;
          }
          if (parsed && parsed.ok === false) {
            reject(new Error("bb refused " + method + ": " + JSON.stringify(parsed.error === undefined ? parsed : parsed.error).slice(0, 200)));
            return;
          }
          resolve(parsed && parsed.ok === true && parsed.result !== undefined ? parsed.result : parsed);
        });
      },
    );
    // A socket that goes quiet for the whole bound is the card nobody answered: say that, in words
    // the owner can act on, instead of passing a transport error up as the tool's answer.
    req.on("timeout", () => {
      req.destroy(new Error("the install card was not answered within " + Math.round(timeoutMs / 60000) + " minutes, so nothing was installed: ask again and tap the card while it is fresh"));
    });
    req.on("error", (error: any) => reject(error));
    req.end(body);
  });
}

// --- shared-space sender (lane member-frame) --------------------------------
//
// A shared space (pc-attribution's marker and /space answering more than one
// member) gets its messages framed by pc-agentd, never here: this bridge reads
// the space's members and the authenticated sender and puts them on submit and
// steer as the optional `space` field, and pc-agentd writes the
// <message from="…" member-id="…"> frame and the space prompt section.
//
// The identity is the sender's own page stamp: pc-attribution's POST /stamp is
// made by the member's browser through the gate (oauth2-proxy's
// X-Forwarded-Preferred-Username), never by message text and never by this
// bridge. bb's turn/start names the turn by clientRequestId, not the timeline
// row id; the row id is bb's own `<threadId>:user-seed:<seq>` where seq is the
// client/turn/requested event carrying that requestId, so the lookup is bb's
// events API. The stamp lands a moment after the message appears (the sender's
// page stamps when it renders the row), so the read waits up to
// SPACE_SENDER_WAIT_MS; past that the sender is omitted and pc-agentd frames
// the message as member-id="unknown", never guessing the owner.
//
// A dedicated slice (no shared marker) makes no call at all: the frames, their
// cost and the cached prompt stay exactly what they were.
const ATTRIBUTION_PLUGIN = "pc-attribution";
const SHARED_MARKER = process.env.PC_SHARED_MARKER || "/opt/pc-bb/plugins/pc-attribution/shared";
const SPACE_SENDER_WAIT_MS = tightenOnly("PC_SPACE_SENDER_WAIT_MS", 2500);
const SPACE_TURN_EVENT_WAIT_MS = 1000;
const SPACE_POLL_MS = 50;
const SPACE_MEMBERS_MAX = 32;
const SPACE_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SPACE_THREAD = /^thr_[23456789abcdefghijkmnpqrstuvwxyz]{10}$/;

/** True only when the slice carries pc-attribution's shared marker (a shared
 * space); a dedicated slice never asks bb anything. */
function sharedSpaceMarker(): boolean {
  try { return readFileSync(SHARED_MARKER, "utf8").trim() === "shared"; } catch { return false; }
}

/** Whether this bb is a shared space, for the rule that an agent writes to nobody else's chat. The marker alone says it:
 * pc-attribution's members are only the ones it has seen. A marker that is there and can't be read counts as shared. */
function sharedWithOthers(): boolean {
  try {
    return readFileSync(SHARED_MARKER, "utf8").trim() === "shared";
  } catch (error: any) {
    return error?.code !== "ENOENT" && error?.code !== "ENOTDIR";
  }
}

async function bbReadJson(url: string, timeoutMs: number): Promise<any> {
  const response = await fetch(BB_SERVER_URL + url, { signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  if (!response.ok) throw new Error("bb API GET " + url + " answered " + String(response.status));
  return JSON.parse(text);
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** The timeline row id of the message whose turn bb named by clientRequestId:
 * bb's own `<threadId>:user-seed:<seq>` grammar, from the client/turn/requested
 * event that carries the same requestId. Undefined when bb cannot name one
 * (a non-timeline thread id, an event that never arrived) — no guess. */
async function memberMessageId(threadId: any = undefined, clientRequestId: any = undefined): Promise<string | undefined> {
  if (typeof threadId !== "string" || !SPACE_THREAD.test(threadId)) return undefined;
  if (typeof clientRequestId !== "string" || clientRequestId === "") return undefined;
  const url = "/api/v1/threads/" + encodeURIComponent(threadId) + "/events?types=client%2Fturn%2Frequested&order=desc&limit=100";
  const started = Date.now();
  for (;;) {
    try {
      const rows = await bbReadJson(url, 3000);
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.data?.requestId !== clientRequestId) continue;
        const seq = Number(row?.seq);
        if (!Number.isInteger(seq) || seq < 0) continue;
        const messageId = threadId + ":user-seed:" + String(seq);
        if (/^thr_[23456789abcdefghijkmnpqrstuvwxyz]{10}:user-seed:(0|[1-9][0-9]{0,15})$/.test(messageId)) return messageId;
      }
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("member-frame: events read failed: " + String(error?.message ?? error) + "\n");
    }
    if (Date.now() - started >= SPACE_TURN_EVENT_WAIT_MS) return undefined;
    await sleep(SPACE_POLL_MS);
  }
}

/** The authenticated alias pc-attribution stamped for one message row, or
 * undefined when none lands inside SPACE_SENDER_WAIT_MS. A value that is not
 * a member alias is refused, never repaired. */
async function stampedMember(messageId: string): Promise<string | undefined> {
  const url = "/api/v1/plugins/" + ATTRIBUTION_PLUGIN + "/http/attribution?messageId=" + encodeURIComponent(messageId);
  const started = Date.now();
  for (;;) {
    try {
      const answer = await bbReadJson(url, 2000);
      const alias = answer?.alias;
      if (typeof alias === "string" && SPACE_ALIAS.test(alias)) return alias;
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("member-frame: attribution read failed: " + String(error?.message ?? error) + "\n");
    }
    if (Date.now() - started >= SPACE_SENDER_WAIT_MS) return undefined;
    await sleep(SPACE_POLL_MS);
  }
}

/** The optional space field for one turn's submit or steer: undefined on a
 * dedicated slice or a one-member space (the frames stay byte-identical), else
 * `{ members, sender? }` where sender is only ever pc-attribution's gate stamp
 * for this turn's message row. */
async function memberSpace(threadId: any = undefined, clientRequestId: any = undefined): Promise<any> {
  if (!sharedSpaceMarker()) return undefined;
  let answer: any;
  try {
    answer = await bbReadJson("/api/v1/plugins/" + ATTRIBUTION_PLUGIN + "/http/space", 2000);
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("member-frame: /space read failed: " + String(error?.message ?? error) + "\n");
    return undefined;
  }
  if (answer === null || typeof answer !== "object" || answer.shared !== true || !Array.isArray(answer.members)) return undefined;
  const members = [...new Set(answer.members.filter((name: any) => typeof name === "string" && SPACE_ALIAS.test(name)))].sort().slice(0, SPACE_MEMBERS_MAX);
  if (members.length < 2) return undefined;
  const messageId = await memberMessageId(threadId, clientRequestId);
  const sender = messageId === undefined ? undefined : await stampedMember(messageId);
  return sender === undefined ? { members } : { members, sender };
}

/** The status a successful action answers: its own verb, never "installed"
 * for a disable or an uninstall — the tool's sentence is the model's whole
 * view of what the owner's bb did (r1 F1). */
const STATUS_FOR_ACTION: Record<string, any> = { install: "installed", update: "installed", disable: "disabled", uninstall: "uninstalled" };

/** The whole request, from the committed event to the answer pc-agentd commits
 * as the tool result. Every exit answers: a request that cannot be staged, is
 * refused, is declined or fails is still one respond, so the agent is never left
 * waiting on a card nobody will raise. */
async function handlePluginRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    action: String(event.action ?? ""),
    name: String(event.name ?? ""),
    path: String(event.path ?? ""),
  };
  // Every exit answers a reason with its status (#1592): the status alone left
  // the agent guessing which of four classes fired, and a refusal that reads as
  // a success is a call it retries instead of reporting.
  const answer = async (status: any, hash: any, reason: any) => {
    await state.client.request("respond", {
      conversation: record.conversation,
      requestId: request.requestId,
      status,
      name: request.name === "" ? "unknown" : request.name,
      hash: hash ?? "",
      reason: reasonText(reason),
    });
    // Only once the daemon has committed the result: a crash before this line
    // leaves the request answerable, a crash after it leaves it answered.
    markAnswered(request.requestId);
  };
  if (answered(request.requestId)) return;
  // In flight from here: a second copy of the same event (a re-watch racing the
  // first) must not stage or ask again while the first is waiting.
  state.pluginRequests.add(request.requestId);
  // In flight until the answer is committed, so the sweep in stage() keeps this
  // request's pending copy and drops every copy with no live card.
  state.pluginInFlight.add(request.requestId);
  let tree: any = null;
  try {
    if (refused(request.name)) {
      await answer("refused", "", "the id " + request.name + " is one the release manages or disables, so bb asks them about none of them");
      return;
    }
    if (request.action === "install" || request.action === "update") {
      tree = stage(request.name, request.path, request.requestId);
      // The refusal list, the card and the install all key on the id the
      // STAGED package.json declares — the id bb installs under — never the
      // directory's basename the agent chose. The design is silent on a tree
      // that declares one id under another directory's name, so a mismatch
      // (or no declaration at all) is refused: fail closed (r1 RT1/TM-2).
      if (tree.pluginId === null || tree.pluginId !== request.name || refused(tree.pluginId)) {
        // This request's own pending copy: never installed, so nothing reads it.
        rmSync(tree.pending, { recursive: true, force: true });
        await answer("refused", "", tree.pluginId === null
          ? "the staged package.json declares no plugin id, so nothing says which plugin bb would install"
          : tree.pluginId !== request.name
            ? "the staged package.json declares the id " + tree.pluginId + ", not " + request.name
            : "the staged package.json declares " + tree.pluginId + ", which the release manages or disables");
        return;
      }
    }
    // A question whose answer is already in bb's table is not asked (#1888):
    // the id was removed (or turned off) by another route — bb's own plugin
    // panel, or the tenant's API — while this request was on its way, and a
    // card for it asks the owner to decide work that is finished. It sat there
    // for its whole bound instead, because nothing withdrew it and nothing
    // could: the answer the agent needed was "already done".
    // Only the two verbs that can be already done are read first: an install or
    // an update of the same bytes is still a question, so its card is raised
    // without a read that could only agree.
    const canBeSettled = request.action === "uninstall" || request.action === "disable";
    const settled = canBeSettled ? alreadySettled(request.action, request.name, await pluginRows()) : null;
    if (settled !== null) {
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      await answer(settled, "", "the plugin " + request.name + " was already "
        + (settled === "uninstalled" ? "gone from" : "off in")
        + " bb's plugin table, so there was nothing left to do and no card was shown");
      return;
    }
    // One question, one card (#1888): a second request naming the same thread,
    // verb, id and fingerprint waits on the card already up instead of raising
    // its own. The owner answered a question, not a request, so both requests
    // read that one answer.
    const cardKey = [threadId, request.action, request.name, tree === null ? "" : tree.hash].join("\u0000");
    const decision = await oneCard(cardKey, () => askOwner(threadId, request, tree));
    if (!decision.approved) {
      // Nothing was installed, so THIS REQUEST'S pending copy has no reader and
      // is removed. An approved tree for the same bytes is never touched: it is
      // the installed plugin's home, and a declined or unanswered card must not
      // uninstall a plugin the owner already approved (r2 F2).
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      if (decision.status !== null && decision.status !== undefined) {
        await answer(decision.status, "", "the plugin " + request.name + " was already "
          + (decision.status === "uninstalled" ? "gone from" : "off in")
          + " bb's plugin table, so the card resolved itself and nothing was asked");
        return;
      }
      await answer("declined", "", /^declined?$/.test(decision.reason)
        ? "they chose Decline on the card"
        : "the card was cancelled or ran out unanswered");
      return;
    }
    // The owner said Install: one rename makes the approved bytes the tree bb
    // installs. An existing tree for the same fingerprint is kept as it is.
    try {
      if (tree !== null) (tree as any).installed = promote(tree);
      await execute(request, tree);
    } catch (error: any) {
      await tellOutcome(decision, false, String(error?.message ?? error));
      throw error;
    }
    await tellOutcome(decision, true, "Done.");
    await answer(STATUS_FOR_ACTION[request.action] ?? "installed", tree === null ? "" : tree.hash, "they approved the card");
  } catch (error: any) {
    const message = String((error && error.message) || error);
    // The refusal copy is the owner's, not a stack trace: a request that never
    // reached a card answers refused, and one that failed after the answer
    // answers failed.
    if (/must be a directory under|symlink|not a regular file|larger than|more than|nested deeper|is empty|longer than/.test(message)) {
      // A refused tree was copied but never installed: drop this request's
      // pending copy, and nothing else (an approved tree is not this exit's).
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      await answer("refused", "", message).catch(() => undefined);
    } else {
      // A FAILED request drops its pending copy exactly as a refused or a
      // declined one does (#1592): the answer has already gone, so nothing can
      // read it, and leaving it held the next request against the staging
      // root's cap for a card the owner never saw. After an approval the copy is
      // already promoted, so this removes nothing the install needs.
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      await answer("failed", "", message).catch(() => undefined);
    }
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("plugin request failed: " + message + "\n");
  } finally {
    state.pluginInFlight.delete(request.requestId);
  }
}

// --- pi packages (t875, owner ruling 2026-12-18; the door since 2026-12-24) -------------------------
//
// The agent asked its harness to install ONE pi package into the person's own ~/.pi/agent. pc-agentd committed
// pi.package-request BEFORE anything waited (its pipkg.ts), so the request exists whether or not this process is up;
// this bridge is the party that asks the person, and it answers with the pi-package-result op.
//
// WHAT THIS SIDE NO LONGER DOES, AND WHY (2026-12-24). It used to fetch the registry's document, fetch the tarball,
// hash it, keep a copy under the plugin's data dir, and run a root helper through "sudo -n" — its own opinion of
// what a yes would install, behind a grant pc-bb's own unit refused (pc-tenant #6719). The bytes are pc-acts' now:
// one root service of the slice that Pi Roam's package card already asks, which resolves the package, hashes the
// bytes it read, installs exactly those and writes the receipt the converge's gate re-verifies (src/acts.ts). So a
// piercloud has one resolver, one hasher and one installer, and this file carries the question and the answer.
//
// A PIERCLOUD WITH NO DOOR ASKS NOTHING. pc-acts is laid by the slice's Pi Roam role today, so a slice without Pi
// Roam has none (pc-tenant ansible/group_vars/all.yml:438 gates that role on slice_piroam_aliases). Such a slice
// gets ONE plain sentence and NO card: a question whose yes could do nothing is worse than no question.
const MAX_PI_SOURCE_CHARS = 320;
// The card is asked and then POLLED (the sites card's shape, and the fix the plugin card needed too, #54): no HTTP
// request may last as long as a card, because bb's CLI transport dies at undici's 300 s headersTimeout while a card
// lives ten minutes. These three bounds are all short — a raise, a poll, and the gap between polls — and the card's
// own expiresAt is the wait.
/** How many of a chat's install lines are kept above its composer (the newest win; see drawPackageLine). */
const PACKAGE_LINES_KEPT = 3;
const PI_CARD_RAISE_TIMEOUT_MS = 20000;
const PI_CARD_POLL_TIMEOUT_MS = 20000;
const PI_CARD_POLL_INTERVAL_MS = 2000;

/** A short sleep the ask loop owns. Unref'd: a pending poll must never be the reason this process stays alive. */
function piSleep(ms: number = 0) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof (timer as any).unref === "function") (timer as any).unref();
  });
}

/** The package a person's own words name, as far as a sentence can tell: npm's prefix off, and the version after
 *  the last "@" off. Only ever used to CHOOSE A SENTENCE about something the agent asked for — never to resolve. */
function piPackageWord(source: string = ""): string {
  const bare = source.trim().replace(/^npm:/, "").replace(/(.)@.*$/, "$1");
  return /^[@a-zA-Z0-9._/-]{1,214}$/.test(bare) ? bare : "";
}

/** The lines on one thread's composer, oldest first, as the app artifact draws them. */
function packageLinesOf(threadId: any = undefined) {
  const held = state.packageLines.get(threadId);
  return held === undefined ? [] : [...held.values()];
}

/** Put one package's line above the person's composer, replacing what that request said before: "installing",
 *  then what came of it. bb folds a finished turn's work into one row, so a line that lives only in the transcript
 *  is a line nobody reads; the thread's own state is where bb hands it to every page of the app. */
function drawPackageLine(threadId: any = undefined, line: any = undefined) {
  if (line === null || typeof line !== "object") return;
  let held = state.packageLines.get(threadId);
  if (held === undefined) {
    held = new Map();
    state.packageLines.set(threadId, held);
  }
  (held as Map<string, any>).set(String(line.requestId), line);
  // A chat that asked for packages four times would stack four lines over its composer: the newest few are kept, and
  // what a dropped one said is still in the transcript as bb's own row for the approval.
  const kept = packageLinesOf(threadId).slice(-PACKAGE_LINES_KEPT);
  state.packageLines.set(threadId, new Map(kept.map((one: any) => [one.requestId, one])));
  sendDeltas(threadId, [{ kind: "extension.state", extensionKind: PACKAGE_KIND, payload: { lines: kept } }]);
}

/** The owner's answer to one card: raise ONCE and return, then read the card's own record in short calls until it
 * closes.
 *
 * A transport failure is a fact about the pipe, never an answer about the card: it does not end the ask, and the
 * loop only gives up when the card's own expiry plus one poll bound has passed. The one answer that says no card
 * was shown is the server's own "refused" state, which it returns BEFORE raising.
 *
 * WHAT CROSSES IS pc-acts' ANSWER, WORD FOR WORD: the name, the version, the fingerprint, the size, how many
 * packages come with it, who published it and what it replaces. This side composed those itself until 2026-12-24
 * and could not: it never had the bytes. */
async function askPiPackageOwner(threadId: string = "", requestId: string = "", facts: any = undefined) {
  const input = {
    threadId,
    conversation: threadRecord(threadId)?.conversation ?? "",
    requestId,
    name: facts.name,
    version: facts.version,
    integrity: facts.integrity,
    bytes: facts.bytes,
    needs: facts.needs,
    by: facts.by,
    replaces: facts.replaces,
  };
  let raised = false;
  // A window for the first answer, until the card states its own expiry.
  let deadline = Date.now() + APPROVAL_TIMEOUT_MS + PI_CARD_POLL_TIMEOUT_MS;
  while (true) {
    let answer: any = null;
    try {
      answer = raised
        ? await pluginRpc(PLUGIN_ID, "pi.package.approvalState", { requestId }, PI_CARD_POLL_TIMEOUT_MS)
        : await pluginRpc(PLUGIN_ID, "pi.package.approval", input, PI_CARD_RAISE_TIMEOUT_MS);
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) {
        process.stderr.write("pi package card " + requestId + ": " + String(error?.message ?? error) + "\n");
      }
    }
    let wait = PI_CARD_POLL_INTERVAL_MS;
    if (answer !== null && typeof answer === "object") {
      const cardState = String(answer.state ?? "");
      if (cardState === "refused") return { approved: false, reason: "the card could not be raised, so the owner was asked nothing" };
      if (cardState === "submitted") {
        return { approved: answer.decision === "install", reason: String(answer.decision ?? "decline"), record: answer.record };
      }
      if (cardState === "cancelled") return { approved: false, reason: "the card was closed unanswered: " + String(answer.reason ?? "interrupted") };
      if (cardState === "unknown-request") {
        // The raise never landed (or this artifact restarted under it): the raise is idempotent per requestId, so a
        // card that DID land answers its own state and never becomes a second question.
        raised = false;
        wait = 0;
      } else if (cardState === "pending") {
        const expiresAt = Number(answer.expiresAt ?? 0);
        if (Number.isFinite(expiresAt) && expiresAt > 0) deadline = expiresAt + PI_CARD_POLL_TIMEOUT_MS;
        if (!raised) {
          raised = true;
          wait = 0; // the owner may already have tapped it
        }
      }
    }
    if (Date.now() >= deadline) {
      return { approved: false, reason: "the card's window closed before anything could be read from it" };
    }
    if (wait > 0) await piSleep(Math.min(wait, Math.max(0, deadline - Date.now())));
  }
}

/** The whole request, from the code the agent's tool wrote to the pi-package-result op. Every exit answers: a
 * package the registry does not have, one pi could not load, a door that is not there, a declined card and a
 * failed install are all one answer, so the agent is never left waiting on a card nobody will raise. */
async function handlePiPackageRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const requestId = String(event.requestId ?? "");
  const source = String(event.source ?? "") !== ""
    ? String(event.source ?? "")
    : (String(event.name ?? "") === "" ? "" : String(event.name ?? "") + (String(event.version ?? "") === "" ? "" : "@" + String(event.version ?? "")));
  const answer = async (outcome: any, integrity: any, reason: any, name: any, version: any) => {
    await state.client.request("pi-package-result", {
      conversation: record.conversation,
      requestId,
      outcome,
      name: name === "" ? "unknown" : name,
      version,
      integrity: integrity ?? "",
      reason: reasonText(reason),
    });
    // Only once the daemon has committed the result: a crash before this line leaves the request answerable, a
    // crash after it leaves it answered.
    markAnswered(requestId);
  };
  if (answered(requestId)) return;
  state.pluginRequests.add(requestId);
  let facts: any = null;
  try {
    // One bound before a frame is written: pc-acts holds a 4096-byte frame, and a source longer than this is not a
    // package anybody names.
    if (source.length > MAX_PI_SOURCE_CHARS) {
      const sentence = "the request's source is longer than " + String(MAX_PI_SOURCE_CHARS) + " characters, so nothing was installed";
      drawPackageLine(threadId, { requestId, name: "", version: "", stage: "refused", sentence, partial: false });
      await answer("refused", "", sentence, "", "");
      return;
    }
    // BEFORE ANY CARD: exactly what a yes would install, or why nothing can be asked (src/acts.ts).
    const looked = await checkPackage(source);
    if (looked.ok !== true) {
      const sentence = packageRefusalText(looked, piPackageWord(source), "check");
      debugLine("pi package " + requestId + ": the door said " + String(looked.code ?? "") + (looked.detail === undefined ? "" : " (" + String(looked.detail) + ")"));
      drawPackageLine(threadId, { requestId, name: "", version: "", stage: "refused", sentence, partial: false });
      await answer("refused", "", sentence, piPackageWord(source), "");
      return;
    }
    facts = packageFactsFrom(looked);
    if (facts === null) {
      // pc-acts answered ok without the five fields a card shows. Nothing is asked about a package nobody can
      // describe: the card would be a question with the facts missing.
      const sentence = "this piercloud could not say what that package is, so nothing was installed and you were asked nothing";
      drawPackageLine(threadId, { requestId, name: "", version: "", stage: "refused", sentence, partial: false });
      await answer("refused", "", sentence, piPackageWord(source), "");
      return;
    }
    // BEFORE THE CARD: a daemon that cannot carry the facts cannot record this yes, so nobody is asked.
    if (!state.client.answersQuestionFacts()) {
      const sentence = "This piercloud's agent is older than this bb and cannot record your yes, so nothing was installed and you were asked nothing. Updating the piercloud brings the two halves together.";
      drawPackageLine(threadId, { requestId, name: facts.name, version: facts.version, stage: "refused", sentence, partial: false });
      await answer("refused", facts.integrity, sentence, facts.name, facts.version);
      return;
    }
    const decision = await askPiPackageOwner(threadId, requestId, facts);
    if (!decision.approved) {
      const sentence = decision.reason === "decline" ? "they chose Decline on the card" : decision.reason;
      await answer("declined", facts.integrity, sentence, facts.name, facts.version);
      return;
    }
    // THE PERSON SAID YES AND THE RECORD NAMES IT: pc-acts reads that record from the queue itself, as root, so the
    // press is the whole of this side's part in the install.
    drawPackageLine(threadId, {
      requestId,
      name: facts.name,
      version: facts.version,
      stage: "installing",
      sentence: PACKAGE_COPY.installing(facts.name, facts.version),
      partial: false,
    });
    // A YES WITH NO RECORD: pc-agentd did not write the question (a daemon older than the facts refuses the frame),
    // so there is nothing in the queue for the door to read. Asking it anyway answers no_yes — "ask me again" — and
    // the same skew answers the same way for ever. Said here, once, as what it is.
    const record = typeof decision.record === "string" ? decision.record : "";
    const installed = record === ""
      ? { ok: false, code: "no_record", detail: "pc-agentd wrote no question for this request" }
      : await installPackage(record);
    if (installed.ok !== true) {
      const sentence = packageRefusalText(installed, facts.name, "install");
      debugLine("pi package " + requestId + ": pc-acts refused the install: " + String(installed.code ?? "") + (installed.detail === undefined ? "" : " (" + String(installed.detail) + ")"));
      drawPackageLine(threadId, {
        requestId,
        name: facts.name,
        version: facts.version,
        stage: "refused",
        sentence,
        // pi ran and did not finish: the one case where a part of the package may be in pi's folder.
        partial: installed.code === "install_partial",
      });
      await answer("refused", facts.integrity, sentence, facts.name, facts.version);
      return;
    }
    const sentence = PACKAGE_COPY.installed(facts.name, facts.version);
    drawPackageLine(threadId, { requestId, name: facts.name, version: facts.version, stage: "installed", sentence, partial: false });
    await answer("installed", facts.integrity, sentence, facts.name, facts.version);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("refused", facts === null ? "" : facts.integrity, message, facts === null ? "" : facts.name, facts === null ? "" : facts.version).catch(() => undefined);
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("pi package request failed: " + message + "\n");
  }
}

// --- the model route card (lane classifier-models, 2026-12-18) -------------
//
// The agent asked its harness to add or edit ONE of the owner's own model
// provider rows (pc-tenant #2986: the model_route tool commits a
// model.route-request entry and parks on a pi-durable signal). pc-agentd commits
// the request BEFORE anything waits, so the question exists whether or not this
// process is up; this bridge — inside bb, as pc-bb, the pc-model-admin member
// the relay's admin socket admits — is the party that dry-runs the row, reads
// the table, raises the owner's card, and writes the row when they approve.
// pc-agent itself stays refused on admin.sock by name and by group, so this is
// the only route by which an agent's request can become a row.
//
// The three rules this side is authoritative for:
//
//   1. THE CARD APPROVES BYTES. The fingerprint is sha256 over the action and
//      the row's canonical JSON, recomputed here from the row as it arrived
//      (modelroute.ts's fingerprintOf). A request whose row does not hash to its
//      own fingerprint is refused and raises no card, so what the owner reads is
//      what gets written.
//   2. THE RELAY DECIDES WHAT A VALID ROW IS. Nothing is written before the owner
//      taps, and nothing the relay's own ValidateRow refuses reaches a card: the
//      dry run (PUT /v1/providers?dry_run=1) runs those rules and writes
//      nothing, and its sentence is the answer. The write is a compare-and-set
//      on the rows version the card was raised against, so a table that moved
//      while the owner was reading is refused rather than overwritten.
//   3. A KEY IS NEVER HERE. The request has no key field (modelroute.ts refuses
//      one by name), the relay refuses a credential-shaped header value, the
//      card's answer carries a decision and nothing else, and the key a person
//      types is typed into the Models form, app -> pc-bb -> admin.sock
//      (server.ts's model.set). Nothing in this section holds, logs or forwards
//      one.
const MODEL_ROUTE_RAISE_TIMEOUT_MS = 20000;
const MODEL_ROUTE_POLL_TIMEOUT_MS = 20000;
const MODEL_ROUTE_POLL_INTERVAL_MS = 2000;
/** The schema's own cap on model.route-request.row (protocol/pc-agent-1.json) and
 * the relay's tenant-row id shape (config.go's customRE). */
const MODEL_ROUTE_ROW_MAX = 16384;
const MODEL_ROUTE_ID = /^custom-[a-z0-9][a-z0-9._-]{0,56}$/;
/** The fields one provider row may carry, in the relay's own spelling: its
 * Provider struct (config.go) minus local and auth, the two an AGENT may never
 * name. A field outside this list is refused by name here, because the relay
 * decodes a row with DisallowUnknownFields and its refusal would arrive only
 * after the dry run. */
const ROW_TOP_FIELDS = ["id", "label", "upstream", "auth_header", "auth_prefix", "api", "default_model", "default_model_name", "thinking_level", "context_window", "max_tokens", "models", "headers", "compat", "role"];
/** The fields of one model a row offers, in pi's own names: the relay copies
 * them into the generated document. */
const ROW_MODEL_FIELDS = ["id", "name", "reasoning", "context_window", "max_tokens"];
/** The relay's ProviderCompat fields, by the type each takes (config.go): a bare
 * flag is a boolean, a choice is a string, and nothing nests. */
const COMPAT_BOOL_FIELDS = [
  "supportsStore", "supportsDeveloperRole", "supportsReasoningEffort", "supportsUsageInStreaming",
  "supportsFinishReason", "requiresToolResultName", "requiresAssistantAfterToolResult", "requiresThinkingAsText",
  "requiresReasoningContentOnAssistantMessages", "supportsStrictTools", "supportsEagerToolInputStreaming",
  "supportsTemperature", "sendSessionAffinityHeaders", "supportsLongCacheRetention", "supportsMidConvoSystemMessages",
];
const COMPAT_STRING_FIELDS = ["maxTokensField", "thinkingFormat", "cacheControlFormat", "sessionAffinityFormat"];
/** The headers a key is ever written to, plus the request's cookie (config.go's
 * credentialHeaders): a row's own header may never be one of them, because a row
 * header is public by construction. */
const CREDENTIAL_HEADERS = ["authorization", "proxy-authorization", "x-api-key", "x-goog-api-key", "cookie"];
/** The name TOKENS that make a header a credential's home. WHOLE tokens, never a
 * substring: x-api-key, api_key and x-auth-token are refused, while x-title,
 * http-referer and the row's own max_tokens pass. A substring rule here refused
 * every row carrying max_tokens as a "credential" (main's finding, 2026-12-19),
 * which is why the rule is a token match and the field lists above are explicit. */
const CREDENTIAL_HEADER_TOKENS = ["key", "apikey", "token", "secret", "password", "passphrase", "credential", "authorization"];
/** The shapes a key starts with (config.go's credentialValuePrefixes): a row
 * header lands in a 0644 file the tenant reads, so a key here is a plaintext key
 * on the slice. */
const CREDENTIAL_VALUE_PREFIXES = ["sk-", "sk_", "bearer ", "token ", "ghp_", "gho_", "ghs_", "github_pat_", "xoxb-", "xoxp-", "aiza", "akia", "asam_"];
/** The relay's admin answers are small documents (a table of at most 32 rows): a
 * bigger answer is not one this side reads. */
const MODEL_ADMIN_MAX = 256 * 1024;

/** The one canonical form of a row: JSON with every object's keys sorted and no
 * spaces — the same bytes pc-agentd fingerprinted (its canonicalJson, and the
 * schema's description of the event's row). */
function canonicalRowJson(value: any = undefined): string {
  if (value === null || typeof value !== "object") {
    const text = JSON.stringify(value);
    return text === undefined ? "null" : text;
  }
  if (Array.isArray(value)) return "[" + value.map((item: any) => canonicalRowJson(item)).join(",") + "]";
  const object: any = value;
  return "{" + Object.keys(object).sort().map((key) => JSON.stringify(key) + ":" + canonicalRowJson(object[key])).join(",") + "}";
}

/** sha256 over the action and the canonical row: the bytes the card approves. */
function modelRouteFingerprint(action: any = undefined, rowText: any = undefined) {
  return createHash("sha256").update(String(action) + "\n" + String(rowText), "utf8").digest("hex");
}

/** The relay's sentence, made safe for a card: one line, bounded, no control
 * characters. */
function relaySentence(doc: any = undefined) {
  const message = doc !== null && typeof doc === "object" && doc.error !== null && typeof doc.error === "object"
    ? (doc.error as any).message
    : undefined;
  if (typeof message !== "string") return "";
  const text = message.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > MAX_REASON_CHARS ? text.slice(0, MAX_REASON_CHARS) : text;
}

/** One admin request against the relay, with the relay's own sentence when it
 * refuses. Unlike a KEY request (server.ts's adminRequest forwards no text at
 * all, because a relay could echo the key it was sent), every body this section
 * sends is a provider ROW, which carries no key by construction, and the relay's
 * ValidateRow sentence is the sentence that tells the owner which field to fix.
 * The answer never rejects: a status of 0 is the socket being unreachable, and
 * every caller has its own sentence for that. */
function relayRowAnswer(method: any, path: any, body: any): Promise<any> {
  // A piercloud without the model relay has no rows to ask about, and dialling its socket
  // would hand the agent "cannot reach the relay's admin socket" (see relayStatus).
  if (relayOff()) return Promise.resolve({ status: 0, doc: null, message: PROVIDERS_FROM_RELEASE });
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(String(body), "utf8");
    const req = httpRequest({
      socketPath: MODEL_ADMIN_SOCKET,
      path,
      method,
      headers: payload === null ? {} : { "Content-Type": "application/json", "Content-Length": String(payload.length) },
      timeout: 10000,
    }, (res: any) => {
      const chunks: any = [];
      let size = 0;
      res.on("data", (chunk: any) => {
        size += chunk.length;
        if (size > MODEL_ADMIN_MAX) { req.destroy(); return; }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let doc: any = null;
        try { doc = raw === "" ? null : JSON.parse(raw); } catch { doc = null; }
        resolve({
          status: Number(res.statusCode ?? 0),
          doc: doc !== null && typeof doc === "object" ? doc : null,
          message: relaySentence(doc),
        });
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", (error: any) => resolve({ status: 0, doc: null, message: "cannot reach the relay's admin socket: " + String(error?.message ?? error) }));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

/** The host of an upstream, or "" when it does not parse: the same fact the
 * relay's own dry run reports as its host. */
function upstreamHostOf(upstream: any = undefined) {
  if (typeof upstream !== "string") return "";
  try {
    return new URL(upstream).host;
  } catch {
    return "";
  }
}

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

/** The two row fields an AGENT may never name, exactly as pc-agentd's tool
 * refuses them (modelroute.ts's NOT_YOURS): a local row is one that does not
 * leave the piercloud (this machine's loopback or the tenant's own network) and
 * a custom row never signs in, it takes a key. Both are the owner's to set in the
 * Models form, and this is the side that would WRITE them. */
const MODEL_ROUTE_NOT_YOURS: Record<string, string> = {
  local: "a 'local' row is one that does not leave your piercloud: they can add one in the Models form themselves, and an agent cannot ask for one",
  auth: "'auth' is how the relay authenticates to a row (a pasted key, or a sign-in the relay runs itself): it is not part of a row an agent asks for",
};

/** What makes a committed row something this side will not even dry-run. The
 * relay decides what a VALID row is (ValidateRow, behind the dry run); these are
 * the facts the CARD must not get wrong: the fields a row may carry at all, the
 * id being the tenant's own, the two fields an agent may never name, and the
 * schema's own cap on one row. The checks are STRUCTURAL on purpose — a name
 * regex over every key refused max_tokens as a credential (main's finding,
 * 2026-12-19) — and each sentence says what to do instead. */
function modelRouteRowProblem(row: any = undefined) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    return "the request's row is not one JSON object, so there is nothing to show and nothing to write";
  }
  const text = canonicalRowJson(row);
  if (text.length > MODEL_ROUTE_ROW_MAX) {
    return "that row is " + String(text.length) + " bytes of JSON, over the " + String(MODEL_ROUTE_ROW_MAX) + " one row may be: a row names a provider and its models, it is not a document";
  }
  for (const [field, sentence] of Object.entries(MODEL_ROUTE_NOT_YOURS)) {
    if ((row as any)[field] !== undefined) return sentence;
  }
  for (const field of Object.keys(row as any)) {
    if (!ROW_TOP_FIELDS.includes(field)) {
      return "'" + field + "' is not a field of a provider row. The fields are: " + ROW_TOP_FIELDS.join(", ")
        + " (local and auth are never asked for here, and a key is not a field at all)";
    }
  }
  for (const field of ["id", "label", "upstream", "auth_header", "auth_prefix", "api", "default_model", "default_model_name", "thinking_level", "role"]) {
    if ((row as any)[field] !== undefined && typeof (row as any)[field] !== "string") return "'" + field + "' must be a string";
  }
  for (const field of ["context_window", "max_tokens"]) {
    const value = (row as any)[field];
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) return "'" + field + "' must be a whole number";
  }
  if ((row as any).models !== undefined) {
    const problem = rowModelsProblem((row as any).models);
    if (problem !== null) return problem;
  }
  if ((row as any).headers !== undefined) {
    const problem = rowHeadersProblem((row as any).headers);
    if (problem !== null) return problem;
  }
  if ((row as any).compat !== undefined) {
    const problem = rowCompatProblem((row as any).compat);
    if (problem !== null) return problem;
  }
  const id = (row as any).id;
  if (typeof id !== "string" || !MODEL_ROUTE_ID.test(id)) {
    return "a row an agent may ask for is the owner's own: an id is custom- followed by up to 57 lower-case letters, digits, dots, dashes or underscores, and a shipped preset is the release's";
  }
  return null;
}

/** The owner's answer to one model route card: raise ONCE and return, then read
 * the card's own record in short calls until it closes (the pi package card's
 * shape, and #54's lesson: one request held open for ten minutes cannot outlive
 * bb's own transport). A transport failure is a fact about the pipe, never an
 * answer about the card: it does not end the ask, and the loop only gives up
 * when the card's own expiry plus one poll bound has passed. */
async function askModelRouteOwner(threadId: any = undefined, request: any = undefined, facts: any = undefined) {
  const input = {
    threadId,
    conversation: threadRecord(threadId)?.conversation ?? "",
    requestId: request.requestId,
    action: request.action,
    row: facts.rowText,
    fingerprint: request.fingerprint,
    host: facts.host,
    previous_host: facts.previousHost,
    exists: facts.exists,
    holds_key: facts.holds,
    clears_key: facts.clears,
  };
  let raised = false;
  let deadline = Date.now() + APPROVAL_TIMEOUT_MS + MODEL_ROUTE_POLL_TIMEOUT_MS;
  while (true) {
    let answer: any = null;
    try {
      answer = raised
        ? await pluginRpc(PLUGIN_ID, "model.route.approvalState", { requestId: request.requestId }, MODEL_ROUTE_POLL_TIMEOUT_MS)
        : await pluginRpc(PLUGIN_ID, "model.route.approval", input, MODEL_ROUTE_RAISE_TIMEOUT_MS);
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) {
        process.stderr.write("model route card " + request.requestId + ": " + String(error?.message ?? error) + "\n");
      }
    }
    let wait = MODEL_ROUTE_POLL_INTERVAL_MS;
    if (answer !== null && typeof answer === "object") {
      const cardState = String(answer.state ?? "");
      if (cardState === "refused") return { approved: false, reason: "the card could not be raised, so the owner was asked nothing" };
      if (cardState === "submitted") {
        return answer.decision === "approve"
          ? { approved: true, reason: "they approved the card", record: answer.record }
          : { approved: false, reason: "they chose Decline on the card" };
      }
      if (cardState === "cancelled") {
        // bb's own word for the ten minutes running out is "timeout" or
        // "expired": one sentence either way, and it is the same one pc-agentd
        // commits when its own park expires unanswered.
        const reason = String(answer.reason ?? "interrupted");
        return {
          approved: false,
          reason: reason === "expired" || reason === "timeout" ? "the card expired unanswered" : "the card was closed unanswered: " + reason,
          interrupted: reason === "interrupted",
        };
      }
      if (cardState === "unknown-request") {
        // The raise never landed (or this artifact restarted under it): the
        // raise is idempotent per requestId, so a card that DID land answers its
        // own state and never becomes a second question.
        raised = false;
        wait = 0;
      } else if (cardState === "pending") {
        const expiresAt = Number(answer.expiresAt ?? 0);
        if (Number.isFinite(expiresAt) && expiresAt > 0) deadline = expiresAt + MODEL_ROUTE_POLL_TIMEOUT_MS;
        if (!raised) {
          raised = true;
          wait = 0; // the owner may already have tapped it
        }
      }
    }
    if (Date.now() >= deadline) {
      return { approved: false, reason: "the card's window closed before anything could be read from it" };
    }
    if (wait > 0) await piSleep(Math.min(wait, Math.max(0, deadline - Date.now())));
  }
}

/** The whole request, from the committed event to the model-route-result op.
 * Every exit answers: a row that is not the bytes its fingerprint names, a row
 * the relay refuses, a card nobody clicks, and a write that loses the
 * compare-and-set are all one answer, so the agent is never left waiting on a
 * card nobody will raise. */
async function handleModelRouteRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    action: String(event.action ?? ""),
    row: String(event.row ?? ""),
    fingerprint: String(event.fingerprint ?? ""),
  };
  // The answer's own facts, filled in as the request is read: an exit before the
  // row is parsed names nothing, which is what the schema allows.
  let provider = "";
  let host = "";
  let rowsVersion = 0;
  const answer = async (outcome: any, reason: any) => {
    await state.client.request("model-route-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      provider: provider.slice(0, 64),
      host: host.slice(0, 256),
      rows_version: Number.isInteger(rowsVersion) && rowsVersion > 0 ? rowsVersion : 0,
      reason: reasonText(reason),
    });
    // Only once the daemon has committed the result: a crash before this line
    // leaves the request answerable, a crash after it leaves it answered.
    markAnswered(request.requestId);
  };
  if (answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  try {
    if (request.action !== "add" && request.action !== "edit") {
      await answer("refused", "the request is neither add nor edit, so there is nothing for the owner to decide");
      return;
    }
    let row: any = null;
    try { row = JSON.parse(request.row); } catch { row = null; }
    const problem = modelRouteRowProblem(row);
    if (problem !== null) {
      await answer("refused", problem);
      return;
    }
    provider = String(row.id);
    // THE BYTES THE CARD SHOWS ARE THE BYTES THAT WERE COMMITTED. Re-canonicalise
    // the row and re-hash it: a request whose row does not hash to its own
    // fingerprint is refused here, before any dry run, so a card can never show
    // one row and write another.
    const rowText = canonicalRowJson(row);
    if (modelRouteFingerprint(request.action, rowText) !== request.fingerprint) {
      await answer("refused", "the row does not hash to the fingerprint this request carries, so a card could not show the bytes that were committed: nothing was asked and nothing was written");
      return;
    }
    // The dry run: the relay's own rules (ValidateRow, the id namespace, the
    // https-and-public-host rule) and nothing written. A refusal is its own
    // sentence and raises no card.
    const dry = await relayRowAnswer("PUT", "/v1/providers?dry_run=1", rowText);
    if (dry.status !== 200) {
      await answer("refused", dry.message !== "" ? dry.message : "the relay answered " + String(dry.status) + " and wrote nothing");
      return;
    }
    host = typeof dry.doc.host === "string" && dry.doc.host !== "" ? dry.doc.host : upstreamHostOf(row.upstream);
    // The table read: the version the write is a compare-and-set on, whether the
    // row is there at all, and where its key goes today.
    const list = await relayRowAnswer("GET", "/v1/providers", undefined);
    if (list.status !== 200) {
      await answer("refused", "the relay could not list its model provider rows" + (list.message !== "" ? ": " + list.message : "") + ", so nothing was asked");
      return;
    }
    const custom = Array.isArray(list.doc.custom) ? list.doc.custom : [];
    const existing = custom.find((entry: any) => entry !== null && typeof entry === "object" && entry.id === provider);
    const exists = existing !== undefined;
    const version = Number(list.doc.rows_version);
    if (!Number.isInteger(version) || version < 0) {
      await answer("refused", "the relay answered no rows version, so nothing can be approved against a table nobody read");
      return;
    }
    if (request.action === "add" && exists) {
      await answer("refused", "the row " + provider + " is already in your model table, so there is nothing to add: ask to edit it instead");
      return;
    }
    if (request.action === "edit" && !exists) {
      await answer("refused", "the row " + provider + " is not in your model table yet, so there is nothing to edit: ask to add it instead");
      return;
    }
    const previousHost = exists ? upstreamHostOf(String(existing.upstream ?? "")) : "";
    // One question, one card: a second request for the same thread and the same
    // bytes reads the card already up instead of stacking another (the plugin
    // card's rule, #1888). The owner answered a question, not a request.
    const cardKey = [threadId, request.action, request.fingerprint].join("\u0000");
    const decision = await oneCard(cardKey, () => askModelRouteOwner(threadId, request, {
      rowText,
      host,
      previousHost,
      exists,
      holds: dry.doc.holds_key === true,
      clears: dry.doc.clears_key === true,
    }));
    if (!decision.approved) {
      // A decline, an expiry and a refusal write nothing, and each says so in
      // its own words.
      await answer("declined", decision.reason);
      return;
    }
    // Approved: exactly the bytes that were fingerprinted, against the version
    // the owner's card was raised at.
    const write = await relayRowAnswer("PUT", "/v1/providers?rows_version=" + String(version), rowText);
    await tellOutcome(decision, write.status === 200, write.status === 200 ? "Done."
      : write.status === 409 ? "The provider rows changed while you were asked." : write.message);
    if (write.status === 409) {
      await answer("refused", "the provider rows changed while you were asked; ask again");
      return;
    }
    if (write.status !== 200) {
      await answer("failed", write.message !== "" ? write.message : "the relay answered " + String(write.status) + ", so the row was not written");
      return;
    }
    const written = Number(write.doc.rows_version);
    rowsVersion = Number.isInteger(written) && written > 0 ? written : 0;
    if (typeof write.doc.host === "string" && write.doc.host !== "") host = write.doc.host;
    await answer(exists ? "updated" : "added", "they approved the card");
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", message).catch(() => undefined);
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("model route request failed: " + message + "\n");
  }
}

// --- bb commands (pc-tenant #1787) ----------------------------------------
//
// pc-agentd's bb_command tool commits a bb.cli-request; its event reaches this
// bridge, which is the only party that can run the command: it is inside bb, as
// pc-bb, and the CLI talks to the loopback server this uid is admitted to. The
// dev zone's bb is a shim that refuses every verb but plugin authoring, and the
// zone cannot reach bb's port at all, so without this hop the tenant's agent is
// told by four plugins' skills to run commands it can never run.
//
// What may run is this table and nothing else: a plugin, a verb, and that verb's
// own fields. There is no shell string anywhere — argv is built here from
// validated values — and the two keys that would turn a scheduled run into a
// shell on the slice (script, scriptFile) are refused by name, because an
// automation this path creates runs the agent, never a stored script. pc-agentd
// holds the same table and refuses the same requests first; this copy is the
// authority, since this is the side that runs the command.
const BB_VERBS: Record<string, any> = {
  projects: { list: [] },
  tasks: { list: ["project"], show: ["key"], create: ["title", "body", "project", "priority"], comment: ["key", "body"] },
  automations: {
    list: ["project"],
    show: ["id", "project"],
    create: ["name", "prompt", "project", "cron", "timezone", "at", "in"],
    pause: ["id", "project"],
    resume: ["id", "project"],
    run: ["id", "project"],
  },
};
const BB_SCRIPT_KEYS = ["script", "scriptFile", "script-file", "interpreter"];
const BB_OUTPUT_CAP = 60000;
const BB_CLI_TIMEOUT_MS = 120000;

/** The argv one request becomes, or the refusal that stops it. Every value that
 * reaches argv came from the table above and is a non-empty string; a flag is
 * spelled here, never by the caller. */
function bbArgv(plugin: any = undefined, verb: any = undefined, rawArgs: any = undefined) {
  const verbs = BB_VERBS[plugin];
  if (verbs === undefined) return { refusal: "unknown-plugin", detail: "bb has no such plugin here: " + Object.keys(BB_VERBS).join(", ") + "." };
  const allowed = verbs[verb];
  if (allowed === undefined) return { refusal: "unknown-verb", detail: plugin + " has no verb called " + String(verb) + "." };
  let args: any = {};
  const text = String(rawArgs ?? "");
  if (text.trim() !== "") {
    try { args = JSON.parse(text); } catch { return { refusal: "bad-args", detail: "the args field must be a JSON object" }; }
    if (args === null || typeof args !== "object" || Array.isArray(args)) {
      return { refusal: "bad-args", detail: "the args field must be a JSON object" };
    }
  }
  for (const key of Object.keys(args)) {
    if (BB_SCRIPT_KEYS.includes(key)) {
      return { refusal: "script-refused", detail: "an automation created here runs the agent, never a script: script runs are made by the person in bb, where they see what runs and as whom." };
    }
    if (!(allowed as string[]).includes(key)) {
      return { refusal: "bad-args", detail: plugin + " " + String(verb) + " takes " + (allowed.length === 0 ? "no fields" : (allowed as string[]).join(", ")) + "; " + key + " is not one of them." };
    }
    if (typeof args[key] !== "string") return { refusal: "bad-args", detail: key + " must be a string." };
  }
  const one = (key: any) => (typeof args[key] === "string" && args[key] !== "" ? args[key] : "");
  if (plugin === "projects" && verb === "list") return { argv: ["project", "list", "--json"] };
  if (plugin === "tasks") {
    if (verb === "list") return { argv: ["tasks", "list", "--json"].concat(one("project") === "" ? [] : ["--project", one("project")]) };
    if (verb === "show" || verb === "comment") {
      if (one("key") === "") return { refusal: "bad-args", detail: "tasks " + verb + " needs the task key, e.g. PROD-1." };
      if (verb === "show") return { argv: ["tasks", "show", one("key"), "--json"] };
      if (one("body") === "") return { refusal: "bad-args", detail: "tasks comment needs the body." };
      return { argv: ["tasks", "comment", one("key"), "--body", one("body"), "--json"] };
    }
    if (verb === "create") {
      if (one("title") === "") return { refusal: "bad-args", detail: "tasks create needs a title." };
      const argv = ["tasks", "create", "--title", one("title"), "--json"];
      if (one("body") !== "") argv.push("--description", one("body"));
      if (one("project") !== "") argv.push("--project", one("project"));
      if (one("priority") !== "") argv.push("--priority", one("priority"));
      return { argv };
    }
  }
  if (plugin === "automations") {
    const project = one("project");
    if (verb === "list") {
      if (project === "") return { refusal: "bad-args", detail: "automations list needs the project id (run projects list first)." };
      return { argv: ["automation", "list", "--project", project, "--json"] };
    }
    if (one("id") === "" && verb !== "create") return { refusal: "bad-args", detail: "automations " + String(verb) + " needs the automation id." };
    if (project === "" && verb !== "create") return { refusal: "bad-args", detail: "automations " + String(verb) + " needs the project id (run projects list first)." };
    if (verb === "show") return { argv: ["automation", "show", one("id"), "--project", project, "--json"] };
    if (verb === "pause" || verb === "resume" || verb === "run") {
      return { argv: ["automation", verb, one("id"), "--project", project, "--json"] };
    }
    if (verb === "create") {
      if (one("name") === "") return { refusal: "bad-args", detail: "automations create needs a name." };
      if (project === "") return { refusal: "bad-args", detail: "automations create needs the project id (run projects list first)." };
      if (one("prompt") === "") return { refusal: "bad-args", detail: "automations create needs the prompt the agent runs when it is due." };
      const schedules = ["cron", "at", "in"].filter((key) => one(key) !== "");
      if (schedules.length !== 1) return { refusal: "bad-args", detail: "automations create needs exactly one of cron, at or in." };
      const argv = ["automation", "create", "--project", project, "--name", one("name"), "--prompt", one("prompt")];
      if (project === "") argv.splice(2, 2);
      for (const key of schedules) argv.push("--" + key, one(key));
      if (one("timezone") !== "") argv.push("--timezone", one("timezone"));
      argv.push("--json");
      return { argv };
    }
  }
  return { refusal: "unknown-verb", detail: "bb has no such command here." };
}

/** One bb command, from the committed event to the answer pc-agentd commits as
 * the tool result. Every exit answers, so the agent is never left waiting. */
async function handleBbCliRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const requestId = String(event.requestId ?? "");
  if (requestId === "" || answered(requestId)) return;
  const answer = async (outcome: any, code: any, output: any) => {
    await state.client.request("bb-cli-result", {
      conversation: record.conversation,
      requestId,
      outcome,
      code,
      output: String(output ?? "").slice(0, BB_OUTPUT_CAP),
    });
    markAnswered(requestId);
  };
  const built = bbArgv(String(event.plugin ?? ""), String(event.verb ?? ""), String(event.args ?? ""));
  if (built.refusal !== undefined) {
    await answer("refused", built.refusal, built.detail);
    return;
  }
  try {
    // The thread's own workspace is the cwd: bb's plugins resolve the project and
    // the task tracker from it, so the agent's commands land where its work is.
    const stdout = await bbCli(built.argv, BB_CLI_TIMEOUT_MS, record.workspace);
    await answer("done", "", stdout);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    // A missing or disabled plugin is a refusal the agent can act on; anything
    // else is a command that ran and did not finish.
    const code = /not installed|no such plugin|unknown command|plugin .* disabled|not enabled/i.test(message) ? "not-installed" : "cli-failed";
    await answer(code === "not-installed" ? "refused" : "failed", code, message);
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("bb command failed: " + message + "\n");
  }
}

// --- side chats (dev-zone-home ADR, 2026-12-10) ---------------------------
//
// pc-agentd's side_chat tool commits a request; its event reaches this bridge,
// which checks the folder on the side that will create it, asks the plugin's
// own server artifact to create the bb thread (bb's plugin SDK lives on the
// server context: projects.list / projects.create, threads.spawn), and answers
// with side-chat-result. Every exit answers, so the tool is never left waiting.

// pc-agentd's workspace.ts HOME_DOT_WORKSPACES: the home's top-level dot-entries
// a folder may sit in. Every other one is the tenant's private settings.
const HOME_DOT_WORKSPACES = [".pc-pi", ".bb", ".pc"];

/** The folder on THIS side, resolved: a real directory inside the home and
 * outside its private settings, or a refusal sentence. A symlink is followed
 * once and the target judged by the same rule, so a planted link cannot point
 * a side chat at ~/.ssh or outside the home. */
function sideChatFolder(folder: any = undefined, create: any = undefined) {
  const judge = (path: any) => {
    if (path !== TENANT_HOME && !path.startsWith(TENANT_HOME + "/")) return "That folder is outside their home.";
    const first = path.slice(TENANT_HOME.length + 1).split("/")[0] ?? "";
    if (first.startsWith(".") && !HOME_DOT_WORKSPACES.includes(first)) {
      return "That folder holds their private settings, so a side chat cannot open there.";
    }
    return null;
  };
  const lexical = judge(folder);
  if (lexical !== null) return { refusal: lexical };
  if (!existsSync(folder)) {
    if (!create) {
      return { refusal: "The folder " + folder + " does not exist yet. Ask them whether to create it, then call side_chat again with create set to true." };
    }
    try {
      // 2770 like the projects tree; the home grants' default ACLs give the
      // tenant and the zone their access inside it.
      mkdirSync(folder, { recursive: true, mode: 0o2770 });
    } catch (error: any) {
      return { refusal: "bb could not create " + folder + " (" + String(error?.code ?? error?.message ?? error) + "). Ask them to create it, or pick a folder inside ~/personal or ~/open-source." };
    }
  }
  let real;
  try {
    real = realpathSync(folder);
    if (!lstatSync(real).isDirectory()) return { refusal: "The path " + folder + " is not a folder." };
  } catch (error: any) {
    return { refusal: "bb could not read " + folder + " (" + String(error?.code ?? error) + ")." };
  }
  const resolved = judge(real);
  if (resolved !== null) return { refusal: resolved };
  return { path: real };
}

/** A marker written before the thread is created and kept until the answer is
 * committed. A replayed request that finds it (the bridge died between the
 * spawn and the answer) answers failed instead of creating a second thread. */
function sideChatMarker(requestId: any = undefined) {
  const root = answeredRoot();
  return root === null ? null : join(root, requestId + ".opening");
}

async function openSideChat(threadId: any = undefined, request: any = undefined, folder: any = undefined) {
  const input = {
    sourceThreadId: threadId,
    folder,
    title: request.title,
    brief: request.brief,
  };
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-side-chat-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "sidechat.open", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object" || typeof answer.thread !== "string" || answer.thread === "") {
      throw new Error("bb created no thread");
    }
    return answer.thread;
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function handleSideChatRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    folder: String(event.folder ?? ""),
    title: String(event.title ?? ""),
    brief: String(event.brief ?? ""),
    create: event.create === true,
  };
  const answer = async (outcome: any, thread: any, message: any) => {
    await state.client.request("side-chat-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      thread,
      message: message.slice(0, 1024),
    });
    markAnswered(request.requestId);
    const marker = sideChatMarker(request.requestId);
    if (marker !== null) rmSync(marker, { force: true });
  };
  if (request.requestId === "" || answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  try {
    const marker = sideChatMarker(request.requestId);
    if (marker !== null && existsSync(marker)) {
      await answer("failed", "", "bb was restarted while opening this side chat; it may already be in the thread list. Check there before asking again.");
      return;
    }
    const checked = sideChatFolder(request.folder, request.create);
    if (checked.refusal !== undefined) {
      await answer("refused", "", checked.refusal);
      return;
    }
    if (marker !== null) {
      const answeredDir = answeredRoot();
      if (answeredDir === null) throw new Error("no answered-request directory is configured");
      mkdirSync(answeredDir, { recursive: true, mode: 0o700 });
      writeFileSync(marker, "", { mode: 0o600 });
    }
    const thread = await openSideChat(threadId, request, checked.path);
    await answer("opened", thread, "");
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", "", "bb could not open the side chat: " + message.split("\n")[0].slice(0, 300)).catch(() => undefined);
  }
}

// --- wakes: one op, thread.send (main's ruling 2026-12-23) ------------------
//
// pc-agentd commits a pc.thread-send-request entry — a tool's send_to_thread, or
// the timers half's own Durable task — and its thread.send.request event reaches
// this bridge. The bridge starts a turn in bb and answers with the thread-result
// op, which the daemon commits as the request's result. Every exit answers, so
// nothing is left waiting; a wake that arrives after a restart finds its journal
// entry and is answered then.
//
// THE RULES LIVE HERE, in the op, and not in a caller:
//   1. the destination must be this conversation's own thread, one of its
//      children, or its parent. Only bb knows the tree, and only the frame this
//      event arrived on names the SENDER, so a model can never write into a
//      stranger's chat by typing an id.
//   2. the idempotencyKey makes a replay ONE turn: a wake already sent answers
//      sent and starts nothing, and a wake whose send was cut by a crash answers
//      failed rather than risking a second turn.
//   3. a person's stop wins: a stop recorded for the destination at or after the
//      wake's commit refuses it, so a wake queued before the stop never starts.
//   4. no cap of its own — the caps belong to the tools that ask (pc-timers'
//      words.ts: 30 minutes per wait, one heartbeat).
//   5. a timer's wake says so in its text (words.ts's timerText): bb has no
//      initiator field, and the text is where an agent-started turn is marked.

/** Where this bridge records what it has sent, beside the answered-request
 * markers: one file per idempotency key, so a restart can tell a wake that landed
 * from one it never sent. */
function threadSendMarker(key: any = undefined) {
  const root = answeredRoot();
  if (root === null) return null;
  const safe = String(key ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
  if (safe === "") return null;
  return join(root, "sent-" + safe + ".json");
}

/** How long a claim read waits for the attempt that wrote it, and how often it
 * looks. The wait is the difference between an honest answer and a lie: a send
 * takes ONE bb round trip on this box (tens of milliseconds), and the attempt
 * writes "sent" before it answers, so anything past a second or so means that
 * attempt is gone rather than slow. */
const CLAIM_WAIT_MS = 4000;
const CLAIM_POLL_MS = 50;

/** True when a process id names a process on this box. Signal 0 checks liveness
 * and sends nothing; a pid of 0 is the whole process group and is never asked. */
function alive(pid: any = undefined) {
  const value = Number(pid ?? 0);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error: any) {
    // EPERM is another user's live process; ESRCH is gone.
    return String(error?.code ?? "") === "EPERM";
  }
}

/** The marker's state once the attempt that claimed it has had its chance: it
 * turns "sent" the moment the send lands, so this returns "sent" when the message
 * did land — and the claim when that attempt is gone (a dead pid), or when it is
 * still running past the bound (then the answer says so instead of guessing). */
async function waitForClaim(marker: any = undefined, ownerPid: any = undefined) {
  const read = () => String(readMarker(marker).state ?? "claim");
  if (!alive(ownerPid)) return read();
  const deadline = Date.now() + CLAIM_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CLAIM_POLL_MS));
    const state = read();
    if (state !== "claim") return state;
  }
  return "claim";
}

function readMarker(path: any = undefined) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : { state: "claim" };
  } catch {
    return { state: "claim" };
  }
}

/** The stops this bridge has seen, by thread, kept in its own file so a bb
 * restart does not forget the person's last word. */
function threadStopsPath() {
  return state.dataDir === null ? null : join(state.dataDir, "thread-stops.json");
}

function threadStoppedAt(threadId: any = undefined) {
  const path = threadStopsPath();
  if (path === null) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const at = parsed?.stops?.[String(threadId ?? "")];
    return typeof at === "number" && Number.isFinite(at) ? at : undefined;
  } catch {
    return undefined;
  }
}

/** Record that a person stopped this thread now (called from thread/stop, before
 * the abort goes out). Read-modify-write: a few dozen bytes, on a tap. */
function noteThreadStop(threadId: any = undefined) {
  const path = threadStopsPath();
  if (path === null) return;
  const id = String(threadId ?? "");
  if (id === "") return;
  let stops: any = {};
  try {
    stops = JSON.parse(readFileSync(path, "utf8"))?.stops ?? {};
  } catch {
    stops = {};
  }
  if (stops === null || typeof stops !== "object") stops = {};
  stops[id] = Date.now();
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ v: 1, stops }), { mode: 0o600 });
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("thread stop not recorded: " + String(error?.message ?? error) + "\n");
  }
}

/** One thread row from bb's own API, or null when it cannot be read. A read that
 * fails is never a claim about the tree: the wake is refused rather than guessed
 * at. The route answers the row itself in some versions and {thread} in others,
 * so both are read here and neither is assumed. */
async function threadRow(id: any = undefined) {
  try {
    const answer: any = await bbApi("GET", "/api/v1/threads/" + encodeURIComponent(String(id ?? "")));
    const row = answer?.thread ?? answer;
    return row !== null && typeof row === "object" ? row : null;
  } catch {
    return null;
  }
}

/** Rule 1: this conversation's own thread, its children and its parent — one
 * level each way, which is what the ruling names. Answers a refusal sentence or
 * which member it is. */
async function threadFamily(sender: any = undefined, destination: any = undefined) {
  const from = String(sender ?? "");
  const to = String(destination ?? "");
  if (from === "" || to === "") return { refusal: "That is not a thread this chat can reach." };
  if (to === from) return { kind: "own" };
  const dest = await threadRow(to);
  if (dest === null) return { refusal: "bb has no thread " + to + " (or could not read it just now), so nothing was sent." };
  if (String(dest.parentThreadId ?? "") === from) return { kind: "child" };
  const own = await threadRow(from);
  if (own !== null && String(own.parentThreadId ?? "") === to) return { kind: "parent" };
  return { refusal: "That chat is not this one, a chat it started, or the chat that started it, so a message cannot be sent there." };
}

/** Rules 1-3, then bb's own send: one turn in the destination, marked as coming
 * from THIS thread.
 *
 * ONE EXCEPTION TO RULE 1, and it is the address's, not the sender's (lane
 * bb-agents-3): SendMessage's ADDRESSED arm names a chat outright — main (the top
 * of this tree, which can be two levels up) or session:<chat> (another of the
 * person's chats) — and a bare name that only the slice's other chats answered.
 * The resolver says so with external:true, and this skips ONLY the tree check. The
 * person's stop rule, the idempotency marker and bb's own /send are still the
 * wake's: a chat outside this tree is a chat the person owns, not a chat this
 * daemon may reach by accident. */
async function sendWake(threadId: any = undefined, request: any = undefined) {
  const family: any = request?.external === true ? {} : await threadFamily(threadId, request.thread);
  if (family.refusal !== undefined) return { outcome: "refused", thread: "", message: family.refusal };
  const stoppedAt = threadStoppedAt(request.thread);
  if (stoppedAt !== undefined && stoppedAt >= request.at) {
    return {
      outcome: "refused",
      thread: "",
      message: "They stopped that chat after this wake was queued, so it was not started. Ask them before sending again.",
    };
  }
  const marker = threadSendMarker(request.idempotencyKey);
  if (marker !== null) {
    if (existsSync(marker)) {
      const recorded = readMarker(marker);
      const state = String(recorded.state ?? "claim");
      debugLine("wake " + request.idempotencyKey + ": marker " + state + " (pid " + process.pid + ")");
      if (state === "sent") return { outcome: "sent", thread: request.thread, message: "", held: recorded.held === true };
      // A CLAIM IS A WAIT, NOT A VERDICT (lane bb-agents-4, measured in the sandbox).
      // The same request is handled twice for one reason: a bridge start replays
      // each thread's conversation from seq 0, and the durable "answered" record
      // exists only AFTER an answer — so a request that was in flight when the
      // previous bridge died arrives as if it were new, finds the claim its
      // predecessor wrote, and used to answer "bb was restarted while this wake was
      // being sent ... failed" while the message had LANDED (the same file turned
      // "sent" a moment later). So: read it again, and keep reading while the
      // attempt that claimed it is alive, because that attempt is the one that will
      // write the outcome. Its pid is in the marker, so an owner that is gone costs
      // no wait at all.
      const settled = await waitForClaim(marker, Number(recorded.pid ?? 0));
      if (settled === "sent") return { outcome: "sent", thread: request.thread, message: "", held: readMarker(marker).held === true };
      return {
        outcome: "failed",
        thread: "",
        unclear: true,
        message: "an earlier attempt at this same send was interrupted before it recorded whether the message landed, so it was not confirmed either way: it may already be in that chat. Check there before sending it again.",
      };
    }
    mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
    writeFileSync(marker, JSON.stringify({ state: "claim", at: Date.now(), pid: process.pid, thread: request.thread, mode: request.mode }), { mode: 0o600 });
  }
  let held = false;
  try {
    // bb's OWN "queue-if-active" REFUSES an active thread (thread-send.ts's
    // resolveSendMode); the daemon's mode of that name means "behind the turn
    // that is running", which bb spells "auto". start stays start: a wake never
    // steals a live turn.
    //
    // THE ROUTE IS /send, NOT /messages (measured 2026-12-23 in sandbox bb-timers
    // against the pinned bb 0.51.1-nightly.48446888482.1): "POST
    // /api/v1/threads/<id>/messages" answers 404 not_found - bb has no such route,
    // and its api/v1 surface admits no /messages under a thread at all. The wake
    // path had only ever been proven against the suite's own fake bb, so the first
    // real timer in a sandbox answered "bb could not start a turn there: ... 404"
    // and the chat underneath stayed at "Working...". /send is bb's own send: its
    // mode field takes exactly the two words this op speaks, and it answers
    // {ok: true, delivery: "sent" | "queued"}.
    //
    // steer and steer-if-active are SendMessage's: the message joins the turn the
    // agent is in. bb keeps it ("queued") for one whose first turn has not begun.
    const said: any = await bbApi("POST", "/api/v1/threads/" + encodeURIComponent(request.thread) + "/send", {
      input: [{ type: "text", text: request.text }],
      mode: request.mode === "queue-if-active" ? "auto" : request.mode === "steer" || request.mode === "steer-if-active" ? request.mode : "start",
      senderThreadId: threadId,
    });
    held = said?.delivery === "queued";
  } catch (error: any) {
    if (marker !== null) rmSync(marker, { force: true });
    const said = String(error?.message ?? error);
    if (said.includes("already_active")) {
      return {
        outcome: "refused",
        thread: "",
        message: "That chat is running a turn right now, so the wake was not started. Send it with mode queue-if-active to wait behind it.",
      };
    }
    // Only a 4xx is a sure no: without an answer, or with bb's own fault, the message may have arrived.
    return { outcome: "failed", thread: "", unclear: !/^bb API .* answered 4\d\d:/.test(said), message: "bb could not start a turn there: " + said.split("\n")[0].slice(0, 300) };
  }
  if (marker !== null) writeFileSync(marker, JSON.stringify({ state: "sent", at: Date.now(), thread: request.thread, held }), { mode: 0o600 });
  return { outcome: "sent", thread: request.thread, message: "", held };
}

async function handleThreadSendRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    thread: String(event.thread ?? ""),
    text: String(event.text ?? ""),
    mode: event.mode === "queue-if-active" ? "queue-if-active" : "start",
    idempotencyKey: String(event.idempotencyKey ?? ""),
    at: Number(event.at ?? 0),
  };
  if (request.requestId === "" || request.thread === "" || request.text === "" || request.idempotencyKey === "") return;
  if (answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  const answer = async (outcome: any, thread: any, message: any) => {
    await state.client.request("thread-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      thread: String(thread ?? "").slice(0, MAX_ID_CHARS),
      message: String(message ?? "").slice(0, 1024),
    });
    markAnswered(request.requestId);
  };
  try {
    const sent = await sendWake(threadId, request);
    await answer(sent.outcome, sent.thread, sent.message);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", "", "bb could not start that turn: " + message.split("\n")[0].slice(0, 300)).catch(() => undefined);
  }
}

// --- the Agent tool (lane bb-agents) -------------------------------------
//
// pc-agentd's Agent tool commits a request; its event reaches this bridge, which
// asks the plugin's own server artifact to create the child thread (bb's plugin
// SDK lives on the server context: threads.get, threads.list, threads.spawn) and
// answers on thread-result — the op a wake, a message and a stop answer on (lane
// bb-fold) — or on the deprecated agent-spawn-result alias when the daemon's hello
// answer advertised no "agent-spawn-on-thread-result". Every exit answers, so the
// tool is never left waiting.
//
// The child is a bb thread of its own, nested under the parent and owned by it,
// with "auto" notifications: bb core wakes the parent with the child's answer
// when its turn ends (child-thread-notifications.ts), which is the whole of "the
// agent reports back". Nothing here waits for the child's work.

/** A marker written before the child is created and kept until the answer is
 * committed. A replayed request that finds it (the bridge died between the spawn
 * and the answer) answers failed instead of creating a second child, so one
 * Agent call is one agent across a restart. */
function agentMarker(requestId: any = undefined) {
  const root = answeredRoot();
  return root === null ? null : join(root, "agent-" + requestId + ".opening");
}

async function openAgent(threadId: any = undefined, request: any = undefined) {
  const input: any = {
    sourceThreadId: threadId,
    requestId: request.requestId,
    prompt: request.prompt,
    description: request.description,
    type: request.type,
    // The person's own cap, read by pc-agentd from subagents.json through the
    // shared loadSettings: the server artifact holds no number of its own, and it
    // queues the spawn rather than refusing it (main's ruling 2026-12-23).
    maxConcurrent: request.maxConcurrent,
  };
  if (typeof request.name === "string" && request.name !== "") input.name = request.name;
  // A daemon with the feature wrote down what this agent may do; an older one wrote nothing, and its agents go on as
  // they always did. That is a fact of this call, so a spawn that waits in the line keeps it: whether the daemon can
  // still read the record is asked when the chat starts (agentRequestFields).
  if (state.client.takesAgentRequest()) input.carryRequest = true;
  // The model and level its type's file names, so bb shows them on the chat and sends the same ones on every later
  // turn. One bb can't spell is said, never left out: the chat would run on its parent's model without a word.
  const level = bbLevelOf(request.level);
  const wrong = request.model !== "" && !MODEL_ID.test(request.model) ? "the model " + JSON.stringify(request.model)
    : request.level !== "" && level === undefined ? "the thinking level " + JSON.stringify(request.level)
    : undefined;
  if (wrong !== undefined) {
    return { thread: "", refused: "Agent type " + JSON.stringify(request.type) + " asks for " + wrong + ", which bb doesn't know. Nothing was started; check its agent file.", queued: false };
  }
  // A bridge in legacy mode has no catalog to name a model from; the record pc-agentd holds decides the first turn.
  if ((request.model !== "" || request.level !== "") && (await ensureChoiceMode()) === "catalog") {
    if (request.model !== "") input.model = request.model;
    if (level !== undefined) input.reasoningLevel = level;
  }
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-agent-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  if (input.carryRequest === true) keepUnstartedAgent({ request: request.requestId, parent: threadId });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "agent.spawn", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object") throw new Error("bb answered nothing");
    // A refusal is an answer, not a throw: it carries the sentence the model acts on.
    if (typeof answer.refused === "string" && answer.refused !== "") {
      dropUnstartedAgent(request.requestId);
      return { thread: "", refused: answer.refused, queued: false };
    }
    // And so is a place in the line: no chat exists yet, and the server artifact
    // starts it when the chat has a free slot. Nothing here waits for that.
    if (answer.queued === true) return { thread: "", refused: "", queued: true };
    if (typeof answer.thread !== "string" || answer.thread === "") throw new Error("bb created no thread");
    // Unless its first message was taken already.
    const unstarted = unstartedAgents().find((entry) => entry.request === request.requestId);
    if (unstarted !== undefined) keepUnstartedAgent({ ...unstarted, thread: answer.thread });
    return { thread: answer.thread, refused: "", queued: false };
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function handleAgentSpawnRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request: any = {
    requestId: String(event.requestId ?? ""),
    prompt: String(event.prompt ?? ""),
    description: String(event.description ?? ""),
    type: String(event.agent_type ?? ""),
    name: typeof event.name === "string" ? event.name : "",
    maxConcurrent: Number(event.max_concurrent),
    model: typeof event.model === "string" ? event.model : "",
    level: typeof event.thinking_level === "string" ? event.thinking_level : "",
  };
  const answer = async (outcome: any, thread: any, message: any) => {
    // ONE answer helper, two possible ops, and the daemon's own hello answer picks
    // between them (lane bb-fold): thread-result when it advertised
    // "agent-spawn-on-thread-result", the deprecated agent-spawn-result alias when
    // it did not. The five fields are identical in both ops, so nothing else
    // differs — and the daemon settles the Agent tool's waiter from the request
    // entry it committed, never from the op.
    await state.client.request(state.client.answersAgentSpawnOnThreadResult() ? "thread-result" : "agent-spawn-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      thread,
      message: String(message ?? "").slice(0, 1024),
    });
    markAnswered(request.requestId);
    const marker = agentMarker(request.requestId);
    if (marker !== null) rmSync(marker, { force: true });
  };
  if (request.requestId === "" || answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  try {
    const marker = agentMarker(request.requestId);
    if (marker !== null && existsSync(marker)) {
      await answer("failed", "", "bb was restarted while starting this agent; it may already be under this chat. Check its children before asking again.");
      return;
    }
    if (marker !== null) {
      const answeredDir = answeredRoot();
      if (answeredDir === null) throw new Error("no answered-request directory is configured");
      mkdirSync(answeredDir, { recursive: true, mode: 0o700 });
      writeFileSync(marker, "", { mode: 0o600 });
    }
    const opened = await openAgent(threadId, request);
    if (opened.refused !== "") {
      await answer("refused", "", opened.refused);
      return;
    }
    if (opened.queued === true) {
      // The agent waits for a free slot in this chat's own line, and STARTS ITSELF
      // when one is free: the marker comes off because this request is answered —
      // the queue, not this bridge, is what remembers it now.
      await answer("queued", "", "");
      return;
    }
    await answer("started", opened.thread, "");
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", "", "bb could not start the agent: " + message.split("\n")[0].slice(0, 300)).catch(() => undefined);
  }
}

// --- ListAgents (lane bb-agents, piece 2) -------------------------------
//
// pc-agentd's ListAgents tool commits a request; the event reaches this bridge,
// which asks the plugin's own server artifact for the children of the thread the
// request came from (sdk.threads.list({parentThreadId})) and answers with the
// agent-list-result op. bb is the only place that fact exists: this bridge holds
// no registry, and a list answered from memory would tell a parent "still
// running" about work that is already done — the one lie that makes a model poll.
//
// The rows are bb's own three fields (id, title, status) and nothing inferred:
// the title is the one this plugin wrote when it spawned the child, so the name
// and the description inside it are its own record read back, and the words a
// model reads from the status are the daemon's.

async function readAgents(threadId: any = undefined, request: any = undefined) {
  const input: any = { sourceThreadId: threadId, requestId: request.requestId };
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-agent-list-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "agent.list", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object" || !Array.isArray(answer.threads)) throw new Error("bb answered no list");
    return { threads: answer.threads, message: "" };
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function handleAgentListRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = { requestId: String(event.requestId ?? "") };
  if (request.requestId === "" || answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  const answer = async (outcome: any, threads: any, message: any) => {
    await state.client.request("agent-list-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      threads,
      message: String(message ?? "").slice(0, 1024),
    });
    markAnswered(request.requestId);
  };
  try {
    const read = await readAgents(threadId, request);
    await answer("listed", read.threads, read.message);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", [], "bb could not list the agents under this chat: " + message.split(String.fromCharCode(10))[0].slice(0, 300)).catch(() => undefined);
  }
}

// --- TaskStop (lane bb-agents-3) ----------------------------------------
//
// pc-agentd's TaskStop tool commits a request whose `to` is the model's own words;
// this bridge asks its server artifact to do the stopping, because the things a
// stop needs are bb's and only bb's: the tree under this chat, the line of spawns
// still waiting in it, and whether a chat is really running. The answer rides the
// SAME thread-result op a wake and a message use, with the outcome "stopped".
//
// What the outcome means, in the two cases there are: a stopped chat names it and
// nothing else needs saying; a spawn withdrawn from the line has no chat, so the
// answer carries the one fact the model cannot see from outside ("it was still
// waiting for a free place"). A refusal is bb's sentence as it stands.

async function stopAgent(threadId: any = undefined, request: any = undefined) {
  const input: any = { sourceThreadId: threadId, requestId: request.requestId, to: request.to };
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-agent-stop-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "agent.stop", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object") throw new Error("bb answered nothing");
    // A refusal is an answer, not a throw: it carries the sentence the model acts on.
    if (typeof answer.refused === "string" && answer.refused !== "") return { thread: "", refusal: answer.refused, message: "" };
    if (typeof answer.thread === "string" && answer.thread !== "") return { thread: answer.thread, refusal: "", message: "" };
    if (typeof answer.message === "string" && answer.message !== "") return { thread: "", refusal: "", message: answer.message };
    throw new Error("bb answered neither a stopped chat nor a refusal");
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function handleAgentStopRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = { requestId: String(event.requestId ?? ""), to: String(event.to ?? "") };
  if (request.requestId === "" || answered(request.requestId)) return;
  state.pluginRequests.add(request.requestId);
  const answer = async (outcome: any, thread: any, message: any) => {
    await state.client.request("thread-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      thread: String(thread ?? "").slice(0, MAX_ID_CHARS),
      message: String(message ?? "").slice(0, 1024),
    });
    markAnswered(request.requestId);
  };
  try {
    const stopped = await stopAgent(threadId, request);
    if (stopped.refusal !== "") {
      await answer("refused", "", stopped.refusal);
      return;
    }
    await answer("stopped", stopped.thread, stopped.message);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", "", "bb could not stop that agent: " + message.split(String.fromCharCode(10))[0].slice(0, 300)).catch(() => undefined);
  }
}

// --- SendMessage (lane bb-agents, piece 2) ------------------------------
//
// pc-agentd's SendMessage tool commits a request whose `to` is the model's own
// words; this bridge resolves the ADDRESS (asks its server artifact, because only
// bb knows its chats) and then does what it already does for a wake: sendWake. The
// family rule, the person's stop, the idempotency marker and the send are the
// wake's, not a second copy — and the answer is the wake's own op, thread-result,
// so there is no second vocabulary for "a turn started there".
//
// What that means for the model: a finished agent RESUMES with its context, because
// a bb thread keeps its conversation and this starts a new turn in it. Nothing is
// replayed by pc-agentd and no session file is involved.

/** One op of this plugin's server half, for a request that names agents. `file` keeps two calls of one request apart. */
async function agentRpc(op: string, file: string, input: any) {
  const inputPath = join(state.tempDir || tmpdir(), "bb-" + op.replace(".", "-") + "-" + file + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(["plugin", "rpc", "call", PLUGIN_ID, op, "--input-file", inputPath, "--json"], CLI_TIMEOUT_MS);
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object") throw new Error("bb answered nothing");
    return answer;
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function resolveAgent(threadId: any = undefined, request: any = undefined) {
  const answer = await agentRpc("agent.resolve", request.requestId, { sourceThreadId: threadId, requestId: request.requestId, to: request.to });
  if (typeof answer.refused === "string" && answer.refused !== "") return { thread: "", refusal: answer.refused, external: false };
  if (typeof answer.thread !== "string" || answer.thread === "") throw new Error("bb resolved no thread");
  // Which arm answered, read as a fact and never assumed: an answer from an older
  // server half that does not say is treated as the tree arm, which is the strict
  // one, so a message is never sent outside its tree on a missing field.
  return { thread: answer.thread, refusal: "", external: answer.external === true };
}

/** How many agents of one message are written to at the same time. */
const AGENT_SEND_AT_ONCE = 8;

/** SendMessage to a pattern: every agent it means, each on its own, and a row that says what became of it. The rows are
 * the daemon's AgentSendRow; it words them. */
async function sendToSeveral(threadId: any, request: any) {
  // Who is meant is asked once and written down before the first message: a bridge that starts again goes on with the
  // same agents, and the marker each has says which of them were written to.
  const list = threadSendMarker("many:" + request.requestId);
  let match: any = list !== null && existsSync(list) ? readMarker(list) : null;
  if (!Array.isArray(match?.agents)) {
    match = await agentRpc("agent.match", request.requestId, { sourceThreadId: threadId, requestId: request.requestId, to: request.to });
    if (typeof match.refused !== "string" || !Array.isArray(match.agents)) throw new Error("bb answered no list of agents");
    if (list !== null) {
      mkdirSync(dirname(list), { recursive: true, mode: 0o700 });
      writeFileSync(list, JSON.stringify(match), { mode: 0o600 });
    }
  }
  if (match.refused !== "") return { refusal: match.refused, rows: [] };
  const rows: any[] = [];
  const todo = [...match.agents.entries()];
  await Promise.all(Array.from({ length: AGENT_SEND_AT_ONCE }, async () => {
    for (let next = todo.shift(); next !== undefined; next = todo.shift()) {
      const [at, agent] = next;
      let sent: any = { thread: agent.thread, outcome: "unmatched", reason: "" };
      if (agent.matched === true) {
        sent = await sendToOne(threadId, request, agent).catch((error: any) => {
          debugLine("agent send " + request.requestId + ": " + String(error?.message ?? error).split("\n")[0]);
          return { thread: agent.thread, outcome: "unclear", reason: "" };
        });
      }
      rows[at] = {
        thread: String(sent.thread).slice(0, MAX_ID_CHARS),
        name: String(agent.name).slice(0, 64),
        type: String(agent.type).slice(0, MAX_ID_CHARS),
        outcome: sent.outcome,
        reason: String(sent.reason).slice(0, 300),
      };
    }
  }));
  return { refusal: "", rows };
}

/** One agent of a pattern. A refusal without a reason means that it finished first; the daemon has the words. */
async function sendToOne(threadId: any, request: any, agent: any) {
  let thread = String(agent.thread);
  if (thread === "") {
    const marker = threadSendMarker("hold:" + request.requestId + ":" + agent.waiting);
    if (marker !== null && existsSync(marker)) return { thread: "", outcome: "queued", reason: "" };
    const kept = await agentRpc("agent.hold", request.requestId + "-" + agent.waiting, {
      sourceThreadId: threadId,
      requestId: request.requestId,
      waiting: agent.waiting,
      text: request.text,
    });
    if (kept.held === true) {
      if (marker !== null) writeFileSync(marker, "{}", { mode: 0o600 });
      return { thread: "", outcome: "queued", reason: "" };
    }
    // It got its chat in between: the message goes there. No chat and no reason: bb no longer knows whether it was kept.
    if (typeof kept.thread !== "string" || kept.thread === "") return { thread: "", outcome: (kept.reason ?? "") === "" ? "unclear" : "refused", reason: String(kept.reason ?? "") };
    thread = kept.thread;
  }
  const idempotencyKey = "send:" + request.requestId + ":" + thread;
  const marker = threadSendMarker(idempotencyKey);
  if (marker === null || !existsSync(marker)) {
    const row = await threadRow(thread);
    if (row === null) return { thread, outcome: "refused", reason: "bb could not read its chat just now." };
    const status = String(row.status ?? "");
    const running = status === "active" || status === "starting" || status === "pending";
    // Idle when it was meant, because its own agents work: still idle is no reason to leave it out.
    if (!running && !(status === "idle" && agent.status === "idle")) return { thread, outcome: "refused", reason: "" };
  }
  // The list came out of the chat's own tree (agent.match), any depth of it, so the one-level rule has nothing to add.
  const sent = await sendWake(threadId, { requestId: request.requestId, thread, text: request.text, mode: "steer", idempotencyKey, at: Date.now(), external: true });
  if (sent.outcome !== "sent") return { thread, outcome: sent.unclear === true ? "unclear" : "refused", reason: sent.unclear === true ? "" : sent.message };
  return { thread, outcome: sent.held === true ? "queued" : "delivered", reason: "" };
}

async function handleAgentSendRequest(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request: any = {
    requestId: String(event.requestId ?? ""),
    to: String(event.to ?? ""),
    text: String(event.text ?? ""),
  };
  if (request.requestId === "" || request.to === "" || request.text === "") return;
  if (answered(request.requestId)) {
    debugLine("agent send " + request.requestId + ": already answered, dropped (thread " + threadId + ", pid " + process.pid + ")");
    return;
  }
  debugLine("agent send " + request.requestId + ": arrived (thread " + threadId + ", to " + request.to + ", pid " + process.pid + ")");
  state.pluginRequests.add(request.requestId);
  const answer = async (outcome: any, thread: any, message: any, agents: any = undefined) => {
    await state.client.request("thread-result", {
      conversation: record.conversation,
      requestId: request.requestId,
      outcome,
      thread: String(thread ?? "").slice(0, MAX_ID_CHARS),
      message: String(message ?? "").slice(0, 1024),
      ...(agents === undefined ? {} : { agents }),
    });
    markAnswered(request.requestId);
  };
  try {
    // A pattern; session: goes first and takes none, as in the CLI.
    if (request.to.includes("*") && !/^session:/i.test(request.to)) {
      if (!state.client.takesAgentSendMany()) {
        await answer("refused", "", "This piercloud's agent program can't message several agents at once yet. Nothing was sent. Name one agent, and call SendMessage once per agent.");
        return;
      }
      const { refusal, rows } = await sendToSeveral(threadId, request);
      const reached = rows.find((row: any) => row.thread !== "" && (row.outcome === "delivered" || row.outcome === "queued"));
      const kept = rows.some((row: any) => row.outcome === "queued");
      await answer(reached !== undefined ? "sent" : kept ? "queued" : "refused", reached?.thread ?? "", refusal, rows);
      return;
    }
    const resolved = await resolveAgent(threadId, request);
    if (resolved.refusal !== "") {
      await answer("refused", "", resolved.refusal);
      return;
    }
    // Only the person's own chats. In a bb that several people share, a chat outside this tree has no owner bb could
    // name, so it is never written to. main is this tree's own top.
    if (resolved.external && request.to.trim() !== "main" && sharedWithOthers()) {
      await answer("refused", "", "Several people share this bb, and that chat may be somebody else's, so nothing was sent. An agent can only message this chat and its own agents here.");
      return;
    }
    // The wake's own path, with the message as its text and a key made from this
    // request: a replay after a crash is ONE turn in that agent's chat. `external`
    // carries which arm resolved the address, so the wake skips the tree rule for a
    // chat this tree does not hold — and only for it.
    //
    // A chat that is in a turn gets the message in that turn, as in the CLI. bb writes above it which chat it is from.
    const sent = await sendWake(threadId, {
      requestId: request.requestId,
      thread: resolved.thread,
      text: request.text,
      mode: "steer-if-active",
      idempotencyKey: "send:" + request.requestId,
      at: Date.now(),
      external: resolved.external,
    });
    await answer(sent.outcome, sent.thread, sent.message);
  } catch (error: any) {
    const message = String((error && error.message) || error);
    await answer("failed", "", "bb could not message that agent: " + message.split(String.fromCharCode(10))[0].slice(0, 300)).catch(() => undefined);
  }
}

// WHAT A TOOL ROW SAYS (2026-12-22). The agent runs everything through its code
// tool, so every row read "codemode { code: return await tools.bash({...}" and no
// two rows could be told apart. The item now carries a title: the tool the script
// calls and its first word of business ("bash: sleep 6"). Cut short, and a value
// that looks like a key is never printed — the row says the tool's name instead.
const SECRET_SHAPES = /(sk-|sk_|ghp_|gho_|ghs_|github_pat_|xoxb-|akia|bearer |token |password|secret)/i;

function toolTitle(tool: any = undefined, args: any = undefined) {
  const name = String(tool ?? "");
  const cut = (text: any) => {
    const said = String(text ?? "").replace(/\s+/g, " ").trim();
    if (said === "") return "";
    return said.length > 60 ? said.slice(0, 57) + "…" : said;
  };
  // The code tool's own script: the call inside it names the real tool and its
  // first argument, which is what a reader wants.
  if (name === "codemode" && typeof args?.code === "string") {
    const called = /tools\.([A-Za-z0-9_]+)\(/.exec(args.code);
    if (called !== null) {
      const literal = /\(\s*\{[^}]*?"(?:command|path|pattern|query|url|text|name)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(args.code);
      const first = literal === null ? "" : literal[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      if (first !== "" && SECRET_SHAPES.test(first)) return called[1];
      const rest = cut(first);
      return rest === "" ? called[1] : called[1] + ": " + rest;
    }
    return "codemode";
  }
  if (typeof args === "string") return name + ": " + cut(args);
  if (typeof args === "object" && args !== null) {
    for (const key of ["command", "path", "pattern", "query", "url", "text", "name"]) {
      if (typeof args[key] === "string" && args[key] !== "") {
        if (SECRET_SHAPES.test(args[key])) return name;
        return name + ": " + cut(args[key]);
      }
    }
  }
  return name;
}

// --- helpers' chats (design B, 2026-12-22) ---------------------------------
//
// A helper's first message is announced by pc-agentd as helper.open on the
// PARENT thread's watch. This bridge asks its own server artifact to create
// the child thread (sdk.threads.spawn), whose opening message carries the
// request id as an agent-only part. The thread's first turn/start arrives with
// that part: adopt binds the thread to the helper's existing conversation and
// submits NOTHING; a watch from seq 0 replays the helper's steps into the turn.
const HELPER_MARKER = "pc-helper:";

/** The request id of a helper's opening message, from its agent-only part, or undefined. */
function helperMarkerIn(input: any = undefined) {
  for (const part of Array.isArray(input) ? input : []) {
    if (part === null || typeof part !== "object" || part.type !== "text" || typeof part.text !== "string") continue;
    if (part.visibility !== "agent-only") continue;
    if (!part.text.startsWith(HELPER_MARKER)) continue;
    const requestId = part.text.slice(HELPER_MARKER.length).trim();
    if (requestId !== "" && requestId.length <= MAX_ID_CHARS) return requestId;
  }
  return undefined;
}

// An agent's chat (the Agent tool) opens with its task and, agent-only, the id of the request that asked for it.
// The id is all it carries: what the agent may do is in the record pc-agentd wrote when its parent called the
// tool, and pc-agentd takes the id once, for a chat of that parent. It is another word than HELPER_MARKER, which
// means "this chat's run already exists, submit nothing".
const AGENT_REQUEST_MARKER = "pc-agent-request:";

function isAgentRequestPart(part: any = undefined) {
  return part !== null && typeof part === "object" && part.type === "text" && part.visibility === "agent-only"
    && typeof part.text === "string" && part.text.startsWith(AGENT_REQUEST_MARKER);
}

/** A turn's input without the hidden part, and the request id it carried. */
function splitAgentRequest(input: any = undefined) {
  const parts = Array.isArray(input) ? input : [];
  const marked = parts.find(isAgentRequestPart);
  if (marked === undefined) return { input, request: undefined };
  return { input: parts.filter((part: any) => !isAgentRequestPart(part)), request: marked.text.slice(AGENT_REQUEST_MARKER.length).trim() };
}

/** WHICH AGENTS' CHATS HAVE NOT STARTED, one file per request in this plugin's own data dir, so it survives a restart of
 * bb, of the plugin and of pc-agentd. Written before the chat is asked for, removed once its first message is taken. The
 * chat's own ids come in when they are known: a spawn that waits in the line has none yet. */
type UnstartedAgent = { request: string; parent: string; thread?: string; conversation?: string };

function unstartedAgentFile(request: any = undefined) {
  return state.dataDir === null || !/^[A-Za-z0-9_-]{1,128}$/.test(String(request)) ? null : join(state.dataDir, "unstarted-agents", request + ".json");
}

function keepUnstartedAgent(entry: UnstartedAgent) {
  const file = unstartedAgentFile(entry.request);
  if (file === null) return;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const draft = file + "." + process.pid;
  writeFileSync(draft, JSON.stringify(entry), { mode: 0o600 });
  renameSync(draft, file);
}

function dropUnstartedAgent(request: any = undefined) {
  const file = unstartedAgentFile(request);
  if (file !== null) rmSync(file, { force: true });
}

function unstartedAgents(): UnstartedAgent[] {
  if (state.dataDir === null) return [];
  const dir = join(state.dataDir, "unstarted-agents");
  if (!existsSync(dir)) return [];
  const read = (name: string) => {
    try {
      return JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      // Removed since the listing: that agent has started.
      return null;
    }
  };
  return readdirSync(dir).filter((name) => name.endsWith(".json")).map(read).filter((entry: any) => entry !== null);
}

/** The request id of an agent's chat that has no turn yet, for a message that doesn't carry it. When an agent's first
 * start fails, the next message is an ordinary one (a person's, or its parent's), and without the id it would run as
 * an ordinary chat, with every tool. bb is asked only while an agent of unknown chat has not started: its own first
 * message of the chat has the id. */
async function unstartedAgentRequest(threadId: any = undefined, record: any = undefined) {
  if (record?.unstarted !== true) return undefined;
  const waiting = unstartedAgents();
  let request = waiting.find((entry) => entry.thread === threadId)?.request;
  const unknown = waiting.filter((entry) => entry.thread === undefined);
  if (request === undefined && unknown.length > 0) {
    const url = "/api/v1/threads/" + encodeURIComponent(String(threadId)) + "/events?types=client%2Fturn%2Frequested&order=asc&limit=1";
    let rows: any;
    for (let tries = 0; tries < 3 && !Array.isArray(rows); tries += 1) {
      if (tries > 0) await sleep(200);
      try {
        rows = await bbReadJson(url, 3000);
      } catch (error: any) {
        debugLine("agent request " + threadId + ": " + String(error?.message ?? error));
      }
    }
    if (!Array.isArray(rows)) {
      const parent = (await threadRow(threadId))?.parentThreadId;
      if (!unknown.some((entry) => entry.parent === parent)) return undefined;
      throw new Error("bb did not say which agent this chat was opened for, so your message was not sent. Send it again in a moment.");
    }
    const first = splitAgentRequest(rows[0]?.data?.input).request;
    request = unknown.find((entry) => entry.request === first)?.request;
  }
  if (request === undefined) return undefined;
  // Asked again here: a first message whose answer was lost may have been taken after all.
  const now = await state.client.request("create", { thread: threadId, workspace: record.workspace });
  if (now.conversation === record.conversation && now.lastSeq === 0) return request;
  // A fork's own conversation: it holds the agent's limits since it was made, whether its first message got there or not.
  followConversation(threadId, record, now.conversation);
  record.unstarted = false;
  dropUnstartedAgent(request);
  return undefined;
}

/** What the first submit of an agent's chat adds: the request, and the chat bb itself holds as this one's parent. */
async function agentRequestFields(threadId: any = undefined, request: any = undefined) {
  if (request === undefined) return {};
  if (!state.client.takesAgentRequest()) {
    throw new Error("This piercloud's agent can't read what this agent may do, so it was not started. Update the piercloud, then ask for the agent again.");
  }
  const parent = String((await threadRow(threadId))?.parentThreadId ?? "");
  // The schema's own bounds on both ids: pc-agentd ends the connection on a frame outside them.
  if (request === "" || request.length > MAX_ID_CHARS) throw new Error("This chat doesn't say which agent it was opened for, so it was not started. Ask for the agent again.");
  if (parent === "" || parent.length > MAX_ID_CHARS) throw new Error("bb did not say which chat asked for this agent, so it was not started. Ask for it again.");
  return { agent_request: request, agent_parent: parent };
}

/** Whether this turn/start is bb's own restart-resume reaching a run this process ALREADY took
 * back (the plugin's #612). Both halves are facts this side holds:
 *
 * - bb marks every block of a restart-retry agent-only (apps/server's retryInput: an accepted turn
 *   becomes one "Please continue." block, an unaccepted one re-sends the person's own blocks with
 *   the mark), and a person's own message carries no mark at all;
 * - state.running has the thread exactly while a run of its conversation was taken back here or
 *   seen begin on a watch, and forgetRun clears it on the run's own ending.
 *
 * An empty input is not a retry (nothing marked, nothing to answer), and a part with no
 * visibility at all is a person's, whatever else is in the list. */
function retryOfLiveRun(threadId: any = undefined, input: any = undefined) {
  const parts = Array.isArray(input) ? input : [];
  if (parts.length === 0) return false;
  if (!runInFlight(threadId)) return false;
  return parts.every((part: any) => part !== null && typeof part === "object" && part.visibility === "agent-only");
}

/** Written before the child thread is created and removed once it is recorded: a replay of helper.open that finds it
 * (the bridge died between the spawn and the answer) opens no second chat. */
function helperMarker(requestId: any = undefined) {
  const root = answeredRoot();
  return root === null ? null : join(root, "helper-" + requestId + ".opening");
}

async function openHelperChat(threadId: any = undefined, request: any = undefined) {
  const input = {
    sourceThreadId: threadId,
    requestId: request.requestId,
    conversation: request.conversation,
    name: request.name,
    task: request.task,
  };
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-helper-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "helper.open", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object" || typeof answer.thread !== "string" || answer.thread === "") {
      throw new Error("bb created no thread");
    }
    return answer.thread;
  } finally {
    rmSync(inputPath, { force: true });
  }
}

async function handleHelperOpen(threadId: any = undefined, event: any = undefined) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    conversation: String(event.conversation ?? ""),
    name: String(event.name ?? ""),
    task: String(event.task ?? ""),
  };
  if (request.requestId === "" || request.conversation === "" || request.name === "") return;
  if (answered(request.requestId)) return;
  const marker = helperMarker(request.requestId);
  if (marker !== null && existsSync(marker)) {
    // The thread may already be in the list: the opening turn's marker adopts it. Never a second chat.
    markAnswered(request.requestId);
    return;
  }
  state.pluginRequests.add(request.requestId);
  try {
    if (marker !== null) {
      mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
      writeFileSync(marker, "", { mode: 0o600 });
    }
    await openHelperChat(threadId, request);
    markAnswered(request.requestId);
    if (marker !== null) rmSync(marker, { force: true });
  } catch (error: any) {
    state.pluginRequests.delete(request.requestId);
    if (marker !== null) rmSync(marker, { force: true });
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("helper open: " + String(error?.message ?? error) + "\n");
    // A chat that could not be opened is said IN THE CHAT THAT ASKED FOR IT: the
    // subagent is running in its own conversation either way and its report will
    // arrive here, so a person who expected a chat and got none is told which
    // half failed. Never the bridge's own error text: it can carry a path or a
    // URL, and a sentence a person reads names what happened, not the wiring.
    const key = { providerItemId: "helper-open-failed-" + request.requestId };
    const said =
      'A chat could not be opened for the subagent "' + request.name + '". The subagent itself is running, ' +
      "and its answer will arrive here.";
    sendDeltas(threadId, [
      { kind: "item.open", key, item: { type: "agentMessage", text: "" } },
      { kind: "item.close", key, status: "completed", item: { type: "agentMessage", text: said } },
    ]);
  }
}

/** adopt: bind this thread to the helper's running conversation and let the watch replay fill its first turn. */
async function adoptHelperThread(threadId: any = undefined, requestId: any = undefined, clientRequestId: any = undefined) {
  const answer = await state.client.request("adopt", { thread: threadId, requestId });
  const conversation = String(answer?.conversation ?? "");
  if (conversation === "") throw new Error("pc-agentd adopted the helper without naming its conversation");
  const held = threadRecord(threadId);
  const workspace = held === null ? undefined : held.workspace;
  stopWatch(threadId);
  state.turns.delete(threadId);
  const record = { conversation, providerThreadId: conversation, workspace };
  state.threads.set(threadId, record);
  sendThreadIdentity(threadId, conversation);
  const lastTurn = typeof answer.turn === "string" && answer.turn !== "" ? answer.turn : null;
  state.turns.set(threadId, {
    turn: null,
    itemOpen: false,
    itemKey: null,
    text: "",
    messageCount: 0,
    openThought: undefined,
    boundarySent: false,
    // A helper that already opened a turn: accepted against that turn below (claimIfIdle's input.accepted with a
    // providerTurnId). One with no turn yet: the first replayed turn.started accepts this opening message.
    requestId: lastTurn === null ? clientRequestId : null,
    adopted: true,
    noticeTimer: undefined,
    startTimer: undefined,
  });
  await openWatch(threadId, record, 0);
  if (lastTurn !== null) {
    sendDeltas(threadId, acceptedAgainst(threadId, lastTurn, clientRequestId));
  }
  return record;
}

// --- JSON-RPC dispatch -----------------------------------------------------

function promptText(input: any = undefined) {
  const parts = Array.isArray(input) ? input : [];
  const texts = [];
  for (const part of parts) {
    if (part && part.type === "text" && typeof part.text === "string") texts.push(part.text);
  }
  return texts.join("\n").trim();
}

// --- attachments: a screenshot reaches the agent as a picture, not a name ---
//
// bb hands an attachment to a provider as a prompt part: {type:"localImage",
// path, name, mimeType, sizeBytes} or {type:"image", url}. This bridge carried
// TEXT parts only, so the two were dropped where they stood: a person attached
// a screenshot, saw bb draw its thumbnail, and the agent answered "no image came
// through" (pc-tenant#2013, tutto 2026-12-16 22:45Z). The parts are not tiny
// secrets to be discarded; they are the message.
//
// What this side can do about it TODAY, without a protocol change: pc-agent/1's
// submit carries text (text is the whole prompt: protocol/pc-agent-1.json), so
// the picture cannot travel inside it. The agent CAN read a file, though — its
// Read tool opens an image and puts it in the model's context — and the one
// place both sides see at the same path is the projects tree (the skills mirror
// already relies on exactly that: .agent-skills is written here and read there).
// So the bytes are copied into a hidden per-thread directory of the projects
// tree and the prompt carries the note the provider-pi bridge gives a file it
// has staged: the name, the size, and the path to open.
//
// Two rules the note obeys. It never claims to have handed over something it
// did not: a refused image says so, with the reason, so the agent asks again
// instead of describing a picture it cannot see. And it never grows the prompt
// without bound: one note per part, one read per part, under a size cap, and
// the directory is pruned to the newest entries so a long thread cannot fill
// the tenant's disk.
const ATTACHMENT_ROOT = join(BB_DATA_DIR, "attachments");
const THREAD_FILES_ROOT = process.env.PC_BB_THREAD_FILES || join(PROJECTS_ROOT, ".agent-thread-files");
// A prompt attachment bb itself allows is far larger than a model should be
// handed (bb's own upload cap is megabytes of screenshot); this is the ceiling
// this side reads, and a picture over it is named rather than silently skipped.
const MAX_ATTACHMENT_BYTES = tightenOnly("PC_BB_MAX_ATTACHMENT_BYTES", 8 * 1024 * 1024);
// Per thread directory. A thread with more than this many distinct attachments
// keeps its newest ones; the note a person reads still names the file.
const MAX_THREAD_FILES = 64;
const MAX_URL_FETCH_MS = 10000;

/** The last segment of a path, for a name that has to be said out loud. */
const baseName = (path: any) => String(path ?? "").split("/").filter(Boolean).pop() ?? "attachment";

/** One thread's directory under the projects tree: the zone reads the same
 * absolute path, and a thread id is bb-authored (thr_...), so it is safe as one
 * path segment. */
function threadFilesDir(threadId: any = undefined) {
  const segment = String(threadId ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return join(THREAD_FILES_ROOT, segment === "" ? "unknown" : segment);
}

/** Where bb keeps a project attachment, as prompt input names it.
 *
 * A project attachment arrives as the STORED NAME, not a path: bb's
 * resolvePromptAttachmentReferences strips the project (packages/apps/server
 * services/projects/attachments.ts) and leaves {path: "shot-1797...png"}, which
 * is a file under <data dir>/attachments/<project>/. An absolute path is the
 * other shape, a file already on this machine. Anything that resolves to no
 * file, or to more than one project's copy, is not read: guessing which of two
 * projects' files a name means would send the wrong picture. */
function attachmentSource(path: any = undefined) {
  const named = String(path ?? "");
  if (named === "") return null;
  if (named.startsWith("/")) return isReadableFile(named) ? named : null;
  if (named.includes("..")) return null;
  let projects;
  try { projects = readdirSync(ATTACHMENT_ROOT); } catch { return null; }
  const found = [];
  for (const project of projects) {
    const candidate = join(ATTACHMENT_ROOT, project, named);
    if (isReadableFile(candidate)) found.push(candidate);
  }
  return found.length === 1 ? found[0] : null;
}

const isReadableFile = (path: any) => {
  try {
    const info = statSync(path);
    return info.isFile();
  } catch { return false; }
};

/** Copy one attachment into the thread's directory and answer its path, or
 * throw the reason it was not handed over. The copy is named by the first 8 hex
 * of its own sha256 so the same bytes under the same name are one file, and the
 * original name is kept whole so the note and the person's file agree. */
function stageAttachment(threadId: any = undefined, source: any = undefined, name: any = undefined) {
  const info = statSync(source);
  if (info.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(mib(info.size) + " MiB is over the " + mib(MAX_ATTACHMENT_BYTES) + " MiB this side hands over");
  }
  const bytes = readFileSync(source);
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  const dir = threadFilesDir(threadId);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const safeName = String(name ?? baseName(source)).replace(/[^A-Za-z0-9._-]/g, "_").slice(-120) || "attachment";
  const target = join(dir, digest + "-" + safeName);
  if (!existsSync(target)) {
    pruneThreadFiles(dir);
    cpSync(source, target);
    chmodSync(target, 0o644);
  }
  return { path: target, bytes: info.size };
}

/** Keep a thread's directory to its newest entries. Best effort: a directory
 * that cannot be read or written prunes nothing and the attachment still
 * lands. */
function pruneThreadFiles(dir: any = undefined) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  if (entries.length < MAX_THREAD_FILES) return;
  const aged = [];
  for (const entry of entries) {
    try { aged.push({ entry, at: statSync(join(dir, entry)).mtimeMs }); } catch { /* gone */ }
  }
  aged.sort((a, b) => a.at - b.at);
  for (const { entry } of aged.slice(0, aged.length - MAX_THREAD_FILES + 1)) {
    try { rmSync(join(dir, entry), { force: true }); } catch { /* held open */ }
  }
}

/** A URL an attachment names, read only when the slice's own bb serves it: the
 * same bytes the page draws, over loopback. Any other URL is named and not
 * fetched — this side is not the tenant's browser and must not become one. */
function sameOriginImage(source: any = undefined) {
  const raw = String(source ?? "");
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  let bbOrigin;
  try { bbOrigin = new URL(BB_SERVER_URL).origin; } catch { return null; }
  if (url.origin !== bbOrigin) return null;
  return url;
}

function fetchAttachmentBytes(url: any = undefined) {
  return new Promise<Buffer>((resolve, reject) => {
    const request = httpRequest(url, { method: "GET", timeout: MAX_URL_FETCH_MS }, (response: any = undefined) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error("bb answered " + response.statusCode));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: any = undefined) => {
        size += chunk.length;
        if (size > MAX_ATTACHMENT_BYTES) {
          reject(new Error(mib(size) + " MiB is over the " + mib(MAX_ATTACHMENT_BYTES) + " MiB this side hands over"));
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("timeout", () => { request.destroy(new Error("no answer in " + MAX_URL_FETCH_MS / 1000 + "s")); });
    request.on("error", reject);
    request.end();
  });
}

/** Write bytes the slice's own bb served into the thread's directory. */
async function stageRemoteImage(threadId: any = undefined, url: any = undefined, name: any = undefined) {
  const bytes = await fetchAttachmentBytes(url);
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  const dir = threadFilesDir(threadId);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const safeName = String(name ?? baseName(url.pathname)).replace(/[^A-Za-z0-9._-]/g, "_").slice(-120) || "attachment";
  const target = join(dir, digest + "-" + safeName);
  if (!existsSync(target)) {
    pruneThreadFiles(dir);
    writeFileSync(target, bytes, { mode: 0o644 });
  }
  return { path: target, bytes: bytes.length };
}

/** The note the model reads in place of a part it cannot be handed directly. */
function attachmentNote(kind: any = undefined, name: any = undefined, mime: any = undefined, staged: any = undefined) {
  const what = kind === "image" ? "image" : "file";
  const label = '"' + baseName(name) + '"' + (mime ? " (" + mime + ", " + staged.bytes + " bytes)" : " (" + staged.bytes + " bytes)");
  return "[Attached " + what + " " + label + ". It is on disk at " + staged.path
    + " — open it with the Read tool to see it.]";
}

/** A part this side could not hand over, said plainly: an agent that is told
 * only "an image was attached" answers as if it had seen one. */
function attachmentRefusalNote(kind: any = undefined, name: any = undefined, reason: any = undefined) {
  const what = kind === "image" ? "image" : "file";
  return "[Attached " + what + ' "' + baseName(name) + '" did not come through: ' + String(reason).split("\n")[0].slice(0, 200)
    + ". Tell them it did not arrive and ask them to send it again.]";
}

/** The prompt text of one turn, with every attachment it named resolved to a
 * file the agent can open. Order is the person's: the text parts in their own
 * order, then one line per attachment, because a picture bb placed after a
 * sentence belongs after it. */
async function promptTextWithAttachments(threadId: any = undefined, input: any = undefined) {
  const text = promptText(input);
  const parts = Array.isArray(input) ? input : [];
  const notes = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    if (part.type === "localImage" || part.type === "localFile") {
      const kind = part.type === "localImage" ? "image" : "file";
      const name = part.name ?? part.path;
      try {
        const source = attachmentSource(part.path);
        if (source === null) throw new Error("no file this side can read matches that name");
        const staged = stageAttachment(threadId, source, name);
        notes.push(attachmentNote(kind, name, part.mimeType, staged));
      } catch (error: any) {
        notes.push(attachmentRefusalNote(kind, name, error?.message ?? error));
      }
      continue;
    }
    if (part.type === "image") {
      try {
        const url = sameOriginImage(part.url);
        if (url === null) throw new Error("it is on the web and this agent has no browser");
        const staged = await stageRemoteImage(threadId, url, baseName(url.pathname));
        notes.push(attachmentNote("image", baseName(url.pathname), null, staged));
      } catch (error: any) {
        notes.push(attachmentRefusalNote("image", baseName(String(part.url ?? "")), error?.message ?? error));
      }
    }
  }
  if (notes.length === 0) return text;
  return (text === "" ? "" : text + "\n") + notes.join("\n");
}

// an earlier fix: where bb's skills are listed to the agent. bb keeps a plugin's
// skills under its own data dir (/var/lib/pc-bb/...) and the builtin ones under
// /opt/pc-bb/..., neither of which the dev zone can read, and the agent's read
// tool runs in the zone. This is a hidden directory of the tenant's projects
// tree — the tree the zone mounts at the same path, the same trick .threads
// uses — and it is regenerated whole on every skills/configure, so nothing here
// is tenant data: a skill file the agent writes is replaced at the next provider
// start.
// PC_SKILLS_MIRROR is the suite's (and a rehearsal image's) hook: the slice's
// path is the default and the converge ships no setting for it — the plugin has
// no root setting (B0), and this one names a location, not a policy.
const SKILLS_MIRROR_ROOT = process.env.PC_SKILLS_MIRROR || PROJECTS_ROOT + "/.agent-skills";
// One root's tree is copied whole (its SKILL.md files and whatever they
// reference). A tree over either bound is skipped by name, never half-copied: a
// skill directory the listing points at must be complete.
const MAX_SKILL_FILES = 2048;
const MAX_SKILL_BYTES = 8 * 1024 * 1024;
// The `skills` frame's own caps (protocol/pc-agent-1.json): at most this many
// entries, and the descriptions are cut to the schema's cap rather than refused.
const MAX_SKILLS = 256;
const MAX_SKILL_DESCRIPTION_CHARS = 1024;
// What the frame may carry in total: the daemon refuses a frame over 1 MiB and
// ends the connection, so a listing that large is cut here instead.
const MAX_SKILLS_PAYLOAD_BYTES = 512 * 1024;

/** A skill name from bb's payload, or null when it cannot be one path segment.
 * bb takes the name from a SKILL.md's frontmatter or its directory; neither may
 * become a traversal here ("..", a separator, a NUL). */
function skillSegment(raw: any = undefined) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_NAME_CHARS) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(raw)) return null;
  return raw;
}

/** The mirror directory name for one root id: bb's ids are `global-skills:<hash>`
 * or a plugin identity, so everything outside [A-Za-z0-9._-] becomes a hyphen
 * and the result is bounded. */
function skillRootDirectory(raw: any = undefined, index: any = undefined) {
  const text = typeof raw === "string" && raw !== "" ? raw : "root-" + String(index);
  const safe = text.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64);
  return safe === "" ? "root-" + String(index) : safe;
}

/** True while the whole tree is inside both bounds. False means skip the root:
 * a partial copy would be a listing that points at files that are not there. */
function treeWithin(dir: any = undefined, bounds: any = undefined) {
  let files = 0;
  let bytes = 0;
  const walk = (current: any) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!walk(full)) return false;
        continue;
      }
      files += 1;
      try { bytes += statSync(full).size; } catch { /* an unreadable file still counts as one */ }
      if (files > bounds.files || bytes > bounds.bytes) return false;
    }
    return true;
  };
  return walk(dir);
}

/** stageSkills() mirrors bb's skill roots under the tenant home and returns the
 * `skills` frame's entries: one per skill bb listed, whose SKILL.md is in the
 * mirror at the layout bb's own ACP bridge assumes (root/<name>/SKILL.md). A
 * skill whose file is missing after the copy is left out, never invented. */
function stageSkills(roots: any = undefined) {
  const list = Array.isArray(roots) ? roots : [];
  // The mirror is emptied whole, so it must name a path deep enough to be a
  // directory of ours: an override that collapsed to "/" or to a top-level
  // directory is refused here rather than deleted.
  if (!/^\/(?:[^/]+\/){2,}[^/]+$/.test(SKILLS_MIRROR_ROOT)) {
    throw new Error("the skills mirror " + JSON.stringify(SKILLS_MIRROR_ROOT) + " is not a directory under at least two parents");
  }
  rmSync(SKILLS_MIRROR_ROOT, { recursive: true, force: true });
  mkdirSync(SKILLS_MIRROR_ROOT, { recursive: true, mode: 0o755 });
  const skills: any = [];
  let bytes = 0;
  list.forEach((root, index) => {
    const source = root !== null && typeof root === "object" && typeof root.path === "string" ? root.path : null;
    if (source === null) return;
    const destination = join(SKILLS_MIRROR_ROOT, skillRootDirectory(root.id, index));
    try {
      if (!existsSync(source)) return;
      if (!treeWithin(source, { files: MAX_SKILL_FILES, bytes: MAX_SKILL_BYTES })) {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("skills: " + JSON.stringify(source) + " is over the copy bound, skipped\n");
        return;
      }
      cpSync(source, destination, { recursive: true, dereference: true, force: true });
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("skills: " + JSON.stringify(source) + " not mirrored: " + String(error?.message ?? error) + "\n");
      return;
    }
    const announced = Array.isArray(root.skills) ? root.skills : [];
    for (const skill of announced) {
      if (skills.length >= MAX_SKILLS || bytes >= MAX_SKILLS_PAYLOAD_BYTES) return;
      const name = skillSegment(skill !== null && typeof skill === "object" ? skill.name : null);
      if (name === null) continue;
      const path = join(destination, name, "SKILL.md");
      if (!existsSync(path)) {
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("skills: " + JSON.stringify(name) + " has no SKILL.md under " + JSON.stringify(source) + ", not listed\n");
        continue;
      }
      const description = typeof skill.description === "string" ? skill.description : "";
      const entry = { name, description: description.slice(0, MAX_SKILL_DESCRIPTION_CHARS), path };
      bytes += entry.name.length + entry.description.length + entry.path.length;
      skills.push(entry);
    }
  });
  return skills;
}

/** Send the list to the daemon; a daemon that is down keeps the list here and
 * gets it again on the next handshake (state.client.onReady). */
async function pushSkills(skills: any = undefined) {
  try {
    await state.client.request("skills", { skills });
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("skills: " + String(error?.message ?? error) + "\n");
  }
}

// STEER_MODE is the one value both sides read: the handshake below advertises
// it and turn/steer implements it, so the advertisement and the handled request
// cannot name different behaviours. "inject" is the truth of what this bridge
// does with a steer — the daemon hands it to the run that is live, which places
// it at the run's own postTools boundary — and it is what bb's own codex, pi
// and claude-code providers declare. "queue" (the ACP bridge's mode, and this
// bridge's until #1739) was the old shape: hold the text, then replay it as one
// turn per message once the thread unblocked, which is a fan-out nobody typed.
const STEER_MODE = "inject";

// The one sentence both refusals use — the bridge's own (no turn in this
// process to join) and the daemon's (no run in the harness to join, reported as
// "conflict") — because bb acts on the HINT, and a second wording would only
// make the two paths look like different facts.
const NO_TURN_TO_STEER = "No active turn to steer";

const CAPABILITIES = {
  sessionRestore: true,
  threadArchive: false,
  threadRename: true,
  threadGoalClear: false,
  // thread/fork below: bb's Edit message (a rewind) and its fork at a message.
  fork: "checkpoint",
  approvalEnforcedBy: "runtime",
  grammarVersions: [3, 3],
  steerMode: STEER_MODE,
  skills: { configure: true },
  commands: { list: false },
};

// sendMessage() writes a submit or a steer until the agent answers it, for as long as
// MESSAGE_PATIENCE_MS says. Every try carries the SAME requestId, and pc-agentd admits a requestId
// once per conversation, in its store: a try that was taken without an answer is answered as the
// duplicate it is, and never runs twice.
async function sendMessage(op: "submit" | "steer", threadId: any, frame: any): Promise<any> {
  const stops = state.stops.get(threadId);
  const since: Record<string, number> = {};
  // One line per outage: the watch's own (sayAway) is not said on top of this one.
  let spokeFor: any;
  const saying = setTimeout(() => {
    const watch = state.watches.get(threadId);
    if (watch?.said === true) return;
    // Taken after all, and its turn is on the page: only the answer to the submit is missing.
    const turn = state.turns.get(threadId);
    if (op === "submit" && (turn === undefined || turn.turn !== null || turn.boundarySent)) return;
    if (watch !== undefined) { watch.said = true; watch.saidAt = Date.now(); spokeFor = watch; }
    sayWarning(threadId, messageWaitsWords());
  }, MESSAGE_WAIT_SAID_MS);
  if (typeof saying.unref === "function") saying.unref();
  try {
    for (;;) {
      const began = Date.now();
      try {
        return await state.client.request(op, frame);
      } catch (error: any) {
        const code = String(error?.code);
        const patience = patienceFor(code);
        since[code] ??= began;
        if (patience === undefined || Date.now() - since[code] >= patience) throw error;
        await new Promise((resolve) => setTimeout(resolve, MESSAGE_RETRY_MS));
        if (state.stops.get(threadId) !== stops) throw error;
      }
    }
  } finally {
    clearTimeout(saying);
    // A stream that never broke has no reopening to clear this for the next outage.
    if (spokeFor?.live === true) { spokeFor.said = false; spokeFor.saidAt = undefined; }
  }
}

// startEndWords is the sentence a start that never saw the agent ends with, exported for the suite the
// way the rest of the copy is: the case reads the words from the source instead of repeating them.
function startEndWords() {
  return AGENT_COPY.didNotStart;
}

function messageWaitsWords(starting: boolean = false) {
  // ONE LINE, AND IT NAMES THE TRUTH IT KNOWS: an agent that has never answered is starting (the
  // piercloud is minutes old, or this bridge is new and the agent is gone), one that answered and
  // stopped is away. Both keep the message and both say so, so nobody sends it twice. The starting
  // line promises nothing PAST its bound: the wait is 100 s, and the row that follows says Resend, so
  // "you don't need to do anything" would be a promise this side cannot keep.
  if (starting) {
    // 85 characters, the width of two lines on a phone (main, 2026-12-25): a sentence cut after "when the agent ..."
    // is a sentence that did not say what happens to the message.
    return "Your piercloud's agent is still starting. Your message goes out by itself when it's up.";
  }
  return "Your piercloud's agent is not answering at the moment. Your message is kept and is sent again by itself; you don't need to do anything.";
}

// patienceFor is the one place a wait's length is decided, so a submit, a steer and a chat's first
// message (thread/start) cannot wait by three different rules. A START is the one wait that can be for
// an agent that has never been up, so it is the only one that gets the start's bound: a submit or a
// steer needs a conversation, a conversation here exists only because a create answered, and a create
// answers only after the handshake — so every other wait is for an agent this bridge has spoken to,
// and a silence there is the daemon going away, never a piercloud still starting.
function patienceFor(code: any, forStart: boolean = false) {
  const patience = messagePatience(code);
  if (patience === undefined) return undefined;
  if (!forStart || state.client.everReady === true) return patience;
  return agentStartPatienceMs();
}

// messagePatience is MESSAGE_PATIENCE_MS with the suite's own knob over it (PC_MESSAGE_PATIENCE_MS,
// the same shape as PC_TURN_START_TIMEOUT_MS): a case that drives a 30 s or 75 s wait names a shorter
// one instead of spending it, because a bound the suite cannot reach is a rule it cannot turn red.
// A code the table does not know stays unknown, so a refusal is never retried by accident.
function messagePatience(code: any) {
  if (MESSAGE_PATIENCE_MS[code] === undefined) return undefined;
  return tightenOnly("PC_MESSAGE_PATIENCE_MS", MESSAGE_PATIENCE_MS[code]);
}

// gaveUpOnStart is the error a wait ends with when the agent NEVER came up: the plain end the
// person can act on (bb's own row offers Resend beside it), never "restart your piercloud" over a
// piercloud that is still starting.
function gaveUpOnStart(error: any = undefined) {
  const ended: any = new Error(AGENT_COPY.didNotStart);
  ended.name = "AgentNotStarted";
  ended.code = "agent-not-started";
  ended.raw = String(error?.raw ?? error?.message ?? error ?? "");
  return ended;
}

// startWithPatience is thread/start's own wait (2026-12-25). A NEW chat's first message is a create,
// and it used to be tried ONCE: on a piercloud whose door was open while its agent was still coming,
// the chat answered "Command thread.start failed / Your piercloud's agent is not running ... restart
// your piercloud", and the person's words sat behind a Resend nobody had pressed. thread/start ends
// before any message is written, so a retry is the same frame every time and cannot fork the chat nor
// run the message twice (protocol/pc-agent-1.json, create.fresh: "a conversation that never ran is
// reused, so a retried start never forks"). The bound is patienceFor's — a start, for as long as the
// agent has never been up — and the end is gaveUpOnStart's, never the Restart card.
async function startWithPatience(threadId: any, frame: any) {
  // ONE DEADLINE FOR THE WHOLE START (a reader's finding, 2026-12-25): it is set by the FIRST failure's
  // code and never moved. Per-code clocks would let 90 s of refused dials be followed by a silent socket
  // that starts a SECOND clock and passes bb's own 2 minutes under a command bb is still waiting on.
  let deadline: number | undefined;
  let said = false;
  const saying = setTimeout(() => {
    if (said) return;
    said = true;
    // bb draws "Working…" over a start it is waiting for; this line says what is really happening,
    // and only while the agent has never been up (a piercloud two seconds from its agent needs no
    // warning). A line bb will not take costs the line, never the start.
    if (state.client.everReady === true) return;
    try { sayWarning(threadId, messageWaitsWords(true)); } catch (error: any) { debugLine("start wait line " + threadId + ": " + String(error?.message ?? error)); }
  }, MESSAGE_WAIT_SAID_MS);
  if (typeof saying.unref === "function") saying.unref();
  try {
    for (;;) {
      const began = Date.now();
      try {
        return await state.client.request("create", frame);
      } catch (error: any) {
        const code = String(error?.code);
        const patience = patienceFor(code, true);
        // A refusal is never a wait, whatever the deadline says: only the codes the table knows are
        // retried, and a code it does not know ends the start with the daemon's own words.
        if (patience === undefined) throw error;
        // Typed as one number: tightenOnly answers a bound, and a sum this file's own helper built is
        // the deadline, never "possibly undefined" (tsc --strict is the check).
        const until: number = began + patience;
        if (deadline === undefined) deadline = until;
        if (Date.now() >= deadline) throw state.client.everReady === true ? error : gaveUpOnStart(error);
        await new Promise((resolve) => setTimeout(resolve, MESSAGE_RETRY_MS));
      }
    }
  } finally {
    clearTimeout(saying);
  }
}

// submitTurn() opens one durable turn for a bb clientRequestId: the input
// acceptance, the submit and the thread's watch. turn/start and a drained steer
// take this same path, so steered text runs exactly like typed text, and the
// acceptance rides the delta stream only when the text is actually handed to
// the harness (the ACP bridge's acceptTurnInput does the same at prompt send).
async function submitTurn(threadId: any = undefined, record: any = undefined, clientRequestId: any = undefined, text: any = undefined, space: any = undefined, options: any = undefined, agentRequest: any = undefined) {
  if (hasChoiceOption(options)) await ensureChoiceMode();
  const request = agentRequest ?? await unstartedAgentRequest(threadId, record);
  const opened = request === undefined ? undefined : unstartedAgents().find((entry) => entry.request === request);
  if (opened !== undefined) keepUnstartedAgent({ ...opened, thread: threadId, conversation: record.conversation });
  const submit = {
    conversation: record.conversation, requestId: clientRequestId, text, ...(space === undefined ? {} : { space }), ...choiceFields(options),
    ...(await agentRequestFields(threadId, request)),
  };
  // A prompt the schema forbids is refused before bb is told anything: no
  // turn for a submit that is never written.
  checkFields("submit", submit);
  // The record this submit replaces is not a live turn any more: its start bound
  // must not outlive it and fail the turn the person just sent.
  clearStartGuard(state.turns.get(threadId));
  if (state.turns.has(threadId)) failHeldTurn(threadId, state.turns.get(threadId));
  const own: any = {
    turn: null,
    itemOpen: false,
    itemKey: null,
    text: "",
    // The assistant messages this turn has shown, and the id of the open one
    // (#1594): one bb item per committed assistant message, never one per turn.
    messageCount: 0,
    // The thinking block the model announced and has not finished (the empty
    // reasoning event, #1598): its bb key, so the committed text can land in it
    // and a turn that ends early can close it.
    openThought: undefined,
    boundarySent: false,
    requestId: clientRequestId,
    // The start bound's two clocks (armStartGuard): armed once the watch that
    // would carry the turn's first frame is live, cleared the moment it opens.
    // submittedAt is the hard bound's origin, and stepSaid keeps the one line a
    // queued message gets to one (see expire in armStartGuard).
    submittedAt: Date.now(),
    stepSaid: false,
    noticeTimer: undefined,
    startTimer: undefined,
  };
  state.turns.set(threadId, own);
  let result;
  try {
    result = await sendMessage("submit", threadId, submit);
  } catch (error: any) {
    // The submit was never written, so the record this call set is not a live
    // turn and a steer must not queue behind it; the caller reports the
    // refusal, and no acceptance was ever claimed for it. A message sent while
    // this one waited has a record of its own, which stays.
    if (state.turns.get(threadId) === own) state.turns.delete(threadId);
    throw error;
  }
  followConversation(threadId, record, result.conversation);
  record.unstarted = false;
  if (request !== undefined) dropUnstartedAgent(request);
  // The start bound counts from the answer, not from the wait for the agent.
  own.submittedAt = Date.now();
  // A duplicate submit is a retried turn: the watch opens anyway, so bb gets
  // the stream it missed instead of a turn that never reports. A watch that
  // fails to open leaves the record: the turn is live and the caller reports.
  //
  // FROM WHERE, for a duplicate: the daemon already took this turn, so its answer
  // (and, if the run went on without us, the call that ran meanwhile) is on the
  // journal PAST the seq the submit answers with — that seq is the newest event,
  // and watching from it would show the chat nothing at all, which is the "please
  // retry" sentence with extra steps. So the daemon is asked where that turn
  // begins (list -> turnSeq) and the watch opens one frame before it: the replay
  // draws the tool call, its settlement and the answer even when the run finished
  // while nobody was looking (lane durable-shared). No answer there — an older
  // daemon — keeps the old behaviour, from result.seq.
  let from = result.seq;
  if (result.duplicate === true) {
    const run = (await daemonRuns()).find((candidate) => candidate.conversation === String(record.conversation));
    if (run !== undefined && run.fromSeq !== undefined) from = Math.max(0, run.fromSeq - 1);
  }
  try {
    await openWatch(threadId, record, from);
  } catch (error: any) {
    // The message is taken: an agent that went quiet since is the watch's own
    // outage, tried again until it is back, and never this message's failure.
    if (messagePatience(String(error?.code)) === undefined) throw error;
    resumeWatch(threadId);
  }
  // The bound starts once the watch is live: a turn that began before it is the
  // replayed stream's business, and a timer armed over a dead watch would blame
  // the harness for the bridge's own silence. A DUPLICATE submit is never
  // measured — the daemon already took that request, so its turn may be running
  // unseen (a live watch does not replay), and failing a running turn is the one
  // thing this bound must never do. Otherwise the timer is armed unconditionally
  // and the guard's own condition is the single truth about what it may fail:
  // whether this record still waits for a start.
  const live = state.turns.get(threadId);
  if (result.duplicate !== true && live !== undefined) armStartGuard(threadId, live);
  return result;
}

// forkFrame() builds pc-agentd's fork from bb's thread/fork: the source is the
// session bb names, the workspace is the cwd bb sends (translated like every
// other), and the point is bb's checkpoint when it names one. The fork never
// carries a summary: pi's choice is asked after it (#17, below). Every field
// is checked against the schema before anything is written.
function forkFrame(params: any = undefined) {
  const checkpoint = params?.sourceProviderCheckpointId;
  const frame: any = {
    conversation: params?.sourceProviderThreadId,
    thread: params?.threadId,
    workspace: threadWorkspace(params?.cwd),
  };
  checkFields("fork", frame);
  if (checkpoint !== undefined && checkpoint !== null) {
    if (typeof checkpoint !== "string" || !ENTRY_ID.test(checkpoint)) throw new AgentFrameError("at", "an entry id is required");
    frame.at = checkpoint;
  }
  return frame;
}

// --- pi's three choices for the branch a fork leaves (#17) ----------------
//
// pi /tree asks, when you go back, what to do with the branch you leave: no
// summary, pi's branch summary, or one with your own focus. In bb the person
// goes back with bb's OWN icons — Fork into new thread on an answer, Edit
// message on a message they sent — and both reach this bridge as thread/fork
// with a checkpoint. bb gives no room to ask before the fork: thread/fork runs
// on bb's two-minute clock (a slow answer would fail the new thread's start),
// deriveProviderOptions is synchronous, and Edit message refuses while a card
// is pending in the thread. So the fork lands at once with no summary, and the
// choice is asked in the thread AFTER it:
//
//   fork     pc-agentd's fork, no summary; its answer's `left` says whether the
//            fork left a branch (bb's fork at the last answer leaves none and
//            asks nothing).
//   hand on  bb's Edit message forks twice: into a staged id at the checkpoint,
//            then the real thread from the staged session's tip. The branch the
//            first one left is handed to the real thread at the second.
//   ask      on the real thread, the card (the server artifact's fork.choice,
//            reached as pc-bb like the approval card).
//   apply    Summarize / with focus: pc-agentd's fork AGAIN, from the same
//            source and point with the summary; the thread follows that
//            conversation (bb's thread/identity). No summary, a closed or
//            expired card, or a summary that fails: the first fork stands.
//
// A turn/start that arrives while the choice is open (bb's Edit message sends
// the edited text right after its fork) is answered at once and submitted when
// the choice is settled, so the summary is in the context before the turn
// runs. The card's clock is short for an edit, because bb warns at two minutes
// and stops at five a turn that has not started; a fork icon's card waits for
// the person.
const STAGED_REWIND = /:rewind:/;
const EDIT_CHOICE_MS = 100000;
const FORK_CHOICE_MS = 15 * 60 * 1000;
const CHOICE_CLI_MARGIN_MS = 60000;

/** Ask the person, through the server artifact's card. Any failure to ask is
 * No summary: the fork they already have stands. */
async function askBranchChoice(threadId: any = undefined, kind: any = undefined, timeoutMs: any = undefined) {
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "branch-choice-" + process.pid + "-" + String(Date.now()) + "-" + Math.random().toString(16).slice(2) + ".json");
  writeFileSync(inputPath, JSON.stringify({ threadId, kind, timeoutMs }), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "fork.choice", "--input-file", inputPath, "--json"],
      timeoutMs + CHOICE_CLI_MARGIN_MS,
    );
    let answer: any = JSON.parse(String(stdout));
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer?.mode === "default") return { mode: "default" };
    if (answer?.mode === "custom" && typeof answer.instructions === "string" && answer.instructions.trim() !== ""
      && answer.instructions.length <= MAX_INSTRUCTIONS_CHARS) {
      return { mode: "custom", instructions: answer.instructions.trim() };
    }
    return { mode: "none" };
  } finally {
    rmSync(inputPath, { force: true });
  }
}

/** Open pi's choice on a real thread whose fork left a branch. */
function openBranchChoice(threadId: any = undefined, origin: any = undefined, kind: any = undefined) {
  const choice: any = {};
  choice.settled = (async () => {
    let answer: any;
    try {
      answer = await askBranchChoice(threadId, kind, kind === "edit" ? EDIT_CHOICE_MS : FORK_CHOICE_MS);
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("branch choice: " + String(error?.message ?? error) + "\n");
      return;
    }
    if (answer.mode !== "default" && answer.mode !== "custom") return;
    const frame: any = { conversation: origin.from, thread: threadId, workspace: origin.workspace, at: origin.at, summary: answer.mode };
    if (answer.mode === "custom") frame.instructions = answer.instructions;
    try {
      checkFields("fork", frame);
      const result = await state.client.request("fork", frame);
      // A turn that started meanwhile on the first fork (none should: the card
      // holds the composer and turn/start waits) keeps its conversation.
      if (state.turns.has(threadId)) return;
      stopWatch(threadId);
      const record = { conversation: result.conversation, providerThreadId: result.conversation, workspace: origin.workspace };
      state.threads.set(threadId, record);
      sendThreadIdentity(threadId, record.providerThreadId);
    } catch (error: any) {
      if (process.env.PC_AGENT_DEBUG) process.stderr.write("branch summary: " + String(error?.message ?? error) + "\n");
    }
  })().finally(() => {
    if (state.choices.get(threadId) === choice) state.choices.delete(threadId);
  });
  state.choices.set(threadId, choice);
  return choice;
}

/** After a fork landed: remember or ask about the branch it left. */
function noteForkBranch(threadId: any = undefined, frame: any = undefined, result: any = undefined) {
  let origin: any = null;
  let kind = "fork";
  if (frame.at !== undefined) {
    if (Number.isInteger(result?.left) && result.left > 0) origin = { from: frame.conversation, at: frame.at, workspace: frame.workspace };
  } else {
    // bb's second rewind fork names the staged session and no point.
    origin = state.staged.get(frame.conversation) ?? null;
    state.staged.delete(frame.conversation);
    kind = "edit";
  }
  if (origin === null) return;
  if (STAGED_REWIND.test(String(threadId))) {
    state.staged.set(result.conversation, origin);
    return;
  }
  openBranchChoice(threadId, origin, kind);
}

async function dispatch(message: any = undefined) {
  const { id, method, params } = message;
  if (typeof method !== "string") return;
  switch (method) {
    case "initialize":
      sendResult(id, { protocolVersion: params?.protocolVersion ?? 1, capabilities: CAPABILITIES });
      return;
    case "model/list": {
      // bb 0.49.0 validates this answer against its own availableModelSchema
      // (packages/domain/src/provider-types.ts:17,34): every
      // supportedReasoningEfforts entry is an OBJECT {reasoningEffort,
      // description}, description mandatory — a bare string array makes the
      // whole catalog load fail ("Invalid input: expected object, received
      // string") while the plugin still reports status running, so a tenant
      // would have no model to pick. The answer is the daemon's model-catalog
      // (lane bb-model-choice), composed into that shape; a daemon or relay
      // that cannot answer it keeps the single durable harness model.
      const held = await probeModelCatalog();
      sendResult(id, held.answer);
      return;
    }
    case "provider/health":
      // ASKED, NOT ASSUMED (fault 7 of the gen1create walk, 2026-12-24): this
      // answered {"status":"ready"} always, so bb's setup guide drew "Pi
      // (durable) Ready" over a piercloud with no model key, whose agent cannot
      // answer a turn at all.
      sendResult(id, { supported: true, health: providerHealth(await withSignIn(await relayStatus())) });
      return;
    case "provider/usage":
      sendResult(id, { supported: false });
      return;
    case "provider/installation/status":
      sendResult(id, { status: "installed", actions: [] });
      return;
    case "provider/installation/run":
      sendError(id, -32601, "pc-agentd is installed by the slice converge, not from bb");
      return;
    case "thread/start": {
      try {
        // bb sends thread/start for a NEW provider session: a new thread, an
        // edited first message, a cleared context. fresh tells pc-agentd so: a
        // thread whose conversation already ran a turn gets a new one (the old
        // stays as the branch it left), and the cache is bypassed, because it
        // still names the old conversation.
        if (hasChoiceOption(params?.options)) await ensureChoiceMode();
        const frame = startFrame(params);
        // The same wait a submit gets: a start that is only slow is not an error (startWithPatience).
        const result = await startWithPatience(params.threadId, frame);
        const held = threadRecord(params.threadId);
        if (held !== null && held.conversation !== result.conversation) {
          stopWatch(params.threadId);
          state.turns.delete(params.threadId);
        }
        const record = { conversation: result.conversation, providerThreadId: result.conversation, workspace: frame.workspace, unstarted: result.lastSeq === 0 };
        state.threads.set(params.threadId, record);
        sendThreadIdentity(params.threadId, record.providerThreadId);
        sendResult(id, { providerThreadId: record.providerThreadId, sessionRestorable: true });
      } catch (error: any) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "thread/resume": {
      try {
        const record = await ensureConversation(params.threadId, params.cwd);
        sendThreadIdentity(params.threadId, record.providerThreadId);
        // Before the answer: bb's next word may be a turn, and it has to meet the run that is already going.
        await takeBackRun(params.threadId, record).catch((error) => debugLine("take back " + params.threadId + ": " + String(error?.message ?? error)));
        sendResult(id, { providerThreadId: record.providerThreadId, sessionRestorable: true });
        sayWaitingNotices();
      } catch (error: any) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "turn/start": {
      const threadId = params.threadId;
      // A helper's chat opens LATE (design B): the helper is already running in its conversation and the thread's
      // opening message carries the request id as an agent-only part ("pc-helper:<requestId>"). Adopt binds the
      // thread to that conversation, submits NOTHING, and lets the watch replay fill this turn from the start.
      const helper = helperMarkerIn(params.input);
      if (helper !== undefined) {
        try {
          await adoptHelperThread(threadId, helper, params.clientRequestId);
          sendResult(id, { threadId });
        } catch (error: any) {
          sendError(id, -32000, String(error?.message ?? error));
        }
        return;
      }
      // BB'S OWN RESTART-RESUME, ANSWERED WITH THE RUN IT MEANT TO REACH (the plugin's #612,
      // pier 2026-12-24). After a bb restart bb wakes each chat whose run pc-agentd still holds
      // by calling threads.retry, and that retry carries a TURN of its own: the bridge takes the
      // run back on thread/resume (see takeBackRun), and then this turn/start arrives. Submitting
      // it put a second prompt into a run that was already answering -- measured on a sandbox and
      // on tutto: "Command turn.submit failed" over a live run (bb refuses a competing turn), or a
      // model answering a message nobody sent ("Nothing left to continue...").
      //
      // WHAT IDENTIFIES IT IS BB'S OWN MARK, not a guess: retryInput marks EVERY block of a
      // restart-retry agent-only (an accepted turn becomes one "Please continue." block, an
      // unaccepted one re-sends the person's own text, each block marked) -- apps/server's
      // threads service, retryInput/agentOnly. A message a person types carries no such mark, and
      // a helper's opening part is its own marker handled above. So: nothing but agent-only blocks,
      // and a run of this thread this process has already taken back = bb is asking for the run it
      // already has. Answer the request; the watch that takeBackRun opened draws the run's own
      // answer, and NO submit is written.
      if (retryOfLiveRun(threadId, params.input)) {
        debugLine("turn " + threadId + ": bb's restart-resume reaches the run this process took back");
        sendResult(id, { threadId });
        return;
      }
      const { input, request: agentRequest } = splitAgentRequest(params.input);
      const choice = state.choices.get(threadId);
      if (choice !== undefined) {
        // pi's choice is open on this thread (#17): the turn is taken now and
        // submitted once the choice is settled, so a chosen summary is in the
        // context before the turn runs and bb's request clock never waits on a
        // person. A submit that then fails closes the turn with its reason.
        const text = await promptTextWithAttachments(threadId, input);
        if (text === "") { sendError(id, -32602, "Missing input text"); return; }
        sendResult(id, { threadId });
        try {
          await choice.settled;
          const record = await ensureConversation(threadId);
          const space = await memberSpace(threadId, params.clientRequestId);
          await submitTurn(threadId, record, params.clientRequestId, text, space, params.options, agentRequest);
        } catch (error: any) {
          sendDeltas(threadId, [
            { kind: "turn.boundary", status: "failed", error: { message: String(error?.message ?? error) }, claimIfIdle: true },
            { kind: "turn.mainRun", state: "idle" },
          ]);
        }
        return;
      }
      // A TURN REQUEST CANNOT BE TOLD APART FROM bb's OWN RESTART-RESUME, so this
      // bridge submits neither differently: it cannot. What reaches a provider is
      // {threadId, providerThreadId, input, clientRequestId, options}
      // (packages/agent-runtime/src/runtime.ts's AdapterCommand "turn/start"): bb's
      // retry machinery keeps its reason (RESTART_RESUME_RETRY_REASON) on the server
      // side, and only the continuation's TEXT arrives here. A guard that dropped a
      // turn request arriving over a live adopted run would therefore drop a person's
      // own message too -- measured: cases.startQueued, whose message is a person's,
      // stopped being answered at all. Owner ruling 2026-12-22 ("re-attach, never a
      // second prompt") is served by NOT switching resumeThreadsAfterRestart on for a
      // slice, and the honest fix for a person who switches it on by hand is bb's:
      // name the request's origin on the frame.
      try {
        const record = await ensureConversation(threadId);
        const text = await promptTextWithAttachments(threadId, input);
        if (text === "") { sendError(id, -32602, "Missing input text"); return; }
        const space = await memberSpace(threadId, params.clientRequestId);
        await submitTurn(threadId, record, params.clientRequestId, text, space, params.options, agentRequest);
        sendResult(id, { threadId });
      } catch (error: any) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "turn/steer": {
      // A steer goes INTO the run that is live (#1739). bb sends turn/steer for
      // a message typed while the turn runs, and the daemon admits it with
      // whenBusy "steer", so pi-durable places it at that run's own postTools
      // boundary — after the tool call in flight — and the same run answers it.
      const threadId = params.threadId;
      const record = threadRecord(threadId);
      const turn = state.turns.get(threadId);
      if (record === null || turn === undefined || turn.boundarySent || turn.turn === null || turn.turn === undefined) {
        // Nothing runs for the text to join. -32001 with bb's staleTurn hint is
        // the typed answer: the runtime drops the steer and starts the text as
        // a new turn, so the message is delivered, not failed.
        sendError(id, -32001, NO_TURN_TO_STEER, { recovery: { kind: "staleTurn", message: NO_TURN_TO_STEER, retryable: false } });
        return;
      }
      // A steer carries attachments like a turn does: the same person's same
      // picture, and the same reason it has to become a file the agent opens.
      const text = await promptTextWithAttachments(threadId, params.input);
      if (text === "") { sendError(id, -32602, "Missing input text"); return; }
      const space = await memberSpace(threadId, params.clientRequestId);
      const steer = { conversation: record.conversation, requestId: params.clientRequestId, text, ...(space === undefined ? {} : { space }) };
      try {
        // The caps of the frame this becomes: a steer the schema forbids is
        // refused here, while bb can still show why, instead of being lost on
        // the way to the daemon.
        checkFields("steer", steer);
      } catch (error: any) {
        sendError(id, -32602, String(error?.message ?? error));
        return;
      }
      try {
        await sendMessage("steer", threadId, steer);
      } catch (error: any) {
        // The daemon refuses a steer with no run to join as "conflict", which is
        // this same staleTurn answer: bb starts the text as a turn instead. Any
        // other refusal is the command's own failure and is reported as one.
        if (error?.code === "conflict") {
          sendError(id, -32001, NO_TURN_TO_STEER, { recovery: { kind: "staleTurn", message: NO_TURN_TO_STEER, retryable: false } });
          return;
        }
        sendError(id, -32000, String(error?.message ?? error));
        return;
      }
      // The acceptance rides the run the steer joined, so bb's row stops reading
      // "Steer pending" and says "Steer" against this turn (the delta's own
      // contract, as turn.started uses it): the text was taken, and the turn it
      // was taken into is the one still running.
      sendDeltas(threadId, acceptedAgainst(threadId, turn.turn, params.clientRequestId));
      sendResult(id, { threadId });
      return;
    }
    case "thread/stop": {
      const record = threadRecord(params.threadId);
      state.open.delete(params.threadId);
      // A person's Stop is recorded before the abort goes out: rule 3 of the
      // wake op says a stopped thread is not started again by a wake that was
      // already queued, and this file is the only place that knows it happened.
      if (params.intent === "interrupt") {
        noteThreadStop(params.threadId);
        state.stops.set(params.threadId, (state.stops.get(params.threadId) ?? 0) + 1);
      }
      // A stop withdraws what the run had not placed yet: pi-durable settles a
      // queued steer unanswered on abort, so the bridge holds nothing to drop.
      try {
        if (params.intent === "interrupt" && record) {
          // request() dials and handshakes under the same bound: an interrupt
          // against a silent daemon fails the stop instead of hanging bb.
          await state.client.request("abort", { conversation: record.conversation });
          // Between two models of an agent's own list no run is there to end the turn: the stop does.
          const turn = state.turns.get(params.threadId);
          if (turn?.held?.own === true && clearAccountHold(turn) !== null) sendTurnClose(params.threadId, turn.turn, "interrupted");
        }
        sendResult(id, { ok: true });
      } catch (error: any) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "thread/fork": {
      // bb's rewind (Edit message on an earlier message) arrives as TWO forks:
      // first into a staged thread id ("<thread>:rewind:<lease>") at the
      // preceding turn's checkpoint, then, when the edited text is sent, into
      // the real thread at the staged session's tip; bb discards the staged id
      // after. pc-agentd's fork binds each new conversation to the thread it
      // names, so the real thread's next create finds the second one. bb's
      // Fork into new thread is ONE fork, at the answer's checkpoint, into the
      // new thread. pi's choice for the branch left is asked after the fork
      // answered (noteForkBranch, #17).
      const threadId = params.threadId;
      try {
        const frame = forkFrame(params);
        // The copy would be a chat with every tool: what the agent may do is not in a conversation that never ran.
        if (unstartedAgents().some((entry) => entry.conversation === frame.conversation)) {
          throw new Error("This agent hasn't started yet, so there is nothing to fork. Send it a message first.");
        }
        const result = await state.client.request("fork", frame);
        stopWatch(threadId);
        state.turns.delete(threadId);
        const record = { conversation: result.conversation, providerThreadId: result.conversation, workspace: frame.workspace };
        state.threads.set(threadId, record);
        sendThreadIdentity(threadId, record.providerThreadId);
        sendResult(id, { providerThreadId: record.providerThreadId, sessionRestorable: true });
        noteForkBranch(threadId, frame, result);
      } catch (error: any) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "thread/discard": {
      // The conversation is durable and stays in the harness; discarding the
      // bb thread only drops bb's view of it (and a staged rewind's record).
      stopWatch(params.threadId);
      state.turns.delete(params.threadId);
      const discarded = threadRecord(params.threadId);
      if (discarded !== null) state.staged.delete(discarded.conversation);
      state.threads.delete(params.threadId);
      state.open.delete(params.threadId);
      sendResult(id, { ok: true });
      return;
    }
    case "skills/configure": {
      // an earlier fix: bb announces the skills of its enabled plugins and the
      // project once per provider process. The roots are bb's own directories,
      // which the dev zone cannot read, so this mirrors them under the tenant
      // home and lists the MIRRORED SKILL.md paths — the daemon never reads a
      // skill; the agent's read tool does, on demand.
      try {
        const skills = stageSkills(params?.roots);
        state.skills = skills;
        await pushSkills(skills);
        sendResult(id, { ok: true, skills: skills.length });
      } catch (error: any) {
        // bb reads no result from this frame, so the failure lives in the log
        // and the previous list stands: a half-mirrored tree is never listed.
        if (process.env.PC_AGENT_DEBUG) process.stderr.write("skills/configure: " + String(error?.message ?? error) + "\n");
        sendResult(id, { ok: false });
      }
      return;
    }
    case "thread/name/set":
    case "thread/archive":
    case "thread/unarchive":
    case "thread/goal/clear":
      sendResult(id, { ok: true });
      return;
    default:
      sendError(id, -32601, "Unknown method " + JSON.stringify(method));
  }
}

function handleLine(line: any = undefined) {
  const trimmed = line.trim();
  if (trimmed === "") return;
  let message;
  try { message = JSON.parse(trimmed); } catch { return; }
  if (typeof message !== "object" || message === null) return;
  void dispatch(message).catch((error) => {
    if (typeof message.id === "number") sendError(message.id, -32000, String(error?.message ?? error));
  });
}

function start(options: any = undefined) {
  // bb hands the bridge this plugin's persistent dataDir and this process's own
  // tempDir. The temp dir holds the approval input (one short-lived file); the
  // data dir holds the staged trees, where the converge's ReadWritePaths
  // already reaches, and the record of the requests already answered — a bb
  // restart replays the daemon's committed view, and that record is what keeps
  // one approval from becoming a second card and a second install (r1 RT4).
  if (options && typeof options.tempDir === "string" && options.tempDir !== "") state.tempDir = options.tempDir;
  if (options && typeof options.dataDir === "string" && options.dataDir !== "") state.dataDir = options.dataDir;
  const notices = noticesRoot();
  if (notices !== null) {
    try {
      mkdirSync(notices, { recursive: true, mode: 0o700 });
      state.noticesWatch = watchFiles(notices, { persistent: false }, sayWaitingNotices);
      state.noticesWatch.on("error", () => {}); // the lines wait for the next chat that opens
    } catch (error: any) {
      debugLine("notices: " + String(error?.message ?? error));
    }
  }
  // No run record is read here: when bb opens a chat, the daemon is asked for that chat's run (takeBackRun).
}

/** The directory that records answered requests, under the plugin's data dir.
 * Null when bb gave no data dir: the in-process Set is then the only memory,
 * which is the pre-r2 behaviour and is declared, not silent. */
function answeredRoot() {
  return state.dataDir === null ? null : join(state.dataDir, "plugin-requests");
}

/** True when this request was already answered — by this process or by an
 * earlier one. The daemon's journal dedup makes the RESULT single; this makes
 * the staging, the card and the CLI single too, across a bb restart. */
/** One debug line, off unless PC_AGENT_DEBUG is set: to stderr, and to
 * PC_AGENT_DEBUG_FILE when a lane has to read it back (bb spawns this host and
 * keeps its own log, so a host's stderr is not always where a person can look). */
function debugLine(message: any = undefined) {
  if (process.env.PC_AGENT_DEBUG === undefined) return;
  const line = String(message ?? "") + String.fromCharCode(10);
  try { process.stderr.write(line); } catch {}
  const file = process.env.PC_AGENT_DEBUG_FILE;
  if (file === undefined || file === "") return;
  try { appendFileSync(file, line); } catch {}
}

function answered(requestId: any = undefined) {
  if (state.pluginRequests.has(requestId)) return true;
  const root = answeredRoot();
  if (root === null) return false;
  try {
    return lstatSync(join(root, requestId)).isFile();
  } catch {
    return false;
  }
}

/** Record that a request was answered, durably when there is a data dir. */
function markAnswered(requestId: any = undefined) {
  state.pluginRequests.add(requestId);
  const root = answeredRoot();
  if (root === null) return;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    writeFileSync(join(root, requestId), "", { mode: 0o600 });
  } catch (error: any) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("could not record plugin request " + requestId + ": " + String(error?.message ?? error) + "\n");
  }
}

/** The questions a thread waits on, in a file of its own: a bridge that starts again must still know the ones it drew, or
 * the next question would take their card away. */
function questionsFile(threadId: any = undefined) {
  return state.dataDir === null ? null : join(state.dataDir, "questions", encodeURIComponent(String(threadId)) + ".json");
}

function questionsOf(threadId: any = undefined) {
  const held = state.questions.get(threadId);
  if (held !== undefined) return held;
  const file = questionsFile(threadId);
  try {
    return file === null ? [] : openQuestions(JSON.parse(readFileSync(file, "utf8")), Date.now());
  } catch {
    return []; // none were kept
  }
}

function setQuestions(threadId: any = undefined, questions: any = undefined) {
  state.questions.set(threadId, questions);
  const file = questionsFile(threadId);
  if (file !== null) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      if (questions.length === 0) rmSync(file, { force: true });
      else {
        const temp = file + "." + randomBytes(6).toString("hex");
        writeFileSync(temp, JSON.stringify({ questions }), { mode: 0o600 });
        renameSync(temp, file);
      }
    } catch (error: any) {
      debugLine("questions " + threadId + ": " + String(error?.message ?? error));
    }
  }
  sendDeltas(threadId, [{ kind: "extension.state", extensionKind: QUESTION_KIND, payload: { questions } }]);
}

/** Put one question on the thread's card. A watch that opens again replays the chat, so a question that is there, or that
 * was answered, is not drawn again. */
function drawQuestion(threadId: any = undefined, event: any = undefined) {
  const question = questionFrom({ ...event, conversation: threadRecord(threadId)?.conversation });
  if (question === null || answered(question.requestId)) return;
  const open = questionsOf(threadId);
  if (open.some((row: any) => row.requestId === question.requestId)) return;
  setQuestions(threadId, [...open, question]);
  // Best effort: without the notifications plugin the question waits in its chat all the same.
  void pluginRpc("push-notifications", "notifications.send", { title: QUESTION_COPY.title, body: question.subject, thread: threadId }, 10_000)
    .catch((error) => debugLine("question notification: " + String(error?.message ?? error)));
}

/** The question was answered, withdrawn, replaced, or ran out: its card goes. */
function closeQuestion(threadId: any = undefined, requestId: any = undefined) {
  const open = questionsOf(threadId);
  if (!open.some((row: any) => row.requestId === requestId)) return;
  markAnswered(requestId);
  setQuestions(threadId, open.filter((row: any) => row.requestId !== requestId));
}

function shutdown() {
  state.noticesWatch?.close();
  for (const turn of state.turns.values()) { clearStartGuard(turn); clearAccountHold(turn); }
  for (const threadId of [...state.closeGuards.keys()]) clearCloseGuard(threadId);
  for (const threadId of [...state.watches.keys()]) stopWatch(threadId);
  state.pluginRequests.clear();
  state.pluginInFlight.clear();
  state.cards.clear();
  state.questions.clear();
  state.client.close();
}

/** The person's press, on its way to pc-agentd. bb runs this in a process of its own, beside the bridges: it asks over its
 * own connection, and the bridge that watches the chat hears the outcome from the daemon. */
async function answerQuestion(input: any = undefined) {
  try {
    await state.client.request("approval-answer", {
      conversation: input.conversation,
      requestId: input.requestId,
      decision: input.decision,
      fingerprint: input.fingerprint,
    });
    return { state: "taken" };
  } catch (error: any) {
    debugLine("question " + input.requestId + ": " + String(error?.code ?? "") + " " + String(error?.message ?? error));
    return { state: ["settled", "conflict", "not-found"].includes(error?.code) ? "closed" : "away" };
  }
}

export default {
  experimental_apiVersion: 1,
  contract: QUESTION_CONTRACT,
  handlers: { "question.answer": answerQuestion },
  dispose: () => state.client.close(),
};
export const experimental_providerBridge = {
  experimental_apiVersion: 1,
  handleLine,
  start,
  onClose: shutdown,
  onSigterm: shutdown,
};
