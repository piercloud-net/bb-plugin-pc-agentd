# Verification — bb-plugin-pc-agentd

This file carries this repository's verification checklist: the CI gate of record, what "green" means,
the independent-review protocol, and the live-proof rows per change type. It is the repo-specific file
the shared base expects (pc-host `docs/verification.md` at `main`); where this file and the base differ,
the base governs and this file is the bug.

## 1. The gate of record

`CI` (`.github/workflows/ci.yml`) on every pull request and on every push to `main`. Green means all
five jobs passed:

| job | what it proves |
| --- | --- |
| `suite` | `node test/run.ts` — the bridge cases against a fake pc-agentd and a fake relay admin socket, every wire frame validated against `protocol/pc-agent-1.json` |
| `mutants` | `node test/mutants.ts` — every claim's test can go red; a claim whose test survives its mutant is a hole, not a test |
| `real-agentd-stub` | `node test/real-agentd.ts` exits 0 unset and 2 when `PC_AGENTD_REAL` is set, so a job that believes it drives a real daemon cannot be silently green |
| `typecheck` | `npm install --no-save typescript @types/node` then `tsc --noEmit` — the source is TypeScript and bb's build erases types without reading them, so this is the only job that checks them |
| `key-material-grep` | no private-key block and no provider-key shape in a tracked file, except the five synthetic sentinels in `test/run.mjs` that prove the key never reaches a status, an error or a log (allowlisted by path, with the reason in `.gitleaks.toml`) |

There is no lockfile: the package has no dependencies, so the suite runs on a bare node 22.18 or newer
(the TypeScript runs through node's own type stripping); the typecheck job installs `tsc` on demand and
saves nothing. A job that needs an action pins it by 40-hex SHA with the version in a comment — never a tag.

Required checks on `main` are exactly these job names; a ruleset that names a check this workflow does
not produce is a phantom and must be removed, not tolerated.

## 2. The release contract (the live proof row)

A release is a tag `vX.Y.Z` produced by `.github/workflows/release.yml`, and its artifacts are the only
thing a consumer installs. Per release:

1. `bb-plugin-pc-agentd-X.Y.Z.tar.gz` — `git archive` of the tag with the prefix
   `bb-plugin-pc-agentd-X.Y.Z/`. `git archive` output is fixed for a commit, so the bytes are
   reproducible; a rebuild of the same tag must reproduce the published digest.
2. `.sha256` — the digest a consumer pins.
3. `.sig` — a detached Ed25519 signature over the tarball, made with the release key. The public half is
   the key the consumer already carries (`piercloud`'s release key, published in
   `piercloud-net/terraform-piercloud-anchor`'s trust material); a signature by any other key is refused.

Verify by hand:

```
curl -fsSLO https://github.com/piercloud-net/bb-plugin-pc-agentd/releases/download/vX.Y.Z/bb-plugin-pc-agentd-X.Y.Z.tar.gz
curl -fsSLO .../bb-plugin-pc-agentd-X.Y.Z.tar.gz.sha256
curl -fsSLO .../bb-plugin-pc-agentd-X.Y.Z.tar.gz.sig
sha256sum -c bb-plugin-pc-agentd-X.Y.Z.tar.gz.sha256
openssl pkeyutl -verify -pubin -inkey release.pub.pem -rawin -in bb-plugin-pc-agentd-X.Y.Z.tar.gz -sigfile bb-plugin-pc-agentd-X.Y.Z.tar.gz.sig
```

Live-proof row, owed once per release: the three files exist on the release, `sha256sum -c` passes, the
signature verifies against the tracked public key, and the tarball's `package.json` carries the tag's
version. A release missing any of the three is not a release.

**Assets are attached in the same workflow run that creates the release**, because immutable releases
refuse an asset added afterwards. Enabling immutable releases is a separate step, and only after a run
has shown the assets attached inside the same job that published.

## 3. Independent review

- A pull request is reviewed by someone other than its author, against this file, before merge.
- The reviewer re-runs the gate locally where the change touches behaviour: `node test/run.ts` and
  `node test/mutants.ts`.
- A comment or doc change that rewords a claim must update the mutant that pins the claim in the same
  commit; a mutant left behind is a claim with no test.
- `protocol/pc-agent-1.json` is a vendored copy. A change to it is a **contract change**: it names the
  upstream commit it was taken from in the pull request body, and it lands before the code that relies
  on the new shape, never after.

## 4. Offline gates

Everything above runs offline, with no credentials, no network and no daemon: `test/fakes.mjs` is the
scripted pc-agentd and the scripted relay admin socket. A change that needs a real daemon to be reviewed
is out of scope for this gate — it owes the live proof instead.
