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
3. `.sig` — a detached Ed25519 signature over the tarball, made with THIS repository's release key.
4. `release-key.pub.pem` — the **public half** of that key, byte for byte `docs/release-key.pub.pem` in
   this tree. Fingerprint (sha256 of its DER SubjectPublicKeyInfo, the form a consumer pins):
   `27f8dc3f1bcabb30f632af3ea2fa2c69c58c937878266f4cf2cf153026f04332`.

**The key is this repository's own, and nothing else's.** Until 2026-12-18 this section said the public
half was "the key the consumer already carries (`piercloud`'s release key, published in
`piercloud-net/terraform-piercloud-anchor`'s trust material)". That was wrong twice over: the signatures
on v0.2.10 and v0.2.11 do not verify against piercloud's `release.pub.pem`, and that repository carries
no such key. The public half was published nowhere at all — it existed only on an unmerged branch — so a
consumer had no artifact it could pin. It is published now, in the tree and on every release, and the
release workflow refuses a tag whose signature does not verify against the committed copy: a secret that
is not that key cannot ship a release.

Verify by hand:

```
curl -fsSLO https://github.com/piercloud-net/bb-plugin-pc-agentd/releases/download/vX.Y.Z/bb-plugin-pc-agentd-X.Y.Z.tar.gz
curl -fsSLO .../bb-plugin-pc-agentd-X.Y.Z.tar.gz.sha256
curl -fsSLO .../bb-plugin-pc-agentd-X.Y.Z.tar.gz.sig
curl -fsSLO .../release-key.pub.pem
sha256sum -c bb-plugin-pc-agentd-X.Y.Z.tar.gz.sha256
openssl pkey -pubin -in release-key.pub.pem -outform DER | sha256sum   # 27f8dc3f…f04332
openssl pkeyutl -verify -pubin -inkey release-key.pub.pem -rawin -in bb-plugin-pc-agentd-X.Y.Z.tar.gz -sigfile bb-plugin-pc-agentd-X.Y.Z.tar.gz.sig
```

Live-proof row, owed once per release: the four files exist on the release, `sha256sum -c` passes, the
signature verifies against `release-key.pub.pem`, the published key's fingerprint is the one above (the
same bytes as `docs/release-key.pub.pem` at the tag), and the tarball's `package.json` carries the tag's
version. A release missing any of the four is not a release.

