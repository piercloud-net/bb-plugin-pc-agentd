// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// bb-plugin-provider-pi-durable — the bb host artifact.
//
// The provider bridge for the pc-agent/1 daemon: a bb thread maps to one durable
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
// grammar), with the frame schema in protocol/pc-agent-1.json at the
// the private repo root.
import { connect } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const PROTOCOL = "pc-agent/1";
const MAX_FRAME = 1024 * 1024;
const SOCKET = process.env.PC_AGENT_SOCKET || "/run/pc-agent/agent.sock";

// The daemon is NOT part of this package: it is a separate process that has to be
// listening on the socket. A dial that finds nothing used to surface Node's own
// errno ("connect ENOENT /run/pc-agent/agent.sock"), which reads as a crash inside
// bb and names a path the user has never seen. The shapes that mean "no daemon"
// are translated here into what is missing and what to do; every other dial error
// keeps its own message, because a timeout or a protocol fault is a different
// sentence.
function daemonUnreachable(error, socketPath) {
  const code = error === null || error === undefined ? "" : error.code;
  let why;
  if (code === "ENOENT") why = "there is no socket there";
  else if (code === "ECONNREFUSED") why = "nothing is listening on it";
  else if (code === "EACCES" || code === "EPERM") why = "this process may not open it";
  else return error;
  return new Error(
    "Pi Durable needs the pc-agentd daemon (pc-agent/1) at " + socketPath + "; " + why + " (" + code + "). " +
    "On a piercloud slice: systemctl status pc-agentd. Anywhere else: this plugin is a client and no standalone " +
    "daemon ships with it yet (see the README's \"Relation to other plugins\")."
  );
}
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

// The typed failure of a bound: it carries the op that was waited on and
// nothing else, so an expiry can never echo a prompt, a conversation id or a
// key into bb's error surface (the plugin's pc-agent/1 side never carries a
// key at all).
class AgentTimeout extends Error {
  constructor(op) {
    super("pc-agentd did not answer " + op + " within " + String(REQUEST_TIMEOUT_MS) + " ms");
    this.name = "AgentTimeout";
    this.code = "agent-timeout";
  }
}

// The caps protocol/pc-agent-1.json puts on a request's string fields (the
// schema's maxLength on create.thread, submit.conversation / requestId / text,
// watch.conversation and abort.conversation), which pc-agentd's own decoder
// enforces with requireString (the daemon's own protocol module). A frame that breaks
// one is refused HERE, before it is written: the daemon answers a bad frame by
// ending the connection, so one over-cap prompt would take every live watch on
// that connection with it.
const MAX_ID_CHARS = 256;
const MAX_TEXT_CHARS = 262144;
// The schema's maxLength on create.workspace (protocol/pc-agent-1.json).
const MAX_PATH_CHARS = 4096;
const MAX_NAME_CHARS = 128;
const MAX_HASH_CHARS = 64;
const FIELD_CAPS = {
  create: { thread: MAX_ID_CHARS, workspace: MAX_PATH_CHARS },
  submit: { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, text: MAX_TEXT_CHARS },
  watch: { conversation: MAX_ID_CHARS },
  abort: { conversation: MAX_ID_CHARS },
  respond: { conversation: MAX_ID_CHARS, requestId: MAX_ID_CHARS, name: MAX_NAME_CHARS, hash: MAX_HASH_CHARS },
};

// respond is the one frame whose 'hash' may be empty (disable, uninstall and a
// declined request stage nothing), so the non-empty rule has one named
// exception rather than a second decoder.
const EMPTY_ALLOWED = { respond: ["hash"] };

// The typed refusal of a frame the pinned schema forbids. It names the field and
// the cap and never the value, so a refusal cannot echo a prompt or an id.
class AgentFrameError extends Error {
  constructor(field, detail) {
    super("pc-agent/1 refuses " + field + ": " + detail);
    this.name = "AgentFrameError";
    this.code = "agent-frame";
  }
}

