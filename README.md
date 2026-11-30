# Pi Durable — bb-plugin-pi-durable

The bb provider plugin that runs bb threads on a slice's **pi-durable** harness (the `pc-agent/1` daemon, `pc-agentd`) and enters the tenant's model key into the model relay.

This repository is the public home of an adapter that used to ship as source inside a private slice-provisioning repository. A slice installs a **pinned, signed** release of this repository, not a git checkout: see [docs/verification.md](docs/verification.md) for the pin.

## What it is

Three artifacts in one package, declared by the `bb` block in `package.json`:

- `src/server.js` — the provider registration and the privileged calls (model key set/delete/status through the relay's admin socket, the site rate-limit read, the certificate witness read).
- `src/host.js` — the host artifact: one bb thread maps to one durable `pc-agent/1` conversation, one bb turn to one `submit`, and one `watch` stream carries the turn's events back. It also fixes what the agent may never touch (the host's managed plugins).
- `src/app.js` — the browser source: the key-entry settings section and the read-only cards.

bb 0.49.0 builds a **path** plugin itself — `dist/app.js` at install, `dist/host.js` at load, the server bundle into its own cache — so this package ships source only and `dist/` belongs to the host process, never to this repository.

## Install on a slice

The host does this, not the tenant:

```
bb plugin install --yes path:/opt/pc-bb/plugins/pi-durable
```

The host fetches the pinned release tarball, checks its sha256, stages the five declared files root-owned, and leaves exactly one writable directory (`dist/`) to the bb user. The `bb` block in `package.json` and the plugin id `pi-durable` are load-bearing and must not change between releases:

| field | value |
| --- | --- |
| package name | `bb-plugin-pi-durable` |
| plugin id | `pi-durable` |
| provider id | `pi-durable` |
| staged files | `package.json`, `icons/pi-durable.svg`, `src/{host,server,app}.js` |

## Relation to other plugins

This is an **independent implementation, not a fork**. It shares no code with `VanDalkvist/bb-plugin-provider-pi-durable`, the plugin behind the marketplace's `provider-pi-durable` entry: that one runs the pi-durable runtime *inside* the plugin (TypeScript, a bundled runtime), while this one is a thin client that talks to a `pc-agentd` daemon over the `pc-agent/1` socket protocol and ships plain JavaScript with no dependencies. Different code, different icon, and no ancestry in either direction.

The name follows bb's own convention, `bb-plugin-<id>` (`bb-plugin-devin` -> `devin`, `bb-plugin-antigravity` -> `antigravity`), so the plugin id here is `pi-durable` — the same string as the provider id it registers.

## Configuration

The host passes these through the unit's environment; every one has a default so the plugin runs unattended:

| variable | default |
| --- | --- |
| `PC_AGENT_SOCKET` | `/run/pc-agent/agent.sock` |
| `PC_MODEL_ADMIN_SOCKET` | `/run/pc-model-relay/admin.sock` |
| `PC_MODEL_PROVIDER` | `opencode-go` |
| `PC_BB_SERVER_URL` | `http://127.0.0.1:38886` |

## Tests

Zero dependencies; node 22 and nothing else:

```
node test/run.mjs        # the suite: a fake pc-agentd, a fake relay admin socket
node test/mutants.mjs    # every claim's test must be able to go red
node test/real-agentd.mjs # a SKIPPED stub until a daemon binary is available
```

`protocol/pc-agent-1.json` is the wire schema the suite validates every frame against; `PC_AGENT_SCHEMA` overrides its path.

## Licence

MIT (see `LICENSE`). Every source file carries an SPDX identifier.
