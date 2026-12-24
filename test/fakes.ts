// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// Fakes for the provider-pi-durable tests: a pc-agentd that speaks
// protocol/pc-agent-1.json and a pc-model-relay admin socket that speaks
// the relay's admin contract.
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_FRAME = 1024 * 1024;

// The caps pc-agentd's own decoder enforces on a request's string fields (the daemon
// protocol.ts requireString, from protocol/pc-agent-1.json's maxLength). A frame
// that breaks one is answered bad-frame and the connection ends, which is why
// the plugin has to refuse such a frame on its own side.
const FIELD_CAPS: Record<string, any> = {
  // model and thinking_level are optional (lane bb-model-choice): an older
  // plugin sends neither, a new one sends them only to a daemon that listed them.
  create: { thread: 256, workspace: 4096, model: 200, thinking_level: 16 },
  submit: { conversation: 256, requestId: 256, text: 262144, model: 200, thinking_level: 16 },
  // A steer carries no workspace: the run it joins already resolved its
  // environment (protocol/pc-agent-1.json, #1739).
  steer: { conversation: 256, requestId: 256, text: 262144 },
  watch: { conversation: 256 },
  abort: { conversation: 256 },
  respond: { conversation: 256, requestId: 256, name: 128, hash: 64, reason: 512 },
  // The answer to a pi package request (t875): the caps are the schema's own
  // maxLength on the pi-package-result branch, which the daemon enforces
  // (src/protocol.ts) and which the bridge must therefore never exceed.
  "pi-package-result": { conversation: 256, requestId: 256, name: 128, version: 64, integrity: 512, reason: 512 },
  // The answer to a model route request (lane classifier-models): the caps are
  // protocol/pc-agent-1.json's model-route-result branch. provider, host and
  // reason may be empty: an answer that named nothing still answers.
  "model-route-result": { conversation: 256, requestId: 256, outcome: 16, provider: 64, host: 256, reason: 512 },
  // adopt (lane subagents, design B): a child thread's first turn binds to the helper's running conversation.
  adopt: { thread: 256, requestId: 256 },
};

// respond is the one frame whose hash may be empty (disable, uninstall and a
// declined request stage nothing), the same exception pc-agentd's decoder has,
// and whose reason is optional: a host that predates the field sends none
// (protocol/pc-agent-1.json, an earlier fix).
const EMPTY_ALLOWED: Record<string, any> = { respond: ["hash"], "pi-package-result": ["version", "integrity"], "model-route-result": ["provider", "host", "reason"] };
const OPTIONAL_FIELDS: Record<string, any> = { respond: ["reason"], create: ["model", "thinking_level"], submit: ["model", "thinking_level"] };

function brokenCap(frame: any = undefined) {
  for (const [field, limit] of Object.entries(FIELD_CAPS[frame.op] ?? {}) as [string, any][]) {
    const value = frame[field];
    if (value === undefined && (OPTIONAL_FIELDS[frame.op] ?? []).includes(field)) continue;
    const emptyAllowed = (EMPTY_ALLOWED[frame.op] ?? []).includes(field);
    if (typeof value !== "string" || (value.length === 0 && !emptyAllowed) || value.length > limit) {
      return "'" + field + "' must be a " + (emptyAllowed ? "" : "non-empty ") + "string of at most " + String(limit) + " characters";
    }
  }
  return null;
}

function encode(value: any = undefined) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

export function tempSocketDir(prefix: any = undefined) {
  return mkdtempSync(join(tmpdir(), prefix));
}

// hello is the operator's verb the bridge never asks. list IS asked now (lane
// durable-shared): a restarted bridge asks the daemon which runs are live instead of
// keeping a record of its own, so list carries running, turn and turnSeq — the
// daemon's own answer, derived here from the frames the fake committed, the way
// pc-agentd derives them from pi-durable's journal and its pi.live document. The
// fake and the suite share these builders, and the suite validates them against
// protocol/pc-agent-1.json's declared results, so the shapes are pinned without a
// hand-written copy of them in the test.
export function helloResult(state: any = undefined) {
  // features: what this daemon can carry that an older one cannot, when a case asks
  // for a daemon that knows a marker (lane bb-fold). Left out otherwise, and that
  // absence is not an accident of the fake: it is exactly what an old daemon sends,
  // which is why a bridge must answer the older op there.
  return {
    proto: 1,
    harness: "fake",
    conversations: state.conversations.size,
    ...(Array.isArray(state.features) ? { features: state.features } : {}),
  };
}

export function listResult(state: any = undefined) {
  return {
    conversations: [...state.conversations.entries()].map(([conversation, record]) => {
      // oldList: a daemon older than lane durable-shared, whose list carries the
      // three fields this bridge can re-attach from and nothing more.
      if (state?.oldList === true) {
        return { conversation, thread: record.thread, lastSeq: record.lastSeq };
      }
      // running: the conversation's own state frame, which is what pc-agentd's
      // pi.live document says (a run present while busy, gone when idle).
      const states = (record.events ?? []).filter((frame: any) => frame.event?.type === "state");
      const running = states.length > 0 && states[states.length - 1].event.state === "running";
      // The newest turn.started, running or ended, exactly the daemon's rule.
      let turn: string | undefined;
      let turnSeq: number | undefined;
      for (let index = (record.events ?? []).length - 1; index >= 0; index -= 1) {
        const frame = record.events[index];
        if (frame.event?.type !== "turn.started") continue;
        turn = frame.event.turn;
        turnSeq = frame.seq;
        break;
      }
      return {
        conversation,
        thread: record.thread,
        lastSeq: record.lastSeq,
        running,
        ...(turn === undefined ? {} : { turn, turnSeq }),
      };
    }),
  };
}

