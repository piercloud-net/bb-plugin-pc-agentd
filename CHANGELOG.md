# Changelog

## [0.1.0]

- First release of the adapter as its own repository: the bb host/server/app
  artifacts extracted from the private slice-provisioning repository that carried
  them (source commit d7a482c9, extraction head f19c3120), with the internal
  roadmap tags and private-repository references generalised, the pc-agent/1
  schema vendored under `protocol/`, and the Apache-2.0 licence applied.
- No behavioural change: the plugin id, the provider id, the `bb` manifest block
  and the five staged files are byte-identical to the copy this replaces.
