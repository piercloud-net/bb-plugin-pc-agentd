# Pi Durable (piercloud) — the provider-pi-durable bb plugin

The bb provider plugin that runs bb threads on **Pi Durable (piercloud)**: a bb thread becomes a durable conversation on a **pc-agentd** daemon, over the daemon's `pc-agent/1` socket protocol.

**It is a client. It does not run standalone.** There is no runtime in this package: it speaks `pc-agent/1` to a `pc-agentd` process, and that daemon is what hosts the harness. If you want Pi Durable in bb **without** a pc-agentd, this is not the plugin you want — use [`VanDalkvist/bb-plugin-provider-pi-durable`](https://github.com/VanDalkvist/bb-plugin-provider-pi-durable) (the marketplace's `provider-pi-durable`), which runs the runtime inside the plugin.

This repository is the public home of an adapter that used to ship as source inside a private slice-provisioning repository. A slice installs a **pinned, signed** release of this repository, not a git checkout: see [docs/verification.md](docs/verification.md) for the pin.

## What it is

Three artifacts in one package, declared by the `bb` block in `package.json`:

- `src/gatesignins.ts` — Claude, ChatGPT and Copilot sign-ins kept by the secret gate, where the piercloud runs without the model relay or `PC_SIGNINS_SOCKET` is set.
- `src/server.ts` — the provider registration and the privileged calls (model key set/delete/status through the relay's admin socket, the site rate-limit read, the certificate witness read).
- `src/host.ts` — the host artifact: one bb thread maps to one durable `pc-agent/1` conversation, one bb turn to one `submit`, and one `watch` stream carries the turn's events back. It also fixes what the agent may never touch (the host's managed plugins).
- `src/app.ts` — the browser source: the key-entry settings section and the read-only cards.

bb builds a **path** plugin itself, with its own esbuild: `dist/app.js` at install, `dist/host.js` at load, the server bundle into its own cache. esbuild picks each entry's loader from its extension, so a `.ts` entry builds exactly like a `.js` one and this package ships **TypeScript source only** — `dist/` belongs to the host process, never to this repository.

## TypeScript

The source and the suite are TypeScript: `tsc` checks them in `strict` mode here, and bb builds them with esbuild at install (types are erased, so nothing extra runs on a slice):

    npm run check     # tsc --noEmit, strict; typescript is fetched on demand, never carried

Two rules keep that honest: a value read off a `pc-agent/1` frame is typed where the frame is handled, and the adapter's own bookkeeping bags (`state`, a scratch object per request) are annotated `any` once at their declaration rather than at every use. `src/bb-ambient.d.ts` declares the two modules bb provides at build time (`react`, `@get-bb/plugin-sdk/app`), which this repository does not carry.

## Install on a slice

The host does this, not the tenant:

```
bb plugin install --yes path:/opt/pc-bb/plugins/provider-pi-durable
```

The host fetches the pinned release tarball, checks its sha256, stages the declared files root-owned, and leaves exactly one writable directory (`dist/`) to the bb user. The `bb` block in `package.json` and the plugin id `provider-pi-durable` are load-bearing and must not change between releases:

| field | value |
| --- | --- |
| package name | `bb-plugin-provider-pi-durable` |
| plugin id | `provider-pi-durable` (bb derives it: `bb-plugin-` stripped from the package name) |
| provider id | `pi-durable` (unchanged: threads already stored on a slice carry it, see below) |
| display name | `Pi (durable)` |
| staged files | every file of the tag (`git archive`): `package.json`, `icons/pi-durable.svg`, and `src/*.ts` — each artifact beside the modules it imports (`question.ts`, `rewind.ts`, `package-card.ts`, `accounts.ts`, …). A module missing here is a plugin that cannot load. |

## Relation to other plugins

This is an **independent implementation, not a fork**, and not a substitute: it is the client half of a two-process design, while the marketplace plugin is the whole thing in one process.

- **This plugin** ships TypeScript with no dependencies. It dials a `pc-agentd` daemon on a socket (`PC_AGENT_SOCKET`, default `/run/pc-agent/agent.sock`) and speaks `pc-agent/1` to it. Without that daemon nothing runs: the first turn is refused with a sentence that says so.
- **[`VanDalkvist/bb-plugin-provider-pi-durable`](https://github.com/VanDalkvist/bb-plugin-provider-pi-durable)** (marketplace `provider-pi-durable`) runs the pi-durable runtime *inside* the plugin and needs no daemon. If you want Pi Durable standalone, use that one.

No code is shared in either direction, and the icons differ.

### Why the plugin id stays `provider-pi-durable`

0.1.1 renamed the package to `bb-plugin-pc-agentd`, which moves the plugin id to `pc-agentd`. No slice ever ran that release, and the plugin id is a route/storage/CLI key that the slice's install, its staging path and the plugin's own RPC calls all name, so 0.2.0 puts the package name back where the id has always been. The **repository** keeps its name.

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
| `PC_SIGNINS_SOCKET` | unset: sign-ins are the model relay's, and without the relay the secret gate's at `/run/pc-egress-gate/signins.sock` |
| `PC_SECRETS_ADMIN_SOCKET` | `/run/pc-secrets/admin.sock` (used with the row above, and without the model relay) |
| `PC_MODEL_RELAY_OFF_FILE` | `/etc/pc/model-relay-off`: while it is there, nothing here calls the relay |
| `PC_MODELS_CATALOG_FILE` | `/etc/pc-agentd/models-catalog.json`: which providers keep a prompt cache |
| `PC_BB_SERVER_URL` | `http://127.0.0.1:38886` |

## Tests

Zero dependencies; node 22.18 or newer (the suite runs the TypeScript directly, through node's own type stripping) and nothing else:

```
node test/run.ts         # the suite: a fake pc-agentd, a fake relay admin socket
node test/mutants.ts     # every claim's test must be able to go red
node test/real-agentd.ts  # a SKIPPED stub until a daemon binary is available
```

`protocol/pc-agent-1.json` is the wire schema the suite validates every frame against; `PC_AGENT_SCHEMA` overrides its path.

## Testing the UI: a private bb sandbox, never Pier's slices

Do not drive a plugin test against `home.pier.piercloud.net` or `home.tutto.piercloud.net`. Those are Pier's real slices; test plugin UI on made-up data in a throwaway bb instead:

```bash
# from a pc-tenant dev checkout (tools/bb-sandbox)
tools/bb-sandbox start --name agentd-ui --plugin "$PWD"
eval "$(tools/bb-sandbox env agentd-ui)"    # BB_SERVER_URL, CDP_LANE, ...
# drive the tab it opened on the shared headless browser (:9333, its own CDP_LANE)
tools/bb-sandbox stop agentd-ui              # kills bb and removes its data
```

It starts the same pinned bb version the slices run on a private loopback port and data directory under `/data/tmp/bb-sandbox`, copies this worktree into the sandbox (never builds `dist/` in the worktree), installs it as a path plugin and opens its own tab. The provider loads in this bb, but **a real turn does not run**: there is no `pc-agentd` or model relay in the sandbox. Sign-in, the real turn and member sessions stay a last look on the TEST slice (`home.test.piercloud.net`). Full guide: pc-tenant `docs/bb-sandbox.md`.

## Licence

MIT (see `LICENSE`). Every source file carries an SPDX identifier.