// fakeBb is bb's own store, modelled only as far as the bridge can break it: it
// takes the thread/delta posts the bridge writes, in arrival order, and refuses
// one the way bb refuses it. The rules are read from the pinned bb source
// (packages/db/src/data/events.ts, resolveDaemonTurnStartDisposition and the item
// settlement set):
//
//   - a turn/started for a turn already stored is SKIPPED, so a repeated turn.open
//     costs nothing (bb's own idempotence, which the bridge relies on);
//   - every other event scoped to a turn bb holds no turn/started for refuses the
//     WHOLE post with MissingStoredTurnStartedError — "Cannot append
//     turn/input/accepted for turn X before turn/started is stored". This is the
//     409 seen on this laptop 2026-12-22 in a subagent's chat after a daemon
//     restart, where the acceptance rode a turn whose open the bridge had never
//     sent;
//   - an item/completed for an item already settled is skipped; an item/started
//     re-opens it.
//
// A case reads refusals() to prove the bridge wrote something bb takes, and
// thread(id) for the store's own view of a thread.
export function fakeBb() {
  const threads = new Map();
  const refusals: any[] = [];
  function thread(threadId: any = undefined) {
    let held = threads.get(threadId);
    if (held === undefined) {
      held = { turns: new Map(), items: new Map(), acceptances: [], boundaries: [], mainRuns: [], warnings: [] };
      threads.set(threadId, held);
    }
    return held;
  }
  // The event type a delta would be stored as, and the turn it would be scoped to:
  // the pair bb's rule is about. Deltas with no provider turn are thread-scoped and
  // never refused.
  function targetOf(delta: any = undefined) {
    const turn = delta.providerTurnId;
    if (turn === undefined || turn === null) return null;
    switch (delta.kind) {
      case "turn.open": return { type: "turn/started", turn, opens: true };
      case "turn.boundary": return { type: "turn/completed", turn };
      case "input.accepted": return { type: "turn/input/accepted", turn };
      case "item.open": return { type: "item/started", turn };
      case "item.close":
      case "item.textClose": return { type: "item/completed", turn };
      case "item.textDelta":
      case "item.progress":
      case "item.outputDelta": return { type: "item/agentMessage/delta", turn };
      default: return null;
    }
  }
  function apply(threadId: any = undefined, deltas: any = []) {
    const held = thread(threadId);
    // bb stores a post in one transaction: a refusal leaves nothing behind.
    const heldTurns = new Map(held.turns);
    const heldItems = new Map(held.items);
    const accepted: any[] = [];
    for (const delta of deltas) {
      const target = targetOf(delta);
      if (target !== null && target.opens !== true) {
        if (!heldTurns.has(target.turn)) {
          held.turns = heldTurns;
          held.items = heldItems;
          const error = "Cannot append " + target.type + " for turn " + String(target.turn) + " before turn/started is stored";
          refusals.push({ threadId, deltas, error });
          return { ok: false, error };
        }
      }
      switch (delta.kind) {
        case "turn.open":
          // A turn/started for a turn already stored is skipped by bb, and one for a
          // turn it does not have opens it.
          if (!heldTurns.has(delta.providerTurnId)) heldTurns.set(delta.providerTurnId, { status: "open" });
          break;
        case "input.accepted":
          held.acceptances.push({ clientRequestId: delta.clientRequestId, turn: delta.providerTurnId ?? null });
          break;
        case "turn.boundary":
          if (delta.providerTurnId !== undefined && delta.providerTurnId !== null) heldTurns.set(delta.providerTurnId, { status: delta.status });
          held.boundaries.push({ turn: delta.providerTurnId ?? null, status: delta.status, error: delta.error ?? null });
          break;
        case "turn.mainRun":
          held.mainRuns.push(delta.state);
          break;
        case "provider.warning":
          held.warnings.push(delta.summary);
          break;
        case "item.open": {
          const id = delta.key?.providerItemId ?? String(heldItems.size + 1);
          heldItems.set(id, "open");
          break;
        }
        case "item.close": {
          const id = delta.key?.providerItemId ?? String(heldItems.size + 1);
          if (heldItems.get(id) === "settled") break;
          heldItems.set(id, "settled");
          break;
        }
        default:
          break;
      }
      accepted.push(delta);
    }
    held.turns = heldTurns;
    held.items = heldItems;
    return { ok: true, accepted };
  }
  return {
    thread,
    apply,
    refusals: () => refusals,
    // post applies every thread/delta line a capture holds for one thread, in the
    // order the bridge wrote them: the store's own view of a session, as bb builds it.
    posts(messages: any = undefined, threadId: any = undefined) {
      for (const message of messages) {
        if (message.method !== "thread/delta" || message.params.threadId !== threadId) continue;
        apply(threadId, message.params.deltas);
      }
      return thread(threadId);
    },
  };
}

