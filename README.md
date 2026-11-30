# Pi Durable (piercloud) — bb-plugin-pc-agentd

The bb provider plugin that runs bb threads on **Pi Durable (piercloud)**: a bb thread becomes a durable conversation on a **pc-agentd** daemon, over the daemon's `pc-agent/1` socket protocol.

**It is a client. It does not run standalone.** There is no runtime in this package: it speaks `pc-agent/1` to a `pc-agentd` process, and that daemon is what hosts the harness. If you want Pi Durable in bb **without** a pc-agentd, this is not the plugin you want — use [`VanDalkvist/bb-plugin-provider-pi-durable`](https://github.com/VanDalkvist/bb-plugin-provider-pi-durable) (the marketplace's `provider-pi-durable`), which runs the runtime inside the plugin.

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
bb plugin install --yes path:/opt/pc-bb/plugins/pc-agentd
```

The host fetches the pinned release tarball, checks its sha256, stages the five declared files root-owned, and leaves exactly one writable directory (`dist/`) to the bb user. The `bb` block in `package.json` and the plugin id `pc-agentd` are load-bearing and must not change between releases:

| field | value |
| --- | --- |
| package name | `bb-plugin-pc-agentd` |
| plugin id | `pc-agentd` (bb derives it: `bb-plugin-` stripped from the package name) |
| provider id | `pi-durable` (unchanged: threads already stored on a slice carry it, see below) |
| display name | `Pi Durable (piercloud)` |
| staged files | `package.json`, `icons/pi-durable.svg`, `src/{host,server,app}.js` |

## Relation to other plugins

This is an **independent implementation, not a fork**, and not a substitute: it is the client half of a two-process design, while the marketplace plugin is the whole thing in one process.

- **This plugin** ships plain JavaScript with no dependencies. It dials a `pc-agentd` daemon on a socket (`PC_AGENT_SOCKET`, default `/run/pc-agent/agent.sock`) and speaks `pc-agent/1` to it. Without that daemon nothing runs: the first turn is refused with a sentence that says so.
- **[`VanDalkvist/bb-plugin-provider-pi-durable`](https://github.com/VanDalkvist/bb-plugin-provider-pi-durable)** (marketplace `provider-pi-durable`) runs the pi-durable runtime *inside* the plugin and needs no daemon. If you want Pi Durable standalone, use that one.

No code is shared in either direction, and the icons differ.

### Why the provider id stays `pi-durable`

bb stores the provider id **per thread** (`threads.provider_id`; `packages/db/drizzle/0000_baseline.sql` declares `provider_id text NOT NULL` inside `CREATE TABLE threads`). Threads already created on a piercloud slice carry `pi-durable`, so renaming the provider id would orphan them: they would name a provider bb no longer knows. The plugin id (a route/storage/CLI key) was free to move, and did: `pc-agentd`.

## The protocol

`pc-agent/1` is line-delimited JSON over a unix socket: one `hello` handshake per connection, then `create`/`submit`/`watch`/`abort` requests carrying a `v`/`id`/`op` envelope, and event frames pushed back for a watched conversation. The authoritative schema is [`protocol/pc-agent-1.json`](protocol/pc-agent-1.json) — the suite validates every frame this plugin writes and reads against it — and [docs/protocol.md](docs/protocol.md) is the short human version.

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
