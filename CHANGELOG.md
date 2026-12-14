# Changelog

## [0.2.0]

- **TypeScript, strict.** `src/{app,host,server}.ts` and `test/*.ts` replace the JavaScript. bb picks a plugin entry's esbuild loader from its extension, so the `bb` block now names `.ts` and the plugin builds exactly as before, with the types erased; `npm run check` type-checks the repository (`tsc --noEmit`, `strict`) and CI runs it. The suite runs the TypeScript directly on node >= 22.18, so it still needs no install step and no dependency.
- **Re-synced with the source that has been running on piercloud slices since 0.1.1**, which is where the two weeks of fixes went. The user-visible ones: one bb item per committed assistant message, so a turn's answer is drawn after its narration; a thinking block is opened when the model begins it and closed when its text commits, so bb shows the block's real length instead of "Thought for 15 ms"; steered text queued under its own `clientRequestId`; the plugin's skills announced; the updates card and its three taps; the side chat; the rate-limit records card; the Certificates card; the model-key section.
- **The agent addresses the person by name and never as "owner"**: the eight model-facing strings in the side-chat, plugin-approval and bound errors now say "they" / "them", matching the daemon's own copy.
- **Package name back to `bb-plugin-provider-pi-durable`**, so the derived plugin id stays `provider-pi-durable` — the id every slice's install path and RPC call already names. 0.1.1's rename to `bb-plugin-pc-agentd` never reached a slice; the repository keeps its name.
- **`protocol/pc-agent-1.json` re-vendored**: the schema now carries the `skills` and `side-chat-result` verbs and the `reason` a `respond` frame answers with, which the bridge was already writing.
- MIT, as 0.1.1 relicensed it, with `SPDX-License-Identifier: MIT` on every source file.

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