// fakeAgentd is the the daemon stand-in: six verbs, idempotent create per thread,
// submit deduplicated by requestId, a watch that replays committed events and
// streams the scripted turn, and abort that ends the turn as interrupted.
export function fakeAgentd(options: any = {}) {
  const dir = tempSocketDir("j4c-agent-");
  const socketPath = join(dir, "agent.sock");
  const state: any = {
    conversations: new Map(), // conversation -> { thread, seq, events: [], lastSeq }
    byThread: new Map(),
    requestIds: new Set(),
    runs: 0,
    aborted: 0,
    hold: options.hold === true,
    // awaitAnswer: the turn opens its call and STOPS there. What pc-agentd looks
    // like when a restart cuts a run: the frames after the cut are committed with
    // no connection watching, and only the re-watch's replay carries them. resume()
    // is what the restarted daemon then commits.
    awaitAnswer: options.awaitAnswer === true,
    holdTurn: null,
    // A submit accepted and never started, switchable per turn so one case can
    // hold a turn that never begins and then let the next one run.
    noTurnStart: options.noTurnStart === true,
    // A daemon older than lane durable-shared: list answers conversation/thread/
    // lastSeq alone, so "which run is live" has no answer on the wire.
    oldList: options.oldList === true,
    frames: [],
    emitted: [],
    // The respond frames the bridge wrote, in order, and the requestIds already
    // answered: the daemon's own dedup, so a second answer is duplicate=true.
    responses: [],
    responded: new Set(),
    // The model-catalog requests the bridge wrote (lane bb-model-choice), in
    // order: a case reads them to prove the probe ran and that the menu cached.
    modelCatalogs: [],
    // The pi-package-result frames the bridge wrote (t875), in order, and the
    // requestIds already answered: the daemon's own dedup on that op.
    packages: [],
    packageAnswered: new Set(),
    packageWaiters: [],
    // The model route answers this daemon has committed (lane classifier-models),
    // deduplicated by requestId exactly as pc-agentd's server.ts answers them.
    modelRoutes: [],
    modelRouteAnswered: new Set(),
    modelRouteWaiters: [],
    // The steer frames the bridge wrote, in order, and their requestIds: a
    // steer is admitted ONCE per requestId, like a submit (the daemon's own
    // dedup), and the array is what a case reads to prove a steer never
    // became a submit.
    steers: [],
    steerIds: new Set(),
    // Test waiters on the respond count: resolved by the push itself, so a
    // wait for "the Nth respond" is an event and not a poll with a deadline.
    respondWaiters: [],
    // The plugin.request the next turn emits; a test sets it per scenario.
    pluginRequest: options.pluginRequest ?? null,
    // The pi.package-request the next turn emits (t875); the same per-scenario
    // switch, on the op the pi package card answers.
    piPackageRequest: options.piPackageRequest ?? null,
    modelRouteRequest: options.modelRouteRequest ?? null,
    // The helper a turn announces (lane subagents, design B): pc-agentd writes
    // helper.open on the parent's watch and the helper is a conversation of its
    // own. The announced conversation runs a turn of its own at once, which is
    // what a chat opened a moment later replays from seq 0.
    helperOpen: options.helperOpen ?? null,
    // The child agent this turn asked for (the Agent tool, lane bb-agents):
    // pc-agentd writes agent.spawn.request on the chat's own watch and the bridge
    // answers with the agent-spawn-result op. A list emits that many, for the one
    // turn that asks twice (a spawn and then one past the cap).
    agentSpawn: options.agentSpawn ?? null,
    // The hello answer's feature list (lane bb-fold): a case that sets it makes the
    // fake a daemon that has learned the marker, so the bridge is measured against
    // both answers — with the word (thread-result) and without it (the alias).
    features: Array.isArray(options.features) ? options.features : null,
    // Agents here are forks: true, or "lost" (see submit).
    forkAgents: options.forkAgents,
    // The list this turn asked for (the ListAgents tool, lane bb-agents): the
    // bridge answers with the agent-list-result op.
    agentList: options.agentList ?? null,
    // The stop this turn asked for (the TaskStop tool, lane bb-agents-3): the
    // bridge answers with the thread-result op, outcome stopped.
    agentStop: options.agentStop ?? null,
    // The message this turn sent (the SendMessage tool, lane bb-agents piece 2;
    // its ADDRESSED arm — main and session:<chat> — lane bb-agents-3): pc-agentd
    // writes agent.send.request on the chat's own watch, the bridge resolves the
    // address and answers with the thread-result op, exactly as a wake does.
    agentSend: options.agentSend ?? null,
    // The helper's report this turn carries (lane subagents, design B).
    subagentReport: options.subagentReport ?? null,
    // The conversations a helper.open announced: conversation -> { requestId, turn, open }.
    helpers: new Map(),
    // The adopt frames the bridge wrote, in order: a case reads them to prove the
    // binding happened and named the announced helper.
    adopts: [],
    // The abort frames, in order, and which conversation each named: a helper's
    // Stop must end that helper and nothing else.
    aborts: [],
    dropped: false,
    // The daemon is away (stayDown): new connections are refused until revive().
    down: false,
    // The dials refused while it was away (see the connection handler).
    refused: 0,
    // The repeated drops dropEvery caused, and the emitted-frame count the next
    // one is due at (see send).
    drops: 0,
    dropAt: undefined,
    nextId: 1,
    connections: 0,
    closed: 0,
  };
  const script = options.script ?? ["Hello", " world"];
  const sockets: any = new Set(); // insertion order is connection order
  const server = createServer((socket) => {
    // stayDown: the daemon is away for good (an update that outlasts the
    // bridge's reconnect budget). Every new connection is refused until revive().
    if (state.down) {
      // Every dial the bridge makes while the daemon is away is counted: "the
      // bridge kept trying" is a claim about these, since a request that never
      // reaches a listener writes no frame.
      state.refused += 1;
      socket.destroy();
      return;
    }
    sockets.add(socket);
    state.connections += 1;
    socket.on("close", () => { state.closed += 1; sockets.delete(socket); });
    socket.on("error", () => {});
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const size = buffer.readUInt32BE(0);
        if (size > MAX_FRAME) { socket.destroy(); return; }
        if (buffer.length < 4 + size) return;
        const body = buffer.subarray(4, 4 + size);
        buffer = buffer.subarray(4 + size);
        let frame;
        try { frame = JSON.parse(body.toString("utf8")); } catch { socket.destroy(); return; }
        state.frames.push(frame);
        handle(socket, frame);
      }
    });
  });

  // Every frame the daemon writes is recorded so a test can validate the whole
  // wire surface against protocol/pc-agent-1.json. dropAfter kills every open
  // socket at that frame, which is what a pc-agentd restart looks like to the
  // client: the frame is lost and the reconnect has to replay it.
  function send(socket: any = undefined, value: any = undefined) {
    state.emitted.push(value);
    if (options.dropAfter !== undefined && !state.dropped && state.emitted.length >= options.dropAfter) {
      state.dropped = true;
      if (options.stayDown) state.down = true;
      for (const open of sockets) open.destroy();
      sockets.clear();
      for (const record of state.conversations.values()) record.watchers = new Set();
      return;
    }
    // dropEvery is the same drop, repeated: a daemon that goes away once per turn
    // (an update, a converge, a crash) over a long enough session. The frame that
    // would have crossed the wire is lost, exactly as above, and every later
    // connection is served normally until the next drop.
    if (options.dropEvery !== undefined && state.drops < (options.maxDrops ?? Number.POSITIVE_INFINITY)) {
      state.dropAt = state.dropAt === undefined ? options.dropEvery : state.dropAt;
      if (state.emitted.length >= state.dropAt) {
        state.drops += 1;
        state.dropAt += options.dropEvery;
        for (const open of sockets) open.destroy();
        sockets.clear();
        for (const record of state.conversations.values()) record.watchers = new Set();
        return;
      }
    }
    // delay holds every answer back, so a test can act while requests are still
    // in flight. Equal delays fire in creation order, so frames stay ordered.
    if (options.delay === undefined) { socket.write(encode(value)); return; }
    setTimeout(() => { if (!socket.destroyed) socket.write(encode(value)); }, options.delay);
  }
  function reply(socket: any = undefined, id: any = undefined, result: any = undefined) { send(socket, { v: "pc-agent/1", id, ok: true, result }); }
  function refuse(socket: any = undefined, id: any = undefined, code: any = undefined, message: any = undefined) { send(socket, { v: "pc-agent/1", id, ok: false, error: { code, message } }); }
  function emit(conversation: any = undefined, event: any = undefined) {
    const record = state.conversations.get(conversation);
    record.lastSeq += 1;
    const frame: Record<string, any> = { v: "pc-agent/1", watch: record.watchId ?? 1, seq: record.lastSeq, event };
    record.events.push(frame);
    for (const watcher of record.watchers ?? []) send(watcher, frame);
  }
  // error is pc-agentd's own reason on a failed turn (turn.completed.error), the
  // string the bridge turns into the sentence the thread shows.
  function finish(conversation: any = undefined, turnId: any = undefined, status: any = undefined, error: any = undefined) {
    const record = state.conversations.get(conversation);
    emit(conversation, { type: "turn.completed", turn: turnId, status, ...(error === undefined ? {} : { error }) });
    emit(conversation, { type: "state", state: "idle" });
    // keepWatch is the real daemon's behaviour: a watcher lives until the client
    // closes the connection or the stream ends, not until the turn does.
    if (options.keepWatch === true) return;
    for (const watcher of record.watchers ?? []) send(watcher, { v: "pc-agent/1", watch: record.watchId ?? 1, done: true });
    record.watchers = new Set();
  }
  function turn(conversation: any = undefined, requestId: any = undefined) {
    const record = state.conversations.get(conversation);
    const turnId = "turn-" + String(state.runs);
    state.runs += 1;
    record.lastTurn = turnId;
    emit(conversation, { type: "state", state: "running" });
    emit(conversation, { type: "turn.started", turn: turnId, requestId });
    // A turn the harness took and then failed without an answer: the run's own
    // reason rides turn.completed.error, the one fact the bridge shows in words.
    if (options.failTurn !== undefined) {
      setImmediate(() => finish(conversation, turnId, "failed", String(options.failTurn)));
      return;
    }
    // An account that ran out (pc-tenant #4485), in the order the real daemon sends
    // it: the turn ends as failed, idle, then options.accounts.event after afterMs,
    // and for a switch the next account's answer as a turn of its own. chain lists
    // further accounts that run out too.
    if (options.accounts?.event !== undefined) {
      const events = [options.accounts.event, ...(options.accounts.chain ?? [])];
      const step = (index: number, id: string) => {
        emit(conversation, { type: "turn.completed", turn: id, status: "failed", error: "model_error" });
        emit(conversation, { type: "state", state: "idle" });
        const event = events[index];
        setTimeout(() => {
          emit(conversation, event);
          if (event.type !== "account.switched" && event.state !== "switched" && event.state !== "waits") return;
          setTimeout(() => {
            if (record.stopped === true) return;
            const next = "submission-" + String(index + 2);
            emit(conversation, { type: "state", state: "running" });
            emit(conversation, { type: "turn.started", turn: next, requestId: "fallback-continue:task-" + String(index + 1) });
            if (index + 1 < events.length) { step(index + 1, next); return; }
            emit(conversation, { type: "assistant.delta", turn: next, text: "from the next account" });
            emit(conversation, { type: "assistant.completed", turn: next, text: "from the next account" });
            finish(conversation, next, "completed");
          }, options.accounts.waitMs ?? 0);
        }, options.accounts.afterMs ?? 10);
      };
      setImmediate(() => step(0, turnId));
      return;
    }
    // A plugin request the agent's bb_plugin call committed: the event the
    // bridge stages and asks the owner about (W3).
    if (state.pluginRequest) emit(conversation, { type: "plugin.request", turn: turnId, ...state.pluginRequest });
    // The pi package the agent's pi_package call committed (t875): the event the
    // bridge resolves, stages, cards and answers with pi-package-result.
    if (state.piPackageRequest) emit(conversation, { type: "pi.package-request", turn: turnId, ...state.piPackageRequest });
    // The row the agent asked the owner to add or edit (lane classifier-models):
    // the event the bridge dry-runs, cards and answers with model-route-result.
    if (state.modelRouteRequest) emit(conversation, { type: "model.route-request", turn: turnId, ...state.modelRouteRequest });
    // The wake the agent's send_to_thread — or the timers half's own task —
    // committed (main's ruling 2026-12-23): the event the bridge starts a turn
    // for and answers with thread-result. A case sets it per turn.
    if (state.threadSend) emit(conversation, { type: "thread.send.request", turn: turnId, ...state.threadSend });
    // A helper's report to this chat (lane subagents, design B): the engine places it
    // as an input here, so it opens a turn of its own in which this event lands.
    if (state.subagentReport) emit(conversation, { type: "subagent.report", turn: turnId, ...state.subagentReport });
    // The helper this turn announced (lane subagents, design B). pc-agentd writes
    // helper.open on the PARENT's journal and the helper runs in a conversation of
    // its own, so the announced conversation gets its own turn — the steps a chat
    // opened a moment later replays from seq 0. helperHold keeps that turn open
    // (a helper still working when its chat opens).
    for (const spawn of Array.isArray(state.agentSpawn) ? state.agentSpawn : state.agentSpawn ? [state.agentSpawn] : []) {
      emit(conversation, { type: "agent.spawn.request", turn: turnId, ...spawn });
    }
    if (state.agentList) {
      emit(conversation, { type: "agent.list.request", turn: turnId, ...state.agentList });
    }
    if (state.agentStop) {
      emit(conversation, { type: "agent.stop.request", turn: turnId, ...state.agentStop });
    }
    if (state.agentSend) {
      emit(conversation, { type: "agent.send.request", turn: turnId, ...state.agentSend });
    }
    if (state.helperOpen) {
      const announced = state.helperOpen;
      const helper = String(announced.conversation);
      emit(conversation, { type: "helper.open", turn: turnId, requestId: announced.requestId, conversation: helper, name: announced.name, task: announced.task });
      if (!state.conversations.has(helper)) {
        state.conversations.set(helper, { thread: helper, lastSeq: 0, events: [], watchers: new Set() });
      }
      // Announced means adoptable at once: the chat may be opened before the helper's
      // own turn has committed its first event (adopt then answers no turn, and the
      // bridge accepts the opening message on the first replayed turn.started).
      state.helpers.set(helper, { requestId: announced.requestId, open: true });
      setImmediate(() => {
        const opened = "helper-turn-" + String(state.runs);
        state.runs += 1;
        emit(helper, { type: "state", state: "running" });
        emit(helper, { type: "turn.started", turn: opened, requestId: "helper-open" });
        emit(helper, { type: "assistant.completed", turn: opened, text: announced.answer ?? "checking the diff" });
        state.helpers.set(helper, { requestId: announced.requestId, turn: opened, open: options.helperHold === true });
        if (options.helperHold === true) return;
        emit(helper, { type: "turn.completed", turn: opened, status: "completed" });
        emit(helper, { type: "state", state: "idle" });
        state.helpers.set(helper, { requestId: announced.requestId, turn: opened, open: false });
      });
    }
    // The turn's display events (#349): the thinking part and the call are
    // parts of the same committed assistant entry, so they land together,
    // before the call's own result entry.
    if (options.display) {
      emit(conversation, { type: "reasoning", turn: turnId, text: "the answer needs a tool call" });
      emit(conversation, { type: "tool.started", turn: turnId, call: "call-1", tool: "bash", args: JSON.stringify({ command: "echo hi" }) });
    }
    // The turn's NARRATION, as the daemon derives it: one committed assistant
    // entry whose text parts are read after its thinking and its call parts
    // (pc-agentd src/events.ts conversationEvents), so it reaches the bridge
    // before the call's own result and before the entry that carries the answer
    // .
    if (options.preamble !== undefined) {
      emit(conversation, { type: "assistant.completed", turn: turnId, text: options.preamble });
    }
    const rest = () => {
      // A running call's retained output, committed while the call runs: the
      // daemon sends a CUMULATIVE snapshot per window, so this option is an
      // ordered list of the snapshots it commits, and they precede the result
      // the close carries.
      if (options.toolProgress) {
        for (const snapshot of options.toolProgress) {
          emit(conversation, { type: "tool.progress", turn: turnId, call: "call-1", tool: "bash", output: snapshot });
        }
      }
      // awaitAnswer: the run stops at the call, the way a restart cuts it. The
      // call's own settlement and the answer are resume()'s to commit.
      if (state.awaitAnswer) return;
      // toolHeld: the call never completes, which is the row a turn cut mid-call
      // leaves open if the bridge does not close it on the way out.
      if (options.display && !options.toolHeld) {
        emit(conversation, { type: "tool.completed", turn: turnId, call: "call-1", tool: "bash", isError: false, output: "hi" });
      }
      // A tool call a pc-agentd restart cut: the harness never re-sends it, so
      // the bridge has to close it as interrupted or bb shows it forever.
      if (options.toolInterrupted) {
        emit(conversation, { type: "tool.interrupted", turn: turnId, call: "call-1", tool: "bash" });
      }
      // options.answer is the ONE-COMMIT shape the harness actually commits
      // (the model answered, no delta ever went out): the text rides the
      // completed event alone. A scripted turn without it answers with its own
      // deltas joined, which is what the streamed cases need.
      emit(conversation, { type: "assistant.completed", turn: turnId, text: options.answer ?? script.join("") });
      if (state.hold) {
        state.holdTurn = { conversation, turnId };
        return;
      }
      finish(conversation, turnId, "completed");
    };
    // A daemon that announces a thinking block while the model is still writing
    // it (pc-agentd's thinking.ts): the empty reasoning text right after
    // turn.started, the committed entry that carries the block's text delayMs
    // later, then the answer. abandoned leaves the text out for good, which is
    // what a run that failed between a block's beginning and its commit looks
    // like from here.
    if (options.thought !== undefined) {
      emit(conversation, { type: "reasoning", turn: turnId, text: "" });
      const later = setTimeout(() => {
        if (options.thought.abandoned !== true) emit(conversation, { type: "reasoning", turn: turnId, text: options.thought.text });
        for (const text of script) emit(conversation, { type: "assistant.delta", turn: turnId, text });
        rest();
      }, options.thought.delayMs ?? 0);
      if (typeof later.unref === "function") later.unref();
      return;
    }
    if (options.gap === undefined) {
      for (const text of script) emit(conversation, { type: "assistant.delta", turn: turnId, text });
      rest();
      return;
    }
    // A scripted turn that streams over time, so two threads can interleave.
    let index = 0;
    const tick = () => {
      if (index >= script.length) { rest(); return; }
      emit(conversation, { type: "assistant.delta", turn: turnId, text: script[index] });
      index += 1;
      setTimeout(tick, options.gap);
    };
    setTimeout(tick, options.gap);
  }
  function handle(socket: any = undefined, frame: any = undefined) {
    const id = frame.id;
    // The daemon's own decoder: a bad frame is refused and the connection ends.
    const broken = brokenCap(frame);
    if (broken !== null) {
      refuse(socket, id, "bad-frame", "pc-agent/1: " + broken);
      socket.end();
      return;
    }
    // A live-but-silent daemon: it accepts the connection and reads, and never
    // writes a byte. "silent" answers nothing at all, not even the hello
    // handshake; "silentAfterHello" completes the handshake and then goes
    // quiet, which is the wedge no handshake can catch — only the per-request
    // bound can.
    if (options.silent === true) return;
    if (options.silentAfterHello === true && frame.op !== "hello") return;
    switch (frame.op) {
      case "hello":
        // proto is 1 in protocol/pc-agent-1.json; a daemon that answers
        // anything else is a different protocol wearing the same socket.
        return reply(socket, id, options.proto === undefined
          ? helloResult(state)
          : { proto: options.proto, harness: "fake", conversations: 0 });
      // daemonList: the exact answer a case wants, for the server half's wake pass
      // (lane durable-shared), which asks about threads this fake never created.
      case "list": return reply(socket, id, Array.isArray(state.daemonList) ? { conversations: state.daemonList } : listResult(state));
      // The accounts op (pc-tenant #4485): absent options.accountRows is a daemon
      // that predates it.
      case "accounts": {
        if (options.accountRows === undefined) return refuse(socket, id, "unknown-op", "unknown op");
        if (frame.row !== undefined) {
          const row = options.accountRows.find((entry: any) => entry.row === frame.row);
          if (row === undefined) return refuse(socket, id, "not-found", "no accounts for that row");
          if (frame.order !== undefined) row.order = frame.order;
          if (frame.auto !== undefined) row.auto = frame.auto;
          if (frame.wake !== undefined) for (const account of row.accounts) if (account.id === frame.wake) delete account.resting;
        }
        return reply(socket, id, { rows: options.accountRows });
      }
      // model-catalog (lane bb-model-choice): an old pc-agentd does not know
      // the op and answers unknown-op, which is the default fake; options.modelCatalog
      // is the new daemon's answer, options.modelCatalogError an old relay's
      // not-found through a new daemon.
      case "model-catalog": {
        state.modelCatalogs.push(frame);
        if (options.modelCatalogError) {
          return refuse(socket, id, options.modelCatalogError.code ?? "not-found", options.modelCatalogError.message ?? "no rows");
        }
        if (options.modelCatalog === undefined) return refuse(socket, id, "unknown-op", "unknown op");
        return reply(socket, id, options.modelCatalog);
      }
      case "create": {
        if (options.escapedKey) {
          // A duplicate JSON.parse would accept: the second key is the same
          // field spelled with an escape, so a raw-text compare sees no repeat
          // and JSON.parse keeps the second value ("conv-b").
          const raw = '{"v":"pc-agent/1","id":' + String(id)
            + ',"ok":true,"result":{"conversation":"conv-a","\\u0063onversation":"conv-b"}}';
          const body = Buffer.from(raw, "utf8");
          const head = Buffer.alloc(4);
          head.writeUInt32BE(body.length, 0);
          socket.write(Buffer.concat([head, body]));
          return;
        }
        if (options.badFrame) {
          // A frame JSON.parse would accept: the same key twice.
          const raw = '{"v":"pc-agent/1","id":' + String(id) + ',"ok":true,"ok":false}';
          const body = Buffer.from(raw, "utf8");
          const head = Buffer.alloc(4);
          head.writeUInt32BE(body.length, 0);
          socket.write(Buffer.concat([head, body]));
          return;
        }
        if (options.oversize) {
          const head = Buffer.alloc(4);
          head.writeUInt32BE(options.oversizeBytes ?? 2 * MAX_FRAME, 0);
          socket.write(head);
          return;
        }
        const existing = state.byThread.get(frame.thread);
        if (existing) return reply(socket, id, { conversation: existing, thread: frame.thread, lastSeq: state.conversations.get(existing).lastSeq, created: false });
        const conversation = "conv-" + String(state.conversations.size + 1);
        state.byThread.set(frame.thread, conversation);
        state.conversations.set(conversation, { thread: frame.thread, lastSeq: 0, events: [], watchers: new Set() });
        return reply(socket, id, { conversation, thread: frame.thread, lastSeq: 0, created: true });
      }
      // pc-agentd's fork (protocol/pc-agent-1.json): a new conversation bound
      // to `thread`, newest bound wins. `left` is the branch the fork leaves:
      // options.forkLeft (default 2) for a fork at a point, 0 at the tip. Every
      // fork frame is kept in state.forks, in order, so a case reads which fork
      // carried a summary. options.refuseSummary refuses a fork with a summary
      // the way the daemon refuses one whose summary failed: nothing written.
      case "fork": {
        const source = state.conversations.get(frame.conversation);
        if (!source) return refuse(socket, id, "not-found", "no such conversation");
        state.forks = state.forks ?? [];
        state.forks.push(frame);
        if (frame.summary !== undefined && (state.refuseSummary || options.refuseSummary)) {
          return refuse(socket, id, "conflict", "pc-agent/1: the branch summary failed: the model gave an empty branch summary");
        }
        const conversation = "conv-" + String(state.conversations.size + 1);
        state.byThread.set(frame.thread, conversation);
        state.conversations.set(conversation, { thread: frame.thread, lastSeq: 0, events: [], watchers: new Set() });
        const left = frame.at === undefined ? 0 : (state.forkLeft ?? options.forkLeft ?? 2);
        return reply(socket, id, { conversation, thread: frame.thread, lastSeq: 0, created: true, summarized: frame.summary !== undefined && left > 0, left });
      }
      case "submit": {
        // An agent that is a fork (forkAgents): its first message runs in a conversation made here, named in the
        // answer. forkAgents "lost" makes it and fails before the message is in it.
        let at = frame.conversation;
        if (state.forkAgents !== undefined && frame.agent_request !== undefined) {
          at = "conv-fork-" + frame.agent_request;
          state.byThread.set(state.conversations.get(frame.conversation).thread, at);
          if (!state.conversations.has(at)) state.conversations.set(at, { thread: state.conversations.get(frame.conversation).thread, lastSeq: 0, events: [], watchers: new Set() });
          if (state.forkAgents === "lost") return refuse(socket, id, "internal", "stopped before the message was in");
        }
        const record = state.conversations.get(at);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        if (options.refuseSubmit) return refuse(socket, id, "internal", "the harness is not accepting turns");
        if (options.refuseSubmitMessage) return refuse(socket, id, options.refuseSubmitCode ?? "conflict", options.refuseSubmitMessage);
        const elsewhere = at === frame.conversation ? {} : { conversation: at };
        if (state.requestIds.has(at + "\u001f" + frame.requestId)) {
          return reply(socket, id, { accepted: true, duplicate: true, seq: record.lastSeq, ...elsewhere });
        }
        // A daemon waiting for its own store: the frame is read and not answered.
        // "taken" is the half that was admitted all the same.
        if (options.stall === "lost") return;
        state.requestIds.add(at + "\u001f" + frame.requestId);
        if (options.stall === "taken") { setImmediate(() => turn(at, frame.requestId)); return; }
        reply(socket, id, { accepted: true, duplicate: false, seq: record.lastSeq, ...elsewhere });
        // noTurnStart is the daemon half of the wedge this file's turnStart case
        // reproduces: the submit is accepted and the run never begins, so no
        // turn.started is ever committed for it.
        if (state.noTurnStart === true) return;
        setImmediate(() => turn(at, frame.requestId));
        return;
      }
      case "steer": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        // The daemon's own refusal when no run is live to join: pi-durable
        // throws ConversationIdle and pc-agentd answers conflict (#1739).
        if (options.steerRefusal) return refuse(socket, id, "conflict", "pc-agent/1: no running turn to steer");
        state.steers.push(frame);
        const key = frame.conversation + "\u001f" + frame.requestId;
        if (state.steerIds.has(key)) return reply(socket, id, { accepted: true, duplicate: true });
        state.steerIds.add(key);
        if (options.stall === "taken") return;
        reply(socket, id, { accepted: true, duplicate: false });
        // A steer joins the run that is live, so a held turn lets go and
        // finishes as the run that was steered would: what the steered text
        // does inside the model is pi-durable's, and the fake's job is only
        // that the turn it joined is the one that answers.
        if (options.steerEndsHold === true && state.holdTurn && state.holdTurn.conversation === frame.conversation) {
          const held = state.holdTurn;
          state.holdTurn = null;
          setImmediate(() => finish(held.conversation, held.turnId, "completed"));
        }
        return;
      }
      // adopt (lane subagents, design B): bind this thread to the helper's running
      // conversation and submit NOTHING. The daemon answers the conversation, the
      // last turn it opened and whether that turn still runs, which is what the
      // bridge replays from seq 0. A request id that was never announced is the
      // daemon's own conflict; a repeat for the same thread is idempotent.
      case "adopt": {
        const announced = [...state.helpers.entries()].find(([, helper]) => helper.requestId === frame.requestId);
        if (state.refuseAdopt) return refuse(socket, id, options.refuseAdoptCode ?? "conflict", options.refuseAdoptMessage ?? "pc-agent/1: helper request was never announced");
        if (!announced) return refuse(socket, id, "conflict", "pc-agent/1: helper request '" + String(frame.requestId) + "' was never announced");
        const [conversation, helper] = announced;
        state.adopts.push(frame);
        state.byThread.set(frame.thread, conversation);
        const record = state.conversations.get(conversation);
        return reply(socket, id, {
          conversation,
          thread: frame.thread,
          ...(helper.turn === undefined ? {} : { turn: helper.turn }),
          open: helper.open === true,
          lastSeq: record?.lastSeq ?? 0,
        });
      }
      case "watch": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        if (options.refuseWatch?.() === true) return refuse(socket, id, "internal", "internal error");
        record.watchId = id;
        reply(socket, id, { watching: true });
        record.watchers.add(socket);
        // The replay is STREAMED after the ack, which is what the daemon really does
        // (it answers the watch, then reads the conversation's events off the
        // journal). replayDelayMs makes that window explicit, so a case can hold the
        // history back and see what the bridge does while it has none of it.
        const replay = () => {
          for (const event of record.events) if (event.seq > frame.fromSeq) send(socket, { ...event, watch: id });
        };
        if (options.replayDelayMs === undefined) { replay(); return; }
        const later = setTimeout(replay, options.replayDelayMs);
        if (typeof later.unref === "function") later.unref();
        return;
      }
      // The pi package answer (t875): the same dedup as respond, on its own op.
      // A second answer for one requestId is duplicate=true and changes
      // nothing, exactly as pc-agentd's server.ts answers it.
      case "pi-package-result": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        state.packages = state.packages ?? [];
        const key = frame.conversation + "\u001f" + frame.requestId;
        if (state.packageAnswered.has(key)) return reply(socket, id, { accepted: true, duplicate: true });
        state.packageAnswered.add(key);
        state.packages.push(frame);
        for (const waiter of state.packageWaiters.splice(0)) {
          if (state.packages.length >= waiter.count) waiter.resolve();
          else state.packageWaiters.push(waiter);
        }
        return reply(socket, id, { accepted: true, duplicate: false });
      }
      // The wake's answer (main's ruling 2026-12-23): the same dedup as
      // respond, on its own op. A second answer for one requestId is
      // duplicate=true and changes nothing.
      case "thread-result": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        state.threadResults = state.threadResults ?? [];
        const key = frame.conversation + "\u001f" + frame.requestId;
        state.threadAnswered = state.threadAnswered ?? new Set();
        if (state.threadAnswered.has(key)) return reply(socket, id, { accepted: true, duplicate: true });
        state.threadAnswered.add(key);
        state.threadResults.push(frame);
        return reply(socket, id, { accepted: true, duplicate: false });
      }
      // The model route answer (lane classifier-models): the same dedup as
      // respond, on its own op. A second answer for one requestId is
      // duplicate=true and changes nothing.
      case "model-route-result": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        const key = frame.conversation + "\u001f" + frame.requestId;
        if (state.modelRouteAnswered.has(key)) return reply(socket, id, { accepted: true, duplicate: true });
        state.modelRouteAnswered.add(key);
        state.modelRoutes.push(frame);
        for (const waiter of state.modelRouteWaiters.splice(0)) {
          if (state.modelRoutes.length >= waiter.count) waiter.resolve();
          else state.modelRouteWaiters.push(waiter);
        }
        return reply(socket, id, { accepted: true, duplicate: false });
      }
      case "respond": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        const key = frame.conversation + "\u001f" + frame.requestId;
        if (state.responded.has(key)) return reply(socket, id, { accepted: true, duplicate: true });
        state.responded.add(key);
        state.responses.push(frame);
        for (const waiter of state.respondWaiters.splice(0)) {
          if (state.responses.length >= waiter.count) waiter.resolve();
          else state.respondWaiters.push(waiter);
        }
        return reply(socket, id, { accepted: true, duplicate: false });
      }
      case "abort": {
        const record = state.conversations.get(frame.conversation);
        if (!record) return refuse(socket, id, "not-found", "no such conversation");
        state.aborted += 1;
        state.aborts.push({ conversation: frame.conversation });
        // Only an agent's walk over its own list ends with a stop; a switch of accounts goes on.
        if (options.accounts?.event?.type === "model.fallback") record.stopped = true;
        if (state.holdTurn && state.holdTurn.conversation === frame.conversation) {
          const held = state.holdTurn;
          state.holdTurn = null;
          reply(socket, id, { aborted: true });
          setImmediate(() => finish(held.conversation, held.turnId, "interrupted"));
          return;
        }
        return reply(socket, id, { aborted: true });
      }
      default:
        return refuse(socket, id, "unknown-op", "unknown op");
    }
  }

  return {
    state,
    socketPath,
    // revive brings a stayDown daemon back: the update finished and pc-agentd is
    // listening again, which is exactly the moment the bridge has to re-attach.
    revive: () => { state.down = false; },
    // resume is what a restarted pc-agentd commits for a run a restart cut: the
    // harness carries the run on, the call the cut left open is settled as
    // interrupted, and the turn's answer and its close follow. Nothing is written
    // to a socket: the frames are committed and only a re-watch's replay carries
    // them, which is exactly the state the bridge has to recover from.
    resume: (conversation: any = undefined, answer = "the rest of the answer") => {
      const record = state.conversations.get(conversation);
      if (!record) throw new Error("no conversation " + String(conversation));
      const turnId = record.lastTurn;
      if (turnId === undefined) throw new Error("no turn to resume on " + String(conversation));
      emit(conversation, { type: "tool.interrupted", turn: turnId, call: "call-1", tool: "bash" });
      emit(conversation, { type: "assistant.completed", turn: turnId, text: answer });
      emit(conversation, { type: "turn.completed", turn: turnId, status: "completed" });
      emit(conversation, { type: "state", state: "idle" });
      state.holdTurn = null;
    },
    // away takes the daemon down NOW: every open connection dies and new ones are
    // refused until revive(). What a converge, an update or a crash looks like.
    away: () => {
      state.down = true;
      for (const open of sockets) open.destroy();
      sockets.clear();
      for (const record of state.conversations.values()) record.watchers = new Set();
    },
    // respondsAtLeast resolves when the daemon has recorded count respond
    // frames. The wait is the event, so no loaded box can turn a real answer
    // into a timeout: the deadline a poll carried was measuring the machine,
    // not the bridge.
    respondsAtLeast: (count: any) => {
      if (state.responses.length >= count) return Promise.resolve();
      return new Promise((resolve) => state.respondWaiters.push({ count, resolve }));
    },
    // packagesAtLeast is the same event-not-clock wait for the pi package op:
    // the answer, not a deadline, is what a case waits on.
    packagesAtLeast: (count: any) => {
      if (state.packages.length >= count) return Promise.resolve();
      return new Promise((resolve) => state.packageWaiters.push({ count, resolve }));
    },
    // modelRoutesAtLeast is the same wait for the model route op.
    modelRoutesAtLeast: (count: any) => {
      if (state.modelRoutes.length >= count) return Promise.resolve();
      return new Promise((resolve) => state.modelRouteWaiters.push({ count, resolve }));
    },
    // report is one helper's report arriving in a chat nobody typed in: Pi Roam places
    // it as an input, so pc-agentd opens a turn of its own (a turn.started with no
    // requestId), and the answer the chat gives follows in that same turn.
    report: (conversation: any, report: any, answer = "Reviewing the diff: three issues, all fixed.") => {
      const record = state.conversations.get(conversation);
      if (!record) throw new Error("no conversation " + String(conversation));
      const turnId = "report-turn-" + String(state.runs);
      state.runs += 1;
      emit(conversation, { type: "state", state: "running" });
      emit(conversation, { type: "turn.started", turn: turnId });
      emit(conversation, { type: "subagent.report", turn: turnId, ...report });
      emit(conversation, { type: "assistant.completed", turn: turnId, text: answer });
      emit(conversation, { type: "turn.completed", turn: turnId, status: "completed" });
      emit(conversation, { type: "state", state: "idle" });
    },
    // notice is a quiet line for the person: of no turn, so it may come while the chat is idle.
    notice: (conversation: any, notice: any) => emit(conversation, { type: "notice", ...notice }),
    // push writes one frame to every open socket, unrecorded: a frame the
    // client must refuse because the watch it names is closed.
    push: (value: any) => { for (const socket of sockets) socket.write(encode(value)); },
    // destroyStale tears down every accepted connection but the newest: what a
    // client that dialled once per request leaves behind, and what its close
    // handler used to do to the requests owed an answer on the live one.
    destroyStale: () => {
      const all = [...sockets];
      for (const socket of all.slice(0, Math.max(0, all.length - 1))) socket.destroy();
    },
    listen: () => new Promise<any>((resolve) => server.listen(socketPath, () => resolve(null))),
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => { rmSync(dir, { recursive: true, force: true }); resolve(); });
    }),
  };
}

