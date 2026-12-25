# The \`pc-agent/1\` protocol, in one page

The wire contract this plugin speaks. The authoritative document is
[\`protocol/pc-agent-1.json\`](../protocol/pc-agent-1.json) (a JSON Schema over the frames and the
semantics); this page is the human summary, and the suite validates every frame against the schema, so
the two cannot drift silently.

## Transport

- A **unix socket** the daemon owns: \`/run/pc-agent/agent.sock\` by default, mode \`0660\`, group
  \`pc-agent-clients\`. The plugin takes the path from \`PC_AGENT_SOCKET\`.
- **Peer identity is the daemon's**, never the client's: the daemon checks \`SO_PEERCRED\` uid against the
  socket group. A client does not send a name and cannot claim one.
- **Framing**: a 4-byte big-endian unsigned length, then that many bytes of UTF-8 JSON. One frame per
  message; a frame over the 1 MiB cap ends the connection.

## Frames

| frame | direction | what it carries |
| --- | --- | --- |
| \`request\` | client -> daemon | \`{v, id, op, ...}\`: the envelope plus the op's own fields |
| \`response\` | daemon -> client | the answer to that \`id\`, or \`{error: {code, message}}\` |
| \`results\` | daemon -> client | a page of rows for the read verbs |
| \`event\` | daemon -> client | one \`AgentEvent\` for a watched conversation, with its \`seq\` |
| \`watchEnd\` | daemon -> client | the watch is over (\`done\`), and why |

## Verbs (\`semantics\`)

| op | what it does |
| --- | --- |
| \`hello\` | the handshake: answers \`proto: 1\`, and optionally \`features\`, the list of what that daemon can carry that an older one cannot. A daemon that answers any other \`proto\` is refused before a turn is written, and a feature the answer does not name is one this bridge does not use: \`agent-spawn-on-thread-result\` says an Agent call is answered on \`thread-result\`. \`agent-request\` says the daemon takes an agent's request on its chat's first \`submit\`; the bridge then says the same word in a second \`hello\`. \`agent-fork\` is said the same way: the daemon can make an agent that is a fork of its parent. \`agent-send-many\` says it reads \`agents\` on \`thread-result\`; without it a message to a pattern is refused in words and nothing is sent |
| \`create\` | create (or idempotently re-enter) a conversation for a thread; carries the workspace roots the daemon must accept |
| \`submit\` | start a turn on a conversation; deduplicated by \`requestId\`. An agent's chat (the \`Agent\` tool) opens with a hidden part that carries only its request's id; the bridge takes it out of the message and sends it as \`agent_request\`, with \`agent_parent\`, the parent bb holds for the chat. pc-agentd reads what that agent may do from its own record. An agent that is a fork (\`agent-fork\`) runs in a conversation pc-agentd makes from the parent's: the answer names it in \`conversation\`, and the chat's identity, watch and later messages go there. A daemon without \`agent-request\` starts agents as before, with no hidden part and no refusal. Only a chat whose call did write a record, and whose daemon has since lost the feature, fails its turn with a sentence |
| \`steer\` | a message typed while the turn runs, placed IN that turn at its next boundary (after the tool call in flight); refused \`conflict\` when no run is live to join, which the bridge answers with bb's \`staleTurn\` hint. A \`requestId\` is admitted once, and a text identical to a steer still waiting for its boundary is that same instruction (\`duplicate\`, nothing written) |
| \`watch\` | stream a conversation's committed events from a \`seq\`; one watch per THREAD, reused across turns |
| \`abort\` | interrupt the turn in flight |
| \`respond\` | answer an approval the daemon raised (its plugin-request path) |
| \`pi-package-result\` | answer a pi package request (t875): whether the exact version was installed, declined, refused or failed, and the registry integrity the card showed (empty when nothing was resolved) |
| \`model-route-result\` | answer a model route request (lane classifier-models, 2026-12-18): the owner approved or declined one add or edit of a `custom-*` provider row — `added`, `updated`, `declined`, `refused` or `failed` — with the row id, its host and the model table's version after the write (0 when nothing was written). The row itself is committed by the agent's `model_route` tool, dry-run and carded by bb, and written only on the owner's tap |
| \`approval-answer\` | the person's yes or no to a request that waits in the chat; today only the question to piercloud (\`pc.question-request\`). The yes names the fingerprint of the text the card showed. \`settled\`, \`conflict\` and \`not-found\` mean the question is over |
| \`agent.resolve\` (rpc) | the SendMessage half this bridge asks: which chat the model's \`to\` names, answered as \`{thread, refused, external}\` and never both a thread and a refusal. The **tree arm** (\`external: false\`) is the chat's own children — by the name this plugin wrote for the child, an exact id, or the start of one — the chat that started it (\`@parent\`, or its id), and \`@parent\` at the top of a tree is refused in words. The **addressed arm** (\`external: true\`) is a chat named outright: \`main\` (the top of this tree, however deep), \`session:<chat>\` (another of this slice's chats: exact id first, then a whole title case-insensitively, then the start of an id of at least four characters — none found and several found both refuse in words), and a bare address the tree did not answer, because the tree is asked first and only a plain miss leaves it. \`@parent\` and \`main\` never leave the tree, and a pattern is \`agent.match\`'s. \`external\` is the ONE thing the wake does differently: it skips the tree rule and nothing else. A message to a chat that is in a turn joins that turn |
| \`agent.match\` (rpc) | a SendMessage to a pattern (\`voice-*\`, or \`*\` alone): every running or waiting agent of the asking chat's own tree, each with whether the pattern means it. The tree is one chat, the agents it started and theirs; a chat a person nested or forked there is a tree of its own. More than 200 agents, or a list that could not be read, is a refusal and nothing is sent |
| \`agent.hold\` (rpc) | keeps one message for an agent that waits for a free place: its first turn reads it after its task |
| \`agent.stop\` (rpc) | the TaskStop half this bridge asks: it reads the chat's own tree at every depth, matches the address the model typed — a name this plugin gave a child, an exact id, or the start of an id (four characters or more) — and calls bb's \`sdk.threads.stop\` on that chat and on the agents under it, exactly as the person's own Stop does. A spawn still waiting in this chat's line has no chat to stop, so the entry is withdrawn by the NAME it was given and never starts. Answers \`{thread}\` (a chat was stopped), \`{message}\` (a wait was withdrawn) or \`{refused}\`: a chat that is already done is refused with bb's own status word, never reported as stopped |
| \`agent-list-result\` | answer one \`agent.list.request\` (the \`ListAgents\` tool in a bb chat, lane bb-agents): \`listed\` carries the children bb itself holds under this conversation's thread — each row is the child's thread id, the title this plugin wrote for it, and bb's own status word — and \`failed\` carries one sentence saying why the list could not be read. A list is never answered from memory: a stale "still running" is what makes a parent poll |
| \`agent-spawn-result\` | **DEPRECATED ALIAS** (lane bb-fold): answer one \`agent.spawn.request\` (the \`Agent\` tool in a bb chat, lane bb-agents). The answer rides \`thread-result\` now; this op is what the bridge sends to a daemon whose hello answer advertises no \`agent-spawn-on-thread-result\`, because an old daemon's decoder refuses an outcome it does not know on \`thread-result\` and a refused frame ends the connection. It goes with the first plugin release after every slice runs a daemon that advertises the word; while it lives, \`started\` names the child bb thread the agent runs in; \`queued\` says the spawn is WAITING for a free slot in its main chat's line and no chat exists yet — the plugin's \`agents\` service starts it when a place frees, so the tool returns at once; \`refused\` and \`failed\` carry one sentence the model can act on — a name already running there, a bb that would not open the chat. The cap is the person's own \`subagents.json\` \`maxConcurrent\`, carried on the request (\`max_concurrent\`) and read by pc-agentd through the shared \`loadSettings\`: past it a spawn is QUEUED, FIFO per main chat, nested children counted, never refused. The child is a thread of its own, nested under the parent and owned by it, and bb core wakes the parent with the child's answer when its turn ends: nothing waits for the work |
| \`list\` / \`site-result\` | the read verbs: what the daemon knows, and the sites registry's answer |
| \`thread-result\` | the bridge's answer to one \`thread.*\` request — a wake (\`thread.send.request\`), a message between agents (\`agent.send.request\`), a stop (\`agent.stop.request\`) and, since the fold, a spawn (\`agent.spawn.request\`): \`sent\` names the thread whose new turn was started, \`stopped\` names the chat a stop took (empty when what was stopped had no chat yet: a spawn withdrawn from the line), \`started\` names the child chat an Agent call opened, \`queued\` says a spawn waits for a free place and no chat exists yet (so \`thread\` is empty), \`refused\`/\`failed\` carry one sentence. For a message to a pattern, \`agents\` says for each agent what became of it: \`delivered\`, \`queued\`, \`refused\` with a reason, \`unclear\` when the send was cut off and nobody knows, or \`unmatched\`. Deduplicated by \`requestId\` — against both result kinds, so a spawn answered here is answered |

### Wakes: \`thread.send\` in, \`thread-result\` out

A **wake** is "start a turn in another bb thread". pc-agentd commits it as a \`pc.thread-send-request\`
journal entry, its \`thread.send.request\` event reaches this bridge, and the bridge asks bb's own API to
start the turn. Four things are true of it, and all four are the OP's rules rather than a caller's:

- **The sender is never a field.** It is the conversation the event came out of — the watch it arrived on
  — so no model can name another chat as the origin. bb resolves the \`senderThreadId\` the bridge sets
  into initiator \`agent\`, which is how the receiving chat draws it as coming from that conversation.
- **Who may wake whom**: the destination must be this conversation's own thread, one of its children, or
  its parent. Anything else is \`refused\` with one plain sentence. An ADDRESSED destination is the
  exception, and it is the address's rather than the sender's: \`main\` and \`session:<chat>\` name a chat
  outright, so the resolver answers \`external: true\` and the tree rule is skipped. It is the only rule
  that moves — the person's stop, the idempotency marker and bb's own send are still the wake's.
- **One turn per wake**: the \`idempotencyKey\` is the wake's stable id. A replay after a crash or a restart
  that finds the wake already sent answers \`sent\` and starts nothing; one whose send was cut mid-flight
  answers \`failed\` and says to look before sending again — never a second turn.
- **A person's stop wins**: a stop recorded for the destination at or after the wake's commit refuses it,
  so a wake queued before the stop never starts.

\`mode\` is \`start\` (only an idle thread) or \`queue-if-active\` (behind the turn it is running; bb spells
that \`auto\`, because bb's own \`queue-if-active\` means *refuse* when active). Nothing here is a steer.
A wake from a timer says so in its own text — bb has no initiator field for it — with the pi CLI's words,
which come from one shared source (pc-tenant's \`pc-timers/words.ts\`).



### A quiet line for the person: the `notice` event

`notice` carries `{line, text, above?}`. It belongs to no turn and no model reads it. The bridge draws `text` in
the chat it came from, as bb's own warning row. When that chat is an agent's, `above` is drawn in the main chat at
the top of its tree, with the agent's name (or its title) where `above` holds the chat's id. `line` is the entry's id, the same on every read: the server artifact remembers which lines
were drawn (`notice.place`), so a watch that opens again draws none of them twice. bb runs one bridge for each
folder: a line for a main chat that is not open in this one waits in the plugin's data dir (`notices/`) for the bridge
that has it open, or that opens it next.

### Shared spaces: the `space` field (lane member-frame)

`submit` and `steer` accept an optional `space` object, sent only in a shared space with more
than one member: `{ members: [alias, ...], sender?: alias }`. The aliases come from the gate's
authenticated identity (`pc-attribution`), never from message text. With it pc-agentd frames the
message as `<message from="NAME" member-id="NAME">…</message>` (escaping frame-looking tags in
the body) and renders the members in the `space` system-prompt section; absent, the text and the
prompt stay byte-identical to what a dedicated slice sent before.

## Rules a client must not break

- **Ids and text are capped** (\`maxLength\` in the schema: 256 chars for ids, 262 144 for a prompt). A
  frame that breaks a cap is refused by the daemon by *ending the connection*, so a client validates
  first — one over-cap prompt would otherwise take every live watch down with it.
- **Duplicate JSON keys are refused**: the daemon decodes and compares keys, so \`{"a":1,"a":2}\` is not a
  frame. This plugin refuses one before writing it, for the same reason.
- **A connection is one identity and many requests**: requests are multiplexed by \`id\`, and an orphaned
  socket's death must not fail the answers still owed on the live one.

## When the daemon is not there

The plugin is a client, and a piercloud's first minutes are a START rather than a fault: its Home opens
about 80 s after the passkey press, its agent's first answer comes about 200 s later, and nothing is
listening at `PC_AGENT_SOCKET` in between. Three requests are tried again instead of failing on their
first try — `thread/start`, `submit` and `steer` — and how long one waits is one rule
(`patienceFor` in `src/host.ts`). `thread/resume` still creates ONCE: an existing chat reopened
while the agent is down is refused at that moment, in the older sentence.

- a **start** (bb's `thread/start`, which is a chat's first message) waits up to **100 s** while this
  bridge has never heard the agent (`hello`). That sits under bb's own 2-minute thread-creation bound
  (`packages/agent-runtime/src/runtime.ts`, `DEFAULT_THREAD_CREATION_REQUEST_TIMEOUT_MS`), because a
  wait bb cuts is a second, worse error over the one the plugin owes the person. A retry cannot fork
  the chat: `create` reuses a conversation that never ran and the schema says so itself
  (`protocol/pc-agent-1.json`, `create.fresh`: "a retried start never forks").
- once the agent has answered this bridge, a start and every `submit`/`steer` wait the shorter, older
  bounds — **30 s** when nothing is listening, **75 s** when the daemon takes the request and says
  nothing — because a silence there is the daemon going away, not coming.
- past the bound the chat says what happened, in words a tenant can act on. A start that never saw the
  agent ends with `agent-not-started` ("did not answer ... press Resend when your agent is up"), never
  the Restart card; a start that waited over an agent which had answered keeps its own refusal, where
  restarting is the right advice. In both, bb's own Resend keeps the words.

Nothing is reported as a bare `ENOENT`, and nothing retries forever. A start that needs longer than bb's
own bound is a change in bb (a provider asking for a longer one), not in this plugin.