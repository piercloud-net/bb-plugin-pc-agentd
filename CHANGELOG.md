# Changelog

All notable changes to this project will be documented in this file.

## [calver-released]

<!-- USER-EDITABLE SECTION START -->
<!-- Add your curated release notes here. -->
<!-- USER-EDITABLE SECTION END -->


## [0.2.6] - 2026-12-16

<!-- USER-EDITABLE SECTION START -->
- **A screenshot a person attaches reaches the agent as a file it can open.** bb hands a provider a project attachment as one more prompt part (`{type:"localImage", path, name, mimeType}`, where `path` is a stored name under `<data dir>/attachments/<project>/`; `{type:"image", url}` for one on the web) and this bridge's prompt reader carried text parts only, so the part was dropped where it stood. A person attached a PNG on tutto, watched bb draw its thumbnail, asked "describe the image", and the agent answered that nothing had been attached (pc-tenant #2013).
- **What the turn carries now.** An absolute path is read as it is; a stored name is resolved under `<data dir>/attachments/<project>/` and only when exactly one project holds it; the bytes are copied into `<projects>/.agent-thread-files/<threadId>/<sha8>-<name>` (0644, newest 64 per thread) and the prompt says where: `[Attached image "screenshot.png" (image/png, 1234 bytes). It is on disk at <path> — open it with the Read tool to see it.]`. The agent's Read tool opens an image, so the model sees the picture — the shape `provider-claude-code` already uses for its staged runtime attachments.
- **A picture served by this slice's own bb is fetched** (same origin as `BB_SERVER_URL`, loopback) and staged the same way. Any other URL is named and never fetched: the bridge is not the tenant's browser.
- **A refusal is a sentence, per part** — over the 8 MiB cap (`PC_BB_MAX_ATTACHMENT_BYTES`, tighten-only), no file matches, two projects match, bb answered 404 — because a note that only said "an image was attached" is answered as if it had been seen.
<!-- USER-EDITABLE SECTION END -->

### 🐛 Bug Fixes

- *(bridge)* A person's screenshot reaches the agent as a file it can open (closes #28) ([#29](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/29))


## [0.2.5] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **bb commands for the agent.** pc-agentd's new `bb_command` tool commits a `bb.cli-request`; the bridge runs it here, inside bb as pc-bb, in the thread's own workspace, and answers with the new `bb-cli-result` op. Until now the tenant's agent was told by the Tasks, Automations and memory skills to run `bb tasks ...` / `bb automation ...`, and the dev zone's `bb` refuses every verb but plugin authoring: the agent was told it could plan work and schedule itself and could not (pc-tenant #1787).
- **What may run is one table, and it is deny-by-default.** `projects list`; `tasks list|show|create|comment`; `automations list|show|create|pause|resume|run`. argv is built here from validated values, never from a shell string, and a field the table does not name is refused before the CLI is spawned.
- **A scheduled run the agent creates is an agent automation.** `script` and `scriptFile` are refused by name: script mode runs a stored script on the slice as pc-bb, outside the harness, and stays a thing a person does in bb's UI, where they see what runs and as whom.
- **`protocol/pc-agent-1.json` re-vendored** with the `bb.cli-request` event and the `bb-cli-result` op (sha256 `35279de43019fd02a29ece6cac85b57c16a1d6999f97c7669b6410cd511e1876`).
<!-- USER-EDITABLE SECTION END -->

### 🚀 Features

- *(bridge)* Run the bb plugins' own commands for the agent, bb-cli-result (closes #20) ([#21](https://github.com/piercloud-net/bb-plugin-pc-agentd/pull/21))


## [0.2.4] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **pi's three choices on bb's own icons.** Fork into new thread (on an answer) and Edit message (on a message you sent) now ask what to do with the part of the conversation left behind: no summary, pi's default branch summary, or a summary with your own focus. The question is a card in the thread, asked right after the fork; a fork at the last answer leaves nothing behind and asks nothing.
- **Rewind here… is gone.** The extra message action and its side panel are removed, with the `rewind.arm` rpc and `deriveProviderOptions`: bb's own Edit message is the rewind.
- **How it works.** The fork lands at once with no summary (bb's fork request has a two-minute clock and its edit refuses while a card is open), then the card asks. Summarize forks again from the same point with pi's branch summary and the thread follows it; No summary, a closed card or a summary that fails keep the first fork. The edited message waits for the choice, so the summary is in context before it runs.
- **`protocol/pc-agent-1.json` re-vendored** with the fork answer's `left` (sha256 `3b306ea21b8371947428eda675fb48c3c5a92e07a0a10868265b18edd308ce48`).
<!-- USER-EDITABLE SECTION END -->


## [0.2.3] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **Rewind here…** A message action on your own messages goes back to that point of the conversation with pi's three choices for the branch left behind: no summary, pi's default branch summary, or a summary with your own focus. bb's own edit flow then lets you change the message and send it again from there.
- **`fork: "checkpoint"`.** The bridge now reports each turn's checkpoint (`providerCheckpointId`, the answer entry pc-agentd names on `turn.completed`) and answers `thread/fork` with pc-agentd's `fork` op, so bb can branch from an earlier turn. A summary is written before the fork; a failed summary refuses the fork and writes nothing.
- **`protocol/pc-agent-1.json` re-vendored** to the daemon's artifact with the `fork` op and `create.fresh` (sha256 `6dd6bc20e8497ee811b30c2f6f044c9f104c74eebb8f19f11a1d8219e0ec55bf`).
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Go back to an earlier message with pi's three choices for the branch left (closes #13)


## [0.2.2] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **A steer goes into the run.** A message typed while the agent is working is no longer held and replayed: the bridge advertises `steerMode: "inject"`, hands the text to pc-agentd's `steer` op (pi-durable places it after the tool call in flight, inside the same run), and tells bb the text was taken by the running turn, so the row reads "Steer" instead of staying pending. What the bridge used to do — hold every steer and submit it as its own turn at the turn's boundary — was the fan-out where a stuck thread "continued to send all the 'continue'" when it unblocked.
- **No queue behind a turn.** A steer with nothing running to join answers bb's staleTurn hint (and so does the daemon's own `conflict` refusal), so the text opens an ordinary turn instead of waiting on a queue that does not exist.
- **`protocol/pc-agent-1.json` re-vendored** to the daemon's current artifact: `steer`, `tool.progress`, `skills` and `side-chat-result`, byte-identical again.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- A message typed while the turn runs goes into that turn (closes #9)