// The provider rows the fake relay offers: the fields the real table carries,
// plus one field no real row has — the plugin's provider view is an allowlist,
// so even a row field named "key" must never reach bb.
const PRESET_ROWS = [
  {
    id: "mistral",
    label: "Mistral",
    upstream: "https://api.mistral.ai/v1",
    auth_header: "authorization",
    auth_prefix: "Bearer ",
    api: "mistral-conversations",
    default_model: "deepseek-v4-1-flash-1017",
    default_model_name: "DeepSeek V4.1 Flash 1017",
    thinking_level: "max",
    context_window: 262144,
    max_tokens: 32768,
    key: "row-leak-value",
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    upstream: "https://opencode.ai/inference/go/openai/v1",
    auth_header: "authorization",
    auth_prefix: "Bearer ",
    api: "openai-completions",
    default_model: "deepseek-v4.1-flash",
    thinking_level: "max",
    context_window: 131072,
    max_tokens: 16384,
    // Not a helper name but the helper's ADDRESS: the shape that must never
    // reach a page, on the same principle as the "key" field above.
    managed_proxy: "http://127.0.0.1:8080",
    // A key page that is not one https page with no query (pc-tenant #3431),
    // carried here for the same reason: it would become an href, so it must be
    // read as no page at all rather than passed through.
    key_url: "http://opencode.ai/keys?token=leak",
  },
  // A confidential-inference row (pc-tenant #3087): its upstream is the helper
  // this release installs, and managed_proxy names that helper. It is the one
  // fact the page's confidential block is drawn from, so the fake carries it the
  // way the real table does — and, like every row here, nothing else.
  {
    id: "maple",
    label: "Maple (confidential inference, attested by the local proxy)",
    upstream: "http://127.0.0.1:8080",
    auth_header: "authorization",
    auth_prefix: "Bearer ",
    api: "openai-completions",
    default_model: "deepseek-v4-1-flash",
    default_model_name: "DeepSeek V4.1 Flash",
    thinking_level: "max",
    context_window: 131072,
    max_tokens: 32768,
    managed_proxy: "maple",
    // ... and where a person gets that row's key (#3431): the featured block
    // offers a key form for exactly this row, so the row says where one comes
    // from and the page writes the words around it.
    key_url: "https://maple.ai/docs/proxy/authentication",
  },
  // A prompt-caching row (the real table marks anthropic, github-copilot and
  // radius): the Models form shows the keep-warm switch only for these rows.
  {
    id: "anthropic",
    label: "Anthropic",
    upstream: "https://api.anthropic.com",
    auth_header: "x-api-key",
    auth_prefix: "",
    api: "anthropic-messages",
    default_model: "claude-opus-5-5",
    default_model_name: "Claude Opus 5.5",
    thinking_level: "max",
    context_window: 1000000,
    max_tokens: 128000,
    prompt_caching: true,
  },
];