// checkFields() is the plugin's half of the schema: every string field the file
// caps is a non-empty string inside its cap, or nothing is written at all.
function checkFields(op, values) {
  const caps = FIELD_CAPS[op];
  if (caps === undefined) return;
  for (const [field, limit] of Object.entries(caps)) {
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

function write(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}
function sendResult(id, result) {
  write({ jsonrpc: "2.0", id, result });
}
function sendError(id, code, message) {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}
function notify(method, params) {
  write({ jsonrpc: "2.0", method, params });
}

// --- pc-agent/1 client -----------------------------------------------------
// One length-prefixed JSON frame per message: 4-byte big-endian length, then
// UTF-8 JSON. Strict decode: a duplicate key or a frame over the cap refuses
// the connection; unknown fields are ignored here, as the schema says — the
// daemon is the authority on its own frames, this side is the authority on
// ours.

function encodeFrame(value) {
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
// (the daemon's protocol module, which compares decoded keys the same way).
function rejectDuplicateKeys(text) {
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

function decodeFrame(body) {
  if (body.length > MAX_FRAME) throw new Error("frame over the 1 MiB cap");
  const text = body.toString("utf8");
  rejectDuplicateKeys(text);
  const value = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("frame is not a JSON object");
  }
  return value;
}

class AgentClient {
  constructor(socketPath) {
    this.socketPath = socketPath;
    this.socket = null;
    this.pending = new Map();
    this.nextId = 1;
    // One handler per watch, keyed by the watch id the daemon names the
    // stream with: two threads stream at once, each into its own thread.
    this.subscribers = new Map();
    this.onClose = null;
    // The hello handshake is per connection, and one dial is shared by every
    // request that arrives while it is in flight.
    this.handshaked = false;
    this.handshake = null;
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
    let refuseDial = () => {};
    const attempt = { socket };
    attempt.promise = new Promise((resolve, reject) => {
      refuseDial = reject;
      const refuse = (error) => {
        // A dial that failed never became the connection: its socket goes here,
        // so a refused connect leaks nothing.
        socket.destroy();
        reject(error);
      };
      socket.once("error", (error) => refuse(daemonUnreachable(error, this.socketPath)));
      socket.once("connect", () => {
        socket.removeListener("error", refuse);
        this.adopt(socket);
        resolve();
      });
    });
    // A bound that expires during the dial destroys this attempt's socket and
    // fails everyone waiting on it: a connect that hangs cannot wedge the client
    // for good.
    attempt.abandon = (error) => {
      socket.destroy();
      refuseDial(error);
    };
    this.dialing = attempt;
    const clear = () => { if (this.dialing === attempt) this.dialing = null; };
    attempt.promise.then(clear, clear);
    return attempt.promise;
  }
  // adopt() binds every handler to THIS socket: the socket is the identity, so a
  // socket that is no longer the client's connection can never null the live
  // one, reset its stream or fail the requests still owed an answer on it.
  adopt(socket) {
    this.socket = socket;
    this.handshaked = false;
    this.handshake = null;
    this.buffers.set(socket, Buffer.alloc(0));
    socket.on("data", (chunk) => this.onData(socket, chunk));
    socket.on("error", () => this.failConnection(socket, new Error("pc-agentd connection failed")));
    socket.on("close", () => this.failConnection(socket, new Error("pc-agentd connection closed")));
  }
  // failConnection() is one socket reporting its own end, and it acts only while
  // that socket is still the connection: an orphan's death says nothing about
  // the live one and must not fail what the live one owes.
  failConnection(socket, error) {
    if (this.socket !== socket) return;
    this.socket = null;
    this.handshaked = false;
    this.handshake = null;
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
      const pending = this.exchange(id, { v: PROTOCOL, id, op: "hello" }).then((result) => {
        if (result.proto !== 1) throw new Error("pc-agentd does not speak pc-agent/1: hello answered an unexpected proto");
        this.handshaked = true;
      });
      const clear = () => { this.handshake = null; };
      pending.then(clear, clear);
      this.handshake = pending;
    }
    await this.handshake;
  }
  exchange(id, frame) {
    return new Promise((resolve, reject) => {
      const socket = this.socket;
      if (socket === null) { reject(new Error("pc-agentd connection closed")); return; }
      // The socket is recorded with the pending request: an expiry then knows
      // which connection owed the answer, and can leave any other one alone.
      this.pending.set(id, { resolve, reject, socket });
      try { socket.write(encodeFrame(frame)); } catch (error) { this.pending.delete(id); reject(error); }
    });
  }
  // request() is the only way to touch the socket, so every exchange is
  // bounded as one: dial, handshake, write, the daemon's answer.
  request(op, params = {}, explicitId) {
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
    let timer = null;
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
  drop(error, socket) {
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
  onData(socket, chunk) {
    if (this.socket !== socket) return;
    let buffer = Buffer.concat([this.buffers.get(socket) ?? Buffer.alloc(0), chunk]);
    while (buffer.length >= 4) {
      const size = buffer.readUInt32BE(0);
      if (size > MAX_FRAME) { this.drop(new Error("pc-agentd sent a frame over the 1 MiB cap")); return; }
      if (buffer.length < 4 + size) break;
      const body = buffer.subarray(4, 4 + size);
      buffer = buffer.subarray(4 + size);
      let frame;
      try { frame = decodeFrame(body); } catch (error) { this.drop(error); return; }
      this.onFrame(frame);
    }
    this.buffers.set(socket, buffer);
  }
  onFrame(frame) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("frame " + JSON.stringify(frame) + "\n");
    if (typeof frame.id === "number" && this.pending.has(frame.id)) {
      const { resolve, reject } = this.pending.get(frame.id);
      this.pending.delete(frame.id);
      if (frame.ok === true) resolve(frame.result ?? {});
      else reject(new Error(frame.error?.message || "pc-agentd refused the request"));
      return;
    }
    if (typeof frame.watch === "number") {
      const handler = this.subscribers.get(frame.watch);
      if (handler) handler(frame);
      return;
    }
  }
  subscribe(watchId, handler) {
    this.subscribers.set(watchId, handler);
  }
  unsubscribe(watchId) {
    this.subscribers.delete(watchId);
  }
  failAll(error) {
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

const state = {
  client: new AgentClient(SOCKET),
  threads: new Map(), // threadId -> { conversation, providerThreadId }
  turns: new Map(),   // threadId -> { turn, itemOpen, itemKey, boundarySent }
  watches: new Map(), // threadId -> the thread's one watch (see watchRecord)
  // The plugin requests this process has already answered. A re-watch replays
  // the daemon's committed view, so the same plugin.request can arrive twice;
  // the daemon's own dedup makes the second answer harmless, and this keeps the
  // staging and the CLI from running twice as well.
  pluginRequests: new Set(), // requestId, this process
  tempDir: null, // this process's own temp dir, from start()
  dataDir: null, // this plugin's persistent data dir, from start()
};

// A dropped socket resumes every live watch; nothing else in the bridge
// reacts to the daemon going away.
state.client.onClose = () => {
  for (const threadId of [...state.watches.keys()]) resumeWatch(threadId);
};

function threadRecord(threadId) {
  return state.threads.get(threadId) ?? null;
}

function sendDeltas(threadId, deltas) {
  if (deltas.length === 0) return;
  notify(DELTA, { threadId, deltas });
}

function sendThreadIdentity(threadId, providerThreadId) {
  notify("thread/identity", { threadId, providerThreadId, sessionRestorable: true });
}

// the private tracker #352: a thread with no project gets bb's personal workspace —
// environment-personal-workspace provisions it under its own host-data dir on
// the slice root, which W2 binds to the projects tree's hidden .threads area.
// The plugin has NO root setting (B0), so the bind plus this ONE fixed prefix
// entry is the whole translation: the path bb announces as the thread's
// workspace becomes the path the agent's tools see inside the dev zone.
// Every other path (a project thread's real root) passes through untouched;
// pc-agentd then decides whether it is under the workspace roots.
const PERSONAL_WORKSPACE_PREFIX = "/var/lib/pc-bb/plugins/environment-personal-workspace/host-data/workspaces";
const PERSONAL_WORKSPACE_ZONE = "/home/pc/projects/.threads";

function threadWorkspace(cwd) {
  if (typeof cwd !== "string") return cwd;
  if (cwd === PERSONAL_WORKSPACE_PREFIX) return PERSONAL_WORKSPACE_ZONE;
  if (cwd.startsWith(PERSONAL_WORKSPACE_PREFIX + "/")) {
    return PERSONAL_WORKSPACE_ZONE + cwd.slice(PERSONAL_WORKSPACE_PREFIX.length);
  }
  return cwd;
}

// ensureConversation creates the durable conversation for a bb thread, with
// the thread's workspace — the cwd bb's thread/start and thread/resume carry
// (the same path bb's "Using workspace" line prints), translated across the
// one personal-workspace prefix. A caller that cannot name the workspace
// (turn/start has no cwd) reaches the daemon only for a thread that already
// has a record; an unknown thread is refused by checkFields, never defaulted.
async function ensureConversation(threadId, workspace) {
  const existing = threadRecord(threadId);
  if (existing) return existing;
  const result = await state.client.request("create", { thread: threadId, workspace: threadWorkspace(workspace) });
  const record = { conversation: result.conversation, providerThreadId: result.conversation, workspace: threadWorkspace(workspace) };
  state.threads.set(threadId, record);
  return record;
}

function closeOpenItem(threadId, status) {
  const turn = state.turns.get(threadId);
  if (!turn || !turn.itemOpen) return;
  turn.itemOpen = false;
  sendDeltas(threadId, [{
    kind: "item.close",
    key: turn.itemKey,
    status,
    item: { type: "agentMessage", text: turn.text ?? "" },
    providerTurnId: turn.turn,
  }]);
}

function onEvent(threadId, frame) {
  const turn = state.turns.get(threadId);
  const event = frame.event;
  if (!event) return;
  switch (event.type) {
    case "state":
      sendDeltas(threadId, [{ kind: "turn.mainRun", state: event.state === "running" ? "running" : "idle" }]);
      break;
    case "turn.started":
      if (!turn) return;
      turn.turn = event.turn;
      sendDeltas(threadId, [{ kind: "turn.open", providerTurnId: event.turn }]);
      break;
    case "assistant.delta": {
      if (!turn) return;
      if (!turn.itemOpen) {
        turn.itemOpen = true;
        turn.itemKey = { providerItemId: (event.turn || "turn") + ":message" };
        turn.text = "";
        sendDeltas(threadId, [{
          kind: "item.open",
          key: turn.itemKey,
          item: { type: "agentMessage", text: "" },
          providerTurnId: event.turn,
        }]);
      }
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
      if (!turn.itemOpen) {
        turn.itemOpen = true;
        turn.itemKey = { providerItemId: (event.turn || "turn") + ":message" };
        turn.text = "";
        sendDeltas(threadId, [{
          kind: "item.open",
          key: turn.itemKey,
          item: { type: "agentMessage", text: "" },
          providerTurnId: event.turn,
        }]);
      }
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
      sendDeltas(threadId, [{
        kind: "item.open",
        key: { providerItemId: event.call },
        item: { type: "tool", tool: event.tool, args },
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "tool.completed": {
      if (!turn) return;
      sendDeltas(threadId, [{
        kind: "item.close",
        key: { providerItemId: event.call },
        status: event.isError ? "failed" : "completed",
        item: { type: "tool", tool: event.tool, result: event.output, ...(event.isError ? { error: event.output } : {}) },
        providerTurnId: event.turn,
      }]);
      break;
    }
    case "tool.interrupted": {
      if (!turn) return;
      const key = { providerItemId: event.call };
      const item = { type: "tool", tool: event.tool };
      sendDeltas(threadId, [
        { kind: "item.open", key, item, providerTurnId: event.turn },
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
    case "turn.completed": {
      if (!turn || turn.boundarySent) return;
      closeOpenItem(threadId, event.status === "completed" ? "completed" : "interrupted");
      turn.boundarySent = true;
      sendDeltas(threadId, [{
        kind: "turn.boundary",
        status: event.status,
        ...(event.error ? { error: { message: event.error } } : {}),
        claimIfIdle: true,
        providerTurnId: event.turn,
      }]);
      break;
    }
    default:
      break;
  }
}

// A watch is per THREAD, not per turn: pc-agentd keeps a watcher until the
// client closes the connection or the stream ends with done=true, and the pinned
// schema has no unwatch verb (protocol/pc-agent-1.json; the daemon's server has none),
// so a watch per turn would leave one live watcher per turn behind — each one a
// full conversationEvents read per commit and a copy of every event on the wire.
// One stream is reused by every turn of its thread and (re)opened only when
// there is none, when the last one ended or failed to open, or when the
// connection dropped: the daemon's view is committed, so a re-watch replays
// exactly what was missed and a turn a pc-agentd restart cut is still closed
// instead of staying "running" in bb forever.
const MAX_REWATCH = 30;
const REWATCH_DELAY_MS = 200;

// watchRecord() is a thread's one watch: its stream, the last seq it saw, its
// reconnect budget, and whether that stream is open on the current connection.
function watchRecord(threadId, record, fromSeq) {
  const watch = {
    threadId,
    record,
    lastSeq: fromSeq,
    attempts: 0,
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
async function openWatch(threadId, record, fromSeq) {
  let watch = state.watches.get(threadId);
  if (watch !== undefined && (watch.stopped || watch.failed)) {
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
function openStream(watch) {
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
  state.client.subscribe(watchId, (frame) => {
    if (watch.stopped || watch.id !== watchId) return;
    if (frame.done === true) { stopWatch(threadId); return; }
    if (typeof frame.seq === "number" && frame.seq > watch.lastSeq) watch.lastSeq = frame.seq;
    onEvent(threadId, frame);
  });
  let attempt = null;
  attempt = state.client.request("watch", { conversation: watch.record.conversation, fromSeq: watch.lastSeq }, watchId)
    .then(() => {
      watch.live = true;
      watch.failed = false;
      return watchId;
    })
    .catch((error) => {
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

function stopWatch(threadId) {
  const watch = state.watches.get(threadId);
  if (!watch) return;
  watch.stopped = true;
  watch.live = false;
  if (watch.id !== null) state.client.unsubscribe(watch.id);
  state.watches.delete(threadId);
}

function resumeWatch(threadId) {
  const watch = state.watches.get(threadId);
  if (!watch || watch.stopped) return;
  // The connection this watch was streaming on is gone.
  watch.live = false;
  if (watch.attempts >= MAX_REWATCH) {
    stopWatch(threadId);
    const turn = state.turns.get(threadId);
    if (turn && !turn.boundarySent) {
      closeOpenItem(threadId, "interrupted");
      turn.boundarySent = true;
      sendDeltas(threadId, [{
        kind: "turn.boundary",
        status: "interrupted",
        error: { message: "pc-agentd did not come back" },
        claimIfIdle: true,
        providerTurnId: turn.turn,
      }]);
    }
    return;
  }
  watch.attempts += 1;
  const timer = setTimeout(() => {
    const current = state.watches.get(threadId);
    if (!current || current !== watch || watch.stopped) return;
    // A turn may have re-opened the stream while this timer waited.
    if (watch.live || watch.opening !== null) return;
    void openStream(watch).catch(() => resumeWatch(threadId));
  }, REWATCH_DELAY_MS);
  if (typeof timer.unref === "function") timer.unref();
}


// --- plugin requests (W3, the private tracker #352) ----------------------------------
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
const BB_SERVER_URL = process.env.PC_BB_SERVER_URL || "http://127.0.0.1:38886";
const BB_DATA_DIR = process.env.PC_BB_DATA_DIR || "/var/lib/pc-bb";
const STAGED_ROOT = process.env.PC_BB_STAGED_PLUGINS || join(BB_DATA_DIR, "staged-plugins");
const PROJECTS_ROOT = process.env.PC_BB_PROJECTS || "/home/pc/projects";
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
// the harness's per-case bound under the gate's load (the private tracker #491).
const tightenOnly = (name, shipped) => {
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
// and every environment-* plugin), and the ones the host operator disables.
// The second list is the copy the HOST holds equal to its own staging role:
// the host reads it out of this file instead of keeping a second copy, so a
// release that adds an id fails the host's CI here instead of letting an agent
// re-enable it on a slice.
const CONVERGE_MANAGED = ["provider-pi-durable", "sites"];
const CONVERGE_MANAGED_PREFIXES = ["environment-"];
const CONVERGE_DISABLED = [
  "provider-pi",
  "provider-claude-code",
  "provider-codex",
  "provider-acp",
  "connect",
  "bb--connect-next",
  "bb-account",
  "push-notifications",
];
/** True when the agent may never touch this plugin id, with no card: one of
 * the release's own plugins (the durable provider, every environment-* one) or
 * one the release disables. The id tested is always the one the staged
 * package.json declares — the id bb installs under — never the directory name
 * the agent chose, so a renamed tree cannot slip a managed id past the list.
 * The tenant copy for this refusal is the tool description's own sentence
 * ("Plugins that are part of piercloud ... are refused without asking the
 * owner"): the respond frame carries no message field, so there is no per-
 * request channel for refusal text and none is invented. */
function refused(id) {
  return CONVERGE_MANAGED.includes(id)
    || CONVERGE_MANAGED_PREFIXES.some((prefix) => id.startsWith(prefix))
    || CONVERGE_DISABLED.includes(id);
}

/** The tree the request names, or null when it is not one this side may read:
 * absolute, inside PROJECTS_ROOT, and a real directory (never a symlink, so a
 * planted link cannot make the staged copy read something else). */
function treeRoot(raw) {
  if (typeof raw !== "string" || raw === "" || raw.includes("\u0000")) return null;
  if (!raw.startsWith("/")) return null;
  if (raw.split("/").includes("..")) return null;
  const cleaned = raw.replace(/\/+$/, "");
  if (!cleaned.startsWith(PROJECTS_ROOT + "/")) return null;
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
function copyManifest(root, dest) {
  const lines = [];
  let bytes = 0;
  const walk = (dir, out, prefix, depth) => {
    if (depth > MAX_STAGED_DEPTH) throw new Error("the tree is nested deeper than " + String(MAX_STAGED_DEPTH) + " levels");
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      Buffer.compare(Buffer.from(a.name, "utf8"), Buffer.from(b.name, "utf8")),
    );
    for (const entry of entries) {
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
      } catch (error) {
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
  const text = lines.map((line) => line.kind + " " + line.digest + " " + line.relative + "\n").join("");
  // entries is the cap's unit; files is the card's ("N files", the design's
  // V10 sentence), which counts regular files only.
  return {
    hash: createHash("sha256").update(text).digest("hex"),
    entries: lines.length,
    files: lines.filter((line) => line.kind === "f").length,
    bytes,
  };
}

/** The id a staged copy declares — the id bb installs it under: the final
 * package-name component minus the bb-plugin- prefix (bb 0.49.0's own rule,
 * the plugin-authoring reference's "Plugin id"). Read from the staged copy,
 * never the source: the source can be rewritten between staging and the
 * install, the staged copy cannot (r1 RT1/TM-2). */
function declaredPluginId(dir) {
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

/** What the staging root's PENDING area already holds, in entries and bytes.
 * One entry is one lstat'd child of any kind, a directory included: a
 * directory spends an inode and a path, and counting only regular files left
 * the cap blind to a tree of empty directories (r2 RT3/F3).
 *
 * Approved trees are NOT counted. Each one needed the owner's own click, so
 * the agent cannot use them to fill the root, and counting them refused a
 * request with "the owner has not answered earlier requests" after a string of
 * requests the owner HAD answered (r2 RT6). */
function stagedUsage() {
  const held = { files: 0, bytes: 0 };
  const pendingRoot = join(STAGED_ROOT, PENDING_DIR);
  let requests;
  try {
    requests = readdirSync(pendingRoot, { withFileTypes: true });
  } catch {
    return held; // no pending area yet: nothing is held
  }
  for (const request of requests) {
    if (!request.isDirectory()) continue;
    const walk = (at) => {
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
function stage(name, path, requestId) {
  const root = treeRoot(path);
  if (root === null) throw new Error("the plugin tree must be a directory under " + PROJECTS_ROOT);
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
    if (state.pluginRequests.has(entry.name)) continue;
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
    if (held.files + tree.entries > MAX_STAGED_ROOT_FILES) {
      throw new Error("the staging root holds more than " + String(MAX_STAGED_ROOT_FILES) + " entries; the owner has not answered earlier requests");
    }
    if (held.bytes + tree.bytes > MAX_STAGED_ROOT_BYTES) {
      throw new Error("the staging root is larger than " + String(MAX_STAGED_ROOT_BYTES) + " bytes; the owner has not answered earlier requests");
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
function promote(tree) {
  if (existsSync(tree.approved)) {
    rmSync(tree.pending, { recursive: true, force: true });
    return tree.approved;
  }
  renameSync(tree.pending, tree.approved);
  return tree.approved;
}

/** One bb CLI call as pc-bb against loopback. Kept for the plugin rpc call
 * that raises the approval card; the install/enable/disable/uninstall verbs
 * moved to bbApi below, because this same CLI silently no-ops for them in
 * pc-bb's sandboxed environment (#450). */
function bbCli(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      BB_CLI,
      args,
      {
        env: { ...process.env, HOME: BB_DATA_DIR, BB_SERVER_URL },
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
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

/** Ask the owner, through the plugin's own server artifact. The card is raised
 * by bb.ui.requestInput there (the host context has no ui), reached over bb's
 * loopback API by the plugin's own rpc method: one hop, as pc-bb, and the answer
 * comes back to this call. */
async function askOwner(threadId, request, tree) {
  const input = {
    threadId,
    requestId: request.requestId,
    action: request.action,
    name: request.name,
    files: tree === null ? 0 : tree.files,
    bytes: tree === null ? 0 : tree.bytes,
    hash: tree === null ? "" : tree.hash,
  };
  const dir = state.tempDir || tmpdir();
  const inputPath = join(dir, "bb-plugin-approval-" + request.requestId + ".json");
  writeFileSync(inputPath, JSON.stringify(input), { mode: 0o600 });
  try {
    const stdout = await bbCli(
      ["plugin", "rpc", "call", PLUGIN_ID, "plugin.approval", "--input-file", inputPath, "--json"],
      CLI_TIMEOUT_MS,
    );
    let answer;
    try {
      answer = JSON.parse(stdout);
    } catch {
      throw new Error("the approval call did not answer JSON");
    }
    // The CLI prints the method's result; an envelope is accepted too, so a
    // future CLI that prints {ok,result} does not silently read as no answer.
    if (answer && answer.ok === true && answer.result !== undefined) answer = answer.result;
    if (answer === null || typeof answer !== "object") throw new Error("the approval call answered nothing");
    if (answer.outcome === "cancelled") return { approved: false, reason: String(answer.reason ?? "cancelled") };
    return { approved: answer.decision === "install", reason: String(answer.decision ?? "declined") };
  } finally {
    rmSync(inputPath, { force: true });
  }
}

/** One bb API call as pc-bb against the same loopback surface the CLI
 * reached: the API bb's own UI drives, admitted for this uid by the same nft
 * table. bb 0.49.0's CLI silently no-ops for the plugin verbs in pc-bb's
 * sandboxed environment — RC 0, zero output, nothing installed (#450) — so an
 * approved card installed nothing at all. A non-2xx is thrown, never read as
 * a success. */
async function bbApi(method, url, body) {
  const response = await fetch(BB_SERVER_URL + url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error("bb API " + method + " " + url + " answered " + response.status + ": " + text.slice(0, 200));
  try { return JSON.parse(text); } catch { return text; }
}

/** Run the action bb's plugin API performs, once the owner has said Install.
 * The install names the PROMOTED tree (tree.installed), never the pending
 * copy: the pending copy is gone by then, and the promoted tree is the one
 * the fingerprint describes. */
async function execute(request, tree) {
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

/** The status a successful action answers: its own verb, never "installed"
 * for a disable or an uninstall — the tool's sentence is the model's whole
 * view of what the owner's bb did (r1 F1). */
const STATUS_FOR_ACTION = { install: "installed", update: "installed", disable: "disabled", uninstall: "uninstalled" };

/** The whole request, from the committed event to the answer pc-agentd commits
 * as the tool result. Every exit answers: a request that cannot be staged, is
 * refused, is declined or fails is still one respond, so the agent is never left
 * waiting on a card nobody will raise. */
async function handlePluginRequest(threadId, event) {
  const record = threadRecord(threadId);
  if (!record) return;
  const request = {
    requestId: String(event.requestId ?? ""),
    action: String(event.action ?? ""),
    name: String(event.name ?? ""),
    path: String(event.path ?? ""),
  };
  const answer = async (status, hash) => {
    await state.client.request("respond", {
      conversation: record.conversation,
      requestId: request.requestId,
      status,
      name: request.name === "" ? "unknown" : request.name,
      hash: hash ?? "",
    });
    // Only once the daemon has committed the result: a crash before this line
    // leaves the request answerable, a crash after it leaves it answered.
    markAnswered(request.requestId);
  };
  if (answered(request.requestId)) return;
  // In flight from here: a second copy of the same event (a re-watch racing the
  // first) must not stage or ask again while the first is waiting.
  state.pluginRequests.add(request.requestId);
  let tree = null;
  try {
    if (refused(request.name)) {
      await answer("refused");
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
        await answer("refused");
        return;
      }
    }
    const decision = await askOwner(threadId, request, tree);
    if (!decision.approved) {
      // Nothing was installed, so THIS REQUEST'S pending copy has no reader and
      // is removed. An approved tree for the same bytes is never touched: it is
      // the installed plugin's home, and a declined or unanswered card must not
      // uninstall a plugin the owner already approved (r2 F2).
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      await answer("declined");
      return;
    }
    // The owner said Install: one rename makes the approved bytes the tree bb
    // installs. An existing tree for the same fingerprint is kept as it is.
    if (tree !== null) tree.installed = promote(tree);
    await execute(request, tree);
    await answer(STATUS_FOR_ACTION[request.action] ?? "installed", tree === null ? "" : tree.hash);
  } catch (error) {
    const message = String((error && error.message) || error);
    // The refusal copy is the owner's, not a stack trace: a request that never
    // reached a card answers refused, and one that failed after the answer
    // answers failed.
    if (/must be a directory under|symlink|not a regular file|larger than|more than|nested deeper|is empty|longer than/.test(message)) {
      // A refused tree was copied but never installed: drop this request's
      // pending copy, and nothing else (an approved tree is not this exit's).
      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });
      await answer("refused").catch(() => undefined);
    } else {
      await answer("failed").catch(() => undefined);
    }
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("plugin request failed: " + message + "\n");
  }
}

// --- JSON-RPC dispatch -----------------------------------------------------

function promptText(input) {
  const parts = Array.isArray(input) ? input : [];
  const texts = [];
  for (const part of parts) {
    if (part && part.type === "text" && typeof part.text === "string") texts.push(part.text);
  }
  return texts.join("\n").trim();
}

const CAPABILITIES = {
  sessionRestore: true,
  threadArchive: false,
  threadRename: true,
  threadGoalClear: false,
  fork: "none",
  approvalEnforcedBy: "runtime",
  grammarVersions: [3, 3],
  steerMode: "queue",
  skills: { configure: false },
  commands: { list: false },
};

async function dispatch(message) {
  const { id, method, params } = message;
  if (typeof method !== "string") return;
  switch (method) {
    case "initialize":
      sendResult(id, { protocolVersion: params?.protocolVersion ?? 1, capabilities: CAPABILITIES });
      return;
    case "model/list":
      // bb 0.49.0 validates this answer against its own availableModelSchema
      // (packages/domain/src/provider-types.ts:17,34): every
      // supportedReasoningEfforts entry is an OBJECT {reasoningEffort,
      // description}, description mandatory — a bare string array makes the
      // whole catalog load fail ("Invalid input: expected object, received
      // string") while the plugin still reports status running, so a tenant
      // would have no model to pick.
      //
      // The effort is bb's own default reasoning level (D6, A14): the composer
      // preselects defaultReasoningEffort, and bb's create-thread fallback is
      // DEFAULT_REASONING_LEVEL ("medium", server/dist/start-server.js:73495),
      // so a catalog that offered anything else would disagree with the value
      // bb validates. The level never reaches the model: pc-agentd runs the
      // turn at the thinking level the chosen provider row sets.
      sendResult(id, {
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
      });
      return;
    case "provider/health":
      sendResult(id, {
        supported: true,
        health: {
          status: "ready",
          statusMessage: null,
          accountEmail: null,
          planLabel: null,
          installedVersion: null,
          minimumSupportedVersion: null,
          canInstall: false,
          canUpdate: false,
          loginCommand: null,
        },
      });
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
        const record = await ensureConversation(params.threadId, params.cwd);
        sendThreadIdentity(params.threadId, record.providerThreadId);
        sendResult(id, { providerThreadId: record.providerThreadId, sessionRestorable: true });
      } catch (error) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "thread/resume": {
      try {
        const record = await ensureConversation(params.threadId, params.cwd);
        sendThreadIdentity(params.threadId, record.providerThreadId);
        sendResult(id, { providerThreadId: record.providerThreadId, sessionRestorable: true });
      } catch (error) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "turn/start": {
      const threadId = params.threadId;
      try {
        const record = await ensureConversation(threadId);
        const text = promptText(params.input);
        if (text === "") { sendError(id, -32602, "Missing input text"); return; }
        const submit = { conversation: record.conversation, requestId: params.clientRequestId, text };
        // A prompt the schema forbids is refused before bb is told anything: no
        // accepted delta and no turn for a submit that is never written.
        checkFields("submit", submit);
        state.turns.set(threadId, { turn: null, itemOpen: false, itemKey: null, text: "", boundarySent: false });
        sendDeltas(threadId, [{ kind: "input.accepted", clientRequestId: params.clientRequestId }]);
        const result = await state.client.request("submit", submit);
        // A duplicate submit is a retried turn: the watch opens anyway, so
        // bb gets the stream it missed instead of a turn that never reports.
        await openWatch(threadId, record, result.seq);
        sendResult(id, { threadId });
      } catch (error) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "turn/steer":
      sendError(id, -32000, "The durable harness takes a new turn, not a steer: stop the turn and send again.");
      return;
    case "thread/stop": {
      const record = threadRecord(params.threadId);
      try {
        if (params.intent === "interrupt" && record) {
          // request() dials and handshakes under the same bound: an interrupt
          // against a silent daemon fails the stop instead of hanging bb.
          await state.client.request("abort", { conversation: record.conversation });
        }
        sendResult(id, { ok: true });
      } catch (error) {
        sendError(id, -32000, String(error?.message ?? error));
      }
      return;
    }
    case "thread/discard": {
      // The conversation is durable and stays in the harness; discarding the
      // bb thread only drops bb's view of it.
      stopWatch(params.threadId);
      state.turns.delete(params.threadId);
      sendResult(id, { ok: true });
      return;
    }
    case "thread/name/set":
    case "thread/archive":
    case "thread/unarchive":
    case "thread/goal/clear":
    case "skills/configure":
      sendResult(id, { ok: true });
      return;
    default:
      sendError(id, -32601, "Unknown method " + JSON.stringify(method));
  }
}

function handleLine(line) {
  const trimmed = line.trim();
  if (trimmed === "") return;
  let message;
  try { message = JSON.parse(trimmed); } catch { return; }
  if (typeof message !== "object" || message === null) return;
  void dispatch(message).catch((error) => {
    if (typeof message.id === "number") sendError(message.id, -32000, String(error?.message ?? error));
  });
}

function start(options) {
  // bb hands the bridge this plugin's persistent dataDir and this process's own
  // tempDir. The temp dir holds the approval input (one short-lived file); the
  // data dir holds the staged trees, where the converge's ReadWritePaths
  // already reaches, and the record of the requests already answered — a bb
  // restart replays the daemon's committed view, and that record is what keeps
  // one approval from becoming a second card and a second install (r1 RT4).
  if (options && typeof options.tempDir === "string" && options.tempDir !== "") state.tempDir = options.tempDir;
  if (options && typeof options.dataDir === "string" && options.dataDir !== "") state.dataDir = options.dataDir;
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
function answered(requestId) {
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
function markAnswered(requestId) {
  state.pluginRequests.add(requestId);
  const root = answeredRoot();
  if (root === null) return;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    writeFileSync(join(root, requestId), "", { mode: 0o600 });
  } catch (error) {
    if (process.env.PC_AGENT_DEBUG) process.stderr.write("could not record plugin request " + requestId + ": " + String(error?.message ?? error) + "\n");
  }
}

function shutdown() {
  for (const threadId of [...state.watches.keys()]) stopWatch(threadId);
  state.pluginRequests.clear();
  state.client.close();
}

export default { experimental_apiVersion: 1, contract: { name: "provider-pi-durable-host" }, handlers: {} };
export const experimental_providerBridge = {
  experimental_apiVersion: 1,
  handleLine,
  start,
  onClose: shutdown,
  onSigterm: shutdown,
};
