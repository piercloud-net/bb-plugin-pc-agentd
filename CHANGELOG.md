# Changelog

## [0.1.1]

- Renamed to `bb-plugin-pi-durable` to follow bb's `bb-plugin-<id>` naming, so the
  plugin id is `pi-durable` and equals the provider id (`bb-plugin-devin` ->
  `devin`). On a slice the plugin now lives at `/opt/pc-bb/plugins/pi-durable`;
  the repository was renamed from `bb-plugin-provider-pi-durable` and GitHub
  redirects the old URLs.
- Independent implementation, not a fork: a thin client of a `pc-agentd` daemon
  over `pc-agent/1`, sharing no code with `VanDalkvist/bb-plugin-provider-pi-durable`
  (the marketplace's `provider-pi-durable`, which runs the runtime inside the
  plugin).
- Relicensed to MIT (the repository is public and v0.1.0 shipped under
  Apache-2.0; this release is MIT, which matches the bb plugin ecosystem).
- No behavioural change in the bridge itself.

## [0.1.0]

- First release of the adapter as its own repository: the bb host/server/app
  artifacts extracted from the private slice-provisioning repository that carried
  them (source commit d7a482c9, extraction head f19c3120), with the internal
  roadmap tags and private-repository references generalised, the pc-agent/1
  schema vendored under `protocol/`, and the Apache-2.0 licence applied.
- No behavioural change: the plugin id, the provider id, the `bb` manifest block
  and the five staged files are byte-identical to the copy this replaces.