function rowHost(row: any = undefined) {
  try {
    return new URL(row.upstream).host;
  } catch {
    return "";
  }
}

// fakeAdminRelay implements the relay's admin socket: PUT and DELETE on
// /v1/model, GET on /v1/status and /v1/providers, the provider row verbs and
// the per-provider keep-warm switch. It records every byte it answers so a test
// can prove the key never travels back.
export function fakeAdminRelay(options: any = {}) {
  const dir = tempSocketDir("j4c-relay-");
  const socketPath = join(dir, "admin.sock");
  const state: any = {
    key: null,
    provider: "",
    kvVersion: 0,
    bodies: [],
    status: options.status ?? null,
    requests: [],
    refusals: 0,
    // The tenant's own provider rows (lane classifier-models): the table the
    // row verbs write, its version (the compare-and-set every write carries) and
    // whether a key is held for it — the three facts the dry run reports.
    custom: options.custom ?? [],
    rowsVersion: options.rowsVersion ?? 1,
    holdsKey: options.holdsKey === true,
    conflictOnWrite: options.conflictOnWrite === true,
    // Every row write the plugin attempted, in order, with the exact bytes.
    rowWrites: [],
    // The per-provider keep-warm switches written through the admin socket,
    // absent meaning the relay's own default (on), and each attempt's bytes.
    keepWarm: options.keepWarm ?? {},
    warmWrites: [],
    // The person's model walk (lane model-walk): what the relay's keys document
    // holds, and every write the plugin attempted, in order, with the exact bytes.
    modelOrder: options.modelOrder,
    modelAuto: options.modelAuto === true,
    modelWrites: [],
  };
  const server = createHttpServer((req, res) => {
    const chunks: any = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      state.requests.push({ method: req.method, path: req.url, body });
      const send = (code: any, value: any) => {
        const text = value === undefined ? "" : JSON.stringify(value);
        state.bodies.push(text);
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(text);
      };
      if (req.method === "PUT" && req.url === "/v1/model") {
        // A relay whose refusal text echoes what it was sent: the plugin must
        // not forward that text, so this answer is the test's whole point.
        if (options.refusePut === true) {
          state.refusals += 1;
          return send(400, { type: "error", error: { type: "invalid_key", message: "rejected key " + body } });
        }
        let model = null;
        try { model = JSON.parse(body); } catch { model = null; }
        const row = model && PRESET_ROWS.find((entry) => entry.id === model.provider);
        if (!row) return send(400, { type: "error", error: { type: "invalid_provider", message: "the provider is not offered here" } });
        state.key = model.key;
        state.provider = row.id;
        state.kvVersion += 1;
        return send(200, { provider: row.id, kv_version: state.kvVersion, host: rowHost(row) });
      }
      if (req.method === "DELETE" && req.url === "/v1/model") {
        state.key = null;
        state.provider = "";
        state.kvVersion = 0;
        return send(200, { deleted: true });
      }
      // One account forgotten, every other one kept (the relay's ?provider=).
      if (req.method === "DELETE" && String(req.url).startsWith("/v1/model?provider=")) {
        const id = new URL(String(req.url), "http://admin").searchParams.get("provider");
        if (state.status !== null) state.status.keys = (state.status.keys ?? []).filter((held: any) => held.provider !== id);
        return send(200, { deleted: true, provider: id });
      }
      // The person's ordered model list and its switch: the relay stores it in the
      // same keys document as the account order and refuses an entry that is not
      // "<row>/<model-id>" BY NAME (store.go SetModels, and the verb's own words).
      if (req.method === "PUT" && req.url === "/v1/models") {
        let ask: any = null;
        try { ask = JSON.parse(body); } catch { ask = null; }
        state.modelWrites.push({ path: req.url, body, ask });
        const list = Array.isArray(ask?.order) ? ask.order : (state.modelOrder ?? []);
        const bad = list.find((entry: any) => typeof entry !== "string"
          || !/^[a-z0-9][a-z0-9._-]{0,127}\/[A-Za-z0-9._:@+~-][A-Za-z0-9._:@+~\/-]{0,199}$/.test(entry));
        if (bad !== undefined) {
          state.refusals += 1;
          return send(400, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: \"" + String(bad) + "\" is not a model of this slice: write <row>/<model-id>" } });
        }
        state.modelOrder = list;
        if (typeof ask?.auto === "boolean") state.modelAuto = ask.auto;
        state.kvVersion += 1;
        return send(200, { order: state.modelOrder, auto: state.modelAuto === true, kv_version: state.kvVersion });
      }
      if (req.method === "GET" && req.url === "/v1/status") {
        const row = PRESET_ROWS.find((entry) => entry.id === state.provider);
        const walk = state.modelOrder === undefined ? undefined : { order: state.modelOrder, auto: state.modelAuto === true };
        if (walk !== undefined && state.status !== null) state.status = { ...state.status, models: walk };
        return send(200, state.status ?? {
          provider: state.key !== null ? state.provider : "",
          upstream: state.key !== null && row ? row.upstream : "",
          key_set: state.key !== null,
          store_ok: true,
          kv_version: state.kvVersion,
          requests: { "pc-agentd": 1 },
          last_upstream_status: 200,
          providers: PRESET_ROWS.map((entry) => ({ id: entry.id, label: entry.label, custom: false })),
          // A field the relay does not have today: the plugin's status view is
          // an allowlist, so even a future field named "key" never reaches bb.
          key: "leak-value",
          ...(walk === undefined ? {} : { models: walk }),
        });
      }
      if (req.method === "GET" && req.url === "/v1/providers") {
        // The relay carries keep_warm on every row; until one is written the
        // fake leaves it out, the shape an older relay answers (read as on).
        const withWarm = (row: any) => row !== null && typeof row === "object" && !Array.isArray(row) && state.keepWarm[row.id] !== undefined
          ? { ...row, keep_warm: state.keepWarm[row.id] === true }
          : row;
        const withModels = (row: any) => options.providerCatalogs?.[row.id] === undefined || row === null || typeof row !== "object" || Array.isArray(row)
          ? row
          : { ...row, models: options.providerCatalogs[row.id] };
        return send(200, {
          presets: PRESET_ROWS.map(withWarm).map(withModels),
          custom: state.custom.map(withWarm),
          rows_version: state.rowsVersion,
          logins: ["anthropic", "openai-codex", "github-copilot", "not-a-login"],
        });
      }
      // The person's per-provider keep-warm switch (pc-tenant #4439): the relay
      // stores one bool per offered row and answers {provider, keep_warm}.
      // options.warmRefusal is the relay's 400 sentence; options.warmAnswer is
      // an unconfirmed answer the plugin must refuse.
      if (req.method === "PUT" && req.url === "/v1/providers/keep-warm") {
        let ask: any = null;
        try { ask = JSON.parse(body); } catch { ask = null; }
        state.warmWrites.push({ path: req.url, body, ask });
        if (options.warmRefusal !== undefined) {
          state.refusals += 1;
          return send(400, { type: "error", error: { type: "pc_model_relay_error", message: String(options.warmRefusal) } });
        }
        const row = PRESET_ROWS.concat(state.custom).find((entry: any) => entry !== null && typeof entry === "object" && entry.id === ask?.provider);
        if (row === undefined || typeof ask?.keep_warm !== "boolean") {
          return send(400, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: the body is not one JSON object {provider, keep_warm}" } });
        }
        if (options.warmAnswer !== undefined) return send(200, options.warmAnswer);
        state.keepWarm[row.id] = ask.keep_warm;
        return send(200, { provider: row.id, keep_warm: ask.keep_warm });
      }
      // The two row verbs (lane classifier-models, pc-tenant #2981): the dry run
      // runs the relay's own rules and writes nothing, the write is a
      // compare-and-set on the rows version, and the delete refuses a row that
      // still holds a key. options.dryRunRefusal is the sentence a rule refuses
      // with, exactly as the relay's ValidateRow writes one.
      if (req.method === "PUT" && typeof req.url === "string" && req.url.startsWith("/v1/providers")) {
        const query = new URL(req.url, "http://admin").searchParams;
        let row: any = null;
        try { row = JSON.parse(body); } catch { row = null; }
        if (row === null || typeof row !== "object" || Array.isArray(row)) {
          return send(400, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: the body is not one JSON provider row" } });
        }
        if (query.has("dry_run") && options.dryRunRefusal !== undefined) {
          return send(400, { type: "error", error: { type: "pc_model_relay_error", message: String(options.dryRunRefusal) } });
        }
        const existing = state.custom.find((entry: any) => entry !== null && typeof entry === "object" && entry.id === row.id);
        if (query.has("dry_run")) {
          return send(200, {
            provider: row.id,
            host: rowHost(row),
            dry_run: true,
            rows_version: state.rowsVersion,
            exists: existing !== undefined,
            holds_key: state.holdsKey,
            clears_key: state.holdsKey && existing !== undefined && existing.upstream !== row.upstream,
          });
        }
        state.rowWrites.push({ path: req.url, body });
        if (state.conflictOnWrite === true) {
          return send(409, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: the provider rows changed (version 9, expected " + String(query.get("rows_version")) + ")" } });
        }
        if (typeof row.id !== "string" || !row.id.startsWith("custom-")) {
          return send(403, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: the shipped provider rows are the release's; a row of your own is named custom-<name>" } });
        }
        const expected = query.get("rows_version");
        if (expected !== null && Number(expected) !== state.rowsVersion) {
          return send(409, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: the provider rows changed (version " + String(state.rowsVersion) + ", expected " + String(expected) + ")" } });
        }
        state.custom = state.custom.filter((entry: any) => entry.id !== row.id).concat([row]);
        state.rowsVersion += 1;
        return send(200, { provider: row.id, rows_version: state.rowsVersion, host: rowHost(row) });
      }
      if (req.method === "DELETE" && typeof req.url === "string" && req.url.startsWith("/v1/providers")) {
        const query = new URL(req.url, "http://admin").searchParams;
        const id = query.get("id") ?? "";
        const existing = state.custom.find((entry: any) => entry !== null && typeof entry === "object" && entry.id === id);
        if (existing === undefined) {
          return send(404, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: no such row " + id } });
        }
        if (state.holdsKey === true) {
          return send(409, { type: "error", error: { type: "pc_model_relay_error", message: "pc-model-relay: " + id + " still holds a key; remove the key first" } });
        }
        state.custom = state.custom.filter((entry: any) => entry.id !== id);
        state.rowsVersion += 1;
        return send(200, { deleted: true, provider: id, rows_version: state.rowsVersion });
      }
      // The sign-in verbs (cad0p/pc-tenant#1778). options.login shapes the
      // answer a test needs (a hostile url, a token field); by default a paste
      // sign-in for anthropic and a device sign-in for the others.
      if (req.method === "POST" && req.url === "/v1/login") {
        let ask: any = null;
        try { ask = JSON.parse(body); } catch { ask = null; }
        const id = "0123456789abcdef0123456789abcdef";
        const paste = ask?.provider === "anthropic";
        state.login = { id, provider: ask?.provider, slot: ask?.slot, polls: 0 };
        return send(200, options.login ?? {
          id,
          provider: ask?.provider,
          flow: paste ? "paste" : "device",
          url: paste ? "https://claude.ai/oauth/authorize?code=true&client_id=x" : ask?.provider === "github-copilot" ? "https://github.com/login/device" : "https://auth.openai.com/codex/device",
          ...(paste ? {} : { user_code: "ABCD-1234" }),
          status: "pending",
          expires_at: 1900000000,
          // Never forwarded: the view is an allowlist.
          access: "tok-leak-value",
          device_code: "device-leak-value",
        });
      }
      const loginPath = /^\/v1\/login\/([0-9a-f]{32})$/.exec(req.url ?? "");
      if (loginPath !== null && state.login?.id === loginPath[1]) {
        if (req.method === "DELETE") { state.login = null; return send(200, { cancelled: true }); }
        if (req.method === "POST") {
          state.loginCode = JSON.parse(body).code;
          const ok = state.loginCode === "good-code#state";
          if (ok && options.loginAdds !== undefined && state.login.slot === "new") state.status.keys.push(options.loginAdds);
          return send(200, { id: loginPath[1], provider: state.login.provider, flow: "paste", url: "", status: ok ? "done" : "failed",
            ...(ok ? { account: "pier@example.com" } : { message: "That code did not work. Start again and paste the new code." }), expires_at: 1900000000, refresh: "tok-leak-value" });
        }
        if (req.method === "GET") {
          state.login.polls += 1;
          const done = state.login.polls >= 2;
          return send(200, { id: loginPath[1], provider: state.login.provider, flow: "device", url: "https://auth.openai.com/codex/device", user_code: "ABCD-1234",
            status: done ? "done" : "pending", ...(done ? { account: "pier@example.com" } : {}), expires_at: 1900000000 });
        }
      }
      return send(404, { type: "error", error: { type: "not_found", message: "no such verb" } });
    });
  });
  return {
    state,
    socketPath,
    listen: () => new Promise<any>((resolve) => server.listen(socketPath, () => resolve(null))),
    close: () => new Promise<void>((resolve) => { server.close(() => { rmSync(dir, { recursive: true, force: true }); resolve(); }); }),
  };
}
