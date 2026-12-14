# Changelog

All notable changes to this project will be documented in this file.

## [calver-released]

<!-- USER-EDITABLE SECTION START -->
<!-- Add your curated release notes here. -->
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