The private half lives only in the `PLUGIN_RELEASE_KEY` secret (and in the owner's password manager); it
never enters the tree, an asset, a log or an argv. A consumer that refuses a signature by any other key —
piercloud's pc-tenant does exactly that, against this fingerprint — refuses a signature by a rotated key
until the new public half is published and its pin is bumped.

**Assets are attached in the same workflow run that creates the release**, because immutable releases
refuse an asset added afterwards. Enabling immutable releases is a separate step, and only after a run
has shown the assets attached inside the same job that published.

**One writer for the accumulation branch, and it is main (2026-12-21).** The release step maintains
`release/from-v<the base version in main's package.json>` — the draft branch a release PR accumulates on —
with a ref PATCH that carries `"force": true`, and it reads that branch's tip from ITS OWN checkout. A run
whose checkout has already been overtaken therefore builds its changelog commit on a tip that has moved:
that is a non-fast-forward, and this repository's ruleset (`gh-ruleset-all`, `non_fast_forward`) refuses it
— "Cannot force-push to this branch", HTTP 422 — which is how every release PR's `release` check failed
until this date (#254 was merged with `--admin`: its run 50695632427 built fc31f9eb on e8759320 while main's
run 50695588492 had already moved the branch). `.github/workflows/release.yml` now runs that step on a push
to `main` only — a `release/*` push still reports the `release` check and states that it accumulates
nothing — and serialises runs per ref (`concurrency`, never cancelled mid-release), so the tip a run reads is
the tip it writes on top of. The fix is the workflow's and not the ruleset's, and the branch is never
renamed: its name is the action's own, computed from `package.json`, so a fresh name per release is not
something this workflow can ask for. What it buys is the fast-forward.

### The start wait, proven on a slice (v0.2.118, 2026-12-25 03:15Z)

4043c01 gives a chat's first message a wait for the agent's start (`AGENT_START_PATIENCE_MS` = 100 s), and the live proof was taken on the tenant **test** slice before v0.2.118, with the plugin laid by hand over a piercloud whose agent was stopped:

- `pc-agentd` **stopped at 03:15:14Z**; a new chat was opened and its first message written **03:15:19Z**. The chat drew the warning "Your piercloud's agent is still starting. Your message goes out by itself when it's up." and nothing failed, nothing was resent, and no restart was named.
- `pc-agentd` **started at 03:15:32Z** (13 s later): that message **went out by itself** (the turn ran a tool and answered) and **one answer** came back, to **one** message, with **no press of Resend**.
- The thread is `/threads/thr_zwzatyr7n` on that slice and still carries the answer after a reload. **Pictures do not exist** (the tab was reaped before the shots); the evidence is the transcript text and that thread.
- The laid plugin was undone afterwards (`pc-bb-plugin lay provider-pi-durable --from .../provider-pi-durable.previous` → 0.2.115), so the slice was not left on a hand-laid build.

**The release row above, on v0.2.118** (verified by hand after the tag, 2026-12-25): the four assets exist, `sha256sum -c` passes, the signature verifies against the published `release-key.pub.pem`, that key's fingerprint is `27f8dc3f…f04332` and it is byte-identical to `docs/release-key.pub.pem` at the tag, and the tarball's `package.json` reads 0.2.118 (tarball sha256 `cb211dfd…fc19`, 1050975 bytes).

### The page a person opens asks its own question (v0.2.120, 2026-12-25)

The console's card read "Version 0.3.249 is ready for your approval" at 07:45:05; a fresh tab opened on the piercloud's own Settings > Updates at 07:45:30 drew the withdrawal of 0.3.248 from before it, and only a load at 07:46:57 drew the offer (user walk run 376, 376-A, tenant test, 2026-12-25).

The console's answer is held for a minute because two loads inside it are one read (`UPDATE_INTENT_TTL_MS`), and the load a person makes by opening a page is not one of those: it is the question. `updates.status` now takes `{open: true}`, and an open read is answered from memory only while that memory is five seconds old (`UPDATE_INTENT_OPEN_MS`, the floor this server already puts between two asks) and otherwise by the read itself — awaited, bounded by the same two-second ceiling, and resolved to "unknown" like every other read that does not answer, which draws the slice's own document as it always did. The two pages that open onto this question say so on their mount read: the plugin's own Updates page and the home card (`src/app.ts`), and the `/update-release` route, whose one caller is pc-tenant's Settings > Updates. Their ticks do not: an open costs the console one read, and no poll of a card that stays on screen asks it again.

The case is `updatesOpenAsksAgain` in `test/run.ts`, over the slice's own record as the walk read it and a console that answers the withdrawal and then the offer. Mutants, in `test/mutants.ts`: an open page answered from the minute's memory again; the page not waiting for the read its own open started.

**Owed live, on the release that carries this:** a page opened on a piercloud while the console offers a release it has not been told about yet draws that offer on the load of the open, and a card left on screen asks the console no more often than it did.

### The press beside a stopped update's own sentences (v0.2.120, 2026-12-25)

`GET /update-release` (this plugin's own answer for a page that cannot reach the door — pc-tenant's Settings > Updates) published the decider's sentences about an update that stopped and dropped the story's ONE action, so that page read "… Your piercloud will not try again by itself, because it would most likely stop at the same place. You can still try it yourself." and offered nothing to press, while the Updates card one URL away offered "Try again with your passkey" (user walk 374-C on pier, issue #711).

`updateReleaseFacts` now publishes `action: {kind: "approve", label, version}` beside those sentences: the decider's story action, the label word for word, and only where the piercloud's own update page is what takes it (`src/story-action.ts`'s "page" transport — `chain`, `install`, `approve`, the same split `storyCardAction` draws the card's link from). The restart an own machine owes is the card's own tap in bb ("tap"), so no action is published for it: a page of bb's never presses for the piercloud. The field is absent, never empty, wherever the story carries no action — a console's account (one composer, one press), an up-to-date slice, a reader from before this release — so the page grows no empty button.

The case is `updatesReleasePress` in `test/run.ts`. Mutants, in `test/mutants.ts`: the press published over a console's account; the card's own restart published as the page's press; the label rewritten on its way to the page.

**Owed live, on the release that carries this (v0.2.120):** one stopped update read at `/settings/updates` on a piercloud, with the press beside the decider's sentences carrying the card's own label, and the same page over an up-to-date piercloud with no press at all.

### The own providers the card leaves out (v0.2.119, 2026-12-25)

`ebc4d56` (the plugin's #704, its issue #703) ends bb's Accounts card with each provider the person added themselves that cannot be used: its name — or "Your own provider" where the broker cannot be read as far as a name — and the broker's own sentence why, and nothing to press. The broker sends them as `off` in its `model-accounts` answer (pc-tenant #7839); `accounts.list` passes them on as `own_off`; a broker from before that has none sends none, and on a piercloud where the model relay is there the card is as it was.

The case is `ownProvidersOff` in `test/run.ts`: the broker's list through `modelaccounts.accounts()` (a row the build may not read, one with no name and a non-object are each left out alone) and the card's own rows holding the name, the reason and the stand-in name. **This claim has no mutant in `test/mutants.ts`**, so §1's bar does not hold on it yet: the hole is the filter `off` applies to a row whose `why` is empty, dropped, so a row with no sentence reaches the card.

**The card was opened, and the gate's answer was made up.** On 2026-12-25, before v0.2.119 was cut, this card was drawn in `tools/bb-sandbox` with the pinned bb `0.51.1-nightly.48446888482.1` and this tree's plugin at `ebc4d56`. A bb sandbox on a laptop has **no secret gate** — no pc-secrets, no admin socket, no store — so the answer the card drew was a made-up broker of the lane's own, a unix socket answering the one op this plugin sends (`PC_SECRETS_ADMIN_SOCKET`), carrying two rows the person would have added: one whose name the broker cannot read and one whose name it can. The switch was a file of the lane's own (`PC_MODEL_RELAY_OFF_FILE`), and one account of each kind sat beside them, so the card was the whole card. The page, the card and this plugin were the real ones, built by that bb from this tree.

- At 1280x1000 and 390x900, light and dark, each of the two rows draws its name in the card's own weight and the reason in its muted grey, inside the Accounts card under the accounts; nothing inside either row is a control (0 buttons, links or inputs), and nothing overflows the card at 390.
- The four pictures are `/data/tmp/plugin-0219/shots/CARD-1280-light.png`, `CARD-1280-dark.png`, `CARD-390-light.png` and `CARD-390-dark.png`; the sandbox was stopped and its data removed afterwards, so the pictures are the record and a rerun needs the same two made-up inputs.

**Owed live, on the release that carries this (v0.2.119):** the same card on a piercloud whose own secret gate really holds a provider that does not count — its name and the gate's sentence on the card, with nothing to press — and, on a piercloud where the model relay is there, the card drawn as it was.

**The release row above, on v0.2.119** (verified by hand after the tag, 2026-12-25): the four assets exist on a release that is neither a draft nor a pre-release, `sha256sum -c` passes, the signature verifies against the published `release-key.pub.pem`, that key's fingerprint is `27f8dc3f…f04332` and the file is byte-identical to `docs/release-key.pub.pem` at the tag, and the tarball's own `package.json` reads 0.2.119 (tarball sha256 `6e70ec07…bf65`, 1054927 bytes).

### Rows added after the live run of 2026-12-18

`suite` and `mutants` hold two claims the owner's own run put on this plugin (the Sites page and the key form), each with a mutant of its own in `test/mutants.ts`:

- **U4, the Sites page names a missing model key.** After a reinstall took the model key with it, the agent told him so in a thread while the Sites page (the page whose only door is "ask your agent") said nothing. `SitesRow` now reads this plugin's own `model.status` and, only when it answers `key_set: false`, draws `PIERCLOUD_COPY.sitesNoKey` with a link to this plugin's own settings page; a status that cannot be read draws no notice rather than a guess. Mutant: the notice drawn with a key set too. Owed live: one Sites page on a piercloud with no key, and one with a key, which needs the release that carries it.
- **U6, the key form answers Save where the press was.** The confirmation existed as a muted `text-xs` line under the standing helper sentence, so a save and a failure read as the same grey paragraph. The answer now sits under the buttons as `role="status"` (a save) or `role="alert"` with the failure style (a refusal), and `setTone` keeps the two apart. Mutant: the confirmation drawn as a plain line, not a status. Owed live: one save and one refused save on the release that carries this.

### The no-key state on the Model key page (user-walk run 43, 20261220T1538Z)

- **The page the home banner's own button opens said nothing about the missing key.** On tutto (0.3.175) the home banner read "No model key is set on this piercloud yet, so your agent cannot answer. / Add one in Settings → Pi (durable) → Model key." with a **Open the model key settings** button. The button landed on the page this plugin registers, and that page said neither word and drew a **blank slot** where a piercloud with a key draws "Connected to Mistral with an API key. Your agent uses …": the section was titled "Model", the status paragraph came from `connectedLine`, which answers "" for a piercloud with no key, and a "" was drawn as nothing. The section is now titled **Model key** — the banner's own word, so the row the person is sent to is the row they find — and the slot is filled by `statusLines`, which prints the missing key in the banner's own words ("No model key is set yet, so your agent cannot answer. Pick a provider below and paste its key.") and the connected line when one is set. A read still in flight prints neither: nothing is claimed before the relay answers. The Sites page's missing-key notice, which sent the person to a page called "Providers" that no surface is called, now names the same section. Mutants: the no-key slot emptied again (the shipped state); the missing-key line drawn on a piercloud that has a key. Owed live: that page on a piercloud with no key, reached from the banner's own button, on the release that carries this.

### Rows added after the walk of 2026-12-20 (W2, W3, W4)

Three findings from the user walk of 2026-12-20 are claims of this plugin, and each has a mutant in `test/mutants.ts`. The two pages were read on all three slices; the same facts were terse on the hosted pair and full sentences on pier because the slices run different builds, so these rows describe what this tree says once it is the one running.

- **W2, the "Sites" tab promises a list it never draws.** The tab's description said "Your websites, and what the last check saw of each one" and the page drew that sentence and one button: no site, no state, no "Checked" time, while the tab beside it lists its own facts. The list is the sites app's read of the receiver's snapshot, and the one-reader rule keeps that snapshot in the plugin that owns it, so this page cannot draw the list without becoming a second reader. The tab now promises the way to the list ("…and where to see what the last check saw of each one") and `SitesRow` says where the list is, beside the button. Mutants: the old promise back; the row's sentence dropped. Owed live: the Sites tab on a slice with sites, where it must read as a handoff and not as an empty page.
- **W3, a node no read answered was dated with the nodes that were read.** "CAA at tutto.piercloud.site: not checked yet" was the last row of the list the check HAD read, under "Checked 12/20/2026, 7:51:21 AM", with no control and no time. The rows are now split by whether the check read the node (`caaGraded` / `caaUnread`, one rule: "drift" is a read), the nodes and certificate logs it could not read are one list under "What the last check could not read" with the reason each one gives, and the date line says what it is: "Checked <instant>" where everything printed was read, "The check ran at <instant>" where something was not, and "the time of that run is not known" where the document carries no instant (`certCheckedLine`). Mutants: drift counted as unread; the two date forms collapsed. Owed live: a check with one unread CAA node and one unread log, read on the release that carries this.
- **W4, the home's one line said "Everything is up to date" over 38 waiting packages.** The Updates card, thirty seconds later, named "38 other updates are waiting". The count's words were already the card's (`patchWaitingLines`), so the pill reads the same function: where anything waits, the headline is the RELEASE fact ("Your piercloud runs version X, the current release.", or "runs the current release" for a document that names no version) and the count is the card's own sentence. Mutants: the count dropped, so the pill says everything again; the pill inventing its own sentence for the count. Owed live: a piercloud with operating system packages waiting, its home pill and its Updates card read together.

### X1, the Updates card offered an approval no page drew (walk 20261220T0719Z)

One finding from the same walk, and it is this plugin's: on Pier's own laptop slice the home card read *"Update available: 0.3.170002 → 0.3.172003."* with a live **Approve the update** link to `id.pier.piercloud.net/pc-update/`, and that page — read twice, byte-identical — answered *"Your piercloud runs version 0.3.170002. There is nothing to update right now."* with no control anywhere. The release was a build of the owner's own, which the platform never offers: the piercloud's own page draws its approval from the console's offer, so for an own build it draws none, and the card's link pointed at a page that draws nothing.

The card learns the fact from the document it already reads. `ownMove` is one predicate: `staged.signer === "own"` when the document names a signer, `ownBuild` (a patch of 1000 or more) when it does not — the same two facts `tapHere` already decides by. The approval link is drawn only where that predicate is false, so a platform-signed chain keeps its link (the console offers it and the page draws the approval) and an own chain move draws no control at all: `tapHere` is false for every boot-image offer, so nothing on the card can install it, and a link to "there is nothing to update" is the one thing it must not be. The sentence says where a new boot chain is approved — the piercloud's own page, with the owner's own passkey — and does not claim that page draws a control today. It also reads on a document that never says `own_machine` (an updater older than pc-tenant #3418), where the hardware arm cannot answer.

Mutant: the answer's arm back to `view.own_machine === true` alone, so an own-signed chain move links away again — red on `app`. The panel's own use of the predicate rides the same claim: it is one function, and the case that proves it is the answer's. Owed live (on the release that carries this): pier's card, with 0.3.172003 staged and its medium attached, must draw no approval link and the new sentence; and a hosted slice's chain move must still draw the link, opened, showing the approval. The other half — a control for an own build's boot chain, on either surface — is the owner's design call and is not drawn here.

### S1, the card that draws an offer never read it again (walk run 18, 20261220T075837Z)

A finding of this plugin, and the one row where the walk's two reads were taken minutes apart: pier's home card drew *"Update available: 0.3.170002 → 0.3.172003."* at 07:58Z and the slice's own record (the same document, /var/lib/pc-update/update-status.json) read back at 08:02Z was `state=up_to_date` with no staged block — the medium had left and the updater's next run had withheld the stage. Read live at 08:07Z the card said "Everything is up to date.", so nothing is cached and the card does follow the record; what had no bound was the PAGE. `updateMoving` answered 0 for every settled view, so the card read the document once and never again, while the sidebar door that stands for the same fact has re-read at `UPDATE_DOOR_POLL_MS` (60 s) since it was drawn: a page left open kept offering a release nothing could install.

`updateMoving` now keeps a tick while `primaryOffer()` answers something, at that same `UPDATE_DOOR_POLL_MS` — one document, two surfaces, one pace — and every other settled state keeps its 0, because a new release, an owed restart or a failure is the piercloud's own to change and says so at load. Mutants: the offer's arm dropped, so a card that draws an offer never reads again; the offer paced like an install (`APPLY_POLL_MS`) instead of the door's minute. Owed live: a slice with a staged own build on screen whose medium is detached — within a minute the open card says "Everything is up to date." with no reload, and the door's icon goes with it. The slice's half of the same silence (the withdrawal left no trace in the record) is pc-tenant #3510: from the release that carries it, the document names the release it stopped offering with `{action: "stage", reason: "medium-gone", version}`.

### Rows added after the walk of 2026-12-20 (Y1, Y2)

Two findings from the same walk, one page each, each with its mutants in `test/mutants.ts`.

- **Y1, the "Certificates and names" page painted nothing for 7-10 s.** On tutto that page's first paint was 8.74 s of a 9.98 s load (6.99 s on the next, 1.34 s once the answer was warm) while the same page on test and pier painted in 0.82-0.89 s, and the page's own navigation timing cleared the network (ttfb 77 ms, DOMContentLoaded 176 ms): the whole view was one awaited `certificates.status` with no placeholder. The section now draws the answer it last drew before it reads again (`certRemember`/`certLast`, in memory only: this artifact keeps no storage of its own), says `CERT_COPY.checking` while a read is in flight instead of claiming "the check has not run yet" about a piercloud it has not asked, and bounds that read with `readWithin` (`READ_DEADLINE_MS`, #171) whose refusal now names the read; a read that never answers leaves `CERT_COPY.readStalled` and the last answer above it. The earned claim moved into `certProven(status, drawn)`, and only a document read in this mount can carry it: a remembered one was judged fresh at the instant of the read it came from. Mutants: a remembered document earning the claim; what was drawn not drawn again; a remembered link drawn without the server's https rule; a remembered status that is not the server's document drawn in part; the bounded read's refusal not naming itself. Owed live: the page on a slice whose read is slow, where it must draw its last answer (or its checking line) within a second of the shell.
- **Y2, "Security records" dated its freshness in raw UTC.** "Updated every few minutes; as of 2026-12-20T07:36:53Z" was the one line in the card that did not speak the owner's clock, beside siblings saying "Checked 12/20/2026, 8:38:57 AM" and "Last run 12/20/2026, 7:40:51 AM" for the same kind of fact. The freshness line and each expanded request row now go through `when()` (`seenRowLine`), and an instant no clock can read prints no line rather than the string it arrived as. Mutants: the freshness line drawing the raw stamp; a request row drawing its raw instant. Owed live: the Security records page on the release that carries this.

### C5, the Updates card dated "a run" nobody could name (walk run 23, 20261220T093830Z)

One finding from the same walk, and it is this plugin's. tutto's Updates card read *"Security updates install by themselves. Last run 12/20/2026, 7:40:51 AM."* and *"The last automatic update run finished 12/20/2026, 7:40:51 AM."* — unchanged from 07:40Z to 09:40Z — while test's read *"9:51:48 AM"*: two pierclouds, two numbers 2 h 11 m apart, and one number with no subject. Read on the two slices (read-only, the agent's own Teleport identity), the numbers are apt's and the check is another unit entirely:

| read | tutto | test |
| --- | --- | --- |
| `apt-daily-upgrade.timer` last / next | 2026-12-20 06:40:50Z / 2026-12-21 06:52:39Z | 06:41:15Z / 06:21:58Z (Mon) |
| `apt-daily.timer` last / next | 2026-12-19 19:58:02Z / 14:25:37Z | 08:51:40Z / 18:28:34Z |
| the stamp the card dates | `/var/lib/apt/periodic/unattended-upgrades-stamp` 06:40:51Z | `update-success-stamp` 08:51:48Z |
| `pc-release-update.timer` last / next | 09:00:00Z / 10:00:00Z | 09:00:00Z / 10:00:00Z |

Both apt timers are Ubuntu's DAILY pair (`OnCalendar=*-*-* 6:00`, `RandomizedDelaySec=60m`, `Persistent=true`), so the two offsets are exactly the day's random delay and a gap of hours is by design; the piercloud's own check is `pc-release-update.timer` (`OnCalendar=hourly`, `RandomizedDelaySec=0`, `OnActiveSec=3min`), which ran on the hour, every hour, on both slices (each run finishing in 1-4 s). The card was giving two surfaces' worth of meaning to one number.

`patchSecondary` is now the fact alone ("System patches install by themselves."), the run is dated once and named (`patchLastRun`: "The last system patch run finished <instant>"), and the piercloud's own check is dated from the document's `generated_at` (`releaseCheckLine` / `releaseCheck`), so a reader has two sentences with two subjects instead of one ambiguous number. The check line goes through `updateWhen`, so a stamp no clock can vouch for draws no check at all (the wrapped-clock rule above), and a document with no stamp invents none. Mutants: the dated run back to "an update run" (so two apt stamps read as one stuck check); the security line back to "security updates" with no mention of the system patches; the check never dated; a document with no stamp inventing a check. Owed live, on the release that carries this: a hosted slice's Updates card reads "System patches install by themselves.", "The last system patch run finished <an instant up to a day old>", and "Checked for a new piercloud version <an instant within the hour>", and the two are visibly about different things.

### V1, the card said the piercloud was current while the platform offered a release (walk run 29, 20261220T1145Z)

One finding from that walk, and it is this plugin's. On both hosted slices, in the same minute, the tenant's own update page on the identity name read *"Your piercloud runs version 0.3.170. **Version 0.3.175 is available.**"* with a live "Approve with your passkey", the console read *"Version 0.3.175 is ready for your approval."*, and the two surfaces this plugin draws read *"Updated to 0.3.170."* (home card) and *"Your piercloud runs version 0.3.170. It is up to date."* (Updates panel) with no approve control anywhere. The page a person opens to decide about an update told him there was nothing to do.

The cause is the reader, not the copy: `updatesView` is built from ONE document, the slice's own `/var/lib/pc-update/update-status.json`, and a release the platform offers BEFORE the tenant approves it is staged nowhere on the slice, so that document cannot carry it. The offer lives in pc-control's public `GET /pc-update/intent?alias=<alias>` — the answer the piercloud's own approval page already reads in the person's browser (`agent/cmd/pc-install/update_page.html`, `intentURL()`). A page on the home name cannot read it: the console sets CORS for exactly one origin, `https://id.<alias>.<zone>` (pc-control `internal/web/pc_update.go`). The plugin's server half has no such rule and the endpoint is public by design, so the read is there.

`updates.status` now reads the console BESIDE the document (`Promise.all`, never after it), bounded at 2 s and cached for 30 s (`updateIntentRead`/`updateIntentFetch`), and answers `platform: {state, from, to, offer}` where `offer` is the release the console offers that this view's `running` does not already name (`updatePlatformOnScreen`, on the server, because `compareVersions` is there). An answer that is not one of the console's four states, an `available` with no readable release, a body that is not JSON, an alias this build may not put in a URL and a console that does not answer are all one state, `unknown`, and `unknown` makes no claim: the card keeps the slice's own record, exactly as it did before this change. The read's own probe is the environment: `PC_UPDATE_INTENT_URL` (default `https://console.piercloud.net/pc-update/intent`) and `PC_TENANT_USER` (the enrolled alias, the console's own key).

The card then draws it as ONE fact with ONE action, in `updateAnswer`: the headline is `Update available: 0.3.170 → 0.3.175.`, the detail says where the approval happens, and the action is the piercloud's own approval page — the same shape a staged offer has, and no link at all on a machine of the person's own (#160/#3418). `updateVersionLines` refuses the "the current release" sentence and `updateNews` refuses the "Updated to" news while that offer stands, the Updates panel draws the offer where a staged one's block sits, `updateDoorOffered` lights the sidebar's mark, and `updateMoving` keeps the card reading at the door's own minute (the console can withdraw an offer exactly as a medium can).

Cases: `updatesPlatform` (a fixture console on loopback: the offer, the alias it asked for, an offer at or below the running release, the other three states, four shapes this build must refuse, no alias, a console that never answers bounded under 4 s, a console that is not listening, and the offer back when it answers) and `platformCard` (the headline, the action's address and the release it names, the version line, no "Updated to" news, the door's mark, the next step, a console with nothing to offer and one that did not answer leaving the card's own line, an own machine drawing no link, and shapes the bundle must refuse). Eight mutants, one claim: the card drops the offer; the page claims the current release over it; the news is drawn over it; the door stays dark; an offer at the running release invites a press; a state the console never writes is read as an answer; the read is made for a name this build may not use; and a console that does not answer is waited on.

Owed live, on the release that carries this: on a hosted slice with an offer standing, `home.<alias>`'s card reads "Update available: <running> → <offered>." with one link to `id.<alias>…/pc-update/`, the Updates panel draws the same block, and no surface on that origin says "up to date".

### t875, the pi install approval card (the ask's answer: piece 2 of the plan)

The agent asks for ONE pi package by exact version (`pi_package` in pc-agentd, `protocol/pc-agent-1.json` vendored here at pc-tenant `2b55ca929`).

**THE BYTES ARE pc-acts' (2026-12-24).** Until this release the host artifact fetched the registry's document, fetched the tarball, hashed it, staged a copy under the plugin's data dir and ran a root helper through `sudo -n` — its own opinion of what a yes would install, behind a grant `pc-bb`'s own unit refused (pc-tenant #6719). pc-acts is one root service of the slice (`pc-tenant ansible/roles/slice_piroam/files/pc-acts`) that Pi Roam's package card already asks: it resolves the package, hashes the bytes it read, installs exactly those and writes the receipt the converge's gate re-verifies. This plugin is its second caller, not a second door (`src/acts.ts`: `package-check` before the card, `package-install` for the answered record, `PC_ACTS_SOCKET` or `/run/pc-acts/sock`). Two cards, one resolver, one hasher, one installer.

Two cases, every claim with at least one mutant in `test/mutants.ts`:

- **`piPackage` (the host artifact).** Ask the door what a yes would install, raise the card with its answer, press the door for the answered record, answer with `pi-package-result`. Claims: the facts a card shows are pc-acts' (and a door that cannot answer asks nobody — a piercloud with no `pc-acts` gets one sentence and no card); the install names the answered record and nothing else, so this side cannot say what to install; what came of the press is said as the door said it (installed, refused, or pi ran and did not finish), and a decline asks the door to install nothing; the card is raised and returned, then polled in short calls.
- **`piPackageCard` (the server artifact).** The card's own surface: `pi.package.approval` raises and returns, `pi.package.approvalState` reads, one request is one card, a card that cannot be raised answers `refused` (the only answer that may be reported as "nothing was shown"), a card from a server generation that is gone is `interrupted` and never re-asked, and bb's `timeout` is normalized to `expired`. Its words and facts come from `src/package-card.ts`, the same file the app draws and the host composes, and a card without the door's facts is not drawn at all.

**AND THE CARD'S OWN PLACE IN THE APP.** bb's `pendingInteraction` replaces the composer only WHILE an interaction is pending, so the card is gone the instant the person presses while an install takes as long as npm takes. What came of it is a line above the composer (`PackageLineBanner`, thread state under `provider-pi-durable/pi-package`): "Installing …", then the sentence the agent is given. Pictures of all five states, light and dark at 390 and 1280, are in the release PR.

**A PIERCLOUD WITH NO DOOR.** pc-acts is laid by the slice's Pi Roam role, and that role no-ops unless the enrolled alias is in `slice_piroam_aliases` (`pc-tenant ansible/group_vars/all.yml:438`, `["tutto", "test", "pier"]`): a caution about Pi Roam the prototype, not about the door. On every other slice bb's card therefore cannot install anything, so it is not raised at all and the agent is told, in one sentence, that this piercloud cannot install packages yet. Moving pc-acts out of `slice_piroam` into `slice_pi` is the fix, and it is pc-tenant's.

The wait is the reason for that shape: bb's CLI transport is undici with a 300 s default headers timeout while a card lives ten minutes, so a handler that awaited its card could only answer into a request that had already died (#54, the plugin card's own failure, measured on tutto 2026-12-18). No HTTP request may last as long as a card.

**Owed live, on the release that carries it:** one card raised by a real `pi_package` call on a slice with the door (pc-bb a peer for `package-check,package-install`), tapped a minute after it appears; one card tapped five to ten minutes late answering the same answer as a fresh tap, not a transport error; one approved card whose receipt names the person; one card on a slice with no `pc-acts`, which shows no card and one sentence; and one declined card, which presses the door for nothing.

### The pane a route names (user-walk run 53, 20261220T1959Z)

<!-- pc-prefix-ok: the routes below are the product's own; they live under the plugin's /piercloud/ panel path. -->
- **An address the card has no page for answered 200 with the Updates pane.** The nav row labelled "Security records" points at the section's "records" row; "security-records" — the walker's own plausible mistype — answered with the Updates pane, heading and all, on test, tutto and pier. The section's page body and its sidebar both fell back to the first row (`panels.find(...) || panels[0]`), so a stale or mistyped deep link landed a person on a different page and nothing said the address was wrong: no 404, no heading that disagreed, and the sidebar marked the row the person was not on. `panelForSubPath` is now the one answer to "which row does this sub path name" (an empty or absent sub path is the section's landing; a row's id is that row; anything else is none), `NoSuchPagePane` draws "No such page" with the address named back and every row as a link, and the sidebar marks no row where no row is the page. `quotedSubPath` quotes the router's text back only where it is one plain segment (letters, digits, dot, dash, underscore, up to 40 characters), so no stranger's path or query is printed as the page's own sentence. Mutants: the fallback restored; the sidebar marking the first row again; the address quoted back whole. Owed live: on the release that carries this, the section's "security-records" address on a slice must read "No such page" with the five rows as links and no current row in the sidebar, while the "records" address still draws "Security records" and the section's own address still draws "Updates".

### NEW-67-A and NEW-67-B, the offer the card made while the platform offered another release (user-walk run 67, 20261220T2338Z)

Two findings from that walk, both this plugin's, both measured during test's 0.3.175 → 0.3.184 install.

**NEW-67-A (tutto, 23:39-23:53Z, five identical loads).** The card read *"Your piercloud runs version 0.3.175." / "Checked for a new piercloud version 12/21/2026, 12:00:01 AM." / "Update available: 0.3.175 → 0.3.183." / [Approve the update]* while the console's own answer on `/pc-update/intent?alias=tutto` said `{"state":"available","from":"0.3.175","to":"0.3.184"}` — 0.3.183 being the release whose own attempt had failed at 22:26:22Z and which the platform had already replaced. The staged-offer arm (`primaryOffer`, the slice's `/var/lib/pc-update/update-status.json`) ran BEFORE the platform's, so the slice's leftovers beat the host's answer and the one control a person had approved a release their piercloud no longer offered. Its stamp was also 53 minutes old and said so nowhere.

**NEW-67-B (test, 23:39 and 23:53Z).** The console held `{"state":"updating",…,"since":"2026-12-20T23:32:38Z"}` for the whole walk and the card still read *"Your piercloud runs version 0.3.175." / "Update available: 0.3.175 → 0.3.184." / [Approve the update]* — a press that starts an approval for the version already installing, over a slice that said nothing about the install it was running. This half is **already fixed** by v0.2.46 (the `updateAnswer` moving arm and `sliceInstallRunning`): on that release the card reads *"Installing 0.3.184, started 13 min ago. Your piercloud keeps working while it runs."* when the slice's own converge record is there, and *"Your piercloud is updating to 0.3.184 from 0.3.175."* with a link to the update page and no press when only the platform's answer is. What was missing was a test that says so, and the case below is it.

**The rule (`platformReplacesStaged`, one predicate).** On a hosted piercloud whose console ANSWERED, a release the slice staged that the platform no longer offers is not the card's offer: the platform's is, on every surface (`updateAnswer` and the Updates page's two offer blocks). What it does not do is overrule the slice where the platform said nothing — `unknown` (a read that did not happen) and `unavailable` (the executor could not be asked) are not answers, and there the staged release stands with its own press, which is NEW-58-B's rule read from the other direction. The platform offering the VERY release the slice staged replaces nothing: that block is the richer one (it names the signer and the press the attempt makes a retry), and two blocks about one release read as two offers. A machine of the person's own keeps its own card throughout (the console never offers it a release).

**The age (`updateAge`, `releaseCheckLine`).** The check line now carries how long ago the check ran — *"Checked for a new piercloud version 12/21/2026, 12:00:01 AM (48 minutes ago)."* — from the same stamp it already dates, in the words a person uses, and nothing at all where the instant cannot be read or is under a minute old. Any offer or move keeps `updateMoving`'s minute open, so the age moves with the page while it matters.

Cases: `updatesWithheldPress` (the platform's release drawn and the replaced one absent, one press, the silent platform leaving the staged release and its press, the same-release case replaced by nothing, an own machine keeping its card, and the running move drawing a link and no press) and `app` (the age in minutes, in hours, in days, under a minute, and an instant no clock can read). Eight mutants over two claims: the staged arm before the platform's; the page's staged block over the platform's answer; the page's platform block hidden behind a staged release; a platform that did not answer replacing one anyway; a same-release offer replacing it (two offers); an own machine handed the platform's offer; the check line without an age; and an age invented for an instant no clock can read.

Owed live, on the release that carries this: tutto's card, with the console offering a release the slice's staged tree does not carry, reads that release with one press and no block for the stale one; and an idle card's check line says its age.

### NEW-72-B, the Model key page's first paint claimed a state it had not read (user-walk run 72, 20261221T0118Z)

One finding of that walk, and it is this plugin's. `/settings/agent` (which redirects to `/settings/plugins/provider-pi-durable`) painted, for **0.05-0.33 s on every cold load** — reproduced 11 times out of 11, test 8/8 and tutto 3/3, CacheDisabled with a fresh tab — Claude, ChatGPT and GitHub Copilot each reading **"Needs a piercloud update"**, with no connected line and no confidential block: 1218 characters on test against 1482 settled (shots `test-14-agent.png` and `repro-test-agent-needs-update-0.png`). One load kept that frame for 0.4 s and the walk's own settle detector accepted it as the page (text stable, `aria-busy` 0), so it is not a sub-perceptual flash: a person landing on it read that his subscriptions need a newer piercloud while his slice ran the newest release and his key was connected and in use.

The cause is one default. The page reads `model.status` and `provider.list` in one `Promise.all`, and until it answered `logins` was `[]` — indistinguishable from "the relay names no sign-in" — so `cardAvailable` said no, the card's line was the release sentence, and the connected line and the featured block were read off an answer that had not arrived. Every one of those is a claim about THIS piercloud.

The page now holds **one answer or none**: `read` is the `{status, rows, logins}` the one read returned, or `null`, and `readAnswered` is the whole state in one predicate (the three facts arrive in one batch of `setState`, so they cannot be half-known). While it has none:

- `connectLines` draws **one `role="status"` line**, `CONNECT_COPY.checking` — "Checking which AI this piercloud offers…" — in the slot the connected line takes, and the section carries `aria-busy="true"`, which is the vocabulary the sister fix on bb's own `/settings` document uses (pc-tenant #3859) and the one the walk's settle detector reads;
- `cardLine` draws **the plan the card requires** ("Pro or Max", "Plus or Pro", "Any Copilot plan") — a fact about the card, true before any read — and the release sentence is drawn only where an ANSWER left that card's provider out. No sign-in is pressable before the relay names it, because a press over an unread relay is a guess;
- neither the connected line nor the confidential block is drawn, and their absence claims nothing: the line above says why the page is thin.

A read that FAILED speaks alone (the section's `role="alert"`), never as a check under way — `connectLines(read, failure)` returns nothing once a failure is named.

Case `settingsFirstPaint`: the same component rendered twice, with `null` (each `useState`'s initial value, which is exactly what a browser paints first) and with the answer the walk found settled — the connected line naming DeepSeek V4.1 Flash 1017, the Maple block, Claude offered and ChatGPT "Needs a piercloud update". Four mutants over one claim: the release sentence drawn over an unread page (the shipped state); the slot blank again until an answer arrives; a failed read drawn as a check under way; and the paint reporting itself settled while it is still reading.

Owed live, on the release that carries this: a cold load of `/settings/agent` on a hosted slice, sampled repeatedly with CacheDisabled, must never show "Needs a piercloud update" before the connected line, and the settled page must be the one this case holds.

### NEW-75-A, one failed update told two stories on two pages (user-walk run 75, tenant test, 2026-12-21 02:38Z)

One failed 0.3.185 install, read on the piercloud's own page and on this card in the same minute, and the two pages contradicted each other: the page said *"The update did not apply"* and *"Part of version 0.3.185 may already be in place"*, the card said *"stopped partway ... what it had already set up may be left switched off"* and then, under it, *"The new version could not be set up on your piercloud, so it was not switched to it."* — "not applied" and "partly there", as if one excluded the other, and the card saying its own fact twice in a row.

They do not exclude each other, and the guest's own `PCREL-UPDATE-FAILED` line says why: the pass ran, the piercloud was **not switched** to the new release, part of its files may be on the disk, and the next approval **retries** that pass. Three facts, so **one sentence**, in the piercloud's own page's bytes:

```
The update to version X did not finish: your piercloud was not switched to it, part of it may already be in place, and approving it again retries it.
The update to version X did not finish: your piercloud was not switched to it, and approving it again retries it.      <- no partial recorded
```

`UPDATE_COPY.failStory` is those bytes, composed once. `updateFailure` draws it for a failed attempt in place of the `failed` pledge and the `partway` sentence — which said a third thing about the same state — and the partial clause turns on this slice's own records (`failStoryPartial`: the ring's `partial=yes` for **this** release, or a pass the slice's record has moved past). `updateFailureDetail` stops appending `last_result.detail` under it: that field is the root tool's tenant-facing sentence for exactly this state, and it was the second telling the walk read. The sentence's last clause is a conditional promise, so it is not drawn over a platform answer that says a press cannot retry the release (`nextNoRetry`, `nextNothing`) or that a different one is ready (`nextOffer`); the platform's own sentence stands there instead. The `interrupted` arm is a different ending and keeps its words and its detail.

WHICH RELEASE THE CLAUSE IS ABOUT (pc-tenant #3953, 2026-12-21). The clause says part of **the release the sentence names** is on the disk, and both surfaces used to turn it on the slice's partial record EXISTING. One state in which the sentence is then false: the document's last attempt is for 0.3.184, a later converge for 0.3.185 ran and stopped, so the ring says `partial=yes` for 0.3.185 — and the card claimed part of 0.3.184 was in place on a disk holding part of 0.3.185. The ring's word therefore earns the clause only where it names that release (`failStoryPartial` compares it against `attempted`), and it compares with the page's own `releaseKey`/`sameRelease`, fold for fold (a patch at or above 1000 is a self-built X.Y.(base*1000+local)), so the two surfaces read one name one way. The pass this document does not account for (`convergeRecordedLater`) still needs no comparison — a record newer than the attempt on screen is that attempt's pass by construction — and the two records are an **OR**, not an if/else: a ring record about another release may not suppress the pass arm, or the card is the stricter side of one sentence.

Case `updatesFailStory` pins the bytes verbatim, the one-clause difference between the arms, the absence of every resumption word, the clause's own decisions (the ring's partial naming this release, one naming another, the pass this document recorded beside a mismatched ring record, and the self-built numbering folded to its base), the detail under it, the interrupted arm and the no-retry answer. Eight mutants over one claim: the failed arm given a sentence of its own again; the ring's partial record dropped, so only a stopped pass can earn the clause; any partial record earning the clause whatever release it names; a ring record about another release suppressing the pass the card recorded; the self-built numbering compared as a text triple; the updater's sentence back under the headline; the sentence's last clause overruling a platform that says a press cannot change the outcome; and the resumption promise ("picks it up where it stopped") pc-control cut on 2026-12-20 (c8dc49d7) after proving the guest's play re-runs from its first task.

Illusions of parity, named: the bytes are pinned in BOTH repositories — pc-tenant's `agent/cmd/pc-install/update_fail_story_test.go` holds the same two strings for its own `failStory`, which is the page this card must agree with. Neither suite can read the other, so a change on one side reds that side only; that is the drift alarm this copy has, and it is stated rather than implied.

Owed live, on the release that carries this: a slice with a failed update whose ring recorded `partial=yes` reads the first sentence, byte for byte, on its home card, on its Updates card and on the piercloud's own `/pc-update/` page in the same minute; a slice whose records carry no partial reads the second; and no card draws the root tool's sentence under either.

### NEW-81-B, a run that ended without applying the update was still offered (user-walk run 81, tenant tutto, 2026-12-21 04:32Z)

tutto's 0.3.186 update was launched by the **staged 0.3.183's** own updater: that release's tools staged and verified 0.3.186, were never asked again, and the run ended

```
PCREL-NOT-APPLIED 0.3.186 launched reason=no-intent; ...
PCREL-UPDATE-END rc=3
```

— applying nothing, and writing nothing into the document this card reads. The document therefore still read 0.3.183 staged above 0.3.175 running, the console's own answer still offered 0.3.186 with `last_attempt.retry` **true**, and thirty-six minutes after the process exited this card and its home line still drew *"Update available: 0.3.175 → 0.3.186 / Approve the update"*, with yesterday's failed 0.3.183 as the only failure line. A press would have recorded the same approval for the same release, and the next run would have refused the same way.

pc-tenant #4003 (`963ab0242`) made the door name that ending and draw no press that would replay it; this card reads the same record. The writer now keeps `run_end` in the same document (lane staged-intent owns it; shape agreed with the door: `{result, reason, rc, ended_at, launched, candidate}`) and `src/server.ts`'s `updateRunEnd` reads it the way `agent/cmd/pc-install/update_run.go`'s `updateRunEndRecord` does: the result word (`applied`/`unapplied`/`failed`, `faulted` folded; a writer that named none still leaves `rc`, where `3` is `scripts/pc-release-update`'s `UNAPPLIED_EXIT`, `0` is no ending and any other integer a fault — the door's own fold, negative values included, so two readers of one record cannot read one value two ways), the reason kept only as one lower-case word of at most 32 (otherwise empty, so no press is ever withheld on a word this build cannot read), the instant by this card's own stamp rule, and `candidate` only as a release this build would print. Four of those six fields reach the view, because four are what the card draws: `rc` decides a record with no word and is then not served, and `launched` is the door's "the version whose updater ran" disclosure row, machinery this card has nowhere to put (the rule NEW-61 applied to the converge's step).

`updateRunEnded` is the door's `runEnded()` fold for fold, and `retryReplaysARefusal` is its function of the same name: the record answers only for the release this card is showing (`pressTarget`: the platform's offer, else the staged release), never for another release's ending, never over a pass this document recorded on that release (`last_result` with its own instant), never over a running converge, and never over a release that has since come up (`releaseNotBelow`, the page's `atLeast` over `releaseKey`'s four numbers). What it draws is the door's own two sentences, byte for byte — lead and pledge — then the ending's own instant and who tries again:

```
The update to version X did not start: the run that installs updates ended without applying it.
Your piercloud still runs version Y. Nothing changed on your piercloud.
The run ended <t>.
Your piercloud's own next run tries it, and this page follows it. There is nothing here to press.
```

The approval is withheld where the run's own reason is `no-intent` — the one reason a press cannot change, as on the door — and stays for `staged-not-applied` (a run with no approval at all: a press is the thing that supplies one) and `attempt-failed` (a press that did matter).

**THE NARROWNESS IS THE RULE, AND IT IS TWO PREDICATES, NOT ONE.** `updateRunEnded` says a run ended without applying the release; `retryReplaysARefusal` says a press cannot change what happens next; `runEndedNoPress` is both, and it is the only thing that stands a surface down. A maintainer review of the first cut found the version that used the ending alone: the offer blocks, home, the next step and the sidebar icon were all suppressed for every unapplied reason, so on a document whose run ended for want of an approval — the one ending whose missing act is exactly the passkey — the card withdrew the tap and printed "there is nothing here to press", while its own comment and these docs said the tap stayed. The door's own panel does suppress everything over any ending, and its "what happens next is the next run" is false for that reason; this card does not copy that half. Over `no-intent`: the offer blocks stand aside exactly as they do for a withdrawn release, the release line stands aside so the card names one version once, `updateAnswer` says the lead and the pledge on home with no control, `updateNextStep` asks for nothing, and the sidebar icon goes dark over it (it stood lit while the mark's own sentence, which reads the same answer, was empty). Over every other ending all four surfaces stay exactly as they are on main.

The one fold this card cannot make, stated rather than implied: the door also drops an ending older than the approval it follows, out of `/var/lib/pc-update/approvals` — a directory this artifact does not read — and it falls back to `systemctl show` for a run that died before it could write, which is a systemd read this artifact does not make. With no record in the document this card therefore draws no arm and claims nothing; the door, which can ask the unit, names that ending.

Case `updatesRunEnded` pins the record read off a real document through `updates.status` (what the view carries is what the card draws: the word, the reason, the instant and the release — `rc` decides a record with no word and is then not served, and `launched` is the door's disclosure row this card has nowhere to put), the door's bytes, the pledge, the ending's instant, the answer on home with no action, the withheld press and what it says instead, the next step, the release line standing aside, and the controls: a run that ended for want of an approval and one that ended on a failed attempt each keep the press on EVERY surface (home's action, the next step, the sidebar icon, the release line, and the rendered offer block), a reason in words withdraws nothing, another release's ending earns nothing, a release that has since come up, a run that applied its release, an attempt this document recorded and a running converge are no ending, an instant no reader can vouch for draws no date, and the reader's own folds (`rc` 3, `rc` 1, `rc` 0, and a reason and a release written as words). The pane's arm is asserted on the RENDER (the section's own tree, through the same capture the withheld-press case uses): the lead, the pledge, the instant and the next sentence are on it, no offer line and no link to the door are, and the two endings a press can answer render the offer and one approve link with none of the no-press sentences.

Nineteen mutants over one claim: another release's ending drawn over this one; a record that names a release thrown away; a run that applied drawn as one that did not; a pass this document recorded called a run that never started; a release that has since come up drawn as ended; the approval drawn again over `no-intent`; every unapplied reason withdrawing the press; the lead going back to "did not finish"; the withheld block going back to the console's silence; the ending with no date; the release line drawn beside the pledge; home offering the update again; the card still counting it as its next step; the pane's offer block drawn over it; the ending alone standing the offer and home down (the first cut's defect, red on the four surfaces); the pane's own block gated off; the sidebar icon lit over it; and the reader reading `rc` and the reason word as text. The first cut's two anchors in `updatesWithheldPress` moved with the JSX gate they pin.

Illusions of parity, named: these bytes are pinned in BOTH repositories — pc-tenant's `agent/cmd/pc-install/update_door_run_ended_test.go` holds the same two sentences for its own panel. Neither suite can read the other, so a change on one side reds that side only.

Owed live, on the release that carries this and on a slice whose document carries `run_end` with `reason=no-intent`: the card and home read the lead sentence and offer no approval, in the same minute the piercloud's own page says the update did not start; on a slice whose run ended for want of an approval or on a failed attempt, the approval is still there.

### The console's withdrawn answer is an answer (NEW-75-C, 2026-12-21)

user walk run 75 read tutto's card and home drawing "Update available: 0.3.175 → 0.3.183" with a live "Approve the update" over a release the platform had taken back, while tutto's own console said "Version 0.3.183 was withdrawn … The update waiting for you is version 0.3.185". Run 79 read it still there, on a card whose own check had run at 04:00:03 local.

The console answers a withdrawal in two shapes, and this reader knew one. Since NEW-59-A it reads a 404 carrying "There is no update to offer this piercloud right now." as `state=none` — an ANSWER, not a read that did not happen — and that is what withholds the staged offer and the press. Since NEW-69-C (`pcUpdateIntentWithdrawn`, 200 since #2833) the console also answers `{"state":"withdrawn","to":"<release>","detail":"Version <release> was withdrawn, so there is nothing to approve."}` about a release it had offered and the host took back. That word was outside `UPDATE_INTENT_STATES`, so `updateIntentView` answered `unknown`, an unknown makes no claim, and the card went on drawing what its own staged tree held — the same defect NEW-59-A closed, through the other door.

The change is the closed set's sixth word, one guard and one predicate:

```
UPDATE_INTENT_STATES  += "withdrawn"                      the reader's vocabulary
updateIntentView        a withdrawal that names no release the card can read is unknown,
                        never a claim about the wrong one
platformAnswered      += "withdrawn"                       it IS an answer about an offer
platformSaysNoOffer   == "none" || == "withdrawn"          nothing to approve, said either way
```

`platformSaysNoOffer` is the predicate three arms already read — `updateAnswer`'s no-offer arm, `pressWithheldSays` and the review pane's offer line — so the two answers take one path there and neither can be news while the other is silence. Two other readers ask a DIFFERENT question and are unchanged on purpose: `retryOfOffered` reads `platformAnswered` and `platformOffer` (a press may be drawn where the platform vouches for a retry), and `updateNextStep` reads the platform's own words. The card's press is withheld on this arm because it is drawn off the offer, not because `retryOfOffered` knows the word.

**The sentence is the console's, drawn verbatim** (`noOfferSays`): the withdrawn answer carries `detail` — "Version 0.3.183 was withdrawn, so there is nothing to approve." — and this card prints those bytes rather than composing a second account, the rule `withdrawalOverFailure` and `pressWithheldSays` already follow for the slice's own record. It is also the only field that names the release as taken back: a card that wrote the sentence itself would have had to take the name from the slice's own staged tree, and **the staged release is not always the one taken back** — a withdrawal of 0.3.183 over a slice whose record holds 0.3.184 must never say 0.3.184 was withdrawn. Where the answer carries no sentence (`detail` absent, over the length cap, or carrying a control character or bidi override — `said` is bounded like a label because it is drawn as one, a card headline), the card falls back to its own `offerWithdrawn` words naming **the release the console named**, which is still the only subject the answer vouched for; only an answer that names no release at all falls back to the `none` arm's wording about the staged release.

Case `updatesPlatform` (the fixture console answers JSON: `status` and `answer` are its own) pins: the state and an empty offer; `checked_at` carrying the answer's instant (a state the check line does not know dates the document's last write as "the check", which is NEW-68-A's defect through a new word); the card's headline being the console's sentence **byte for byte**; no action; no "Update available" line; an empty next step; a withdrawal of 0.3.183 over a record holding 0.3.184 naming 0.3.184 nowhere; the no-sentence fallback naming the withdrawn release and never the staged one; and two bodies that name no readable release (`{"state":"withdrawn"}`, `{"state":"withdrawn","to":"not-a-version"}`) reading as `unknown` with no offer.

Six mutants, one per rule above (`test/mutants.ts`, claim `PLATFORM_OFFER_CLAIM`, case `updatesPlatform`, all red): the word dropped from the set again; `platformSaysNoOffer` narrowed back to `none`; the console's sentence replaced by the card's own words; "withdrawn" dropped from the check line's list; the fallback naming the staged release; and the guard on the unnamed release removed. Two PRE-EXISTING mutants in the case (`a withdrawn release is offered from the slice's own staged tree`, `the console's refusal is read as an offer it does not make`) had their anchors moved in the same commits, because a mutant ships with the claim it pins.

Illusions of parity, named: `pc-control`'s `pcUpdateIntentView` is the writer of this word and no suite here can read it. The word is pinned as a literal in `test/run.ts` and in the mutant `from` strings, so a rename on the platform side reds this side only if the reader's set is changed with it; the defence is the same one every other field of that answer has — the two repositories' tests hold the same literals.

Owed live, on the release that carries this: a slice whose console answers `state=withdrawn` for the release it had staged reads a card whose headline is the console's own sentence — "Version <release> was withdrawn, so there is nothing to approve." — with no Approve on it and its check line dated from that same answer, on the same card and in the same minute as the console's own card in `/your-pc`. tutto at 0.3.175 runs provider-pi-durable 0.2.30 (pc-tenant's pin), which predates every one of these arms: its card is this repository's fix arriving with the next release, not a second defect.


### One decider for the release that runs, and a home card that has not settled (NEW-99-A, NEW-99-B, 2026-12-21)

user walk 99 read pier's home rail and its Updates card forty seconds apart. The rail's "Your piercloud" card painted TWICE, both loads settled by the walk's own detector (aria-busy 0, text stable twice): the first with "Your piercloud / Open your piercloud" and NO line at all, the second "Your piercloud / Everything is up to date. / Open your piercloud". And the Updates card read "Your piercloud runs version 0.3.178009, **the current release**" while pier's own door said the update to 0.3.178009 could not unlock, the piercloud went back to 0.3.175008, and a boot chain waited for the passkey.

**The version split is the userspace marker against the boot.** `/var/lib/pc-slice/release.current` is written by the update that APPLIED, before anything boots, and a rollback never restores it, so on the one machine this was measured on it names the release that did NOT take. pc-tenant answers this in its own reader since its #4011 (the publication names the booted release). This artifact reads the same document and had the opposite answer, and it dropped the record on exactly that shape: `twice` the mixed state (the record's version equal to the marker's) was a fault and no move at all, which is how a card ends up with no fallback block and a "the current release" line over a release nobody booted.

The change is one decider and one narrowed sentence:

```
server.ts  updateBooted(marker, fellBack)      back_to while a fallback record stands, the marker otherwise
           updateFellBack(...)                 the mixed shape STANDS when back_to names another release;
                                               it stays a fault only with no other chain to name
           view.running                        the decider's answer, and every sentence is built from it
app.ts     updateVersionLines(view)            "the current release" requires no boot chain waiting for a
                                               passkey (chain_unapproved, or boot_chain awaiting-consent)
```

Nothing prints two versions: the release named is the booted one, and the release that did not take is the sentence's subject ("went back to 0.3.175008 … when the update it tried did not take"). An ordinary up-to-date document keeps today's sentence byte for byte.

**The home card's hold** is `homeStateLine`'s already (one table, `UPDATE_COPY.loading`: a sentence about the read that is coming, naming no release and no state). What the paint was missing is the half NEW-57-4 gave the Updates page and NEW-72-B the settings page: a paint whose line says a read is still out must not report itself settled. Until the status document has been read the card is `aria-busy="true"` and its hold is drawn `role="status"`; once the document is read the settled sentence replaces it and the card is not busy.

Case `homeHold` renders the registered home section and pins both states (the hold present, the settled sentence absent, no release and no state in the hold, the card busy, the hold announced; then the settled sentence present, the hold gone, the card no longer busy). Case `updatesFellBack` pins the decider through `updates.status` on a real document — pier's own shape, marker-record, a staged release above it and a boot chain awaiting consent — and the sentence over it, plus the reversed expectation of 2026-12-21 02:16Z (the mixed state is now a move, ONE version, the booted one), a chain waiting with no fallback (the card says what runs and not that it is current), and the ordinary document that keeps today's sentence.

Five mutants, every one red: the record naming the marker's release dropped again; the decider answering with the marker; the current-release sentence drawn over a waiting chain; the mixed shape drawn with no other chain to name; and the home card reporting itself settled while it holds.

Illusions of parity, named: pc-tenant's `updateFallbackFor` and this `updateBooted` answer one question on two machines and neither suite can read the other. The rule is pinned as a literal in both (this one by `test/run.ts` and the mutant's `from` string), so a change on one side reds that side only.

Owed live, on the release that carries this and a slice in pier's shape: the card and the home rail name 0.3.175008 (the booted release) and never "the current release", the fallback block is drawn with what did not take and when, and the home rail's card is busy with its checking line until its own read answers. A slice pinned before v0.2.36-20261220.0 (`c452569`, #211) has no hold line at all — pier's first load is what that build paints, so the pin bump is half of this fix.

### The release a held update names, and the promise a window cannot reach (pier, 2026-12-21)

pier's laptop slice, read at 12:2xZ on the release of #337 (`8e775af`, `1399500`): booted 0.3.175008, 0.3.178009 applied and fell back (its fall-back record aged out after three days), 0.3.192001 staged and HELD until its boot chain is approved, a window saved. Two sentences on that card were wrong, and both are the same rule read from the wrong end: which release is "what runs", and who may promise an install.

**(2) The left side of the arrow is the release the publication names.** pc-status/6's `release` is pc-tenant's `updateRunningToPublish` — the userspace marker, corrected by the fall-back record while it stands, and then by #4139's own leg (`fcde89661`, `updateBootedOutranks`): pc-status/11's `booted` — the release of the boot chain THIS boot came up on — outranks a claim that sorts above it. The exception is the one shape where the userspace ahead of the chain IS the state: the chain record names the claim itself and is `awaiting-consent` or `armed`. An empty `booted` names no chain and changes nothing, and a claim at or below it is already the answer. This artifact cannot read the signed publication (it is POSTed to the console, not written to the slice), so the decider MIRRORS pc-tenant's rather than deriving a second answer:

```
server.ts  updateBooted(marker, fellBack, chain)  the fall-back leg, then the boot's own word over a claim above it
           updateBootedOutranks(release, chain)   pc-tenant #4139's leg, its guard list and its fail-closed read
           view.running                           the decider's answer; every sentence is built from it
```

Before this, pier's card drew "Update available: **0.3.178009** → 0.3.192001" — the marker, the release that did not take — over a machine that booted 0.3.175008 and a publication that has named 0.3.175008 since #4139.

**(1) A held release owes no window promise.** A release that brings new boot files is not installed until its chain is approved: pc-release-update's `chain_gate` runs BEFORE the approval is spent and before anything is written, and it runs on EVERY door to an apply — pc-tenant's own comment names the window first. So "If you do not approve it, it installs by itself in your window" was a promise about a release no window installs. The card now says what the door says over that release, in the door's own bytes:

```
  app.ts  chainHeldRelease(view)   the release the updater holds for its boot chain (boot_chain.outcome
                                   awaiting-consent, its version, and never the release that runs) —
                                   the door's own chainWaitsFor, one surface over
          chainHeldSaid(view)      boot_chain.detail verbatim, the updater's line the door draws; where a
                                   document carries none, the door's own fallback words
                                   (UPDATE_COPY.chainGateSaid), never a third sentence
          UpdateOffer              the window line draws that sentence in place of the promise; the hold is
                                   read only where it names the offer ON SCREEN
```

Case `updatesChainHeld` drives pier's document through `updates.status` and renders the updates pane: `view.running` is 0.3.175008, `chainHeldRelease` is 0.3.192001, the offer's left side is 0.3.175008, the updater's held sentence is drawn and the promise is not; then the no-detail shape (the door's fallback words), a hold naming ANOTHER release (the promise stands over the release it is about), an empty `booted` (the marker's claim stands), a claim at the booted release, the userspace-ahead shape in both of its words (`awaiting-consent` and `armed` keep the claim), and the ordinary slice that keeps the sentence it always made.

Four mutants, every one red: the boot's word never outranking the marker; the userspace-ahead guard dropped; the promise drawn over the held release; and no release ever read as held.

Illusions of parity, named again: pc-tenant's `updateRunningToPublish` and this decider answer one question on two machines, and its own DOOR still draws `updateRunningOnScreen` (no #4139 leg) — so on the one shape where a chain record faulted over a claim above it, pc-status/6 and the door's page can differ. This card follows the publication, which is the contract; the doctrine that a card and a door may not tell one person two versions is the door's own to keep.

Owed live, on the release that carries this: pier's card reads "Update available: 0.3.175008 → 0.3.192001", the held release's own sentence where the window's promise stood, and no promise anywhere over 0.3.192001 until its chain is approved.

### NEW-119-A, NEW-119-C and NEW-120: the card reads the decider's one story, and a run that did not install is never called installed (user-walk runs 119 and 120, pier, 2026-12-21)

Run 119 read *"The update is installed, and its new boot chain is waiting for your approval"* on pier's home card while the slice ran 0.3.194001 and the ring said `PCREL-NOT-APPLIED` reason `chain-not-approved` ("nothing was installed"), and its Updates card said *"there is nothing to approve here: it installs the build it staged on its own"* immediately above *"Approve it with your passkey to install both."* and a live "Update now". Run 120, the same slice fifteen minutes later, added the door's approved line beside the card's *"installed, waiting for your approval"*, a live "Approve the update", the sidebar aria-label *"An update needs your approval"*, and legacy "Updated to 0.3.194001" / "Ready to restart 0.3.194001" lines beside the story.

One decider answers the slice's update story (`pc-install`'s `/pc-update/progress` story, persisted atomically to `/var/lib/pc-update/story.json`, 0644). The card reads that file (`PC_UPDATE_STORY_FILE`, default `/var/lib/pc-update/story.json`) with the same discipline as its other records: regular file, bounded, JSON, and absent, unreadable or malformed is `null` — fail closed, no local update-state story. Shape:

- `state`, optional `version`, `headline`, `sentences[]`;
- at most one `action {kind, label, version}` with kinds `chain` and `install` mapped to the piercloud's own approval page anchor (`approvalPageURL()`, label verbatim) and `restart` mapped to the slice's `updates.restart` button (label verbatim), or absent;
- `facts` diagnostic only, never rendered or read by the card.

When a valid story is present, home and the Updates pane draw its headline, each sentence in order and at most one control, and none of the legacy update-state blocks (`updateAnswer`, `updateVersionLines`, `updateNextStep`, offer/restart blocks) run over it. The sidebar mark's label is `story.headline` verbatim (`updateBadgeLabel`), the sidebar door stands for a story action of kind `chain` or `install`, and the next step maps `install` to the offer arm. Positional words ("above"/"below") belong to neither the story nor the card.

Without a story (slices whose pc-install does not yet write it), the legacy path keeps the same rules: `runEndedNotInstalled` reads a `chain-not-approved` ending as a run that did not install (never "installed"), and `UpdateOffer` gives a `chainHeld` release the updater's held sentence as its body, suppresses the window promise, and draws one approval anchor with no "nothing to approve here" and no "Update now".

Red-first cases: `updatesStoryDecider` (the exact pier fixture through `updates.status`, the RUN 120 fixture, `install` and `restart` action kinds, an actionless story, sidebar label/door assertions, and fail-closed bad stories including an oversized padded file and unknown action kind), and `updatesCardNotInstalled` (NEW-119-A's `chain-not-approved` `run_end` and NEW-119-C's held chain without a story). Twelve new mutants over the story claim cover the action-kind list, the size bound, the app's action-kind guard, the sentences, the verbatim action label, the sidebar label, the door over an install story, `runEndedNotInstalled`, and the held-chain body; the existing run-ended and chain-held mutants were moved to the renamed `runEndedNotInstalled` and reworded held-chain anchors.

Owed live, on the release that carries this: pier's card and the piercloud's door draw the same headline, sentences and single control from one story, the sidebar aria-label is the story's headline, and no `chain-not-approved` run is ever called installed.

### Lane member-frame: a shared space's messages name their sender to the model (2026-12-21)

A shared space's members see each other's names in the UI (pc-attribution) but the model was never told
who typed a message: pc-agentd's `person` section names the piercloud's owner, and the owner's name
reached the prompt for every member's message. In a shared space (`pc-attribution`'s marker and
`/space` answering more than one member) the bridge reads the sender's own page stamp
(`/attribution`, the gate's authenticated alias) and sends `space: {members, sender}` on submit and
steer; pc-agentd writes the `<message from="NAME" member-id="NAME">` frame (escaping frame-looking
tags in the body), records the members as the conversation's space document, and renders the
`space` prompt section naming the members and saying the speaker is the frame's, not the owner by
default. A dedicated slice (no shared marker) makes no call, sends no `space`, and its prompt and
cache stay byte-identical; a shared message whose sender was never stamped is framed
`member-id="unknown"`, never guessed.

Case: `memberFrame` (the owner's name set through a fake person helper, Anya's question framed as
Anya in a two-member space, a steer carrying its own sender, a forged `<message from="pier">` body
still Anya's, an unstamped sender, a `shared:false` slice, and a slice without the marker asking bb
nothing). Mutants: a dedicated slice asking bb anyway; unsorted members; the authenticated sender
dropped. Owed live, on the release that carries it: in the shared test space, a member who is not the
owner asks a question and the answer addresses them by their own name, and a dedicated slice's
frames stay byte-identical.

### Lane bb-keep-warm: a per-provider Keep cache warm switch in the Model key settings (2026-12-22)

The owner said cache warming matters and depends on the setting for each model (2026-12-21);
pc-tenant #4439 (relay `secret/data/pc-tenant/models/warm`, `GET /.pc-model-relay/warm`, admin
`PUT /v1/providers/keep-warm`) gives each provider row a switch, on by default. The Models settings
page now draws a Prompt cache block with one **Keep cache warm** switch for each row whose provider
keeps a prompt prefix (`prompt_caching`: today Anthropic, GitHub Copilot and Radius), with Roam's
hint "Refreshes a conversation's cache before it expires, while that costs less than writing it
again." A row whose relay carries no `prompt_caching` draws no switch; an absent `keep_warm` reads
as on. Each change calls `provider.warm.set` (strict `{provider, warm}`), which PUTs
`/v1/providers/keep-warm` as `{provider, keep_warm}` and requires the relay's answer to confirm the
same row and bool; a refusal forwards only the plugin's status sentence, never the relay's body.
The switch takes effect without a restart because pc-agentd reads `GET /.pc-model-relay/warm` at
turn end and each wake. Retention is not offered: pc-agentd passes no retention, so a warming
refresh uses the provider's default cache lifetime.

Case `keepWarm`: contract input/output refusals, prompt-caching rows and the default-on read,
the write's exact path and `{provider, keep_warm}` body and read-back, a relay refusal's own
sentence, an unconfirmed answer refused, Roam's label and hint, only prompt-caching rows offered,
no block without them, one checkbox per row with its default, the block's placement after
ConnectAI and before the tenant's own providers, and the change handler's `provider.warm.set`
call. Six mutants over two claims all go red: server default-off, prompt-caching fact dropped,
opposite bool written, app default-off, opposite bool called, and the label reworded.

Owed live, on the release that carries this: on a slice keyed to a prompt-caching provider, the
Model key settings page shows the Prompt cache block with that provider's switch on; turning it
off and on again is reflected on a reload without a restart, and a provider that does not cache
prompts has no row there.

### A provider's accounts: the block in the Model settings, and one chat line per switch (2026-12-22)

pc-tenant #4485 gives pc-agentd an `accounts` op (order, automatic switch, `wake`) and two events with
ids and epoch milliseconds only. The settings page draws one block per provider the person has an account
for: the list in their order with up/down, Remove (asks once, says what goes and what stays), "+ Add
account", the switch, and for a resting account its return time and "Use it anyway". `src/accounts.ts` has
every name and time, for the page and for the chat line: a nickname, else the sign-in's email, else
"Account 2", never an account id. The relay names the email of one account only, so the others are
remembered in the plugin's store as their sign-ins finish; the browser's time zone is kept there too.

When an account runs out the daemon sends: turn failed, idle, `account.switched`, then the next account's
answer as a new turn (`requestId` starts `fallback-continue:`). The bridge holds a `model_error` failure
for 1.5 s (`DEFAULT_ACCOUNT_HOLD_MS`, `PC_ACCOUNT_HOLD_MS`). A switch inside that time prints its line and
the new turn is shown as the same bb turn; `accounts.resting` ends the turn with its own line; nothing
means the old failure sentence, 1.5 s later than before. A plugin without this never closes the turn that
follows a failed one, so this ships with or before the half that switches.

An agent whose file lists models of its own goes on the same way with `model.fallback`: `switched` and `spent`
carry the daemon's own sentence, and `waits` holds the failure until the time it names. A stop while the
failure is held ends the turn, because no run is there to end it.

Cases `accountWords`, `accounts`, `accountSwitch`, `accountsPage`; 21 mutants over four claims. The page was
looked at from fixtures at 390 px and 1200 px. Owed live: two accounts on a slice, one of them out, and
the chat moving on in one turn.

### A turn the harness accepts and never starts says so in seconds, and Working never sits under an error (2026-12-22)

On pier's test slice a chat was provisioned (1.2 s) and its message accepted, and then nothing happened:
no text, no tool call, and the page said *"The provider accepted a turn but did not start it within 120s"*
at two minutes, with "Working..." under it, and *"bb stopped it"* at five. The cause was the daemon's and is
fixed there (pc-tenant #4427: a shared space's submit opened no turn, so no `turn.started` was ever
derived); the bridge had no bound of its own, so the person's clock was bb's.

The bridge now bounds the WAIT FOR A START and never the turn, in two clocks. The person is not left in
silence while it waits: at `DEFAULT_TURN_START_NOTICE_MS` (15 s) a `provider.warning` line says the message
is in and nothing has started yet, and how long is left — a line, not a verdict. At
`DEFAULT_TURN_START_TIMEOUT_MS` (60 s) the turn is failed. Both clocks are armed once the thread's watch is
live and cleared the moment `turn.started` arrives, and `stillWaiting()` (this record, no close, no provider
turn) is the single truth about what either may speak about, so a turn that may run for minutes is never
measured. The bounds are measured, not guessed: on the three live slices, the person's message to the turn's
own start is n = 14, median 60 ms, p90 1.5 s, max 2.6 s (test 9, pier 4, tutto 1) — a small sample with no
cold start in it, so the failure bound is 60 s, far above any healthy start seen, and the notice carries the
silence instead of an early failure. `PC_TURN_START_NOTICE_MS` and `PC_TURN_START_TIMEOUT_MS` set both for the
suite. On expiry of the failure clock the bridge CLOSES the turn itself, in the shape a turn bb never opened
needs: `input.accepted` with no provider turn id (bb's
pending list), `turn.open` (a turn opened for that pending input, as the ACP bridge does), the sentence as
an `agentMessage` where the answer would be, and a `turn.boundary` failed carrying the same sentence, so
the thread goes idle instead of shimmering under its error; then a best-effort `abort`, because the harness
may really be holding the run. A late start finds no record and is dropped: bb has its sentence and the
person's next message is a new turn, while the daemon's requestId dedup keeps the same text from running
twice. A duplicate submit is never measured (its turn may be running unseen). The second defect of the same
report, an error with "Working..." beside it, is the #1505 close at the other arm: `explainFailedTurn` now
sends the main-run idle with its boundary, as `sendTurnClose` always has.

The sentences: *"Your piercloud's agent has your message and has not started answering yet. If nothing starts
in 45 seconds, the send is given up on."* at fifteen seconds, and *"Your piercloud's agent took your message
but did not start answering within 60 seconds. Send your message again; if this keeps happening, restart your
piercloud."* at the failure.

Cases: `turnStart` (a submit the fake daemon accepts and never starts: the still-starting line before the
failure, the boundary within seconds, its sentence on the turn and in the thread, the acceptance with no
provider turn id before `turn.open`, the abort asked for, and no text ever answered), `turnStartLive` (a
held turn that has begun is not closed by the bound three bounds later, draws no still-starting line, and
the harness is never asked to stop it) and `failedTurn` (a turn that starts and fails: its boundary, its
words, and the idle that stops Working). Mutants: the guard silenced; the bound measuring a turn that has
already started; a turn that says nothing until it is failed; the close naming no turn for bb to close; a
failed turn's close carrying its reason and no idle.

Owed live, on the release that carries it: on the test slice in its shared space, a chat answers; and a turn
that cannot start says it is still starting within fifteen seconds and why within a minute, with no working
indicator left under it.

### Lane subagents: a helper is its own chat, under the one that started it (2026-12-22)

Pi Roam's subagent engine runs inside pc-agentd and starts a helper in a conversation of its own. When a
helper receives its first message, pc-agentd writes `pc.helper-open` into the PARENT conversation's
journal, which the bridge reads as a `helper.open` event. The bridge asks its own server artifact for a
child thread (`helper.open` op → `sdk.threads.spawn`): in the parent's project, `parentThreadId` and
`lifecycleOwnerThreadId` the parent so the sidebar nests it and archiving the parent ends it,
`parentNotifications: "off"` so the engine's report is the ONLY answer, the helper's name as the title,
the task as the visible message, and `pc-helper:<requestId>` as an `agent-only` part the model never
reads. That thread's first `turn/start` carries the part: the bridge calls pc-agentd's `adopt`, which
binds the thread to the helper's existing conversation (a `pc.thread` entry plus the conversation's
thread-binding document) and submits NOTHING; the bridge then watches that conversation from seq 0, so a
chat opened a moment after the helper started shows its steps from the start, and accepts bb's opening
message against the turn the helper already opened. A marker file per request id means a bridge that died
between the spawn and the answer opens no second chat.

Cases: `helperOpen` (the op's spawn: parent's project, nesting, lifecycle owner, the notice off, the
title, the task visible, the marker agent-only, the first-project fallback, an empty task and an
80-character title, and a bb that binds no SDK refused in words) and `helperChat` (the late open: the op
asked for with the parent, the request and the helper; `adopt` naming `pc-helper:h9`; nothing submitted
for the opening message; the child thread identified as the helper's own conversation; the replay carrying
`turn.open`, one `input.accepted`, the helper's answer once and a completed boundary; a message typed
after it reaching that conversation with bb's own turn id; and Stop aborting the helper's conversation and
no other). Mutants: the notice left on; the marker sent as visible text; no parent thread; the opening
message accepted on every replayed turn; a replay from the tip instead of the start; the thread left
bound to the fresh, empty conversation.

Owed live, on the release that carries it: in the pinned bb with a fake model, a chat opened a moment after
a helper started shows the helper's steps from the start and keeps up (with a screenshot), a message typed
in that chat is answered there both while the helper works and after it finished, and Stop ends only it.

### NEW-176-B, one card printed two step numbers while the slice's own count was unreadable (user-walk run 176, tenant test, 2026-12-22 18:43-18:47Z)

The home rail, the card page and `/updates` drew **both** numbers for one install: the decider's own
sentence, *"Version 0.3.209 is installing (part 1 of 2, step 10 of 35)."*, which moved to 11 on a re-read,
and under it *"step 4 since today at 19:42"*, frozen across the same re-read. The rule that was supposed to
make that impossible (NEW-158-B, v0.2.80) was written over the view's progress object, and on that slice
the object was null while the card was plainly printing a count: the converge's line on that slice was the
shape `pc_timer.py` writes today —

```
step=10 of=35 pass=1 passes=2 part=1 parts=2 part_step=10 part_of=35 base=0 total=70
```

— and this build's reader was a whole-line match that ended after the half, read through a 64-byte window
that cut the line before its end. Every load of a current converge was therefore no progress at all: no
count the card could vouch for, no bar value, no estimate, and the executor's step line back underneath the
story that was counting.

Three changes, one claim (**one card, one step number**):

1. `CONVERGE_PROGRESS_RE` carries the half's own budget, pc-install's shape line for line
   (`update_serve.go`'s `updateConvergeProgressRE`), and the read's bound is the whole line (256 bytes,
   pc-install's own), so the line the converge writes today is a count this build reads.
2. `cardStepLine` also stands down where the **story** the card is drawing names a step count
   (`storyNamesAStep`): the card's one number is whatever named it, and a count the person is reading is
   never joined by a second one and a second clock.
3. The four budget fields are matched and not kept: pc-install's arithmetic for its page's share of the
   whole install is not a figure this card draws (its bar is `homeCardPercent`'s count, pass and half).

Case `updatesOneStepNumberSurfaces` grew three arms: the current line is a count this build reads (step,
of, half all read); on the home rail, the card page and `/updates`, that count is the only number and no
"since" is printed; and the story's own count stays the card's one number even when the slice's line is one
this build cannot read. Four mutants over the claim: the count the card already draws joined by the
executor's line and clock; the story's count joined by it; the converge's line with the half's budget read
as no count; the line read through a window that cuts it.

Owed live, on the release that carries this, on a slice mid-install whose converge line carries the budget:
one step count and no "step N since ..." on the home rail, the card page and `/updates`, and the number
moving across two loads twenty seconds apart.

### The held release's two sentences blamed a window nobody used, and pointed above at nothing (lane page-followups-4, 2026-12-22)

The updater's hold is one record — `reason=attempt-failed`, the release it names — whichever door
spent the attempt: the window's own timer, or the person's passkey a minute before it. The card drew
two sentences over it, and both of them told the person something false about his own press:

- the window block's: *"This update is stopped: **the attempt your window made** did not finish, and the
  window does not try it again. **Approve it above** and your piercloud tries once more."* — on a press
  the person made himself, and pointing at an offer block above that stands down over a running apply, a
  waiting release, a conversion or a countdown;
- the offer block's: *"**Your window tried it once** and it did not finish, so the window will not
  install it by itself: the next attempt needs your approval."*

Both now state the one fact either of them has: *"This update will not install by itself: the attempt did
not finish, and the window does not try it again. It waits for your approval."* and *"The attempt did not
finish, so the window will not install it by itself: the next attempt needs your approval."* No attempt is
given to a door, and the one place named for the press is the approval the offer block draws beside the
release it is about.

Case `updatesWindowHeld` grew four checks over the two sentences (no window owns the attempt, no "above",
the approval named on the offer's line). Three mutants over one claim: the window's line giving the attempt
back to the window, the window's line pointing above again, and the offer's line blaming the window.

Owed live, on the release that carries this: on a machine of the person's own with a release the updater
holds after HIS press, the Updates card says the attempt did not finish and names no window as its author,
and the window block points at no control.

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