## [0.2.1] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **Add a passkey** in the admin access panel goes through the slice door instead of linking the account page (which asks for a re-auth with a passkey the person may not hold): the tap POSTs the door's additive verb, opens the page it answers, and says whether the passkeys already on the account were put back.
- **A running tool call shows its output**: pc-agent/1 gains `tool.progress`, a cumulative snapshot of what the call has written, and the bridge maps it to bb's `command.outputSnapshot` on the id the call opened. The event is in the vendored schema, so the suite validates every frame both ways.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- Add a passkey through the slice door, and a running call shows its output (closes #6)


## [0.2.0] - 2026-12-14

<!-- USER-EDITABLE SECTION START -->
- **TypeScript, strict.** `src/{app,host,server}.ts` and `test/*.ts` replace the JavaScript. bb picks a plugin entry's esbuild loader from its extension, so the `bb` block now names `.ts` and the build is unchanged: types are erased, nothing extra runs on a slice. `tsc --noEmit` in `strict` mode (`npm run check`, and a CI `typecheck` job) checks it, and the suite runs the TypeScript directly through node's own type stripping, so the package keeps its zero dependencies.
- **Re-synced with the source that has been serving piercloud slices**, which is where the last two weeks of fixes went. The user-visible ones: one bb item per committed assistant message, so a turn's answer is drawn after its narration; a thinking block is opened when the model begins it and closed when its text commits, so bb shows the block's real length instead of "Thought for 15 ms"; steered text is queued under its own `clientRequestId`; the plugin's skills are announced; and the updates, rate-limit records and Certificates cards with the side chat and the model-key section.
- **The eight model-facing strings that called the person "owner" now say "they" / "them"**, matching the daemon's own copy: the person is named by their display name, never by a role.
- **Package name back to `bb-plugin-provider-pi-durable`**, so the derived plugin id stays `provider-pi-durable` — the id every slice's install path, staging directory and RPC call already names. 0.1.1's rename never reached a slice; the repository keeps its name.
- **`protocol/pc-agent-1.json` re-vendored**: the `skills` and `side-chat-result` verbs and the `reason` a `respond` frame answers with.
- **Licence and hygiene**: MIT kept, `SPDX-License-Identifier` on every source file, the internal references in the comments generalised, and the gitleaks rule file rewritten for current gitleaks and the `.ts` sentinels.
<!-- USER-EDITABLE SECTION END -->

### 💼 Other

- TypeScript, strict, and the single source (closes #3)


## [0.1.1]

- **Renamed** to `bb-plugin-pc-agentd`: the plugin is the client of a `pc-agentd` daemon over
  `pc-agent/1`, and the name now says so. The plugin id is `pc-agentd` (bb derives it from the
  package name), and on a slice the plugin lives at `/opt/pc-bb/plugins/pc-agentd`. The repository
  moved too; GitHub redirects the old URLs. The **provider id stays `pi-durable`**: bb stores it per
  thread (`threads.provider_id`) and threads already on a slice carry it.
- **Relicensed to MIT.** All copyright is ours, so this is a relicense of our own code; v0.1.0 stays
  published under Apache-2.0 and is not rewritten.
- **Display name** is `Pi Durable (piercloud)` (bb menu, provider registration, README).
- **A missing daemon is refused legibly**: the first turn says what is missing (the pc-agentd daemon at
  its socket), what the errno means, and what to do (`systemctl status pc-agentd` on a slice), instead
  of handing over Node's bare `ENOENT`.
- Adds `docs/protocol.md`, the one-page human version of the wire contract, next to the authoritative
  `protocol/pc-agent-1.json`.
- No behavioural change in the bridge otherwise.

## [0.1.0]

- First release of the adapter as its own repository: the bb host/server/app
  artifacts extracted from the private slice-provisioning repository that carried
  them (source commit d7a482c9, extraction head f19c3120), with the internal
  roadmap tags and private-repository references generalised, the pc-agent/1
  schema vendored under `protocol/`, and the Apache-2.0 licence applied.
- No behavioural change: the plugin id, the provider id, the `bb` manifest block
  and the five staged files are byte-identical to the copy this replaces.
