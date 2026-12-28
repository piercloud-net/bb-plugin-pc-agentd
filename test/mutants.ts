// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// Mutants for provider-pi-durable: every claim this plugin makes is proved by
// a test that goes red when the claim is broken. The doctrine is one mutant
// minimum per claim, not two: the counts are printed below and the real
// per-claim tally is whatever this file ships (the earlier "two per claim"
// wording was wrong — see the r1 trust-model verdict).
//
//   node test/mutants.ts
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, "..");
const run = join(here, "run.ts");
// The shared schema is not part of the plugin, so the copy under test cannot
// find it: name it here, from the real tree, or every mutant that loads it
// would go red for a missing file instead of for its claim.
const protocolPath = resolve(join(here, ".."), "protocol", "pc-agent-1.json");

// A fake bb CLI that gives up on a held card ends a case as the INSTRUMENT, not
// as a red : run.ts names this same code and word, and
// its pluginRequest case asserts the two files agree. A give-up is evidence
// about neither the claim nor the machine's speed, so it is counted on a line of
// its own and fails the suite — never a red, which a reader would weigh as the
// product, and never a survivor.
const INSTRUMENT_EXIT = 97;
const INSTRUMENT_WORD = "INSTRUMENT";

const AGENT_FORK_CLAIM = "an agent that is a fork runs in its own conversation, never in an empty chat with every tool";
const REQUEST_ID_CLAIM = "a retried turn never runs twice (the requestId is bb's turn id)";
const KEY_CLAIM = "the model key is never echoed back";
const DECODE_CLAIM = "pc-agentd frames are strictly decoded (a duplicate key is refused)";
const SEEN_CLAIM = "the rate-limit card never invents an answer (unreadable is unavailable, a failed fetch is stale)";
const SEEN_COPY_CLAIM = "the sampled note is tied to the flag in every state";
const SEEN_DISCLOSURE_CLAIM = "the card prints only the owner-approved disclosure line, whatever the snapshot carries";
const CAP_CLAIM = "pc-agentd frames are capped at the schema's 1 MiB";
const FORM_CLAIM = "the key form has set / delete / status only (no read path)";
const STREAM_CLAIM = "two threads stream at once, each into its own thread";
const WIRE_CLAIM = "the frames on the wire match protocol/pc-agent-1.json";
const GRAMMAR_CLAIM = "the delta grammar carries bb's channel and the item's own key";
const RESUME_CLAIM = "a dropped pc-agentd connection is resumed from the last seq";
// Lane turn-watch (2026-12-22): the chat a pc-agentd restart froze. User walk 175,
// NEW-175-A, and the same shape with a real model on this laptop.
const REWATCH_CLAIM = "a watch outlives the daemon's absence: it says so in plain words, keeps trying while bb runs, and draws the resumed run once";
const STALL_CLAIM = "a message sent while the agent is stalled waits, says so, runs once and is drawn once";
const ACCEPT_OPEN_CLAIM = "an acceptance is never the first thing bb hears about its turn (its post opens the turn first)";
const PROVIDER_CLAIM = "the set input's provider is validated before it reaches the socket";
const LIST_CLAIM = "provider.list carries only the allowlisted row fields (no auth material)";
// Lane bb-keep-warm: the per-provider Keep cache warm switch in the Model key
// settings (owner ruling 2026-12-21; pc-tenant #4439).
const KEEP_WARM_CLAIM = "the keep-warm switch is shown only where the row caches prompts, on by default, and writes that provider's bool through the relay";
const ACCOUNT_WORDS_CLAIM = "an account is called what the person calls it and a time is on their own clock";
const ACCOUNT_SETTING_CLAIM = "the accounts block changes the harness's setting, adds beside the first account and removes only the one it names";
const ACCOUNT_CHAT_CLAIM = "one message is one bb turn whichever account answers it, with one line per switch";
const QUIET_NOTICE_CLAIM = "a quiet line of the agent is drawn once, in its own chat and in the main chat over it";
const ACCOUNT_PAGE_CLAIM = "the accounts block sends each control's one change, asks before Remove and offers no control that cannot work";
const KEEP_WARM_WORDS_CLAIM = "the keep-warm switch says Roam's words in the Model key settings";
const MODELS_CLAIM = "the model catalog satisfies bb's availableModelSchema";
const WATCHEND_CLAIM = "a watchEnd frame closes the watch";
const TOOL_CLAIM = "a tool.interrupted event opens and closes a tool item";
const REFUSAL_CLAIM = "a daemon refusal reaches bb as a JSON-RPC error";
const TIMEOUT_CLAIM = "a silent pc-agentd fails the request instead of hanging";
const REFUSAL_TEXT_CLAIM = "the relay's refusal text is not forwarded to bb";
const SINGLE_FLIGHT_CLAIM = "one dial serves every concurrent request (N requests, one connection)";
const WATCH_REUSE_CLAIM = "one watch per thread is reused across turns";
const FRAME_CAP_CLAIM = "no frame the pinned schema forbids is written";
const REASONING_CLAIM = "the declared reasoning level is bb's default, so a fresh project's create is not refused";
const MODEL_CHOICE_CLAIM = "the model menu lists every keyed model from pc-agentd and each chat's chosen model and thinking level travel with it, while an older daemon keeps the durable harness and gets no choice fields";
// W3 : the plugin request path.
const STAGED_CLAIM = "the installed plugin is always the staged copy, never the agent's tree";
const APPROVAL_FIRST_CLAIM = "nothing is installed before the owner answers";
const PREMISE_CLAIM = "a card whose premise bb's own plugin table already answers is not drawn, and the request answers its verb's status";
const ONE_CARD_CLAIM = "one question is one card (a repeated identical request joins the card already up, never a second)";
// a card may not link to a control the page it opens does not draw (2026-12-20, the
// user walk's X1 on pier's laptop slice: "Approve the update" opened a page that said
// "There is nothing to update right now"). The platform never offers a build of the
// owner's own, so the piercloud's own page draws no approval for one -- and the card's
// link is drawn only where that approval exists.
const OWN_CHAIN_CLAIM = "the approval link is drawn only where the approval exists (an own build's boot-image move is no link)";
const FORK_CHOICE_CLAIM = "pi's choice for the branch a fork leaves is asked after bb's own fork, in the thread, before the next turn runs";
const FINGERPRINT_CLAIM = "the fingerprint is the sorted tree's sha256, and the owner approves that fingerprint";
const MANAGED_CLAIM = "a converge-managed or release-disabled plugin is refused without a card";
const SYMLINK_CLAIM = "a tree carrying a symlink is refused, not followed";
// The author's source, never the build's: npm's .bin shims are symlinks and a tree on a
// slice can carry the whole directory as a link into a store, so a tree that installs
// perfectly was refused for entries nobody wrote (2026-12-20: an agent had to prepare a
// clean copy by hand). The staged copy leaves the directory out, and the fingerprint and
// the card's file count describe the source alone.
const NODE_MODULES_CLAIM = "a tree's own node_modules is not part of the staged copy: the copy is the author's source";
const CARD_CLAIM = "the card is raised by the server artifact under the rendererId the app registers";
const CANCELLED_CLAIM = "a cancelled card is a decline, never an approval";
// r2 : the approval binds the bytes and the id.
const IDENTITY_CLAIM = "the installed id is the one the staged package.json declares, never the directory's basename";
const BYTES_CLAIM = "the fingerprint is the manifest of the staged copy itself, from the same read that wrote it";
const VERB_CLAIM = "a successful disable or uninstall answers its own verb";
const ROOT_CAP_CLAIM = "the staging root's pending copies are capped in bytes, not just one tree";
const RESTART_CLAIM = "one answer survives a bb restart: a replayed request stages, asks and installs nothing";
// A TURN THAT NEVER BEGINS (dev-zone-home, 2026-12-22). The test slice's chat was
// provisioned, its submit accepted, and no turn ever started: the person read
// bb's watchdog sentence at two minutes and "bb stopped it" at five, with the
// page working under the first one. The daemon's half is pc-tenant #4427; these
// are the bridge's: the bound that says so in seconds, the close shaped for a
// turn bb never opened, and the idle that ends the working state with its reason.
const START_CLAIM = "a turn the harness accepts and never starts is failed with its reason, and the thread goes idle";
const START_WAIT_CLAIM = "the start bound measures the wait for a turn, never a turn that has begun";
const START_NOTICE_CLAIM = "a turn that has not started yet says it is still starting, in time, without failing it";
const UNSTARTED_TURN_OPEN_CLAIM = "the close of a turn bb never opened opens one for the pending input before it says why";
const FAILED_TURN_CLOSE_CLAIM = "a failed turn's close carries the idle that stops Working with its boundary";
// r3 : the two roles of the staged tree, and the
// caps that count what they claim to count.
const PENDING_CLAIM = "an unanswered card never deletes the tree bb installed: only the request's own pending copy is cleanup's";
// P2 (websites plan): the Certificates card reads the witness's two documents.
const WITNESS_CARD_CLAIM = "the Certificates card is a bounded, narrowed, read-only projection of the witness's documents";
// Y1 (user-walk 2026-12-20): on tutto the Certificates page painted nothing for
// 7-10 s on the load where its check had re-run. The card draws what it already read
// before it reads again, its one read is bounded like the updates card's, and the
// earned claim needs a document read NOW -- a remembered one was judged fresh at the
// instant of the read it came from, and the witness's window may have passed since.
const CERT_PAINT_CLAIM = "the Certificates card draws what it already read before it reads again, its read is bounded, and only a read made now can earn the strong claim";
// Y2 (the same walk): the "Security records" page dated its own freshness in raw UTC
// while every sibling page of the card printed the owner's local time.
const SEEN_CLOCK_CLAIM = "the rate-limit card prints the owner's clock, never the raw stamp it was handed";
// P2 round 3: the freshness bound is the witness's document on the slice's
// clock, the graded CAA set must be complete, and V10 keeps dashes out of copy.
const FRESH_CLAIM = "the card's freshness is the witness's own bound judged on the slice's clock";
// The page Pier read on 2026-12-17 said one sentence per verdict for four
// different nodes; these are the two claims that keep it saying one true
// sentence per (node, verdict), and the one that keeps a failed update from
// reading as an unreadable document.
const NODE_SENTENCE_CLAIM = "the CAA sentence is the node's own (the unlock page takes two accounts, an edge name is unpinned and nothing is wrong)";
const FAILED_UPDATE_CLAIM = "a failed update is the root tool's own state, and the card says what failed and what follows";
// 2026-12-19, the standing BYOH canary slice-45925eed85f5: the home card obeyed
// the tap-line rule and the Updates page -- the surface with the button -- did
// not, so "Starting the update…" outlived the run and sat under its verdict.
const UPDATES_PAGE_TAP_LINE_CLAIM = "the Updates page draws its tap line by the same rule the home card does, so no press line outlives the document it was made against";
const COPY_CLAIM = "no em dash in any tenant string literal (V10)";
// The two defects of 2026-12-18 (piercloud release 0.3.134 with 0.3.135
// installing, home.pier.piercloud.net): a read that failed drew "We cannot show
// your piercloud's updates right now" and the card then stopped reading, and the
// failure that followed did not say the step it stopped at.
const READ_GAP_CLAIM = "a read that failed is never a sentence about the piercloud, and the tick outlives a document this build cannot read";
// user-walk run 52, NEW-1 (test and tutto, 2026-12-20 18:38Z): the home "Your piercloud" card
// drew its title and its one link with NOTHING between them on both hosted slices, while pier's
// card said "Everything is up to date."; the same window produced the live body both slices
// answered with (state "unreadable", generated_at ""), which is a status the plugin could not
// read at all.
const HOME_STATE_LINE_CLAIM = "the home card always carries exactly one truthful state line, in every state of the read and of the document, and the live unreadable body never draws the 0.2.34 reload sentence";
// user-walk run 51, NW51-2 (a hosted slice, 2026-12-20 18:18Z): the first open of the Updates
// page drew ONE line over the whole pane -- "Checking for updates…", 189 characters of page --
// with the window form, the restart sentence and the whole security section gone, still there
// at 3.44 s, and the same URL drew the dead error a hundred seconds later.
// ... AND SINCE RUN 88 THE WINDOW'S CONTROLS ARE NOT DRAWN AT ALL UNTIL THE WINDOW IS READ
// (NEW-88-A: disabled controls still show this component's defaults, and a first option is a guess).
// The claim the page is held to is the words, not a form nobody could have read.
const UPDATES_PENDING_CLAIM = "an Updates page whose read is still out draws its security section and the window's title at once, says of both that they have not been read yet, draws no window controls at all, and stops calling itself a check after a few seconds";
// NEW-61 (main's ruling, 2026-12-20): the step sentence left owner copy. The claim is what the
// card owes instead -- the console's own words for a pass that ran and stopped, and the plain
// reason with the failure's instant under it, with no task, role or exit status anywhere.
const FAILED_STEP_CLAIM = "an attempt that did not switch anything says so in the console's own words, names no task, role or exit status, and never calls a pass that ran 'nothing changed'";
// ONE INSTANT, ONE WARNING (user-walk run 71, NEW-71-B, 2026-12-21 00:58Z). One failed 0.3.184
// install was dated on the slice's own two surfaces 23 minutes apart, in the same minute: home
// from converge.failed's own mtime ("It failed at 1:23:13 AM"), the Updates card's foot line from
// last_result.at, which scripts/pc-release-update writes as the instant the RUN BEGAN ("did not
// install (1:00:04 AM)"). And the card dropped the fact home carried beside it -- "what it had
// already set up may be left switched off" -- which the ring writes as partial=yes and
// converge.failed carries as a release ABOVE the one this piercloud runs.
const ONE_INSTANT_CLAIM = "a failed attempt is dated by the slice's own record of the stop on every surface, and the partial warning rides that same record";
// The standing BYOH canary (2026-12-20, arm64 0.3.172002 on byohcanary1218, that slice's own
// 06:04Z update): "The update stopped at one step: converge" over a pass that had stopped at
// slice_browser's AppArmor push, dated by the moment the update STARTED. pc-tenant #3472 wrote
// the task and the instant down (converge.stopped, and converge.failed's own mtime served as
// /pc-update/progress's stopped.at) and this is the card that reads them.
// NEW-58-B (user-walk runs 58 and 64, 2026-12-20): both hosted slices' 0.3.183 attempts stopped on
// one platform step and the card handed the person "Approve the update" again under it. The press is
// a claim that a tap can change the outcome, and the console's answer is where that claim comes
// from; where it does not vouch for a retry, no press is drawn and the sentence says the fact.
// NEW-63-3 / NEW-58-D (user-walk runs 58, 63 and 64): the failure a later attempt superseded was a
// collapsed <details> whose whole summary was "An earlier attempt did not install." -- the release,
// the instant and the reason of the attempt that failed vanished from the card exactly when a new
// attempt started. They stay readable until a later attempt succeeds.
// NEW-63-2 (user-walk run 63, 22:22Z): the card said "runs version 0.3.175. It is up to date" while the
// console said the slice was installing 0.3.183, because the updater rewrites its document hourly and
// the slice's own converge record is the one thing on it that knows a move started. The same run's
// second half: a waiting package count stopped after its first sentence on one surface.
const SLICE_INSTALL_CLAIM = "no line calls the release current while the slice's own record says it is installing, and a waiting package count always says what happens to those packages";

const SUPERSEDED_FAILURE_CLAIM = "an attempt a later one superseded keeps its release, its instant and its reason on the card, and is never collapsed behind a tap";

// NEW-63-4 (user-walk runs 63 and 64): test's pane dated the slice's own check and tutto's dated nothing, and
// that stamp is the updater's hourly RUN -- so after a failure it sits before it and cannot move for an hour.
// The pane dates its own last read in every state, and the press has one name across home, card and console.
const FRESHNESS_CLAIM = "a pane dates its own last read in every state, keeps that date through a read that failed, and names the one press the same way on every surface";
// NEW-63-1 (user-walk run 63, tutto, 22:18-22:22Z): five of six loads during an install drew the dead pane
// and healed six seconds later -- an install rewrites the update record as it runs, and a read that lands
// mid-write is a gap in the plumbing, never a verdict about the piercloud.
const REWRITE_READ_CLAIM = "a read caught between the truncate and the write of the update record keeps the last facts the card read, says it is reading again, and is never a verdict about the piercloud";

const PLATFORM_OFFER_CLAIM = "the card says the release the platform offers and routes it to the door, and no line claims the current release over it";

// NEW-74-B (user walk run 74, tenant test, 2026-12-21 03:00Z): the platform's offer was drawn as a
// headline, a body and a live "Approve the update" with no word about who signed the release that
// approval installs, while the STAGED block beside it said "Signed by piercloud." for the same
// fact. The console's own answer carries it (pc-control's updateSignedByPlatform, "piercloud"),
// and this plugin's reader rebuilt the answer without it.
const RUN_END_PERSISTED_CLAIM = "the ending the slice persisted is the card's answer over the console's move";
// NEW-111-A / NEW-112-B: the page of bb's that shows the piercloud its own release.
const RELEASE_ROUTE_CLAIM = "a page of bb's reads which release this piercloud runs, and an install in flight, behind the session it already has";
const PLATFORM_MOVE_CLAIM = "a move the console says is running is drawn on the card, once, with the instant it began";
const PLATFORM_PROVENANCE_CLAIM = "the platform's offer is said with the facts the console stated: the signer it named, and what an update keeps";

// NEW-81-B (user-walk run 81, tenant tutto, 2026-12-21 04:32Z): the run that was going to install
// 0.3.186 applied nothing of it and ended reason=no-intent, and this card went on drawing "Update
// available: 0.3.175 -> 0.3.186 / Approve the update" thirty-six minutes later. The ending is now
// the document's own record (run_end, read by update_run.go's reader fold for fold) and it owes
// the card the door's sentence, what the piercloud still runs, and no press: a second approval of
// the same release earns the same refusal from the same run.
const RUN_ENDED_CLAIM = "a run that ended without applying the update is named on the card, and no press rides on it that would replay the same refusal";
// Lane card-one-step (user walk run 158, NEW-158-B, tutto, 2026-12-22 14:41-14:43Z): the card drew
// the decider's count of the converge's roles ("part 1 of 2, step 9 of 34", advancing 8, 9, 10 over
// five loads) and, under it, the executor's own step number and clock ("step 4 since today at
// 15:39", frozen for the whole converge because guest.release.converged is one operation). One
// card, two counters, both called "step".
const ONE_STEP_CLAIM = "one card draws one step number: the count it already has, never a second counter's number or clock";
// Lane page-followups-4 (2026-12-22): the updater's hold reaches the card as reason=attempt-failed
// whoever spent the attempt, and "Approve it above" is a place that may not be on the page.
const WINDOW_HOLD_COPY_CLAIM = "the held release's two sentences give the attempt to nobody and point at no place that may be absent";

// NEW-129-A (user-walk run 129/130, tenant test and tutto, 2026-12-21): a failed attempt
// keeps the retry link the door and the console offer; the stale no-intent run_end beside
// it (an hourly tick that applied nothing for the held release) is not the subject while
// an attempt for the release started.
const FAILED_RETRY_CLAIM = "a failed attempt keeps its retry link: the card never reads a stale no-intent run_end over it";

// NEW-67-A (user-walk run 67, tutto, 2026-12-20 23:39-23:53Z): the card offered 0.3.183 with a live
// Approve while the console's intent said 0.3.184 was the release on offer -- 0.3.183 was the release
// whose own attempt had failed and which the platform had already replaced. The slice's staged tree is
// the fallback, never the authority, and a platform that did not answer replaces nothing.
const STAGED_OFFER_CLAIM = "a hosted piercloud's offer is the platform's: a staged release the platform replaced is not offered, and a platform that did not answer replaces nothing";

// NEW-67-A's second half, and the same walk's NEW-67-B: the check line's stamp had no reference, so a
// check the slice had stopped running an hour before read as a fresh one to the person who opened it.
const CHECK_AGE_CLAIM = "the check line says how old the check is, and invents no age it cannot read";
// Run 56, NEW-56-1: the console's fourth state is a move under way, and the slice was
// silent about it on every surface for the whole walk.
// Run 57: one press had two names, one screen blamed a window that is not set, and the
// sidebar's mark read "An update waits for your piercloud".
// Run 58: the window's form was offered over a document the card could not read.
const WINDOW_UNREADABLE_CLAIM = "the window form is offered only over a document this build could read, and over one it could not it says so in one line";
// NEW-92-B (user walk run 92, tenant tutto, 2026-12-21 08:18-08:25Z): ten loads of one URL, nothing
// pressed, and the check line went BACKWARDS -- "9:17:48 AM" at 08:18:01Z, "9:00:03 AM (21 minutes
// ago)" at 08:21:28Z, "9:23:17 AM" again at 08:23:22Z -- while the one press under it left "Try again
// with your passkey" for "Approve the update" and came back. Two sources, one of them not a check:
// the console's answer dated by the read that made it, and the slice's own hourly document write.
// A refused read must not replace the answer already held (that is what took the platform's
// last_attempt off the card), and the instant must be the answer's own, never the last read's.
const CHECK_ANSWER_CLAIM = "the check line dates the answer it draws: a read that did not happen never re-dates it backwards and never takes the platform's attempt off the press";
// NEW-229-A (user walk run 229, tenant tutto, 2026-12-23 07:43-07:55Z): five settled reads over
// twelve minutes each drew "Checking for a new piercloud version…" ONE LINE ABOVE "Version 0.3.223 was
// withdrawn, so there is nothing to approve…" -- the answer to the very check -- and never the dated
// line every other slice prints. On /settings/updates the same word replaced "Your piercloud runs
// version 0.3.222.", so the page named no release. Two claims, because the loop had two halves: an
// ANSWER ends the checking state (the ask is unchanged, the word stands down), and the ask is paced
// by the asker as well as by the document, so a slice that answers without rewriting its document is
// not asked once a page read for ever.
const CHECK_ENDS_CLAIM = "an answer ends the checking word: a page that has a dated check draws it, and the asking word stands only where there is nothing else to say";
const CHECK_PACE_CLAIM = "the page-open ask is paced by the asker as well as by the document, so a slice that answers without rewriting it is asked once a minute, not once a page read";
// Walk 231 (main, 08:06Z): the console published 0.3.224 at 08:03:54Z over the withdrawal of 0.3.223
// that tutto's open card was drawing, and the card named it nowhere. A settled withdrawal is the one
// answer the PLATFORM can replace under a page that is already open, so it keeps a clock.
const CHECK_WITHDRAWN_CLOCK_CLAIM = "a settled withdrawal keeps the page's own clock, so the release the platform publishes over it is drawn without a person reloading";
const RUN57_CLAIM = "one press has one name in every surface, the window's excuse needs a window, and the sidebar's update mark names the release and the act";
const PLATFORM_UPDATING_CLAIM = "a move the platform says is running is said on the card, with no press and no claim that the release it runs is current";
// Run 83, NEW-83-B (tutto, 2026-12-21): the card said an update came "from 0.3.170" over a slice
// it had said ran 0.3.175 thirty-nine minutes earlier, because the finished update beside a fresh
// apply is still the PREVIOUS update's record. The from rides the record the instant came from.
const FROM_RECORD_CLAIM = "a release an update came from is named from the record its instant came from, never from the update before it";
// Run 85, NEW-85-B (tutto, 2026-12-21 05:59Z): a card that had just checked fresh drew only
// "Restarting 0.3.186 / The restart has not started yet" while its own door said 0.3.187 was
// available -- a standing restart is not a reason to withhold the NEXT release.
const NEWER_OFFER_CLAIM = "an offer newer than a standing restart is the card's answer and its block, while the release that restart is about keeps the countdown";
// THE COUNTDOWN IS THE SLICE'S INSTANT (main, 2026-12-21, relaying walk87-door's reading: a
// replayed approval leaves the slice's due_at byte-identical, so the frozen "Restart in 41 s"
// the walk measured is this card's own clock). NEW-87-A, user walk run 87.
const COUNTDOWN_FROM_DUE_CLAIM = "the restart countdown is the slice's own instant minus the reader's clock, so a reload, a poll, a re-mounted card and a second surface show the same seconds and none of them starts it over";
// THE DEFAULTS ARE NOT FACTS (NEW-88-A, user walk run 88, 2026-12-21, pier): a card that could not
// read the slice drew its own window form over the sentence that said so, and the form's disabled
// first options (Every day, 1 h, Europe/Rome) read as the piercloud's setting while the console
// said the window was set.
const WINDOW_NOT_READ_CLAIM = "a page that has not read the window draws no window controls at all, so this component's defaults are never read as the piercloud's own setting";
// The name left the sentence (NEW-61, 2026-12-20) and the instant stayed: the claim is the
// half a person can act on, and the half the card must never invent.
const STOPPED_TASK_CLAIM = "the card names the instant the pass stopped and never the class that names the switch, another move's record, or the press";
const OS_PACKAGES_CLAIM = "the release sentence is about the release, and a waiting OS count says which count it is, and what happens to the packages nothing installs";
const READ_DEADLINE_CLAIM = "a read that never answers is refused, counted and retried, so a card cannot wait on silence for ever";
const STAMP_WINDOW_CLAIM = "an instant outside the tree's own window is never drawn as a date, whichever clock wrote it";
// NEW-72-B (user-walk run 72, both hosted slices, 11 of 11 cold loads): the Model key page's
// first paint drew the release sentence ("Needs a piercloud update") on three cards, with no
// connected line and no confidential block, over a read that had not answered -- 0.05-0.33 s,
// and 0.4 s on one load. A sentence about this piercloud may only be drawn over an answer.
const FIRST_PAINT_CLAIM = "nothing is claimed about this piercloud before the page's own read answers: the first paint says it is reading, and the cards say the plan they require";
const CHECK_WHY_CLAIM = "the dated check line says which check it is: a check that is the piercloud's own hourly run says how often that is, and an answered read adds nothing";
// user-walk run 115, NEW-115-B (tutto, 2026-12-21): the Model key page sat 9.27 s on
// "Checking which AI this piercloud offers…" with aria-busy still 1, on the one slice with no
// model key. A wait is not a state: it ends, and the page says what happened.
const CONNECT_BOUND_CLAIM = "the Model key page's wait has an end: past its bound the section says the relay did not answer and stops reporting itself busy, and a settings read is bounded in seconds rather than in a write's thirty";
// NEW-75-A (user walk run 75, 2026-12-21 02:38Z): one failed update told two stories on two
// pages in one minute. The sentence is now one function, in pc-tenant's own bytes, and the card
// prints it -- or the platform's own answer where that answer says a press cannot retry it.
const FAIL_STORY_CLAIM = "a failed update is ONE sentence in pc-tenant's own bytes, its partial clause turns only on this release's own records, and nothing is said twice under it";
// NEW-119-A/C AND NEW-120 (main's one-decider ruling, 2026-12-21): the decider's one
// story is the card's one update-state account, the sidebar label is its headline, and
// a not-applied run is never called installed.
const STORY_DECIDER_CLAIM = "the decider's one story is the card's one update-state account: headline, sentences and one action verbatim, sidebar label from the story, a not-applied run never called installed, and absent or malformed fails closed";
// Owner report 2026-12-18 20:17Z, pier-laptop: the Updates page fifteen minutes
// after 0.3.145001 -> 0.3.147001 never said the update had happened.
const UPDATE_NEWS_CLAIM = "an update that happened is said first, in words, with the record's own instant";
// Lane card-clock, 2026-12-23 (user-walk run 250's NEW-250-B): the card's instants are the
// READER's clock, and that includes the day word ("today"/"yesterday") and a stamp that
// lost its zone on the way here. Both used to be decided by something other than the reader:
// Date.parse reads a zoneless date-time as the reader's LOCAL time (an hour out in Rome, a
// different wrong hour everywhere else), and the restart block printed the browser's locale
// clock ("9:00 PM") beside lines that say "today at 21:02".
const READER_ZONE_CLAIM = "every instant this card draws is on the reader's own clock, the day word included";
const RELEASE_LINE_CLAIM = "the release a piercloud runs is said once, and the news comes before it";
// U9 (user-walk, 2026-12-20, pier-laptop's own build 0.3.170002): the home card
// read only "Everything is up to date." on every slice, own builds included, while
// the two hosted slices read "Updated to 0.3.170." and the card one click away
// named 0.3.170002. The hosted pair carried a version only in the "Updated to"
// news, which the next document takes away, so the one line a person reads to know
// what their piercloud runs named nothing at all. It names the release it runs now,
// in the slice's own words, an own build's patch suffix included.
const HOME_VERSION_CLAIM = "the home card names the release it runs when nothing is waiting, an own build's patch suffix included";
// W4 (user-walk 2026-12-20, pier-laptop): the home's one line read "Everything is up
// to date." while the Updates card, thirty seconds later, named 38 waiting operating
// system packages. "Everything" is a claim about the machine; the release was current
// and the machine was waiting.
const HOME_PACKAGES_CLAIM = "the home's one line never says everything is up to date over packages that are waiting, and its count is the Updates card's own sentence";
const RESTART_NAMES_CLAIM = "the restart an update needs names that update, and only by names dpkg could have written";
// W2 (user-walk 2026-12-20, all three slices): the Sites tab promised "what the last
// check saw of each one" and drew a sentence and a button. The list is the sites app's
// read of the receiver's snapshot, and this page keeps no copy of it.
const SITES_HANDOFF_CLAIM = "the Sites tab promises the way to the list it hands off to, and says where each site and its last check are";
// W3 (user-walk 2026-12-20, tutto and test): a node the check could not read sat at the
// end of the list of nodes it HAD read, under "Checked 12/20/2026, 7:51:21 AM".
const CERT_UNREAD_CLAIM = "a node or a log the check could not read is its own list, and the check's time is said about the run";
const UPDATE_LOG_LINE_CLAIM = "the updater's log line is never drawn as a sentence about the piercloud";
// Ruling 2026-12-17, and pc-tenant's own page draws it the same way: "Updated to"
// needs the chain the update came up on, and the updater's own word for it.
const CHAIN_CLAIM = "Updated to is claimed only for a chain the updater could prove, and the release it came from rides the record it names";
const FELLBACK_CLAIM = "an update that went back is never the card's current release, restart or retry: it says the release it came back to and the instant, says what did not take, and that nothing was lost with nothing to press";
const FELLBACK_STATE_CLAIM = "a document that says fell_back is read (its record is the sentence, its state is not), a chain a piercloud went back from asks for no passkey, and a boot that cannot be named is never invented";
// ONE DECIDER, AND ITS INPUT IS THE BOOTED RELEASE (main's ruling 2026-12-21, user walk run 99,
// NEW-99-A, pier, 10:38Z). The userspace applied 0.3.178009, the restart came up on 0.3.175008,
// and the card read "Your piercloud runs version 0.3.178009, the current release" while the
// door one click away said the release the card named had been rolled back and offered a boot
// chain. The marker (/var/lib/pc-slice/release.current) is the userspace's copy and a rollback
// never restores it, so the record's back_to is the release that BOOTED; pc-tenant's own
// publication answers the same way since its #4011. Half of the claim is the decider, the other
// half is the sentence that may not be printed over it.
const BOOTED_RELEASE_CLAIM = "the release a document reports running is the one its fallback record says booted, never the userspace marker's";
// THE RELEASE THE UPDATER IS HOLDING, AND THE WINDOW THAT CANNOT REACH IT (pier's laptop slice,
// 2026-12-21: booted 0.3.175008, 0.3.178009 fell back and its record aged out, 0.3.192001 staged
// with its boot chain awaiting consent, a window saved).
//
// One card, two lies. (1) "If you do not approve it, it installs by itself in your window" stood
// over a release pc-release-update's chain_gate holds until the passkey approves its chain -- and
// the gate runs on EVERY door to an apply, the window's included, so no window installs it. The
// sentence drawn there now is what the door says (boot_chain.detail verbatim, the door's own
// fallback words where a document carries none). (2) the card's left side was the userspace
// marker, the release that did NOT take, while the machine booted 0.3.175008 and pc-status/6's
// "release" named it: the decider gains pc-tenant #4139's second leg -- pc-status/11 "booted"
// over a claim that sorts above it, save where the chain record is the claim's own and is
// awaiting consent or armed, and empty meaning no chain named at all.
const CHAIN_HELD_CLAIM = "a release the updater is holding for its boot chain is not promised to the window: the card says what the door says, and the release it names is the one the publication names";
const CURRENT_RELEASE_CLAIM = "the current-release sentence is printed only where the document supports it: never over a release it went back from, one it staged, or a boot chain waiting for a passkey";
// LANE plugin-0252 (pc-tenant #3914, ee8e94771; owner ruling 2026-12-21 02:13Z, "boot and
// release are one and they ship together never weird mixes of version"): the updater writes one
// more closed word, chain_unapproved -- the release is installed and its boot chain waits for the
// owner's passkey. A word this build does not know fails the whole document closed, so the card
// said nothing about the update it had just installed; the word is read now and answers with ONE
// line and the page that approves the chain, never "up to date" and never two versions.
// LANE byoh-card-truth's CHAIN_PILL_CLAIM and its two mutants are DELETED with the copy they
// pinned: owner ruling 2026-12-21 02:16Z ("all that fallback logic to show two different
// versions is bullshit and should be gone", "The card shows ONE version. booted stays only as a
// fault detector") deleted the layered sentence and the pill, so a mutant that removes the
// second version now mutates nothing. What replaces it is the test's own source-level assertion:
// the two-version words cannot come back without the suite going red.
const CHAIN_UNAPPROVED_CLAIM = "an update whose boot chain nobody approved is read as its own state: the card says the update waits for the approval, with the page that approves it, and never calls that piercloud up to date or prints a second version";
const UNREADABLE_FACTS_CLAIM = "a document this build could not vouch for whole keeps the facts it read, says which half did not read, and never asks a person to reload";
// Lane card-chain-live, 2026-12-19 (the standing BYOH canary, 0.3.167002, 18:46Z):
// the updater armed the release's boot chain, the machine restarted and came up on
// the OLD one, and the card drew "Restart your piercloud to finish it" over the
// chain it already starts from. The chain says what the ARM did; the boot's own
// answer rides under it, and it may be drawn only when it names THIS boot.
const BOOT_CHAIN_CLAIM = "a boot chain's verdict is drawn only for the boot it was computed on, and an arm this boot cannot answer for asks for nothing";
// Lane canary-ux, 2026-12-19 (the standing BYOH canary slice-45925eed85f5, release
// 0.3.168002): the converge writes its pass pair onto the progress line, the reader
// wanted "step=N of=M" alone, and the card showed no progress at all for 222 s while
// 384 tasks ran. The grammar is pc-tenant's own, and a pair that is not a coherent
// count is dropped rather than invented.
const CONVERGE_PROGRESS_CLAIM = "the converge's whole progress line is read, pass pair and part pair and all, and a pair that is not a coherent count is dropped rather than invented";
// The same walk's other half: one pass's count drawn as the whole run's loses two
// thirds of the bar at the boundary (32 of 32, then 11 of 32), says "about 0 minutes
// left" over the roles a second pass still has to run, and leaves the reader with a
// number that goes backwards and no word for why.
const CONVERGE_PASS_CLAIM = "the bar and the time left count finished roles across the whole run, and the card says which pass it is in";
// F6 on the same canary: "Still reading your piercloud's updates…" stood for as long
// as the reads kept failing, so the page admitted it was guessing and went on
// guessing. The sentence is a bounded window now, and an answer clears it.
const READ_WINDOW_CLAIM = "a failed read is a short window that ends in the wait said out loud, and a read that answers clears it";
// F3 on the same canary: the own-build offer promised a self-restart this path does
// not perform, and the restart that finished the update was the owner's own press of
// the card's Restart now.
const INSTALL_RESTART_CLAIM = "the offer's own sentence promises the restart this card performs, never a self-restart";
// The same walk's second half (2026-12-18): with pc-agentd down the card claimed
// the piercloud's updates could not be shown, and the chat printed the
// transport's own words. An agent that is not running is named, in plain words.
const AGENT_ABSENT_CLAIM = "an agent that is not running is named in plain words, by class, and never in the transport's own words";
const ENTRY_CLAIM = "every entry counts toward the caps, a directory as much as a file, and the root cap counts pending copies only";
// Lane home-updates-truth, 2026-12-20 (user-walk run 60, N60-1, tutto): the console knew the
// owner's 0.3.179 attempt had failed while his own card said one dead sentence, and 0.3.179 was
// withdrawn on the host the same night. The claim: the platform's recorded attempt is drawn
// where the slice's own document cannot be read, and what follows is the platform's standing
// offer -- never "approve it again" over a release the host has taken back, and no press where
// the platform says a tap cannot change the outcome.
const FAILED_ATTEMPT_CLAIM = "an attempt the slice cannot read is drawn from the platform's own record, and what follows is the platform's standing offer, never a retry of a release it has taken back";
const APPROVED_CLAIM = "an approved tree never counts toward the pending cap, so a legitimate install is never refused";
// Lane agent-instructions (2026-12-20): bb hands every provider the thread's AGENT
// INSTRUCTIONS on thread start, and its pi provider forwards them to pi as
// appendSystemPrompt. This bridge dropped them, so the slice's agent never saw bb's
// own guidance nor the project's .bb/AGENTS.md and described a plugin from source.
// The claim: the create carries them, an absent or empty text carries nothing, and
// one over the schema's cap is refused before it is written.
const INSTRUCTIONS_CLAIM = "bb's agent instructions ride the create frame, absent or empty writes no field, and one over the cap is refused before it is written";

const WORKSPACE_CLAIM = "the thread's workspace is the cwd bb carries, translated over the one personal-workspace prefix and never defaulted";
// #1739: a steer joins the run that is live — it is never held and replayed as
// a turn of its own, which is the fan-out the owner saw.
const STEER_CLAIM = "a steer goes into the running turn and opens no turn of its own";
// #1594: bb draws an agent message from (turn, item id). One item id per turn
// put a turn's narration and its answer on one identity, and bb 0.49.0 drops a
// completed message on a key it has already finalized — the answer was stored
// and never drawn.
const MESSAGES_CLAIM = "each assistant message of a turn gets its own bb item, so bb projects every one of them";
// The running call's output: written at all, and on the id the call opened.
const PROGRESS_CLAIM = "a running tool call's output reaches bb as a snapshot on the id the call opened";
// an earlier fix: the block bb times with "Thought for …" is opened when the
// model begins it, not when the entry that carries its text commits.
const THOUGHT_CLAIM = "a thinking block is opened when the model begins it and closed when its text commits";
const ABANDONED_THOUGHT_CLAIM = "a thinking block whose text never commits is closed by the bridge, with no text";
// dev-zone-home Decision 2: the side chat is opened through bb's plugin SDK
// (bb.sdk) in a project for that folder, and claims nothing bb refuses.
const SIDE_CHAT_CLAIM = "a side chat opens through bb's plugin SDK, in a project for its folder, claiming no startedOnBehalfOf bb refuses";

// U4 and U6 (owner report 2026-12-18): the Sites page names a missing model
// key, and the key form confirms a save where the press was. Both were silent
// on the owner's own run, so both are claims with a mutant each.
const SITES_NO_KEY_CLAIM = "the Sites page names a missing model key, so its own advice is not a dead end";
const SAVE_CONFIRM_CLAIM = "the key form's answer to Save sits under the buttons as a status and to a failure as an alert";
// user-walk run 43 (2026-12-20 15:38Z, tutto on 0.3.175): the home banner's own
// button landed on the Model key page, which said neither word and drew a BLANK
// slot where a piercloud with a key draws its connected line. An empty slot is
// not an empty state, so the missing key is a sentence with an arm each way: it
// is drawn when the key is absent, and it is NOT drawn when the key is set.
const MODEL_KEY_EMPTY_CLAIM = "the Model key page says a key is missing instead of drawing a blank slot, and says it only when one is";
// Owner, 2026-12-18 (twice): the download icon below bb's thread list is drawn
// only while this piercloud really has an update to get, and nothing a person
// can read is a second switch for restarts.
const UPDATE_DOOR_CLAIM = "the sidebar's download icon is drawn only while the piercloud has an update to get";
// S1 (user walk 2026-12-20, run 18): the card that draws an offer keeps reading it,
// because a staged release is the one settled fact the SLICE can take away under a page
// that is already open (the medium leaves, the updater's next run withholds the stage).
const OFFER_TICK_CLAIM = "a settled view that draws an offer keeps reading it (the slice can withdraw a stage under an open page)";
// 2026-12-18, the console's own card on tutto: one sentence for five different
// failures, and advice (reload) that is only true of one of them.
const UPDATE_READ_CLAIM = "a record the card could not read says which failure it was";
const WINDOW_IS_THE_RESTART_CLAIM = "the window is when, the restart inside it follows, and the page offers no restart switch of its own";

// t875 (owner ruling 2026-12-18): the pi install approval card. Four claims,
// one for each way this half can lie to the person who clicked.
const PI_DOOR_CLAIM = "the facts a card shows are pc-acts' answer: the door is asked what a yes would install before anybody is asked, and a door that cannot answer asks nobody";
const PI_RECORD_CLAIM = "the install names the answered record and nothing else: pc-acts reads that record from the approval queue itself, as root, so this side cannot say what to install";
const PI_TRUTH_CLAIM = "what came of the press is said as the door said it — installed, refused, or pi ran and did not finish — and a decline asks the door to install nothing";
const PI_CARD_CLAIM = "the pi package card is raised and returned, then polled in short calls, and one request is one card";
const PI_FACTS_CLAIM = "the card's own words and facts are the one place the three artifacts share (src/package-card.ts), and a card without them is not drawn";
// The model page's two sections (owner, 2026-12-20): the split is the wallet, so
// a key billed per use is never filed under the plan a person already pays for.
const CONNECT_SECTIONS_CLAIM = "the model page has two sections, and a card is under the wallet it spends from";
// The Helium shape (pc-tenant #3039): a confidential row is featured by the
// release's own fact — the helper it is served through — and never by its label.
const CONFIDENTIAL_CLAIM = "a confidential row is featured by the helper this release serves it through, never by what its label says";
// #3039 item 3: the sentence says who checks the enclave, and it is this machine.
const CONFIDENTIAL_WHERE_CLAIM = "the featured block says the proxy on this machine checks the enclave";
// The view hands the page a NAME (the release's helper), never an address.
const HELPER_NAME_CLAIM = "the provider view carries the release's helper name, never an address";
// WHERE A PERSON GETS A KEY (pc-tenant #3431): the page is the ROW's fact, drawn
// as words around it and never as a URL this file wrote, and a row that names no
// page draws no link at all.
const KEY_PAGE_CLAIM = "a row's key page is drawn from the row, one https URL with no query, and a row that names none draws no link";
const HOME_CARD_STATE_CLAIM = "the home card says when its update state has not answered yet";
// THE CARD THAT IS STILL READING HAS NOT SETTLED (user-walk run 99, NEW-99-B, pier, 2026-12-21
// 10:38:5xZ and 10:39:4xZ): two settled loads of one home page, forty seconds apart, the first
// with NO line at all and the second "Everything is up to date.". The hold line is
// homeStateLine's (the one copy table's sentence for a read that is coming, naming no release and
// no state); what a settle detector needed and did not get is the half NEW-57-4 gave the Updates
// page and NEW-72-B the settings page: the paint says it is busy, and the hold is announced as
// work under way. A card that holds its line and claims to be settled is exactly what the walk
// accepted as the card's answer.
const HOME_CARD_HOLD_CLAIM = "the home card's hold is a paint that has not settled: it is aria-busy and its line is announced while the status document has not been read";
const HOME_CARD_PROGRESS_CLAIM = "the home card promotes only coherent applying progress and names its position";
// THE CARD'S ONE LINK IS GONE (main's ruling 2026-12-23): it read "Open your piercloud" and opened
// a page of the piercloud the person is already in (the Updates panel, or the identity origin's
// approval page while an apply ran) — one label, two addresses, neither of them what it named.
// The claim is the property that replaced it, and its mutant puts the link back.
const HOME_CARD_LINK_CLAIM = "the home card draws no link of its own";
// THE LAST RUN'S CLOCK (2026-12-20, pc-tenant #3333 and the user walk's C2): pier's
// own card read "Security updates install by themselves. Last run 4/3/2217, 9:05:30 AM"
// — twice — because a guest kernel wrapped its clock and the apt stamp went with it.
// The document may still carry the wrapped instant (a tool that predates the mark does),
// so the two halves are the server's refusal to dress it as a date and the page's
// sentence for a run whose instant is not printable. Either one alone re-opens the card
// to a date in the year 2217.
const LAST_RUN_CLAIM = "a last-run instant the slice's clock cannot vouch for is never dressed as a date, and the run still has its sentence";
// THE RUN THE LINE DATES (main, 2026-12-20; the 23rd user walk). Two pierclouds' Updates
// cards read "Security updates install by themselves. Last run 12/20/2026, 7:40:51 AM."
// and "The last automatic update run finished ..." -- and a walker read both as the
// piercloud's own update check, so two apt stamps 2 h 11 m apart (07:40:51 against
// 09:51:48) read as one piercloud stuck. The stamp is apt's, written by the DAILY apt
// timers; the piercloud's check is the hourly pc-release-update.timer, and the one
// instant that dates it is the document's generated_at. Two halves, so two arms at
// least: a sentence that names the run it dates, and a check the card can date (or
// refuse to) -- either one alone leaves the reader with a number and no subject.
const RUN_NAMED_CLAIM = "the card names the run it dates (system patches), and dates the piercloud's own version check from the document";
// Lane stale-dates (2026-12-22): the restart sentence names the WINDOW it belongs to, so it is not
// read as the last restart that finished an update (the fact is patch_restart, the window restart;
// the release restart never writes it), and the console's row and this card say one phrase.
const RESTART_WINDOW_CLAIM = "the restart sentence names the window it belongs to, not 'the last restart for updates'";
// Lane stale-dates (2026-12-22, main's ruling): the card says the UPDATE THAT HAPPENED when the boot
// settled a restart over the release it runs — the one line it can draw from the document's own
// last_result — and at most one such line: the news where the card can prove the install took,
// this one where it cannot.
const RESTART_NEWS_CLAIM = "a restart that finished the update this piercloud runs is on the card, once, and only when it finished one";
// THE PANE A ROUTE NAMES (user-walk run 53, NEW-53-3, all three slices): the section
// answered every address that was not one of its rows with the first row's page, so a
// mistyped deep link ("security-records" for the row called "Security records") landed
// a person on Updates, heading and all, and nothing anywhere said the address was
// wrong. Three halves, so three arms: the page, the sidebar's current row, and the
// quoting of an address that is not a page name.
const PANE_ROUTE_CLAIM = "an address the section has no page for says so and offers the pages it has, and never draws another row's page";
// ONE CLOCK, IN ONE STYLE (user-walk run 111, NEW-111-C, test AND tutto, 2026-12-21T13:17Z): the
// card put three instants on one screen in two formats and two of them dated the same act -- a
// check -- seconds apart, so one fact read as two, disagreeing accounts. Two halves, so two arms:
// the format every instant is drawn in, and the sentence that carries one of them (a preposition
// of its own in front of a stamp that already opens with its day).
const ONE_CLOCK_CLAIM = "every instant the card draws is the one 24-hour style a person says, and no sentence adds its own preposition in front of it";
// A DAY OLDER THAN YESTERDAY IS NAMED, NOT NUMBERED (user-walk, the carried item on pier's card,
// 2026-12-22; NEW-155-B): the card's third arm printed the browser's numeric date, so the same
// sentence named 12 December in one house and 20 December in another.
const DAY_FORM_CLAIM = "a day older than yesterday names its month, so no instant the card draws can be read two ways";
// THE REST OF THE INSTANTS (main's ruling on the same walk item, 2026-12-22): the card's style
// reaches every instant the plugin prints, including the platform's record rows, and an instant
// no clock on this tree can vouch for prints nothing.
const RECORD_ROWS_CLOCK_CLAIM = "every instant this plugin prints from a platform record is the card's one style, and an instant no clock on this tree can vouch for prints nothing";
// Lane subagents (design B, 2026-12-22): a helper is its own chat in bb, and the
// three things that make that a chat and not a copy of one.
const HELPER_CHAT_CLAIM = "a helper's chat opens under its parent, in the parent's project, titled with its name, its task visible and the request id carried where the model never reads it";
const HELPER_LATE_OPEN_CLAIM = "a chat opened after a helper started replays its steps from the start and accepts its opening message once, submitting nothing";
const HELPER_WRITE_CLAIM = "a message typed in a helper's chat reaches that helper, and Stop ends only it";

const allMutants = [
  {
    // bb's own notice would then fight the engine's report: two answers to one
    // chat, the shorter one cut at 4000 characters.
    claim: HELPER_CHAT_CLAIM,
    name: "bb's own finish notice is left on, so a helper's chat answers twice",
    file: "src/server.ts",
    from: '        parentNotifications: "off",',
    to: '        parentNotifications: "on",',
    case: "helperOpen",
  },
  {
    // The request id as ordinary text is a string the model reads and may repeat:
    // it belongs to the bridge, not to the prompt.
    claim: HELPER_CHAT_CLAIM,
    name: "the request id is sent as visible text",
    file: "src/server.ts",
    from: '      parts.push({ type: "text", text: "pc-helper:" + input.requestId, visibility: "agent-only" });',
    to: '      parts.push({ type: "text", text: "pc-helper:" + input.requestId });',
    case: "helperOpen",
  },
  {
    // A chat with no parent is a second main chat in the sidebar, and the tree
    // the owner asked for is gone.
    claim: HELPER_CHAT_CLAIM,
    name: "the helper's chat is not nested under the parent",
    file: "src/server.ts",
    from: "        parentThreadId: input.sourceThreadId,",
    to: "        parentThreadId: undefined,",
    case: "helperOpen",
  },
  {
    // The opening message accepted twice: bb shows the person's own task twice in
    // the chat, once as theirs and once against the helper's running turn.
    claim: HELPER_LATE_OPEN_CLAIM,
    name: "the opening message is accepted again on every replayed turn",
    file: "src/host.ts",
    from: "    requestId: lastTurn === null ? clientRequestId : null,",
    to: "    requestId: clientRequestId,",
    case: "helperChat",
  },
  {
    // Replaying from the helper's tip is the pre-fix shape: a chat opened late
    // shows nothing of what the helper already did.
    claim: HELPER_LATE_OPEN_CLAIM,
    name: "the late chat replays from the tip instead of from the start",
    file: "src/host.ts",
    from: "  await openWatch(threadId, record, 0);",
    to: "  await openWatch(threadId, record, Number(answer.lastSeq ?? 0));",
    case: "helperChat",
  },
  {
    // Keeping the pre-adopt conversation is the whole failure in one line: the
    // person writes into a chat nobody answers, and Stop ends nothing.
    claim: HELPER_WRITE_CLAIM,
    name: "the thread stays bound to the fresh, empty conversation",
    file: "src/host.ts",
    from: "  const record = { conversation, providerThreadId: conversation, workspace };",
    to: "  const record = { conversation: held === null ? conversation : held.conversation, providerThreadId: conversation, workspace };",
    case: "helperChat",
  },
  {
    claim: REWRITE_READ_CLAIM,
    name: "a record caught mid-rewrite becomes a verdict about the piercloud",
    file: "src/app.ts",
    from: '    && (doc.unreadable_reason === "not-json" || doc.unreadable_reason === "unreadable");',
    to: '    && doc.unreadable_reason === "denied";',
    case: "updatesRewriteRead",
  },
  {
    // The side chat read bb's API root instead of bb.sdk: on bb 0.51.1 that root
    // has no projects/threads, so EVERY open answered HTTP 500 "Cannot read
    // properties of undefined (reading 'list')" (thr_h5xjmgcbjy, 2026-12-18).
    claim: SIDE_CHAT_CLAIM,
    name: "the side chat reads the API root, not bb.sdk",
    file: "src/server.ts",
    from: "  const sdk = pluginSdk(bb);\n  const projects = await sdk.projects.list({});",
    to: "  const sdk = bb;\n  const projects = await sdk.projects.list({});",
    case: "sidechat",
  },
  {
    // The spawn claims the source thread as its sender, which bb 0.51.1 refuses
    // 400 for whenever that thread is in another project — every side chat.
    claim: SIDE_CHAT_CLAIM,
    name: "the spawn claims startedOnBehalfOf bb refuses",
    file: "src/server.ts",
    from: "        input: [await sideChatMessage(bb, input)],\n      });",
    to: "        input: [await sideChatMessage(bb, input)],\n        startedOnBehalfOf: { initiator: \"agent\", senderThreadId: input.sourceThreadId },\n      });",
    case: "sidechat",
  },
  {
    // The guard is what turns "this bb binds no SDK" into a sentence; without it
    // the same TypeError comes back wearing the refusal's clothes.
    claim: SIDE_CHAT_CLAIM,
    name: "a bb with no plugin SDK gets the TypeError, not the sentence",
    file: "src/server.ts",
    from: '    throw new Error("this bb does not bind its plugin SDK (bb.sdk), so a side chat cannot open here");',
    to: "    return sdk;",
    case: "sidechat",
  },
  {
    // The notice is drawn whether or not a key is set: a page that always says
    // the key is missing is as useless as one that never does.
    claim: SITES_NO_KEY_CLAIM,
    name: "the missing-key notice is drawn with a key set too",
    file: "src/app.ts",
    from: "    keySet === false",
    to: "    keySet !== undefined",
    case: "app",
  },
  {
    // The blank slot, back: the page answers no key with nothing at all, which is
    // exactly what run 43 photographed on tutto.
    claim: MODEL_KEY_EMPTY_CLAIM,
    name: "the no-key state is a blank slot again",
    file: "src/app.ts",
    from: '  if (empty !== "") return [{ kind: "none", text: empty }];',
    to: '  if (empty !== "") return [];',
    case: "app",
  },
  {
    // The other way to be wrong: the page accuses a piercloud that has a key,
    // and hides the connected line it should print instead.
    claim: MODEL_KEY_EMPTY_CLAIM,
    name: "a piercloud with a key is told it has none",
    file: "src/app.ts",
    from: '  if (!status || status.key_set) return "";',
    to: '  if (!status) return "";',
    case: "app",
  },
  {
    // The old promise, back: a tab that says what the last check saw of each site and
    // draws no list, no check time and no site.
    claim: SITES_HANDOFF_CLAIM,
    name: "the Sites tab promises the list again and hands off to nowhere",
    file: "src/app.ts",
    from: '  sitesDescription: "Your websites, and where to see what the last check saw of each one.",',
    to: '  sitesDescription: "Your websites, and what the last check saw of each one.",',
    case: "app",
  },
  {
    // The row loses the sentence that says where the list is, so the tab is a promise
    // and a button again.
    claim: SITES_HANDOFF_CLAIM,
    name: "the row stops saying where the list is, so the tab is a button again",
    file: "src/app.ts",
    from: '    h("p", { className: "text-muted-foreground" }, copy.sitesHere),',
    to: "    null,",
    case: "app",
  },
  {
    // The confirmation loses its own semantics and goes back to being a plain
    // line like the standing helper, which is what the owner read as silence.
    claim: SAVE_CONFIRM_CLAIM,
    name: "the confirmation is drawn as a plain line, not a status",
    file: "src/app.ts",
    from: '          : h("p", { className: "text-sm", role: "status" }, message),',
    to: '          : h("p", { className: "text-sm", role: "note" }, message),',
    case: "app",
  },
  {
    // Every reason is drawn as the standing sentence again: the very collapse the
    // claim exists to end.
    claim: UPDATE_READ_CLAIM,
    name: "every unreadable reason says the same sentence",
    file: "src/app.ts",
    from: "  const said = Object.prototype.hasOwnProperty.call(UPDATE_COPY.unreadableReasons, reason)",
    to: "  const said = false",
    case: "app",
  },
  {
    // A file this page may not open is reported as a record that is not there:
    // the failure disappears into "your piercloud has not checked yet".
    claim: UPDATE_READ_CLAIM,
    name: "a denied open is not told apart",
    file: "src/server.ts",
    from: '    const denied = code === "EACCES" || code === "EPERM" || code === "ELOOP";',
    to: "    const denied = false;",
    case: "app",
  },
  {
    // The flag is published for any document at all: the icon comes back on a
    // piercloud with nothing to get, which is the report this claim exists for.
    claim: UPDATE_DOOR_CLAIM,
    name: "the door is drawn for any document, offer or not",
    file: "src/app.ts",
    from: '  return (staged !== null && !platformReplacesStaged(view, staged))\n'
      + '    || platformOffer(view) !== "";',
    to: "  return view !== null && view !== undefined;",
    case: "app",
  },
  {
    // A document this build cannot read answers "yes": an icon invented from a
    // document nobody read is the same lie in the other direction.
    claim: UPDATE_DOOR_CLAIM,
    name: "an unreadable document still opens the door",
    file: "src/app.ts",
    from: "  if (view.state === \"never_checked\") return null;",
    to: "  if (false) return null;",
    case: "app",
  },
  {
    // The badge hook stops publishing: the door is back to the patched chunk's
    // unconditional icon, which is what the owner saw.
    claim: UPDATE_DOOR_CLAIM,
    name: "the badge hook never publishes the door",
    file: "src/app.ts",
    from: "        publishUpdateDoor(updateDoorOffered(view));",
    to: "        void publishUpdateDoor;",
    case: "app",
  },
  {
    // The door is read once and never again: an update staged while the page is
    // open draws no icon, and one that is taken keeps drawing it.
    claim: UPDATE_DOOR_CLAIM,
    name: "the door is read once and never re-read",
    file: "src/app.ts",
    from: "    const clock = setInterval(read, UPDATE_DOOR_POLL_MS);",
    to: "    const clock = 0;",
    case: "app",
  },
  {
    // The offer is read once and never again: the page that drew "Update available"
    // keeps drawing it after the slice withdrew the stage -- the walk's card at 07:58Z.
    claim: OFFER_TICK_CLAIM,
    name: "a card that draws an offer never reads it again",
    file: "src/app.ts",
    from: '    return primaryOffer(drawn) !== null || platformOffer(drawn) !== "" ? UPDATE_DOOR_POLL_MS : 0;',
    to: "    return 0;",
    case: "app",
  },
  {
    // The offer paced like an install: five seconds spent on a file that changes on
    // the updater's own clock, and the two surfaces reading one document disagree
    // about how often they ask.
    claim: OFFER_TICK_CLAIM,
    name: "the offer is paced like an install instead of the door's minute",
    file: "src/app.ts",
    from: '    return primaryOffer(drawn) !== null || platformOffer(drawn) !== "" ? UPDATE_DOOR_POLL_MS : 0;',
    to: "    return primaryOffer(drawn) !== null ? APPLY_POLL_MS : 0;",
    case: "app",
  },
  {
    // The checkbox comes back under the window: a second question about a
    // window that already answers it.
    claim: WINDOW_IS_THE_RESTART_CLAIM,
    name: "the restart switch is drawn again under the window",
    file: "src/app.ts",
    // THE ANCHOR IS THE WINDOW BLOCK's OWN LINE, AND THAT BLOCK MOVED (card-b, 2026-12-20):
    // the page with nothing read draws the same form (windowBlock), so the block sits two
    // spaces left of where it was. Same line, same claim.
    from: "    h(\"p\", { className: \"text-xs text-muted-foreground\" }, UPDATE_COPY.restartDesc),",
    to: "    h(\"p\", { className: \"text-xs text-muted-foreground\" }, UPDATE_COPY.restartDesc),\n    h(\"label\", { className: \"flex items-center gap-2 text-sm\" }, h(\"input\", { type: \"checkbox\", checked: restarts, disabled: busy, onChange: () => {} }), h(\"span\", null, \"restartToggle\")),",
    case: "app",
  },
  {
    // The rpc is back in the contract: a verb with no door is a setting a
    // script can write and no person chose.
    claim: WINDOW_IS_THE_RESTART_CLAIM,
    name: "the restart-setting verb is back in the contract",
    file: "src/server.ts",
    from: "  \"updates.setWindow\": { input: windowInput, output: tapOutput },",
    to: "  \"updates.setWindow\": { input: windowInput, output: tapOutput },\n  \"updates.setReleaseRestart\": { input: windowInput, output: tapOutput },",
    case: "server",
  },
  {
    // The steer never reaches the daemon: a bridge that answers bb "ok" and
    // drops the text is the queue's first half, and cases.steer reads the
    // daemon's own steer frames.
    claim: STEER_CLAIM,
    name: "the steer is acknowledged and never sent",
    file: "src/host.ts",
    from: "        await sendMessage(\"steer\", threadId, steer);",
    to: "        void steer;",
    case: "steer",
  },
  {
    // The steer is submitted as a turn instead: the old shape, one turn per
    // message, which is the whole regression this claim exists for.
    claim: STEER_CLAIM,
    name: "the steer is replayed as a turn",
    file: "src/host.ts",
    from: "        await sendMessage(\"steer\", threadId, steer);",
    to: "        await submitTurn(threadId, record, params.clientRequestId, text);",
    case: "steer",
  },
  {
    // The acceptance is never sent, so bb's row stays "Steer pending" forever
    // even though the text was taken.
    claim: STEER_CLAIM,
    name: "the steer's acceptance never reaches bb",
    file: "src/host.ts",
    from: "      sendDeltas(threadId, acceptedAgainst(threadId, turn.turn, params.clientRequestId));",
    to: "      void turn.turn;",
    case: "steer",
  },
  {
    // The handshake keeps saying "queue" while the bridge injects: the
    // declaration and the behaviour would name two different facts.
    claim: STEER_CLAIM,
    name: "the handshake still declares the queue mode",
    file: "src/host.ts",
    from: 'const STEER_MODE = "inject";',
    to: 'const STEER_MODE = "queue";',
    case: "steer",
  },
  {
    claim: WORKSPACE_CLAIM,
    name: "the personal-workspace prefix is not translated",
    file: "src/host.ts",
    from: '  const result = await state.client.request("create", { thread: threadId, workspace: threadWorkspace(workspace) });',
    to: '  const result = await state.client.request("create", { thread: threadId, workspace });',
    case: "workspace",
  },
  {
    claim: WORKSPACE_CLAIM,
    name: "create goes out without a workspace",
    file: "src/host.ts",
    from: '{ thread: threadId, workspace: threadWorkspace(workspace) }',
    to: '{ thread: threadId }',
    case: "workspace",
  },
  {
    claim: WORKSPACE_CLAIM,
    name: "the prefix matches on bytes, not on a path segment",
    file: "src/host.ts",
    from: '  if (cwd.startsWith(PERSONAL_WORKSPACE_PREFIX + "/")) {',
    to: '  if (cwd.startsWith(PERSONAL_WORKSPACE_PREFIX)) {',
    case: "workspace",
  },
  {
    claim: WORKSPACE_CLAIM,
    name: "thread/resume drops the cwd bb carries",
    file: "src/host.ts",
    from: '    case "thread/resume": {\n      try {\n        const record = await ensureConversation(params.threadId, params.cwd);',
    to: '    case "thread/resume": {\n      try {\n        const record = await ensureConversation(params.threadId);',
    case: "workspace",
  },
  {
    claim: MESSAGES_CLAIM,
    name: "every assistant message of a turn shares one item id",
    file: "src/host.ts",
    from: '  turn.itemKey = { providerItemId: (event.turn || "turn") + ":message:" + turn.messageCount };',
    to: '  turn.itemKey = { providerItemId: (event.turn || "turn") + ":message" };',
    case: "messages",
  },
  {
    claim: MESSAGES_CLAIM,
    name: "the per-message counter never advances",
    file: "src/host.ts",
    from: '  turn.messageCount = (turn.messageCount ?? 0) + 1;',
    to: '  turn.messageCount = 1;',
    case: "messages",
  },
  {
    claim: MESSAGES_CLAIM,
    name: "the completed message closes the item before the one it opened",
    file: "src/host.ts",
    from: '      openAssistantItem(threadId, turn, event);\n      turn.text = event.text ?? turn.text ?? "";',
    to: '      turn.text = event.text ?? turn.text ?? "";',
    case: "messages",
  },
  {
    claim: THOUGHT_CLAIM,
    name: "the announcement is treated as a committed part and closed at once",
    file: "src/host.ts",
    from: '      if (event.text === "") {',
    to: '      if (event.text === "" && false) {',
    case: "thought",
  },
  {
    claim: THOUGHT_CLAIM,
    name: "the committed text opens its own item instead of landing in the open one",
    file: "src/host.ts",
    from: '      if (turn.openThought !== undefined) {',
    to: '      if (false) {',
    case: "thought",
  },
  {
    claim: ABANDONED_THOUGHT_CLAIM,
    name: "the bridge leaves an announced block open when the turn ends",
    file: "src/host.ts",
    from: 'function closeOpenItem(threadId: any = undefined, status: any = undefined) {\n  closeOpenThought(threadId);',
    to: 'function closeOpenItem(threadId: any = undefined, status: any = undefined) {',
    case: "thoughtAbandoned",
  },
  {
    claim: PROGRESS_CLAIM,
    name: "the progress never reaches bb",
    file: "src/host.ts",
    from: '      sendDeltas(threadId, [{\n        kind: "command.outputSnapshot",',
    to: '      break;\n      sendDeltas(threadId, [{\n        kind: "command.outputSnapshot",',
    case: "toolProgress",
  },
  {
    claim: PROGRESS_CLAIM,
    name: "the snapshot rides a key of its own",
    file: "src/host.ts",
    from: '        kind: "command.outputSnapshot",\n        key: { providerItemId: event.call },',
    to: '        kind: "command.outputSnapshot",\n        key: { providerItemId: event.call + ":progress" },',
    case: "toolProgress",
  },
  {
    claim: STAGED_CLAIM,
    name: "the install runs against the agent's tree instead of the staged copy",
    file: "src/host.ts",
    from: 'await bbApi("POST", "/api/v1/plugins/install", { source: "path:" + tree.installed });',
    to: 'await bbApi("POST", "/api/v1/plugins/install", { source: "path:" + request.path });',
    case: "pluginRequest",
  },
  {
    claim: APPROVAL_FIRST_CLAIM,
    name: "the action runs before the owner answers",
    file: "src/host.ts",
    from: "    const decision = await oneCard(cardKey, () => askOwner(threadId, request, tree));",
    to: "    await execute(request, tree);\n    const decision = await oneCard(cardKey, () => askOwner(threadId, request, tree));",
    case: "pluginRequest",
  },
  {
    claim: PREMISE_CLAIM,
    name: "a card is drawn for an action bb's table already shows as done",
    file: "src/host.ts",
    from: "    const settled = canBeSettled ? alreadySettled(request.action, request.name, await pluginRows()) : null;",
    to: "    const settled = null;",
    case: "pluginRequest",
  },
  {
    claim: ONE_CARD_CLAIM,
    name: "every request raises its own card, so the same question stacks",
    file: "src/host.ts",
    from: "  for (let up = state.cards.get(key); up !== undefined; up = state.cards.get(key)) {",
    to: "  for (let up: any = undefined; up !== undefined; up = state.cards.get(key)) {",
    case: "pluginRequest",
  },
  {
    claim: OWN_CHAIN_CLAIM,
    name: "the card links an own build's boot-image move to a page that draws no control",
    file: "src/app.ts",
    from: "    if (view.own_machine === true || ownChainMove(primary)) {",
    to: "    if (view.own_machine === true) {",
    case: "app",
  },
  {
    claim: PREMISE_CLAIM,
    name: "a card whose target disappears while it is up is left waiting",
    file: "src/server.ts",
    from: '      if (settledWhileWaiting !== null) return { outcome: "cancelled", reason: "already-done", status: settledWhileWaiting };',
    to: "      if (settledWhileWaiting === null && false) return null as any;",
    case: "approval",
  },
  {
    claim: FINGERPRINT_CLAIM,
    name: "the fingerprint hashes the paths only, not the bytes",
    file: "src/host.ts",
    from: '  const text = lines.map((line: any) => line.kind + " " + line.digest + " " + line.relative + "\\n").join("");',
    to: '  const text = lines.map((line: any) => line.relative + "\\n").join("");',
    case: "pluginRequest",
  },
  {
    claim: FINGERPRINT_CLAIM,
    name: "the approval input omits the fingerprint",
    file: "src/host.ts",
    from: '    hash: tree === null ? "" : tree.hash,',
    to: '    hash: "",',
    case: "pluginRequest",
  },
  {
    claim: MANAGED_CLAIM,
    name: "the converge-managed refusal is dropped",
    file: "src/host.ts",
    from: "    if (refused(request.name)) {",
    to: "    if (false) {",
    case: "pluginRequest",
  },
  {
    claim: IDENTITY_CLAIM,
    name: "the declared id is never checked against the request's name",
    file: "src/host.ts",
    from: "      if (tree.pluginId === null || tree.pluginId !== request.name || refused(tree.pluginId)) {",
    to: "      if (false) {",
    case: "pluginRequest",
  },
  {
    claim: IDENTITY_CLAIM,
    name: "the basename is used instead of the id the staged tree declares",
    file: "src/host.ts",
    from: "      if (tree.pluginId === null || tree.pluginId !== request.name || refused(tree.pluginId)) {",
    to: "      if (request.name === null || request.name !== request.name || refused(request.name)) {",
    case: "pluginRequest",
  },
  {
    claim: BYTES_CLAIM,
    name: "the fingerprint is a second walk of the source after the copy",
    file: "src/host.ts",
    from: '  walk(root, dest, "", 0);',
    to: '  walk(root, dest, "", 0);\n  const reread = (dir, prefix) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const rel = prefix === "" ? e.name : prefix + "/" + e.name; if (lstatSync(join(dir, e.name)).isDirectory()) { reread(join(dir, e.name), rel); continue; } const line = lines.find((l) => l.relative === rel); if (line) line.digest = createHash("sha256").update(readFileSync(join(dir, e.name))).digest("hex"); } };\n  reread(root, "");',
    case: "pluginRequest",
  },
  {
    claim: STAGED_CLAIM,
    name: "the tree the install names is the agent's source tree, not the staged copy",
    file: "src/host.ts",
    from: "      approved: join(STAGED_ROOT, name + \"-\" + tree.hash),",
    to: "      approved: root,",
    case: "pluginRequest",
  },
  {
    claim: ROOT_CAP_CLAIM,
    name: "the staging root's byte cap is dropped",
    file: "src/host.ts",
    from: "    if (held.bytes + tree.bytes > MAX_STAGED_ROOT_BYTES) {",
    to: "    if (false) {",
    case: "pluginRequest",
  },
  {
    claim: PENDING_CLAIM,
    name: "a declined request leaves its pending copy behind",
    file: "src/host.ts",
    from: "      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });\n      if (decision.status !== null && decision.status !== undefined) {",
    to: "      if (false) rmSync(tree.pending, { recursive: true, force: true });\n      if (decision.status !== null && decision.status !== undefined) {",
    case: "pluginRequest",
  },
  {
    claim: PENDING_CLAIM,
    name: "the promote step replaces an existing approved tree with the pending copy",
    file: "src/host.ts",
    from: "  if (existsSync(tree.approved)) {\n    rmSync(tree.pending, { recursive: true, force: true });\n    return tree.approved;\n  }\n",
    to: "  rmSync(tree.approved, { recursive: true, force: true });\n",
    case: "pluginRequest",
  },
  {
    claim: PENDING_CLAIM,
    name: "the decline cleanup deletes the approved tree instead of the pending copy",
    file: "src/host.ts",
    from: "      if (tree !== null) rmSync(tree.pending, { recursive: true, force: true });\n      if (decision.status !== null && decision.status !== undefined) {",
    to: "      if (tree !== null) rmSync(tree.approved, { recursive: true, force: true });\n      if (decision.status !== null && decision.status !== undefined) {",
    case: "pluginRequest",
  },
  {
    claim: PENDING_CLAIM,
    name: "the install names the pending copy instead of the promoted tree",
    file: "src/host.ts",
    from: '    await bbApi("POST", "/api/v1/plugins/install", { source: "path:" + tree.installed });',
    to: '    await bbApi("POST", "/api/v1/plugins/install", { source: "path:" + tree.pending });',
    case: "pluginRequest",
  },
  {
    claim: ENTRY_CLAIM,
    name: "the per-tree entry cap counts regular files only (the directory branch skips it)",
    file: "src/host.ts",
    from: '        if (lines.length >= MAX_STAGED_FILES) throw new Error("the tree holds more than " + String(MAX_STAGED_FILES) + " entries");\n        lines.push({ kind: "d", digest: "-", relative });',
    to: '        lines.push({ kind: "d", digest: "-", relative });',
    case: "pluginRequest",
  },
  {
    claim: ENTRY_CLAIM,
    name: "the root entries cap is raised past any tree",
    file: "src/host.ts",
    from: 'const MAX_STAGED_ROOT_FILES = tightenOnly("PC_BB_MAX_STAGED_ROOT_FILES", 8192);',
    to: "const MAX_STAGED_ROOT_FILES = 819200000;",
    case: "pluginRequest",
  },
  {
    claim: ENTRY_CLAIM,
    name: "the root cap counts only regular files, not directories",
    file: "src/host.ts",
    from: "        held.files += 1;\n        if (stat.isDirectory()) {\n          walk(full);\n          continue;\n        }",
    to: "        if (stat.isDirectory()) {\n          walk(full);\n          continue;\n        }\n        held.files += 1;",
    case: "pluginRequest",
  },
  {
    claim: APPROVED_CLAIM,
    name: "the root cap counts approved trees too, so a legitimate install is refused",
    file: "src/host.ts",
    from: "  const held = { files: 0, bytes: 0, copies: 0 };\n  const pendingRoot = join(STAGED_ROOT, PENDING_DIR);",
    to: "  const held = { files: 0, bytes: 0, copies: 0 };\n  const pendingRoot = STAGED_ROOT;",
    case: "pluginRequest",
  },
  {
    claim: RESTART_CLAIM,
    name: "the answered set lives only in the process",
    file: "src/host.ts",
    from: "  const root = answeredRoot();\n  if (root === null) return false;",
    to: "  const root = answeredRoot();\n  if (true) return false;",
    case: "pluginRequest",
  },
  {
    claim: VERB_CLAIM,
    name: "a disable or an uninstall answers installed",
    file: "src/host.ts",
    from: '    await answer(STATUS_FOR_ACTION[request.action] ?? "installed", tree === null ? "" : tree.hash, "they approved the card");',
    to: '    await answer("installed", tree === null ? "" : tree.hash, "they approved the card");',
    case: "pluginRequest",
  },
  {
    claim: VERB_CLAIM,
    name: "the status map loses the disable verb",
    file: "src/host.ts",
    from: 'const STATUS_FOR_ACTION: Record<string, any> = { install: "installed", update: "installed", disable: "disabled", uninstall: "uninstalled" };',
    to: 'const STATUS_FOR_ACTION: Record<string, any> = { install: "installed", update: "installed", disable: "installed", uninstall: "installed" };',
    case: "pluginRequest",
  },
  {
    claim: SYMLINK_CLAIM,
    name: "a symlink in the tree is followed instead of refused",
    file: "src/host.ts",
    from: '      if (stat.isSymbolicLink()) throw new Error("the tree carries a symlink at " + relative + "; a plugin tree may hold regular files and directories only");',
    to: '      if (stat.isSymbolicLink()) { lines.push({ kind: "d", digest: "-", relative }); walk(full, relative, depth + 1); continue; }',
    case: "pluginRequest",
  },
  {
    claim: NODE_MODULES_CLAIM,
    name: "the staged copy carries the tree's node_modules, so the build's entries are walked",
    file: "src/host.ts",
    from: '      if (entry.name === "node_modules") continue;',
    to: "      if (false) continue;",
    case: "pluginNodeModules",
  },
  {
    claim: CARD_CLAIM,
    name: "the app registers a different rendererId than the server raises",
    file: "src/app.ts",
    from: '  app.slots.pendingInteraction({ id: "plugin-approval", component: ApprovalCard });',
    to: '  app.slots.pendingInteraction({ id: "plugin-approvals", component: ApprovalCard });',
    case: "app",
  },
  {
    claim: CANCELLED_CLAIM,
    name: "a cancelled card reads as an approval",
    file: "src/server.ts",
    from: '      if (answer === null || typeof answer !== "object" || answer.outcome !== "submitted") {',
    to: '      if (answer === null || typeof answer !== "object") {',
    case: "approval",
  },
  {
    claim: WITNESS_CARD_CLAIM,
    name: "the card's text fields are not bounded",
    file: "src/server.ts",
    from: '  return typeof value === "string" && value !== "" ? value.slice(0, WITNESS_TEXT) : "";',
    to: '  return typeof value === "string" && value !== "" ? value : "";',
    case: "certificates",
  },
  {
    claim: WITNESS_CARD_CLAIM,
    name: "the subscribe document is passed through whole",
    file: "src/server.ts",
    from: "  return { url: doc.url };",
    to: "  return doc;",
    case: "certificates",
  },
  {
    claim: WITNESS_CARD_CLAIM,
    name: "a document from another version is rendered as this card's",
    file: "src/server.ts",
    from: '  if (status === null || typeof status !== "object" || status.v !== 1) {',
    to: '  if (status === null || typeof status !== "object") {',
    case: "certificates",
  },
  {
    claim: FRESH_CLAIM,
    name: "the bound is a constant the card invents instead of the document's",
    file: "src/server.ts",
    from: "  return now - stamp < bound * 1000;",
    to: "  return now - stamp < 3600 * 1000;",
    case: "certificates",
  },
  {
    claim: WITNESS_CARD_CLAIM,
    name: "a capped CAA set reads as complete",
    file: "src/server.ts",
    from: "      caa_complete: Array.isArray(status.caa) && status.caa.length <= WITNESS_CAA,",
    to: "      caa_complete: true,",
    case: "certificates",
  },
  {
    claim: NODE_SENTENCE_CLAIM,
    name: "the unlock page's sentence names one account, as if it were the wildcard",
    file: "src/app.ts",
    from: '    return "Only your piercloud\'s two accounts may get a certificate for this name: the one that serves your names and the one that unlocks the disk.";',
    to: '    return "Only your piercloud\'s own account may get a certificate for the names it serves.";',
    case: "app",
  },
  {
    claim: NODE_SENTENCE_CLAIM,
    name: "an edge name's unpinned reads as a pin",
    file: "src/app.ts",
    from: '  if (verdict !== "ok" && verdict !== "unpinned" && verdict !== "drift") {',
    to: '  if (verdict !== "ok") {',
    case: "app",
  },
  {
    // The split that stops a finished check's own time from sitting over a question
    // no read answered: drift is a READ (the record was read and names another
    // account), so a rule that called it unread would put a finding about a real
    // record into the list of things nobody looked at.
    claim: CERT_UNREAD_CLAIM,
    name: "a drifting node is drawn among the nodes no read answered",
    file: "src/app.ts",
    from: '  return verdict !== "ok" && verdict !== "unpinned" && verdict !== "drift";',
    to: '  return verdict !== "ok" && verdict !== "unpinned";',
    case: "app",
  },
  {
    // The date line's two forms: a check that read everything says "Checked", and one
    // that did not says what happened to the RUN. Collapsed, the page dates readings it
    // does not have.
    claim: CERT_UNREAD_CLAIM,
    name: "a check with something unread still dates itself as the reading",
    file: "src/app.ts",
    from: '  const lead = count === 0\n    ? (at === "" ? CERT_COPY.checkedReadUnknown : CERT_COPY.checkedRead + at)\n    : (at === "" ? CERT_COPY.checkedUnreadUnknown : CERT_COPY.checkedUnread + at);',
    to: '  const lead = at === "" ? CERT_COPY.checkedReadUnknown : CERT_COPY.checkedRead + at;',
    case: "app",
  },
  {
    claim: FAILED_UPDATE_CLAIM,
    name: "a failed update is not a state this reader knows, so the document reads unreadable",
    file: "src/server.ts",
    from: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "fell_back", "chain_unapproved"];',
    to: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "fell_back", "chain_unapproved"];',
    case: "updatesRestart",
  },
  {
    claim: FAILED_UPDATE_CLAIM,
    name: "a failed update falls through to the offer it keeps staged",
    file: "src/app.ts",
    from: '  if (attemptEnded(view) || platformFailed !== null) {',
    to: '  if ((attemptEnded(view) || platformFailed !== null) && view.running === "") {',
    case: "app",
  },
  {
    claim: FAILED_UPDATE_CLAIM,
    name: "a tap's promise about the piercloud outlives the document it was made against",
    file: "src/app.ts",
    from: '  if (stamp !== "" && stamp === promise.stamp) return message;',
    to: '  if (stamp !== "") return message;',
    case: "app",
  },
  {
    claim: UPDATES_PAGE_TAP_LINE_CLAIM,
    name: "the Updates page draws the tap's own words, so they outlive the run they were made against",
    file: "src/app.ts",
    from: "  const tapLine = tapMessageStands(message, promise, view);",
    to: "  const tapLine = message;",
    case: "app",
  },
  {
    claim: FAILED_UPDATE_CLAIM,
    name: "a tap the piercloud did not carry out goes back to silence",
    file: "src/app.ts",
    from: "  return tapFollowUp(promise, view);",
    to: '  return "";',
    case: "app",
  },
  {
    claim: FAILED_UPDATE_CLAIM,
    name: "a restart the document never recorded reads as carried out",
    file: "src/app.ts",
    from: '    if (last !== null && last.action === "restart") return "";',
    to: '    if (last !== null) return "";',
    case: "app",
  },
  {
    claim: READ_GAP_CLAIM,
    name: "a rejected read replaces the card with the unreadable sentence",
    file: "src/app.ts",
    // THE ANCHOR MOVED WITH THE READ'S OWN WINDOW (lane canary-ux, 2026-12-19): the
    // rejected-read arm now carries the failed-read count that ends "still reading",
    // so the bytes this mutant rewrites are the same arm, one field longer.
    from: '    return { ...had, reading: true, failure: readFailure(error),',
    to: '  if (doc === null || doc === undefined || typeof doc !== "object") {\n    return { view: { state: "unreadable", offers: [], restart_owed: false }, known: had.known, reading: true, failure: "" };\n  }',
    case: "app",
  },
  {
    claim: READ_GAP_CLAIM,
    name: "an unreadable answer ends a run the card last saw in flight, so it stops reading",
    file: "src/app.ts",
    from: "  return Math.max(tick(read.view), tick(read.known), retrying);",
    to: "  return tick(read.view);",
    case: "app",
  },
  {
    claim: READ_GAP_CLAIM,
    name: "a card whose first read failed waits for a reload instead of reading again",
    file: "src/app.ts",
    from: "  const retrying = read.reading === true ? APPLY_POLL_MS : 0;",
    to: "  const retrying = 0;",
    case: "app",
  },
  {
    claim: READ_GAP_CLAIM,
    name: "the card stops saying it is still reading",
    file: "src/app.ts",
    from: "  stillReading: \"Still reading your piercloud's updates…\",",
    to: '  stillReading: "",',
    case: "app",
  },
  {
    claim: FAILED_STEP_CLAIM,
    name: "the detail hands the owner the task its converge stopped at",
    file: "src/app.ts",
    from: '  return [plain, failureInstant(view)].filter((part: any) => part !== "").join(" ");',
    to: '  const task = view !== null && view !== undefined && view.converge !== null && typeof view.converge === "object" && typeof view.converge.task === "string" ? view.converge.task : "";\n  return [plain, task === "" ? "" : "The update stopped at one step: " + task + ".", failureInstant(view)].filter((part: any) => part !== "").join(" ");',
    case: "updatesStoppedTask",
  },
  {
    claim: FAILED_STEP_CLAIM,
    name: "a pass the slice's own record has moved past is still said to have changed nothing",
    file: "src/app.ts",
    // It read `if (convergeRecordedLater(view)) {` until NEW-75-A collapsed that arm into the
    // one sentence: the fact is now the partial clause's, and this mutant says the clause is
    // never drawn -- so the pass the record saw leaves no trace on the card at all. Its case
    // moved with the fact: updatesStoppedTask's slice also carries the ring's own partial=yes,
    // so only the case whose partial comes from the pass alone can see this.
    from: '  return convergeRecordedLater(view) || (partial !== "" && sameRelease(partial, attempted));',
    to: '  return partial !== "" && sameRelease(partial, attempted);',
    case: "updatesFailStory",
  },
  {
    claim: ONE_INSTANT_CLAIM,
    name: "the card dates a failed install by the moment its run began",
    file: "src/app.ts",
    from: '    const dated = convergeFailureSaid(view);',
    to: '    const dated = typeof last.at === "string" ? updateWhen(last.at) : "";',
    case: "updatesFailedInstant",
  },
  {
    claim: ONE_INSTANT_CLAIM,
    name: "the release whose pass ran and stopped is not read, so nothing was left switched off",
    file: "src/server.ts",
    from: '      (view as any).partial = await convergePartial(view.running);',
    to: '      (view as any).partial = "";',
    case: "updatesFailedRecord",
  },
  {
    claim: ONE_INSTANT_CLAIM,
    name: "home drops the failure its own card is still printing",
    file: "src/app.ts",
    from: '  if (lastFailed !== null && lastFailed.outcome === "failed" && updateLastLine(view) !== "") {',
    to: '  if (lastFailed !== null && lastFailed.outcome === "failed" && updateLastLine(view) !== "" && false) {',
    case: "updatesFailedInstant",
  },
  {
    claim: ONE_INSTANT_CLAIM,
    name: "the release taken back over a failed attempt says only that it did not install",
    file: "src/app.ts",
    from: '    const takenBack = withdrawalOverFailure(view);',
    to: '    const takenBack = "";',
    case: "updatesFailedInstant",
  },
  {
    claim: ONE_INSTANT_CLAIM,
    name: "a superseded failure is dated by its run's start again",
    file: "src/app.ts",
    from: 'UPDATE_COPY.lastFailedSuperseded(last.version, convergeFailureSaid(view))),',
    to: 'UPDATE_COPY.lastFailedSuperseded(last.version, updateWhen(last.at))),',
    case: "updatesSupersededFailure",
  },
  {
    claim: FAILED_STEP_CLAIM,
    name: "an attempt whose run was killed reads as a run that refused",
    file: "src/app.ts",
    from: '    + (version === "" ? "the new version" : "version " + version) + " was interrupted before it finished"',
    to: '    + (version === "" ? "the new version" : "version " + version) + " did not finish"',
    case: "app",
  },
  {
    claim: FAILED_STEP_CLAIM,
    name: "the document's own word for a killed run is dropped, so the card cannot say it",
    file: "src/server.ts",
    from: '      outcome: ["applied", "failed", "interrupted", "restarted", "restarting"].includes(lastRaw.outcome) ? lastRaw.outcome : "",',
    to: '      outcome: ["applied", "failed", "restarted", "restarting"].includes(lastRaw.outcome) ? lastRaw.outcome : "",',
    case: "updatesRestart",
  },
  {
    claim: STOPPED_TASK_CLAIM,
    name: "the class the reason file carries is drawn as the step over the task the pass named",
    file: "src/server.ts",
    from: "  if (stopped !== null) {",
    to: "  if (stopped !== null && reason === null) {",
    case: "updatesStoppedTask",
  },
  {
    claim: STOPPED_TASK_CLAIM,
    name: "the only instant the card has is the start, and it is drawn as the failure",
    file: "src/app.ts",
    from: '  return said === "" ? "" : UPDATE_COPY.startedAt(said);',
    to: '  return said === "" ? "" : UPDATE_COPY.failedAt(said);',
    case: "updatesStoppedTask",
  },
  {
    claim: STOPPED_TASK_CLAIM,
    name: "a stop recorded before the attempt began is drawn under this attempt",
    file: "src/app.ts",
    from: "  if (!Number.isFinite(pressed) || at < pressed) return \"\";",
    to: "  if (!Number.isFinite(pressed)) return \"\";",
    case: "updatesStoppedTask",
  },
  {
    claim: STOPPED_TASK_CLAIM,
    name: "a record that names no task borrows the class standing beside it",
    file: "src/server.ts",
    from: '    if (!stopped[2].trim().startsWith("unknown")) ({ task, role } = convergeTaskSplit(stopped[2]));',
    to: '    if (!stopped[2].trim().startsWith("unknown") || reason !== null) ({ task, role } = convergeTaskSplit(stopped[2]));',
    case: "updatesStoppedTask",
  },
  {
    claim: FAILED_STEP_CLAIM,
    name: "a converge record about another release answers for this one",
    file: "src/server.ts",
    from: '  if (failed !== null && version !== "" && [failed[2], failed[3], failed[4]].join(".") !== version) return null;',
    to: '  if (failed !== null && version !== "" && false) return null;',
    case: "updatesRestart",
  },
  {
    claim: OS_PACKAGES_CLAIM,
    name: "the release sentence says your piercloud is up to date beside the packages",
    file: "src/app.ts",
    from: '  upToDate: (version: any) => "Your piercloud runs version " + version + ", the current release. Operating system packages are a separate thing.",',
    to: '  upToDate: (version: any) => "Your piercloud runs version " + version + ". It is up to date.",',
    case: "app",
  },
  {
    claim: OS_PACKAGES_CLAIM,
    name: "the security count promises the install with automatic updates turned off",
    file: "src/app.ts",
    from: '    if (unattended === false) return head;',
    to: '    if (unattended === false) return head + " Your piercloud installs them by itself, usually within a day.";',
    case: "app",
  },
  {
    // W4: the pill's own answer. With the waiting detail taken away the headline is all
    // the home has, and it says "everything" over a machine that is waiting.
    claim: HOME_PACKAGES_CLAIM,
    name: "the packages waiting are dropped, so the pill says everything is up to date",
    file: "src/app.ts",
    from: "  const waiting = patchWaitingLines(view.patch);",
    to: "  const waiting: string[] = [];",
    case: "app",
  },
  {
    // ... and with the count on its own it is the pill's sentence, not the card's: two
    // surfaces for one fact is exactly what the owner reported on 2026-12-18.
    claim: HOME_PACKAGES_CLAIM,
    name: "the pill invents its own sentence for the count the card draws",
    file: "src/app.ts",
    from: "      detail: waiting.join(\" \"),",
    to: "      detail: \"Some updates are waiting.\",",
    case: "app",
  },
  {
    claim: RESTART_NAMES_CLAIM,
    name: "the restart line leaves out which update it is for",
    file: "src/app.ts",
    from: "  if (names.length === 0) return said;",
    to: "  return said;",
    case: "app",
  },
  {
    claim: RESTART_NAMES_CLAIM,
    name: "whatever the updater wrote as a package name reaches the card",
    file: "src/server.ts",
    from: '.filter((name: any) => typeof name === "string" && /^[a-z0-9][a-z0-9+.-]{0,63}$/.test(name)).slice(0, 64),',
    to: ".slice(0, 64),",
    case: "updatesClock",
  },
  {
    claim: READ_DEADLINE_CLAIM,
    name: "a read that never answered is called the agent's own fault",
    file: "src/app.ts",
    from: '  return code === "agent-unreachable" || name === "AgentUnreachable" ? "agent" : "reading";',
    to: '  return code === "agent-unreachable" || name === "AgentUnreachable" || code === "read-timeout" ? "agent" : "reading";',
    case: "updatesReadDeadline",
  },
  {
    claim: STAMP_WINDOW_CLAIM,
    name: "the page draws an instant from outside the tree's window as a date",
    file: "src/app.ts",
    from: '  if (parsed < WHEN_FIRST_MS || parsed >= WHEN_LAST_MS) return "";',
    to: '  if (false) return "";',
    case: "updatesClock",
  },
  {
    claim: STAMP_WINDOW_CLAIM,
    name: "the server publishes an instant from outside the tree's window as one",
    file: "src/server.ts",
    from: '  if (at < RUN_STAMP_FIRST_MS || at >= RUN_STAMP_LAST_MS) return "";',
    to: '  if (false) return "";',
    case: "updatesClock",
  },
  {
    claim: OS_PACKAGES_CLAIM,
    name: "the other count loses what it is, so the two counts read two ways",
    file: "src/app.ts",
    from: '      return head + (one\n        ? " It is an operating system package that is not a security fix. It comes with a new piercloud version."\n        : " They are operating system packages that are not security fixes. They come with a new piercloud version.");',
    to: '      return head;',
    case: "app",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "only the restart's own record counts as an update that happened",
    file: "src/app.ts",
    from: '  } else if (last !== null && last.version === running && last.outcome === "applied") {\n    at = last.at;',
    to: '  } else if (last !== null && last.version === running && last.outcome === "applied" && false) {\n    at = last.at;',
    case: "app",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "the restart that finished the update is never said",
    file: "src/app.ts",
    from: '    && (last.outcome === "restarting" || last.outcome === "restarted") && view.restart_owed !== true) {',
    to: '    && (last.outcome === "restarting" || last.outcome === "restarted") && false) {',
    case: "app",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "a record about another release reads as news about the one that runs",
    file: "src/app.ts",
    from: '  } else if (last !== null && last.version === running && last.outcome === "applied") {',
    to: '  } else if (last !== null && last.outcome === "applied") {',
    case: "app",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "an install under way is news about the one before it",
    file: "src/app.ts",
    from: '  if (view.state !== "up_to_date") return null;',
    to: '  if (view.state === "unreadable") return null;',
    case: "app",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "an update the updater no longer keeps is still news",
    file: "src/app.ts",
    from: 'const UPDATE_NEWS_KEEP_MS = 72 * 3600 * 1000;',
    to: 'const UPDATE_NEWS_KEEP_MS = 72 * 86400 * 1000;',
    case: "app",
  },
  {
    claim: READER_ZONE_CLAIM,
    name: "a stamp that lost its zone is read as the reader's local hour",
    file: "src/app.ts",
    from: '  const parsed = updateInstant(value);',
    to: '  const parsed = typeof value === "string" ? Date.parse(value) : NaN;',
    case: "updatesReaderZone",
  },
  {
    claim: READER_ZONE_CLAIM,
    name: "the restart block speaks the browser's locale clock again",
    file: "src/app.ts",
    from: '  const clock = updateClock(when);\n  if (days === 0) return (when.getHours() >= 17 ? "tonight at " : "today at ") + clock;',
    to: '  const clock = when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });\n  if (days === 0) return (when.getHours() >= 17 ? "tonight at " : "today at ") + clock;',
    case: "updatesReaderZone",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "the instant loses the record's own zone and says the browser's",
    file: "src/app.ts",
    from: '  if (days === 0) return "today at " + clock;',
    to: '  if (days === 0) return "today at " + when.toLocaleTimeString();',
    case: "app",
  },
  {
    claim: RELEASE_LINE_CLAIM,
    name: "the release line and the up-to-date sentence are drawn together again",
    file: "src/app.ts",
    from: '  if (text !== "") lines.push({ text, at: "", summary: "" });',
    to: '  lines.push({ text: UPDATE_COPY.upToDate(running), at: "", summary: "" });\n  lines.push({ text: UPDATE_COPY.running(running), at: "", summary: "" });',
    case: "app",
  },
  {
    // THE SAME CLAIM, THE OTHER WAY (user walk 2026-12-20, run 41): the news says
    // "Updated to 0.3.175 today at 15:54, from 0.3.170." and the line under it opens
    // with the same number, so the card says the release twice in a row.
    claim: RELEASE_LINE_CLAIM,
    name: "the news names the release and the line under it names it again",
    file: "src/app.ts",
    // The anchor moved with lane stale-dates' restart line (2026-12-22): the flag now names BOTH
    // sentences that already carry the release (the news and the restart that finished it).
    from: '  const namedByNews = news !== null || restarted !== null;',
    to: '  const namedByNews = false;',
    case: "app",
  },
  {
    claim: RELEASE_LINE_CLAIM,
    name: "an update that waits for the person is not the current release",
    file: "src/app.ts",
    from: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)\n    && platformUpdating(view) === null && !sliceInstallRunning(view) && !fellBack',
    to: '  const text = view.state === "up_to_date"',
    case: "app",
  },
  {
    claim: HOME_VERSION_CLAIM,
    name: "the home card says it is up to date without naming the release it runs",
    file: "src/app.ts",
    from: '  return { headline: PIERCLOUD_COPY.homeUpToDate(running), action: null };',
    to: '  return { headline: PIERCLOUD_COPY.homeUpToDate(""), action: null };',
    case: "app",
  },
  {
    claim: HOME_VERSION_CLAIM,
    name: "an own build's patch suffix is tidied away, so the card names a release the piercloud does not run",
    file: "src/app.ts",
    from: '    ? "Everything is up to date. Version " + version + "."\n    : "Everything is up to date.",',
    to: '    ? "Everything is up to date. Version " + version.replace(/\\d{3}$/, "") + "."\n    : "Everything is up to date.",',
    case: "app",
  },
  {
    claim: HOME_VERSION_CLAIM,
    name: "a document that names no version gets one invented for it",
    file: "src/app.ts",
    from: '    : "Everything is up to date.",',
    to: '    : "Everything is up to date. Version 0.0.1.",',
    case: "app",
  },
  {
    claim: RELEASE_LINE_CLAIM,
    name: "the news goes under the release line instead of first",
    file: "src/app.ts",
    // The anchor moved with lane stale-dates' restart line (2026-12-22): the update-that-happened
    // line (the restart's record where one stands, the news otherwise) is still pushed FIRST, before
    // the sentence about the release this piercloud runs.
    from: '  if (restarted !== null) lines.push(restarted);\n  else if (news !== null) lines.push(news);',
    to: '',
    case: "app",
  },
  {
    claim: UPDATE_LOG_LINE_CLAIM,
    name: "an outcome this build cannot name falls through to the updater's log line",
    file: "src/app.ts",
    from: '  if (last.outcome === "failed" || last.outcome === "interrupted") {\n    return typeof last.detail === "string" ? last.detail : "";\n  }\n  return "";',
    to: '  return typeof last.detail === "string" ? last.detail : "";',
    case: "app",
  },
  {
    claim: UPDATE_LOG_LINE_CLAIM,
    name: "a restart that is not owed still says when it was asked for",
    file: "src/app.ts",
    from: '    return view.restart_owed === true ? UPDATE_COPY.lastRestarted(when) : "";',
    to: '    return UPDATE_COPY.lastRestarted(when);',
    case: "app",
  },
  {
    claim: UPDATE_LOG_LINE_CLAIM,
    name: "the update that just happened is also drawn as the last one",
    file: "src/app.ts",
    from: '    return updateNews(view, now) === null ? UPDATE_COPY.lastApplied(last.version, when) : "";',
    to: '    return UPDATE_COPY.lastApplied(last.version, when);',
    case: "app",
  },
  {
    claim: CHAIN_CLAIM,
    name: "a chain the updater could not prove reads as an update",
    file: "src/app.ts",
    from: '    if (updated.chain !== "confirmed") return null;',
    to: '    if (false) return null;',
    case: "app",
  },
  {
    claim: CHAIN_CLAIM,
    name: "a weaker record claims the update the proven chain refused",
    file: "src/app.ts",
    from: '    if (updated.chain !== "confirmed") return null;',
    to: '    if (updated.chain !== "confirmed") { at = updated.at; } else {',
    case: "app",
  },
  {
    claim: CHAIN_CLAIM,
    name: "the finished update's own from is ignored in favour of nothing",
    file: "src/app.ts",
    from: '  const namedFrom = instantFromFinished && typeof updated.from_version === "string" && updated.from_version !== ""\n    ? updated.from_version\n    : restart !== null && typeof restart.from_version === "string" ? restart.from_version : "";',
    to: '  const namedFrom = restart !== null && typeof restart.from_version === "string" ? restart.from_version : "";',
    case: "app",
  },
  {
    claim: CHAIN_CLAIM,
    name: "the chain is passed through unread, so a word nobody knows reads as proof",
    file: "src/server.ts",
    from: '    chain: UPDATED_CHAINS.includes(updated.chain) ? updated.chain : "",',
    to: '    chain: updated.chain,',
    case: "updatesRestart",
  },
  {
    claim: CHAIN_CLAIM,
    name: "the release an update came from is passed through unread",
    file: "src/server.ts",
    from: '    from_version: updateVersion(updated.from_version),',
    to: '    from_version: updated.from_version,',
    case: "updatesRestart",
  },
  {
    claim: UPDATE_LOG_LINE_CLAIM,
    name: "the document's own word for a restart under way is dropped again",
    file: "src/server.ts",
    from: '      outcome: ["applied", "failed", "interrupted", "restarted", "restarting"].includes(lastRaw.outcome) ? lastRaw.outcome : "",',
    to: '      outcome: ["applied", "failed", "interrupted", "restarted"].includes(lastRaw.outcome) ? lastRaw.outcome : "",',
    case: "updatesRestart",
  },
  {
    claim: UPDATE_NEWS_CLAIM,
    name: "the release an update came from is passed through unread",
    file: "src/server.ts",
    from: '  const fromVersion = updateVersion(restart.from_version);',
    to: '  const fromVersion = restart.from_version;',
    case: "updatesRestart",
  },
  {
    claim: AGENT_ABSENT_CLAIM,
    name: "the card cannot name an agent that is not there, so it says nothing useful",
    file: "src/app.ts",
    from: '  return code === "agent-unreachable" || name === "AgentUnreachable" ? "agent" : "reading";',
    to: '  return "reading";',
    case: "app",
  },
  {
    claim: AGENT_ABSENT_CLAIM,
    name: "the card guesses the agent is at fault from an error it cannot name",
    file: "src/app.ts",
    from: '  return code === "agent-unreachable" || name === "AgentUnreachable" ? "agent" : "reading";',
    to: '  return "agent";',
    case: "app",
  },
  {
    claim: AGENT_ABSENT_CLAIM,
    name: "the agent's sentence loses its words",
    file: "src/app.ts",
    from: "  agentNotRunning: \"Your piercloud's agent is not running. Your updates show again when it is back; if it does not come back, restart your piercloud from your piercloud page in the console.\",",
    to: '  agentNotRunning: "",',
    case: "app",
  },
  {
    claim: AGENT_ABSENT_CLAIM,
    name: "the chat is handed the transport's own words again",
    file: "src/host.ts",
    from: '  const error: any = new Error(AGENT_COPY.notRunning);',
    to: '  const error: any = new Error("pc-agentd connection failed");',
    // The ever-ready start (cases.startWait's (d)) is the one the changed file answers with THIS
    // sentence: a start over an agent that has never been up ends in the start's own words instead
    // (2026-12-25), which cases.agentGone holds.
    case: "startWait",
  },
  {
    claim: COPY_CLAIM,
    name: "an em dash returns to the card copy",
    file: "src/app.ts",
    from: "No blocked requests in the last 30 days.",
    to: "No blocked requests \u2014 in the last 30 days.",
    case: "app",
  },
  {
    claim: AGENT_FORK_CLAIM,
    name: "the chat stays in the empty conversation",
    file: "src/host.ts",
    from: "  followConversation(threadId, record, result.conversation);",
    to: "",
    case: "agentForkFollowsItsConversation",
  },
  {
    claim: AGENT_FORK_CLAIM,
    name: "a fork whose first message failed is not found again",
    file: "src/host.ts",
    from: "  followConversation(threadId, record, now.conversation);",
    to: "",
    case: "agentForkFollowsItsConversation",
  },
  {
    claim: REQUEST_ID_CLAIM,
    name: "requestId replaced by a random id",
    file: "src/host.ts",
    from: "    conversation: record.conversation, requestId: clientRequestId, text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    to: "    conversation: record.conversation, requestId: \"random-\" + String(Math.random()), text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    case: "bridge",
  },
  {
    claim: REQUEST_ID_CLAIM,
    name: "requestId dropped",
    file: "src/host.ts",
    from: "    conversation: record.conversation, requestId: clientRequestId, text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    to: "    conversation: record.conversation, requestId: \"dropped\", text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    case: "bridge",
  },
  {
    claim: KEY_CLAIM,
    name: "model.set returns the key",
    file: "src/server.ts",
    from: "return { kv_version: answer.kv_version };",
    to: "return { kv_version: answer.kv_version, key: input.key };",
    case: "server",
  },
  {
    claim: KEY_CLAIM,
    name: "a relay refusal carries the key",
    file: "src/server.ts",
    // The key travels on the body object model.set builds (account_id joins it
    // only for the rows the relay marks account_required), so the anchor is the
    // call on that body, not the whole expression it used to be spelled as.
    from: "const answer: any = await adminRequest(\"PUT\", \"/v1/model\", JSON.stringify(body));",
    to: "const answer: any = await adminRequest(\"PUT\", \"/v1/model\", JSON.stringify(body)).catch((error) => { throw new Error(error.message + \" (key \" + input.key + \")\"); });",
    case: "serverRefusal",
  },
  {
    claim: DECODE_CLAIM,
    name: "duplicate-key check removed",
    file: "src/host.ts",
    from: "if (top.keys.has(key)) throw new Error(\"duplicate key in frame\");",
    to: "if (false) throw new Error(\"duplicate key in frame\");",
    case: "refuseBadFrame",
  },
  {
    claim: CAP_CLAIM,
    name: "size cap raised past the schema's",
    file: "src/host.ts",
    from: "const MAX_FRAME = 1024 * 1024;",
    to: "const MAX_FRAME = 2 * 1024 * 1024;",
    case: "schema",
  },
  {
    claim: FORM_CLAIM,
    name: "a model.read rpc method added",
    file: "src/server.ts",
    from: "const contract = {",
    to: "const contract = {\n  \"model.read\": { input: emptyInput, output: statusOutput },",
    case: "server",
  },
  {
    claim: LIST_CLAIM,
    name: "the provider list spreads the relay's rows",
    file: "src/server.ts",
    from: "    .map((row) => ({\n      id: typeof row.id === \"string\" ? row.id : \"\",\n      label: typeof row.label === \"string\" ? row.label : \"\",\n      custom,",
    to: "    .map((row) => ({\n      ...row,\n      id: typeof row.id === \"string\" ? row.id : \"\",\n      label: typeof row.label === \"string\" ? row.label : \"\",\n      custom,",
    case: "server",
  },
  {
    claim: FORM_CLAIM,
    name: "the status view spreads the relay's answer",
    file: "src/server.ts",
    from: "  return {\n    provider: typeof answer.provider",
    to: "  return {\n    ...answer,\n    provider: typeof answer.provider",
    case: "server",
  },
  {
    claim: STREAM_CLAIM,
    name: "one subscription slot (a new watch drops the old one)",
    file: "src/host.ts",
    from: "  state.client.subscribe(watchId, (frame: any) => {",
    to: "  state.client.subscribers.clear();\n  state.client.subscribe(watchId, (frame) => {",
    case: "concurrent",
  },
  {
    claim: STREAM_CLAIM,
    name: "every frame delivered to every subscription",
    file: "src/host.ts",
    from: "      const handler = this.subscribers.get(frame.watch);\n      if (handler) handler(frame);",
    to: "      for (const handler of this.subscribers.values()) handler(frame);",
    case: "concurrent",
  },
  {
    claim: WIRE_CLAIM,
    name: "the protocol version drifts",
    file: "src/host.ts",
    from: "const PROTOCOL = \"pc-agent/1\";",
    to: "const PROTOCOL = \"pc-agent/9\";",
    case: "schema",
  },
  {
    claim: WIRE_CLAIM,
    name: "a request frame grows an unknown field",
    file: "src/host.ts",
    from: "    conversation: record.conversation, requestId: clientRequestId, text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    to: "    conversation: record.conversation, requestIdX: clientRequestId, text, ...(space === undefined ? {} : { space }), ...choiceFields(options),",
    case: "schema",
  },
  {
    claim: GRAMMAR_CLAIM,
    name: "the text delta rides the wrong channel",
    file: "src/host.ts",
    from: "channel: \"agentMessage\",",
    to: "channel: \"assistantMessage\",",
    case: "bridge",
  },
  {
    claim: GRAMMAR_CLAIM,
    name: "the text delta carries a key of its own",
    file: "src/host.ts",
    from: "kind: \"item.textDelta\",\n        key: turn.itemKey,",
    to: "kind: \"item.textDelta\",\n        key: { providerItemId: \"drifted\" },",
    case: "bridge",
  },
  {
    claim: RESUME_CLAIM,
    name: "the dropped connection is never resumed",
    file: "src/host.ts",
    from: "  for (const threadId of [...state.watches.keys()]) resumeWatch(threadId);",
    to: "  void 0;",
    case: "resume",
  },
  {
    claim: PROVIDER_CLAIM,
    name: "the provider name is not validated",
    file: "src/server.ts",
    from: "if (!PROVIDER_PATTERN.test(value.provider)) return \"provider must be a relay provider name\";",
    to: "if (false) return \"provider must be a relay provider name\";",
    case: "providerInput",
  },
  {
    claim: MODELS_CLAIM,
    name: "the reasoning effort goes back to a bare string array",
    file: "src/host.ts",
    from: "supportedReasoningEfforts: [{",
    to: "supportedReasoningEfforts: [\"none\"], removedEfforts: [{",
    case: "models",
  },
  {
    claim: MODELS_CLAIM,
    name: "the catalog's selected-only list is not a list",
    file: "src/host.ts",
    from: "selectedOnlyModels: [],",
    to: "selectedOnlyModels: null,",
    case: "models",
  },
  {
    claim: WATCHEND_CLAIM,
    name: "the watchEnd frame is read and the watch kept open",
    file: "src/host.ts",
    from: "if (frame.done === true) { stopWatch(threadId); return; }",
    to: "if (frame.done === true) { return; }",
    case: "frames",
  },
  {
    claim: TOOL_CLAIM,
    name: "tool.interrupted is dropped",
    file: "src/host.ts",
    from: "case \"tool.interrupted\": {",
    to: "case \"tool.interruptedX\": {",
    case: "frames",
  },
  {
    claim: REFUSAL_CLAIM,
    name: "a daemon refusal resolves as a success",
    file: "src/host.ts",
    from: "if (frame.ok === true) resolve(frame.result ?? {});",
    to: "if (true) resolve(frame.result ?? {});",
    case: "refusal",
  },
  {
    claim: DECODE_CLAIM,
    name: "the duplicate-key check compares the raw key text",
    file: "src/host.ts",
    from: "        let key;\n        try {\n          key = JSON.parse(text.slice(start, i));\n        } catch {\n          throw new Error(\"frame is not valid JSON\");\n        }\n",
    to: "        const key = text.slice(start + 1, i - 1);\n",
    case: "refuseEscapedKey",
  },
  {
    claim: TIMEOUT_CLAIM,
    name: "the request bound is infinite",
    file: "src/host.ts",
    from: "const REQUEST_TIMEOUT_MS = 5000;",
    to: "const REQUEST_TIMEOUT_MS = 2147483647;",
    case: "timeout",
  },
  {
    claim: TIMEOUT_CLAIM,
    name: "the handshake accepts any proto",
    file: "src/host.ts",
    from: "if (result.proto !== 1) throw new Error(\"pc-agentd does not speak pc-agent/1: hello answered an unexpected proto\");",
    to: "if (false) throw new Error(\"pc-agentd does not speak pc-agent/1: hello answered an unexpected proto\");",
    case: "timeout",
  },
  // V14 : the card's read never invents an answer.
  {
    claim: SEEN_CLAIM,
    name: "an unreadable snapshot is reported as an empty list",
    file: "src/server.ts",
    from: '  if (snapshot === undefined || typeof snapshot !== "object" || Array.isArray(snapshot)) return unavailable("unreadable_snapshot");',
    to: '  if (snapshot === undefined || typeof snapshot !== "object" || Array.isArray(snapshot)) return { ...unavailable("unreadable_snapshot"), state: "empty", stale: false };',
    case: "seen",
  },
  {
    claim: SEEN_CLAIM,
    name: "a failed fetch is not stale",
    file: "src/server.ts",
    from: '  view.stale = stringField(doc.last_error) !== "" || !Number.isFinite(fetched) || now - fetched > SEEN_STALE_MS;',
    to: '  view.stale = !Number.isFinite(fetched);',
    case: "seen",
  },
  {
    claim: SEEN_CLAIM,
    name: "a missing snapshot reads as an empty answer",
    file: "src/server.ts",
    from: '  if (snapshot === null) return { ...unavailable("never_fetched"), state: "never_fetched" };',
    to: '  if (snapshot === null) return { ...unavailable("never_fetched"), state: "empty" };',
    case: "seen",
  },
  {
    claim: SEEN_CLAIM,
    name: "a rows answer with no rows reads as a blank card",
    file: "src/server.ts",
    from: '  if (doc.state === "rows" && rows.length === 0) return unavailable("unreadable_snapshot");\n',
    to: "",
    case: "seen",
  },
  {
    claim: SEEN_CLAIM,
    name: "a row whose at is not a stamp is grouped out of the card",
    file: "src/server.ts",
    from: '  if (!STAMP_RE.test(out.at) || out.address === "" || !out.path.startsWith("/") || out.action !== "block") return null;',
    to: '  if (out.address === "" || out.action !== "block") return null;',
    case: "seen",
  },
  {
    // The O_NONBLOCK bit itself cannot be mutated here: without it the case's
    // read genuinely blocks, and a child killed by the bound proves nothing
    // (measured on r2 of #461 — the case printed "got blocked, want
    // unavailable" and then never exited). The state branch it feeds is what a
    // mutant can redden, so that is what this pins.
    claim: SEEN_CLAIM,
    name: "a non-regular file at the snapshot path reads as never_fetched",
    file: "src/server.ts",
    from: "    if (!info.isFile() || info.size > SEEN_MAX) return undefined;",
    to: "    if (!info.isFile()) return null;\n    if (info.size > SEEN_MAX) return undefined;",
    case: "seen",
  },
  {
    claim: SEEN_DISCLOSURE_CLAIM,
    name: "a disclosure the owner never approved is passed through",
    file: "src/server.ts",
    from: '  if (view.disclosure !== "" && view.disclosure !== SEEN_DISCLOSURE) return unavailable("unreadable_snapshot");\n  if (doc.state !== "unavailable" && view.disclosure !== SEEN_DISCLOSURE) return unavailable("unreadable_snapshot");\n',
    to: '  if (doc.state !== "unavailable" && view.disclosure === "") return unavailable("unreadable_snapshot");\n',
    case: "seen",
  },
  {
    claim: SEEN_DISCLOSURE_CLAIM,
    name: "the card prints the snapshot's disclosure instead of the approved line",
    file: "src/app.ts",
    from: '  const model: any = { lines: [], groups: [], asOf: "", disclosure: CARD_COPY.disclosure };',
    to: '  const model = { lines: [], groups: [], asOf: "", disclosure: typeof view.disclosure === "string" ? view.disclosure : "" };',
    case: "app",
  },
  // Y2: the freshness line and every request row print the owner's clock.
  {
    claim: SEEN_CLOCK_CLAIM,
    name: "the freshness line draws the raw stamp the snapshot carried",
    file: "src/app.ts",
    from: '    const stamp = when(view.as_of);\n    if (stamp !== "") model.asOf = CARD_COPY.asOf(stamp);',
    to: '    model.asOf = CARD_COPY.asOf(String(view.as_of));',
    case: "app",
  },
  {
    claim: SEEN_CLOCK_CLAIM,
    name: "a request row draws its raw instant again",
    file: "src/app.ts",
    from: '  const at = when(object.at);',
    to: '  const at = typeof object.at === "string" ? object.at : "";',
    case: "app",
  },
  // Y1: the paint, the memory, the bound, and the claim the memory cannot earn.
  {
    claim: CERT_PAINT_CLAIM,
    name: "a remembered document earns the strong claim",
    file: "src/app.ts",
    from: '  if (drawn !== true) return false;\n',
    to: '',
    case: "app",
  },
  {
    claim: CERT_PAINT_CLAIM,
    name: "what the page last drew is not drawn again",
    file: "src/app.ts",
    from: '  if (narrowed !== null) certLastAnswer = narrowed;',
    to: '  if (narrowed === null) certLastAnswer = narrowed;',
    case: "app",
  },
  {
    claim: CERT_PAINT_CLAIM,
    name: "a remembered link is drawn without the server's own https rule",
    file: "src/app.ts",
    from: '  const subscribe = typeof url === "string" && url !== "" && url.length <= CERT_LINK_MAX && /^https:\\/\\/[^\\s]+$/.test(url)',
    to: '  const subscribe = typeof url === "string" && url !== "" ? { url } : null;',
    case: "app",
  },
  {
    claim: CERT_PAINT_CLAIM,
    name: "a remembered status that is not the server's document is drawn in part",
    file: "src/app.ts",
    from: '  if (status !== null && !certStatusShape(status)) return null;',
    to: '  if (status === "no document") return null;',
    case: "app",
  },
  {
    claim: CERT_PAINT_CLAIM,
    name: "a read that never answers is refused without naming itself",
    file: "src/app.ts",
    from: '  const said = typeof what === "string" && what !== "" ? what : "the read";',
    to: '  const said = "the read";',
    case: "app",
  },
  {
    claim: SEEN_COPY_CLAIM,
    name: "the timestamp line carries the window again",
    file: "src/app.ts",
    from: '  asOf: (asOf: any) => "Checked up to " + asOf + ", refreshed about every 10 minutes",',
    to: '  asOf: (asOf) => "Checked up to " + asOf + ", refreshed about every 10 minutes" + " · 30 days",',
    case: "app",
  },
  {
    claim: SEEN_COPY_CLAIM,
    name: "the sampled note rides only the rows state",
    file: "src/app.ts",
    from: '  if (view.sampled === true || view.truncated === true || view.stale === true) model.lines.push(CARD_COPY.sampled);',
    to: '  if (view.state === "rows" && (view.sampled === true || view.truncated === true || view.stale === true)) model.lines.push(CARD_COPY.sampled);',
    case: "app",
  },
  {
    claim: SINGLE_FLIGHT_CLAIM,
    name: "the dial is not shared by concurrent requests",
    file: "src/host.ts",
    from: "    if (this.dialing !== null) return this.dialing.promise;\n",
    to: "",
    case: "singleFlight",
  },
  {
    claim: WATCH_REUSE_CLAIM,
    name: "every turn opens its own watch",
    file: "src/host.ts",
    from: "  if (watch.live) return watch.id;\n",
    to: "  if (false) return watch.id;\n",
    case: "watchReuse",
  },
  {
    claim: FRAME_CAP_CLAIM,
    name: "the prompt cap is the frame cap",
    file: "src/host.ts",
    from: "const MAX_TEXT_CHARS = 262144;",
    to: "const MAX_TEXT_CHARS = MAX_FRAME;",
    case: "frameCaps",
  },
  {
    claim: FRAME_CAP_CLAIM,
    name: "the id cap is the prompt cap",
    file: "src/host.ts",
    from: "const MAX_ID_CHARS = 256;",
    to: "const MAX_ID_CHARS = MAX_TEXT_CHARS;",
    case: "frameCaps",
  },
  {
    claim: REFUSAL_TEXT_CLAIM,
    name: "the relay's refusal body is forwarded",
    file: "src/server.ts",
    from: "          reject(new Error(\"the relay refused the request with status \" + String(res.statusCode)));",
    to: "          reject(new Error(parsed && parsed.error && typeof parsed.error.message === \"string\" ? parsed.error.message : \"the relay refused the request with status \" + String(res.statusCode)));",
    case: "serverRefusalText",
  },
  {
    claim: REASONING_CLAIM,
    name: "the catalog's reasoning effort goes back to none",
    file: "src/host.ts",
    from: 'reasoningEffort: "medium",',
    to: 'reasoningEffort: "none",',
    case: "models",
  },
  {
    claim: REASONING_CLAIM,
    name: "the catalog's default reasoning effort goes back to none",
    file: "src/host.ts",
    from: 'defaultReasoningEffort: "medium",',
    to: 'defaultReasoningEffort: "none",',
    case: "models",
  },
  {
    claim: REASONING_CLAIM,
    name: "the declaration goes back to none (the A14 400)",
    file: "src/server.ts",
    from: 'reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],',
    to: 'reasoningLevels: ["none"],',
    case: "server",
  },
  // pi's three choices for the branch a fork leaves (#17), on bb's own Fork
  // into new thread and Edit message.
  {
    // A fork at the last answer leaves nothing; asking there is noise.
    claim: FORK_CHOICE_CLAIM,
    name: "a fork that left nothing asks anyway",
    file: "src/host.ts",
    from: "if (Number.isInteger(result?.left) && result.left > 0) origin =",
    to: "if (true) origin =",
    case: "forkChoice",
  },
  {
    // The staged rewind is no thread anyone sees: a card there is lost, and the
    // real thread then never asks.
    claim: FORK_CHOICE_CLAIM,
    name: "the staged rewind asks instead of handing on",
    file: "src/host.ts",
    from: "  if (STAGED_REWIND.test(String(threadId))) {",
    to: "  if (false) {",
    case: "forkChoice",
  },
  {
    // The edited text runs before the person chose: a summary would land after
    // the turn it was meant for.
    claim: FORK_CHOICE_CLAIM,
    name: "the held turn does not wait for the choice",
    file: "src/host.ts",
    from: "          await choice.settled;\n",
    to: "",
    case: "forkChoice",
  },
  {
    // The summary must be of the branch the ORIGINAL source left, from its
    // point; the first fork has no branch after its tip.
    claim: FORK_CHOICE_CLAIM,
    name: "the summary fork names the first fork, not the source",
    file: "src/host.ts",
    from: "const frame: any = { conversation: origin.from,",
    to: "const frame: any = { conversation: state.threads.get(threadId)?.conversation ?? origin.from,",
    case: "forkChoice",
  },
  {
    // A summary bb is never told about: the thread keeps running on the fork
    // without it.
    claim: FORK_CHOICE_CLAIM,
    name: "the thread is not moved to the summarized fork",
    file: "src/host.ts",
    from: "      state.threads.set(threadId, record);\n      sendThreadIdentity(threadId, record.providerThreadId);\n    } catch (error: any) {\n      if (process.env.PC_AGENT_DEBUG) process.stderr.write(\"branch summary",
    to: "    } catch (error: any) {\n      if (process.env.PC_AGENT_DEBUG) process.stderr.write(\"branch summary",
    case: "forkChoice",
  },
  // --- t875: the pi install approval card, through pc-acts (2026-12-24) ---
  {
    // The door's answer decides whether anybody is asked. Without that rule a package pc-acts could not resolve (or
    // one pi could not load) would be put to the person as a question whose yes does nothing.
    claim: PI_DOOR_CLAIM,
    name: "a card is asked even when the door could not answer",
    file: "src/host.ts",
    from: "    if (looked.ok !== true) {",
    to: "    if (false) {",
    case: "piPackage",
  },
  {
    // The staging rule the door keeps is the one this side must not re-decide: a 0-byte answer, or a version npm
    // does not have, reads to the person as the door's own sentence.
    claim: PI_DOOR_CLAIM,
    name: "a door that answers no facts asks nobody, and says so",
    file: "src/host.ts",
    from: "    if (facts === null) {",
    to: "    if (false) {",
    case: "piPackage",
  },
  {
    // ONE id crosses: the answered record. Without it the door is handed a package, which is the opinion it exists
    // not to trust.
    claim: PI_RECORD_CLAIM,
    name: "the install names the package instead of the answered record",
    file: "src/host.ts",
    from: "      : await installPackage(record);",
    to: "      : await installPackage(facts.name + \"@\" + facts.version);",
    case: "piPackage",
  },
  {
    // A ceiling is a fact about size: without this case a package nothing looked inside was told its request was fine.
    claim: PI_TRUTH_CLAIM,
    name: "a package too big to read is told something is wrong with the request",
    file: "src/package-card.ts",
    from: '    case "too_big":',
    to: '    case "too_big_silent":',
    case: "piPackage",
  },
  {
    // A cut install the door sweeps up belongs to ANOTHER request: saying it in the install's words names a package
    // that was never approved and tells the person to remove the one they just asked for.
    claim: PI_TRUTH_CLAIM,
    name: "a cut install another request started is said in this package's words",
    file: "src/package-card.ts",
    from: '      return where === "install"\n        ? which + " did not install as you approved it.',
    to: '      return true\n        ? which + " did not install as you approved it.',
    case: "piPackage",
  },
  {
    // A door that died while installing may have written part of the package: the check's sentence is only true of a
    // door that died before anything was installed.
    claim: PI_TRUTH_CLAIM,
    name: "a door that died mid-install is said to have installed nothing",
    file: "src/package-card.ts",
    from: '      return where === "install"\n        ? "This piercloud\'s install service stopped answering',
    to: '      return false\n        ? "This piercloud\'s install service stopped answering',
    case: "piPackage",
  },
  {
    // THE FINGERPRINT IS OF WHAT A YES ACTS ON (main's condition, 2026-12-24): without the facts in the preimage, a
    // second show of one request with the same words and other bytes keeps the FIRST record's answer, so a card can
    // show a digest its record does not hold. run.ts now loads src/questions.ts from PC_PLUGIN_DIR, which is what
    // lets this one go red at all.
    claim: PI_RECORD_CLAIM,
    name: "the fingerprint is of the words only, so other bytes read as the same question",
    file: "src/questions.ts",
    from: 'update(JSON.stringify([question.kind, subject, lines, facts]))',
    to: 'update(JSON.stringify([question.kind, subject, lines]))',
    case: "piPackage",
  },
  {
    // A daemon that cannot carry the facts refuses the very frame the yes depends on: a card there is a question whose
    // answer lands nowhere (main's condition, 2026-12-24).
    claim: PI_DOOR_CLAIM,
    name: "a card is raised on an agent that cannot carry the facts",
    file: "src/host.ts",
    from: "    if (!state.client.answersQuestionFacts()) {",
    to: "    if (false) {",
    case: "piPackage",
  },
  {
    // A decline is the owner's answer, not a reason to ask the door anything.
    claim: PI_TRUTH_CLAIM,
    name: "a declined card asks the door to install anyway",
    file: "src/host.ts",
    from: "    if (!decision.approved) {\n      const sentence = decision.reason === \"decline\"",
    to: "    if (false) {\n      const sentence = decision.reason === \"decline\"",
    case: "piPackage",
  },
  {
    // An install that ran and did not finish is not "nothing happened": the sentence names what pi may now hold.
    claim: PI_TRUTH_CLAIM,
    name: "a failed install is answered as an install",
    file: "src/host.ts",
    from: "    if (installed.ok !== true) {",
    to: "    if (false) {",
    case: "piPackage",
  },
  {
    // The facts are the door's. Composed by this side they would be a guess about bytes it has never read.
    claim: PI_FACTS_CLAIM,
    name: "the card is drawn without the door's facts",
    file: "src/server.ts",
    from: "  const facts = packageFactsFrom(input);",
    to: "  const facts: any = null;",
    case: "piPackageCard",
  },
  {
    // The poll is what makes a card's ten minutes survivable: re-raising instead
    // is the shape whose answer dies with the client.
    claim: PI_CARD_CLAIM,
    name: "the poll re-raises the card instead of reading it",
    file: "src/host.ts",
    from: '        ? await pluginRpc(PLUGIN_ID, "pi.package.approvalState", { requestId }, PI_CARD_POLL_TIMEOUT_MS)',
    to: '        ? await pluginRpc(PLUGIN_ID, "pi.package.approval", input, PI_CARD_POLL_TIMEOUT_MS)',
    case: "piPackage",
  },
  {
    // One request is one card: without the record, the host's retry after a lost
    // answer would raise a second question about bytes the owner already saw.
    claim: PI_CARD_CLAIM,
    name: "a repeated raise draws a second card",
    file: "src/server.ts",
    from: "      const known = await piPackageCardFor(bb, input.requestId);\n      if (known !== null) return piPackageCardAnswer(input.requestId, known);",
    to: "      const known: any = null;\n      if (known !== null) return piPackageCardAnswer(input.requestId, known);",
    case: "piPackageCard",
  },
  {
    // "No card was shown" is the one thing the host may report as such, and it
    // is answered BEFORE a transport can fail. Without it a refusal reads as a
    // pending card and the host waits out the window.
    claim: PI_CARD_CLAIM,
    name: "a card that cannot be raised answers pending",
    file: "src/server.ts",
    from: "      if (pending === null) {\n        // No card exists and none was raised. This answer",
    to: "      if (pending === null) {\n        return piPackageCardAnswer(input.requestId, card);\n        // No card exists and none was raised. This answer",
    case: "piPackageCard",
  },
  {
    // A card raised by a server generation that is gone is answered as
    // interrupted, never re-raised: the owner would be asked the same question
    // twice and could tap both.
    claim: PI_CARD_CLAIM,
    name: "a card from a gone generation is read as this one's",
    file: "src/server.ts",
    from: '  if (card.state === "pending" && card.epoch !== PI_PACKAGE_EPOCH) {',
    to: "  if (false) {",
    case: "piPackageCard",
  },
  {
    // bb says "timeout" for an expired card; the host and the daemon read
    // "expired". A card that closed with no answer must never read as an answer.
    claim: PI_CARD_CLAIM,
    name: "an expired card is not normalized to expired",
    file: "src/server.ts",
    from: 'card.reason = raw === "timeout" || raw === "expired" ? "expired" : refusedCard(raw) ? "dismissed" : "interrupted";',
    to: 'card.reason = raw === "expired" ? "expired" : refusedCard(raw) ? "dismissed" : "interrupted";',
    case: "piPackageCard",
  },
  {
    // The digest IS the approval: a card about a name is the thing this flow
    // exists not to be. (pc-acts read it; this is the contract that will not carry a card without one.)
    claim: PI_FACTS_CLAIM,
    name: "the card takes any integrity string",
    file: "src/server.ts",
    from: '  if (typeof value.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(value.integrity)) {',
    to: '  if (typeof value.integrity !== "string") {',
    case: "piPackageCard",
  },
  {
    // THE VERDICT IS DRAWN ONLY FOR THE BOOT IT IS ABOUT (lane card-chain-live).
    // The document is written by a tick that runs minutes after a boot, so the
    // verdict under the chain may be the boot before this one's -- and a card that
    // draws it offers the restart that boots what the slice already runs.
    claim: BOOT_CHAIN_CLAIM,
    name: "a verdict from another boot is drawn",
    file: "src/app.ts",
    from: "  if (boot === \"\" || live.boot_id !== boot) return null;",
    to: "  if (boot === \"\") return null;",
    case: "app",
  },
  {
    // ... AND AN ARM WITH NO VERDICT YET IS NOT AN ARM THIS BOOT CAN ANSWER FOR:
    // nowhere on the card, and above all no restart over a chain nobody has tried.
    claim: BOOT_CHAIN_CLAIM,
    name: "an arm with no verdict for this boot asks for a restart",
    file: "src/app.ts",
    from: "  return updateBootChainLive(view) === null;\n}",
    to: "  return false;\n}",
    case: "app",
  },
  {
    // The reader carries what the updater wrote and nothing it inferred: a word
    // outside the three is no verdict, and the arm under it is still a fact.
    claim: BOOT_CHAIN_CLAIM,
    name: "a verdict in a state this build does not know is carried",
    file: "src/server.ts",
    from: "  if (!UPDATE_CHAIN_LIVE.includes(raw.state)) return null;",
    to: "  if (false) return null;",
    case: "updatesRestart",
  },
  {
    // The one rule's other half: a verdict that names no boot could only ever
    // match another empty one, so it is no verdict at all.
    claim: BOOT_CHAIN_CLAIM,
    name: "a verdict that names no boot is carried",
    file: "src/server.ts",
    from: "  if (typeof raw.boot_id !== \"string\" || raw.boot_id === \"\") return null;",
    to: "  if (typeof raw.boot_id !== \"string\") return null;",
    case: "updatesRestart",
  },
  {
    // This boot's id is READ, on every answer, from /proc: without it the card has
    // nothing to compare a verdict against and every verdict is somebody else's.
    claim: BOOT_CHAIN_CLAIM,
    name: "the view carries no boot id",
    file: "src/server.ts",
    from: "  const boot_id = readBootId();",
    to: "  const boot_id = \"\";",
    case: "updatesRestart",
  },
  {
    // THE CHAIN THAT WAITS FOR THE PERSON IS ITS OWN STEP (lane byoh-canary-h's
    // finding, 2026-12-19; lane canary-ux): without this arm the card offers the
    // restart that boots a chain no arm has been made for, which is the dead end the
    // product's own door led to.
    claim: BOOT_CHAIN_CLAIM,
    name: "a chain waiting for the person's approval is drawn as a restart",
    file: "src/app.ts",
    from: '  if (updateChainAwaitingApproval(view) !== null) return "approve-chain";',
    to: '  if (false) return "approve-chain";',
    case: "app",
  },
  {
    // ... AND ITS ONE ACTION IS THE PIERCLOUD'S OWN APPROVAL PAGE: a link anywhere
    // else is a page that cannot take the ceremony.
    claim: BOOT_CHAIN_CLAIM,
    name: "the approval link points somewhere other than the piercloud's own page",
    file: "src/app.ts",
    from: '      action: { kind: "approve", href: approvalPageURL(), label: UPDATE_COPY.bootApprove, version: waitingChain.version },',
    to: '      action: { kind: "approve", href: consoleURL, label: UPDATE_COPY.bootApprove, version: waitingChain.version },',
    case: "app",
  },
  {
    // AND THE READER CARRIES THE CONVERGE'S OWN END (lane byoh-canary-h, 0.3.169002):
    // a document that still says "applying" over a release.current that names the
    // release it is applying is an install that finished, and without this the card
    // says Preparing until the tab is reloaded.
    claim: CONVERGE_PROGRESS_CLAIM,
    name: "a converge that has ended is drawn as still applying",
    file: "src/server.ts",
    from: '      const ended = view.state === "applying" ? convergeEnded((view as any).applying) : "";',
    to: '      const ended = "";',
    case: "updatesConvergeEnded",
  },
  {
    // THE LINE THE CONVERGE WROTE ON THE CANARY, read by the reader that was there
    // before this release: "step=N of=M" alone, so every line with the pass pair on
    // it was no progress at all.
    claim: CONVERGE_PROGRESS_CLAIM,
    name: "the progress line is matched without its pass pair, so a two-pass converge draws nothing",
    file: "src/server.ts",
    from: "const CONVERGE_PROGRESS_RE = /^step=([0-9]{1,3}) of=([0-9]{1,3})(?: pass=([0-9]{1,2}) passes=([0-9]{1,2}))?(?: part=([0-9]{1,2}) parts=([0-9]{1,2}))?(?: part_step=([0-9]{1,4}) part_of=([0-9]{1,4}) base=([0-9]{1,4}) total=([0-9]{1,4}))?\\n?$/;",
    to: "const CONVERGE_PROGRESS_RE = /^step=([0-9]{1,3}) of=([0-9]{1,3})\\n?$/;",
    case: "updatesProgress",
  },
  {
    // A PAIR OUTSIDE ITS OWN BOUND IS DROPPED, NEVER REPAIRED: the count above it is
    // a fact whether or not the pass is, so a broken pair loses the word only.
    claim: CONVERGE_PROGRESS_CLAIM,
    name: "a pass beyond its own total is carried as if the converge had written it",
    file: "src/server.ts",
    from: "      if (seen >= 1 && total >= 1 && seen <= total) {",
    to: "      if (true) {",
    case: "updatesProgress",
  },
  {
    // ONE PASS'S COUNT IS NOT THE RUN'S: read on its own, the bar loses two thirds at
    // the boundary and never comes back.
    claim: CONVERGE_PASS_CLAIM,
    name: "the bar counts one pass, so it runs backwards when the second one starts",
    file: "src/server.ts",
    from: "    const done = half ? (progress.part - 1) * progress.of + progress.step - 1\n      : paired ? (progress.pass - 1) * progress.of + progress.step - 1\n        : progress.step - 1;\n    const total = half ? progress.parts * progress.of : paired ? progress.passes * progress.of : progress.of;",
    to: "    const done = progress.step - 1;\n    const total = progress.of;",
    case: "updatesProgress",
  },
  {
    // ... AND THE CLOCK IS THE SAME COUNT: at 32 of 32 of the first of two passes,
    // one role left in a pass is "about 0 minutes left" over a whole pass to go.
    claim: CONVERGE_PASS_CLAIM,
    name: "the time left is measured on one pass, so the first pass's end reads as the end",
    file: "src/server.ts",
    from: "      eta = Math.max(0, Math.round((per * (total - done) - (now - times.stepAt)) / 1000));",
    to: "      eta = Math.max(0, Math.round((per * (progress.of - progress.step + 1) - (now - times.stepAt)) / 1000));",
    case: "updatesProgress",
  },
  {
    // THE WORD THE READER NEEDS, because the step count goes backwards across the
    // boundary and a person who watched it do that read it as a failure.
    claim: CONVERGE_PASS_CLAIM,
    name: "the card says the step with no word for which pass it is in",
    file: "src/app.ts",
    from: '      ? ", pass " + String(progress.pass) + " of " + String(progress.passes) : "";',
    to: '      ? "" : "";',
    case: "updatesProgress",
  },
  {
    // THE HALF OF A FULL PASS IS ON THE LINE, AND A READER THAT WANTED THE COUNT
    // ALONE SAW NO PROGRESS AT ALL (user walk run 102, NEW-102-D): the slice's own
    // page counted "part 2 of 2, step 15 of 33" while the card said "Preparing
    // 0.3.192" with no position, because the regexp dropped the whole line the half
    // is on. Same defect as the pass pair, one field later.
    claim: CONVERGE_PROGRESS_CLAIM,
    name: "the progress line is matched without its part pair, so a two-half converge draws nothing",
    file: "src/server.ts",
    from: "const CONVERGE_PROGRESS_RE = /^step=([0-9]{1,3}) of=([0-9]{1,3})(?: pass=([0-9]{1,2}) passes=([0-9]{1,2}))?(?: part=([0-9]{1,2}) parts=([0-9]{1,2}))?(?: part_step=([0-9]{1,4}) part_of=([0-9]{1,4}) base=([0-9]{1,4}) total=([0-9]{1,4}))?\\n?$/;",
    to: "const CONVERGE_PROGRESS_RE = /^step=([0-9]{1,3}) of=([0-9]{1,3})(?: pass=([0-9]{1,2}) passes=([0-9]{1,2}))?\\n?$/;",
    case: "updatesPosition",
  },
  {
    // THE BAR COUNTS THE HALF TOO, OR IT IS A SECOND FIGURE FOR ONE INSTALL: read as
    // a count on its own, "part 2 of 2, step 15 of 33" is 14 of 33 done while the
    // piercloud's own page draws 47 of 66.
    claim: CONVERGE_PROGRESS_CLAIM,
    name: "the card's bar counts the count alone while the page counts the half",
    file: "src/app.ts",
    from: "  const done = parts > 1\n    ? (part - 1) * progress.of + progress.step - 1\n    : (pass - 1) * progress.of + progress.step - 1;",
    to: "  const done = (pass - 1) * progress.of + progress.step - 1;",
    case: "updatesPosition",
  },
  {
    // A PAGE THAT ADMITS IT IS GUESSING, FOR EVER (F6): the sentence never changes,
    // however long the reads have been failing.
    claim: READ_WINDOW_CLAIM,
    name: "a read that keeps failing goes on saying it is still reading",
    file: "src/app.ts",
    from: "  return readGapOver(state) ? UPDATE_COPY.readStalled : UPDATE_COPY.stillReading;",
    to: "  return UPDATE_COPY.stillReading;",
    case: "app",
  },
  {
    // ... AND AN ANSWER ENDS THE WINDOW: a card whose failures carried over into the
    // next run would say the wait over a read that had just worked.
    claim: READ_WINDOW_CLAIM,
    name: "a read that answers keeps the failures it inherited",
    file: "src/app.ts",
    from: '  return { view: doc, known: doc.state === "unreadable" ? had.known : doc, reading: false, failure: "", fails: 0,\n    read_at: Date.now() };',
    to: '  return { view: doc, known: doc.state === "unreadable" ? had.known : doc, reading: false, failure: "", fails: had.fails };',
    case: "app",
  },
  {
    // THE SENTENCE THE OFFER CARRIES (F3): nothing restarts itself on this path, and
    // the restart that finishes the update is the press of the card's own Restart now.
    claim: INSTALL_RESTART_CLAIM,
    name: "the offer promises a restart the piercloud performs itself",
    file: "src/app.ts",
    from: '  installBody: "This update keeps your data. Approve it with your passkey on your piercloud\'s own page; it installs while your piercloud keeps working, and when it is done you press Restart now here to finish it.",',
    to: '  installBody: "This update keeps your data. Your piercloud installs it here, then restarts itself to finish.",',
    case: "app",
  },
  {
    // THE TWO SECTIONS ARE THE WALLET: a key billed per use filed under the plan
    // would tell a person their Mistral key spends a plan it does not spend.
    claim: CONNECT_SECTIONS_CLAIM,
    name: "a per-use key is filed under the subscription section",
    file: "src/app.ts",
    from: '  { id: "mistral", section: "api", provider: "mistral", kind: "key", title: "Mistral", plan: "API key",',
    to: '  { id: "mistral", section: "subscription", provider: "mistral", kind: "key", title: "Mistral", plan: "API key",',
    case: "app",
  },
  {
    // THE FEATURED ROW IS THE ROW'S OWN FACT: matching on the label would feature
    // a provider whose attestation this slice never checks (Tinfoil's own label
    // says so), which is the one claim #3039 forbids.
    claim: CONFIDENTIAL_CLAIM,
    name: "a confidential row is featured by its label",
    file: "src/app.ts",
    from: '    .filter((row: any) => row !== null && typeof row === "object" && typeof row.managed_proxy === "string" && row.managed_proxy !== "");',
    to: '    .filter((row: any) => row !== null && typeof row === "object" && /confidential/i.test(String(row.label)));',
    case: "app",
  },
  {
    // WHO CHECKS: the sentence may not move the check to the provider's word.
    claim: CONFIDENTIAL_WHERE_CLAIM,
    name: "the featured block lets the provider vouch for itself",
    file: "src/app.ts",
    from: '  "Your prompt is encrypted on this machine, and the proxy checks the enclave before it goes. Only that enclave can read it.";',
    to: '  "Your prompt is encrypted, and the provider checks its own enclave before it goes. Your prompt cannot be read by anyone.";',
    case: "app",
  },
  {
    // THE PAGE'S GROUPING IS A FUNCTION THE RENDER ASKS (a reviewer's finding):
    // a filter that ignores the section would draw every card under both
    // headings while every claim about CONNECT_CARDS stayed true.
    claim: CONNECT_SECTIONS_CLAIM,
    name: "the page draws every card under each section",
    file: "src/app.ts",
    from: '  return CONNECT_CARDS.filter((card: any) => card.section === section);',
    to: '  return CONNECT_CARDS.filter((card: any) => card.section !== section || card.section === section);',
    case: "app",
  },
  {
    // AND THE BLOCK IS DRAWN ONLY WHEN A ROW CAN FILL IT: an empty box with a
    // claim in it is what an older relay would get.
    claim: CONFIDENTIAL_CLAIM,
    name: "the block is drawn with no featured row to put in it",
    file: "src/app.ts",
    from: '  return featuredRows(rows).length > 0;',
    to: '  return featuredRows(rows).length >= 0;',
    case: "app",
  },
  {
    // A NAME, NOT AN ADDRESS: the relay's view is an allowlist, and a helper
    // field carrying an address would put the slice's own socket on a page.
    claim: HELPER_NAME_CLAIM,
    name: "the provider view passes whatever the row says its helper is",
    file: "src/server.ts",
    from: '      managed_proxy: typeof row.managed_proxy === "string" && HELPER_PATTERN.test(row.managed_proxy) ? row.managed_proxy : "",',
    to: '      managed_proxy: typeof row.managed_proxy === "string" ? row.managed_proxy : "",',
    case: "server",
  },
  {
    // A HARDCODED URL IS THE SHAPE #3039 FORBADE: with one in the block, every
    // featured row would offer Maple's page whatever the table said, and a row the
    // table names no page for would offer one anyway.
    claim: KEY_PAGE_CLAIM,
    name: "the featured row's key page is written into the page",
    file: "src/app.ts",
    from: '      const page = rowKeyPage(row);',
    to: '      const page = "https://maple.ai/docs/proxy/authentication";',
    case: "featuredKeyPage",
  },
  {
    // AND THE PAGE IS NARROWED WHERE IT BECOMES AN href: a relay that answers
    // something else must not reach a browser as a link.
    claim: KEY_PAGE_CLAIM,
    name: "a key page is drawn without being narrowed",
    file: "src/app.ts",
    from: '  if (url.protocol !== "https:" || url.search !== "" || url.username !== "" || url.password !== "") return "";',
    to: '  if (url.protocol === "") return "";',
    case: "featuredKeyPage",
  },
  {
    // ONE MECHANISM FOR BOTH: Google's card used to write its own URL here, which
    // is exactly the card-carries-a-link shape #3431 moved onto the table.
    claim: KEY_PAGE_CLAIM,
    name: "a connect card carries its own key URL again",
    file: "src/app.ts",
    from: '    hint: "Google has no sign-in for hosted apps yet: create a free key in Google AI Studio and paste it." },',
    to: '    hint: "Google has no sign-in for hosted apps yet: create a free key in Google AI Studio and paste it.", link: "https://aistudio.google.com/apikey" },',
    case: "featuredKeyPage",
  },
  {
    // THE VIEW CARRIES IT: without the field the page has nothing to draw, which
    // is the state #3431 was filed about.
    claim: KEY_PAGE_CLAIM,
    name: "the provider view drops the row's key page",
    file: "src/server.ts",
    from: "      key_url: keyPage(row.key_url),",
    to: '      key_url: "",',
    case: "server",
  },
  {
    claim: INSTRUCTIONS_CLAIM,
    name: "the create drops bb's instructions",
    file: "src/host.ts",
    from: "  const instructions = checkedInstructions(params?.options?.instructions);\n  if (instructions !== null) frame.instructions = instructions;",
    to: "  const instructions = checkedInstructions(params?.options?.instructions);",
    case: "instructions",
  },
  {
    claim: INSTRUCTIONS_CLAIM,
    name: "an over-cap instructions value is written instead of refused",
    file: "src/host.ts",
    from: "  if (value.length > MAX_AGENT_INSTRUCTIONS_CHARS) {",
    to: "  if (value.length > Number.MAX_SAFE_INTEGER) {",
    case: "instructions",
  },
  {
    claim: INSTRUCTIONS_CLAIM,
    name: "an empty options string is written as a field",
    file: "src/host.ts",
    from: '  if (value === "") return null;',
    to: '  if (value === "") return "";',
    case: "instructions",
  },
  {
    // The initial home-card read is a state too: until a view arrives it says the
    // card is checking, rather than leaving a blank space above the navigation.
    claim: HOME_CARD_STATE_CLAIM,
    name: "the home card drops the no-view state line",
    file: "src/app.ts",
    // THE ANCHORS MOVED INTO homeStateLine (card-b, 2026-12-20): the card's first line is now
    // the one function every read state answers through, so the same three claims are mutated
    // there. Same sentences, same claim.
    from: '  if (view === null || view === undefined || typeof view !== "object") return updatesLead(read);',
    to: '  if (view === null || view === undefined || typeof view !== "object") return "";',
    case: "homeCard",
  },
  {
    // A count that is not coherent with the applying view is no progress the
    // home card can claim; the section's Updates page retains its own copy.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card ignores validated apply progress",
    file: "src/app.ts",
    from: "  const homeProgress = homeCard ? homeCardProgress(view) : null;",
    to: "  const homeProgress = null;",
    case: "homeCard",
  },
  {
    // The bar is the count's, even when the document carries its own percent: a
    // positive integer from the server is a figure this card cannot vouch for,
    // and the fixture's two conflict on purpose (73 against 41, 91 against 12).
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card takes the server's percent over the validated count",
    file: "src/app.ts",
    from: "  const percent = homeProgress !== null\n    ? homeCardPercent(homeProgress)\n    : Number.isInteger(view.percent) && view.percent > 0 ? view.percent : 1;",
    to: "  const percent = Number.isInteger(view.percent) && view.percent > 0 ? view.percent : 1;",
    case: "homeCard",
  },
  {
    // The promotion and the step text are the HOME card's; the Updates page keeps
    // its own phase line and draws no position of its own.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the progress component promotes the count on every surface",
    file: "src/app.ts",
    from: "  const homeProgress = homeCard ? homeCardProgress(view) : null;",
    to: "  const homeProgress = homeCardProgress(view);",
    case: "homeCard",
  },
  {
    // 0/0 is the server's "no pass pair" (a converge line from before the pair was
    // written), not half a pair: refusing it drops the step and the bar from the
    // commonest applying view this card ever sees.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card refuses the 0/0 sentinel that means no pass pair",
    file: "src/app.ts",
    from: "  if (!passAbsent && !(pass === 0 && passes === 0) && !passPair) return null;",
    to: "  if (!passAbsent && !passPair) return null;",
    case: "homeCard",
  },
  {
    // Half a pair is not a pair.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card accepts half a pass pair",
    file: "src/app.ts",
    from: "  const passAbsent = (pass === undefined || pass === null) && (passes === undefined || passes === null);",
    to: "  const passAbsent = pass === undefined || pass === null || passes === undefined || passes === null;",
    case: "homeCard",
  },
  {
    // ... and a pass above the run's own length is not a position.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card accepts a pass above the run's length",
    file: "src/app.ts",
    from: "    && pass >= 1 && passes >= 1 && pass <= passes;",
    to: "    && pass >= 1 && passes >= 1;",
    case: "homeCard",
  },
  {
    // One pass is one pass: ", pass 1 of 1" tells nobody anything.
    claim: HOME_CARD_PROGRESS_CLAIM,
    name: "the home card names a pass when there is only one",
    file: "src/app.ts",
    from: "    + (homeProgress.passes > 1 ? \", pass \" + String(homeProgress.pass) + \" of \" + String(homeProgress.passes) : \"\");",
    to: "    + (homeProgress.passes >= 1 ? \", pass \" + String(homeProgress.pass) + \" of \" + String(homeProgress.passes) : \"\");",
    case: "homeCard",
  },
  {
    // The never-checked line is a state of its own: a card whose record has never
    // been checked says so, and does not borrow the reading line.
    claim: HOME_CARD_STATE_CLAIM,
    name: "the home card says checking over a record that has never been checked",
    file: "src/app.ts",
    from: '  if (view.state === "never_checked") return UPDATE_COPY.neverChecked;',
    to: '  if (view.state === "never_checked") return UPDATE_COPY.loading;',
    case: "homeCard",
  },
  {
    // An unreadable record names its own reason where the server named one; the
    // standing sentence is the fallback, never the answer.
    claim: HOME_CARD_STATE_CLAIM,
    name: "the home card says the standing sentence over an unreadable record's reason",
    file: "src/app.ts",
    from: '  if (view.state === "unreadable") return unreadableSays(view);\n  return "";',
    to: '  if (view.state === "unreadable") return UPDATE_COPY.unreadable;\n  return "";',
    case: "homeCard",
  },
  {
    // The card's last child was the anchor this release takes away. The mutant puts one back, with
    // the "Open your piercloud" label it carried, and the case must see it in its three shapes.
    claim: HOME_CARD_LINK_CLAIM,
    name: "the home card draws an Open your piercloud link again",
    file: "src/app.ts",
    from: '    said === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, said));',
    to: '    h("p", null, h("a", { href: panelHref("updates"), className: "underline" }, "Open your piercloud")),'
      + '\n    said === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, said));',
    case: "homeCard",
  },
  {
    // The server's own refusal (src/server.ts updateRunStamp): without it the wrapped
    // instant travels to the card as a date, which is exactly the string the walk read
    // — "Last run 4/3/2217, 9:05:30 AM" — whether or not the document carried the mark.
    claim: LAST_RUN_CLAIM,
    name: "an instant 200 years ahead is dressed as a date again",
    file: "src/server.ts",
    from: "  return at - Date.now() > LAST_RUN_AHEAD_MS ? \"\" : text;",
    to: "  return text;",
    case: "updatesClock",
  },
  {
    // The page's half (src/app.ts patchLines): with the date gone, the run still needs a
    // sentence. Without this arm the card says "Everything is up to date" over a run
    // whose own stamp it could not read — the false green, not the impossible date.
    claim: RUN_NAMED_CLAIM,
    name: "the dated run is 'an update run' of the piercloud again, so the pass that may only download dates the card",
    file: "src/app.ts",
    // The sentence carries a second clause now (the run's own history says whether it
    // installed anything; main, 2026-12-24), so the anchor is the whole expression the card
    // draws, clause and full stop included -- the mutation replaces the NAME of the run,
    // which is the claim, and leaves that clause alone.
    from: '  patchLastRun: (when: any, foundNothing: any = false) => "The last system patch run finished " + when\n    + (foundNothing === true ? " and found nothing to install." : "."),',
    to: '  patchLastRun: (when: any, foundNothing: any = false) => "The last automatic update run finished " + when\n    + (foundNothing === true ? " and found nothing to install." : "."),',
    case: "app",
  },
  {
    claim: RESTART_NEWS_CLAIM,
    name: "a restart still owed is drawn as the update that happened",
    file: "src/app.ts",
    from: '  if (view.restart_owed === true) return null;',
    to: '  if (view.restart_owed === "yes") return null;',
    case: "restartSentence",
  },
  {
    claim: RESTART_NEWS_CLAIM,
    name: "the line is drawn for a restart that finished a release this piercloud does not run",
    file: "src/app.ts",
    from: '  if (last.action !== "restart" || last.version !== running) return null;',
    to: '  if (last.action !== "restart") return null;',
    case: "restartSentence",
  },
  {
    claim: RESTART_NEWS_CLAIM,
    name: "the restart line is drawn beside the news, so one update is said twice",
    file: "src/app.ts",
    from: '  if (restarted !== null) lines.push(restarted);\n  else if (news !== null) lines.push(news);',
    to: '  if (restarted !== null) lines.push(restarted);\n  if (news !== null) lines.push(news);',
    case: "restartSentence",
  },
  {
    claim: RESTART_WINDOW_CLAIM,
    name: "the restart sentence reads as the last restart that finished an update again",
    file: "src/app.ts",
    from: '  patchRestart: (_kind: any, when: any) => "The last restart in your update window was " + when + ".",',
    to: '  patchRestart: (_kind: any, when: any) => "The last service restart for updates ran " + when + ".",',
    case: "restartSentence",
  },
  {
    claim: RESTART_WINDOW_CLAIM,
    name: "a restart that did not finish borrows the finished sentence, so a failure reads as a restart that happened",
    file: "src/app.ts",
    from: '  patchRestartFailed: (when: any) => "The last restart in your update window (" + when + ") did not finish. We\'ll try again in your next window.",',
    to: '  patchRestartFailed: (when: any) => "The last restart in your update window was " + when + ".",',
    case: "restartSentence",
  },
  {
    claim: RUN_NAMED_CLAIM,
    name: "the security line says 'security updates' and nothing about system patches",
    file: "src/app.ts",
    from: '  patchSecondary: "System patches install by themselves.",',
    to: '  patchSecondary: "Security updates install by themselves.",',
    case: "app",
  },
  {
    claim: RUN_NAMED_CLAIM,
    name: "the piercloud's own check is never dated, so nothing on the card shows the check is alive",
    file: "src/app.ts",
    from: '  return checked === "" ? "" : UPDATE_COPY.releaseCheck(checked, updateAge(stamp, now));',
    to: '  return "";',
    case: "app",
  },
  {
    claim: RUN_NAMED_CLAIM,
    name: "a document with no stamp invents a check",
    file: "src/app.ts",
    from: '  return checked === "" ? "" : UPDATE_COPY.releaseCheck(checked, updateAge(stamp, now));',
    to: '  return UPDATE_COPY.releaseCheck(checked, updateAge(stamp, now));',
    case: "app",
  },
  {
    claim: LAST_RUN_CLAIM,
    name: "a run whose instant is not printable reads as up to date",
    file: "src/app.ts",
    // The line moved with NEW-113-A: the security line neither dates the run nor says its time is
    // unknown, and the one that does is patchLastRunUnknown. The mutant is the same claim: a run
    // this card cannot date drawn as the up-to-date verdict.
    from: '      if (patch.last_success === "" && !lastRunUnknown) lines.push(UPDATE_COPY.patchUpToDate);\n      else if (passText === "") lines.push(UPDATE_COPY.patchSecondary);',
    to: '      if (patch.last_success === "") lines.push(UPDATE_COPY.patchUpToDate);\n      else if (passText === "") lines.push(UPDATE_COPY.patchSecondary);',
    case: "updatesClock",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the card drops the platform's offer and keeps its own line",
    file: "src/app.ts",
    from: '  if (platform === null || platform.state !== "available") return "";',
    to: '  if (platform === null || platform.state !== "available" || true) return "";',
    case: "platformCard",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the page claims the current release while the platform offers another",
    file: "src/app.ts",
    from: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)\n    && platformUpdating(view) === null && !sliceInstallRunning(view) && !fellBack',
    to: '  const text = view.state === "up_to_date" && offers.length === 0',
    case: "platformCard",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the 'Updated to' news is drawn over a standing offer",
    file: "src/app.ts",
    from: '  if (platformOffer(view) !== "") return null;',
    to: '  if (platformOffer(view) === "never") return null;',
    case: "platformCard",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the sidebar's door stays dark over an offer the person can approve",
    file: "src/app.ts",
    from: '  const staged = primaryOffer(view);\n'
      + '  return (staged !== null && !platformReplacesStaged(view, staged))\n'
      + '    || platformOffer(view) !== "";',
    to: '  const staged = primaryOffer(view);\n'
      + '  return staged !== null && !platformReplacesStaged(view, staged);',
    case: "platformCard",
  },
  {
    claim: PLATFORM_UPDATING_CLAIM,
    name: "a move the platform says is running is read as no move",
    file: "src/app.ts",
    from: '  if (platform === null || platform.state !== "updating") return null;',
    to: '  if (platform === null || platform.state !== "updating" || true) return null;',
    case: "platformUpdating",
  },
  {
    claim: PLATFORM_UPDATING_CLAIM,
    name: "a move to a release this build cannot read is drawn as a move",
    file: "src/app.ts",
    from: '  if (to === "") return null;',
    to: '  if (false) return null;',
    case: "platformUpdating",
  },
  {
    claim: PLATFORM_UPDATING_CLAIM,
    name: "the page claims the current release while a move is running",
    file: "src/app.ts",
    from: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)\n    && platformUpdating(view) === null && !sliceInstallRunning(view) && !fellBack',
    to: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && !sliceInstallRunning(view) && !fellBack',
    case: "platformUpdating",
  },
  {
    claim: PLATFORM_UPDATING_CLAIM,
    name: "the news of the update before is drawn over the move that is running",
    file: "src/app.ts",
    from: '  if (platformUpdating(view) !== null) return null;',
    to: '  if (platformUpdating(view) === "never") return null;',
    case: "platformUpdating",
  },
  {
    claim: WINDOW_UNREADABLE_CLAIM,
    name: "the window form is offered over a document the card could not read",
    file: "src/app.ts",
    from: '  return view.state !== "unreadable";',
    to: '  return true;',
    case: "windowUnreadable",
  },
  {
    claim: WINDOW_UNREADABLE_CLAIM,
    name: "the form's controls stay live over a document nobody could read",
    file: "src/app.ts",
    from: '  const windowFormOff = busy || !windowReadable;',
    to: '  const windowFormOff = busy || !haveDoc;',
    case: "windowUnreadable",
  },
  {
    claim: RUN57_CLAIM,
    name: "the card's own offer button calls a retry an approval again",
    file: "src/app.ts",
    from: '  return retryOfOffered(view) ? UPDATE_COPY.retryApprove : UPDATE_COPY.bootApprove;',
    to: '  return UPDATE_COPY.bootApprove;',
    case: "run57Card",
  },
  {
    claim: RUN57_CLAIM,
    name: "the card blames a window that is not set",
    file: "src/app.ts",
    from: 'export function windowHeldShown(held: any = undefined, primary: any = undefined, window: any = undefined, view: any = undefined) {\n  // ... AND NOT WHILE THE SLICE IS RETRYING IT BY ITSELF (NEW-205-A): the sentence\'s own\n  // subject is the window, and a reader who takes "does not try it again" as "nobody will" was\n  // told the opposite of what the record holds (retry {try:1,of:6}, no stopped word). Where a\n  // try is live the card says so instead (windowRetrying).\n  if (retryLive(view) !== null) return false;\n  if (window === null || window === undefined || typeof window !== "object") return false;',
    to: 'export function windowHeldShown(held: any = undefined, primary: any = undefined, window: any = undefined, view: any = undefined) {\n  if (retryLive(view) !== null) return false;',
    case: "run57Card",
  },
  {
    claim: RUN57_CLAIM,
    name: "the sidebar's update mark says an update waits for the piercloud again",
    file: "src/app.ts",
    from: '  return version === "" ? "An update needs your approval" : "An update to " + version + " needs your approval";',
    to: '  return "An update waits for your piercloud";',
    case: "run57Card",
  },
  {
    claim: PLATFORM_UPDATING_CLAIM,
    name: "a running move lights the sidebar's update mark",
    file: "src/app.ts",
    from: '        const wanted = answer !== null && answer.action !== null && answer.action.kind !== "link";',
    to: '        const wanted = answer !== null && answer.action !== null;',
    case: "platformUpdating",
  },
  {
    claim: SLICE_INSTALL_CLAIM,
    name: "the release reads as the current one while the slice's own converge is running",
    file: "src/app.ts",
    from: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)\n    && platformUpdating(view) === null && !sliceInstallRunning(view) && !fellBack',
    to: '  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""\n    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)\n    && platformUpdating(view) === null && !fellBack',
    case: "updatesInstallLine",
  },
  {
    claim: SLICE_INSTALL_CLAIM,
    name: "the waiting package count stops after its first sentence",
    file: "src/app.ts",
    from: '        : " They are operating system packages that are not security fixes. They come with a new piercloud version.");',
    to: '        : " They are operating system packages that are not security fixes.");',
    case: "updatesInstallLine",
  },
  {
    claim: SUPERSEDED_FAILURE_CLAIM,
    name: "the superseded attempt loses the release and the instant it names",
    file: "src/app.ts",
    from: "          UPDATE_COPY.lastFailedSuperseded(last.version, convergeFailureSaid(view))),",
    to: "          UPDATE_COPY.lastFailed(last.version, convergeFailureSaid(view))),",
    case: "updatesSupersededFailure",
  },
  {
    claim: SUPERSEDED_FAILURE_CLAIM,
    name: "the superseded attempt is collapsed behind a tap again",
    file: "src/app.ts",
    from: '      ? h("div", { className: "flex flex-col gap-1" },\n        h("p", { className: "text-xs text-muted-foreground" },\n          UPDATE_COPY.lastFailedSuperseded',
    to: '      ? h("details", { className: "flex flex-col gap-1" },\n        h("p", { className: "text-xs text-muted-foreground" },\n          UPDATE_COPY.lastFailedSuperseded',
    case: "updatesSupersededFailure",
  },
  {
    claim: SUPERSEDED_FAILURE_CLAIM,
    name: "the superseded attempt keeps its release and instant but loses the reason",
    file: "src/app.ts",
    from: '        typeof last.detail === "string" && last.detail !== ""\n          ? h("p", { className: "text-xs text-muted-foreground" }, last.detail)',
    to: '        false\n          ? h("p", { className: "text-xs text-muted-foreground" }, last.detail)',
    case: "updatesSupersededFailure",
  },
  {
    claim: FRESHNESS_CLAIM,
    name: "a read that answered does not date itself",
    file: "src/app.ts",
    from: '  return { view: doc, known: doc.state === "unreadable" ? had.known : doc, reading: false, failure: "", fails: 0,\n    read_at: Date.now() };',
    to: '  return { view: doc, known: doc.state === "unreadable" ? had.known : doc, reading: false, failure: "", fails: 0 };',
    case: "updatesFreshness",
  },
  {
    claim: FRESHNESS_CLAIM,
    name: "the pane's own freshness line is dropped from the page",
    file: "src/app.ts",
    from: '    pageReadLine(read) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, pageReadLine(read) + " " + zoneLine()),',
    to: '    null,',
    case: "updatesFreshness",
  },
  {
    claim: FRESHNESS_CLAIM,
    name: "the offer block names a retry an approval again",
    file: "src/app.ts",
    from: "      pressLabel: primary.version === failedRelease(view) ? approveLabel(view) : UPDATE_COPY.bootApprove,",
    to: "      pressLabel: UPDATE_COPY.bootApprove,",
    case: "updatesFreshness",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "a failed attempt on the offered release invites its press again when the platform said nothing",
    file: "src/app.ts",
    from: "  return attempt === null || attempt.retry !== true;",
    to: "  return attempt !== null && attempt.retry === false;",
    case: "app",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the retry the platform vouches for loses the document's promise",
    file: "src/app.ts",
    from: "  if (about !== null && about.retry === true) return UPDATE_COPY.stillWaiting;",
    to: "  if (about !== null && about.retry === true) return UPDATE_COPY.nextWaiting;",
    case: "app",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "the sidebar's door lights over a release the card no longer offers",
    file: "src/app.ts",
    from: '  return (staged !== null && !platformReplacesStaged(view, staged))',
    to: "  return staged !== null;",
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "the staged-offer arm runs before the platform's, so a release the platform replaced is offered",
    file: "src/app.ts",
    from: "  if (primary !== null && !platformReplacesStaged(view, primary)) {",
    to: "  if (primary !== null) {",
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "the page draws its staged block over a release the platform replaced",
    file: "src/app.ts",
    from: '    endedRun !== null || primary === null || platformReplacesStaged(view, primary) || (view as any).state === "applying"\n      || updateWaitingNow(view) || sliceInstallRunning(view)',
    to: '    endedRun !== null || primary === null || (view as any).state === "applying"\n      || updateWaitingNow(view) || sliceInstallRunning(view)',
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "the page's platform block is hidden while the slice still holds a staged release",
    file: "src/app.ts",
    from: 'endedRun !== null || (view as any).state === "applying" || updateWaitingNow(view) || sliceInstallRunning(view)\n      || shownRestart !== null || platformOffer(view) === "" || releasedWithdrawn(view, platformOffer(view))\n      || (primary !== null && !platformReplacesStaged(view, primary)) ? null : h("div", {',
    to: 'endedRun !== null || (view as any).state === "applying" || updateWaitingNow(view) || sliceInstallRunning(view)\n      || shownRestart !== null || platformOffer(view) === "" || primary !== null ? null : h("div", {',
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "a platform that did not answer overrules the release the slice staged",
    file: "src/app.ts",
    from: 'export function platformReplacesStaged(view: any = undefined, primary: any = undefined) {\n'
      + '  if (view === null || view === undefined || typeof view !== "object") return false;\n'
      + '  if (view.own_machine === true) return false;\n'
      + '  if (!platformAnswered(view)) return false;',
    to: 'export function platformReplacesStaged(view: any = undefined, primary: any = undefined) {\n'
      + '  if (view === null || view === undefined || typeof view !== "object") return false;\n'
      + '  if (view.own_machine === true) return false;\n'
      + '  if (false) return false;',
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "the platform offering the release the slice staged replaces it, and the page draws two offers",
    file: "src/app.ts",
    from: '  return !(staged !== "" && platformOffer(view) === staged);',
    to: "  return true;",
    case: "updatesWithheldPress",
  },
  {
    claim: STAGED_OFFER_CLAIM,
    name: "a machine of the person's own is handed the platform's offer",
    file: "src/app.ts",
    from: 'export function platformReplacesStaged(view: any = undefined, primary: any = undefined) {\n'
      + '  if (view === null || view === undefined || typeof view !== "object") return false;\n'
      + '  if (view.own_machine === true) return false;',
    to: 'export function platformReplacesStaged(view: any = undefined, primary: any = undefined) {\n'
      + '  if (view === null || view === undefined || typeof view !== "object") return false;',
    case: "updatesWithheldPress",
  },
  {
    claim: CHECK_AGE_CLAIM,
    name: "the check line dates the check and says nothing about how old it is",
    file: "src/app.ts",
    from: '  return checked === "" ? "" : UPDATE_COPY.releaseCheck(checked, updateAge(stamp, now));',
    to: '  return checked === "" ? "" : UPDATE_COPY.releaseCheck(checked);',
    case: "app",
  },
  {
    claim: CHECK_AGE_CLAIM,
    name: "an instant no clock can read is given an age anyway",
    file: "src/app.ts",
    from: '  if (!Number.isFinite(then) || !Number.isFinite(now)) return "";',
    to: '  if (!Number.isFinite(then) || !Number.isFinite(now)) return "just now";',
    case: "app",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the updates page's offer block draws the approve link over a press the platform did not vouch for",
    file: "src/app.ts",
    from: "      withheld: platformPressWithheld(view, primary.version),",
    to: "      withheld: false,",
    case: "updatesWithheldPress",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the offer block explains a press it does not draw with the approval sentence",
    file: "src/app.ts",
    from: "            : withheld === true",
    to: "            : withheld === false",
    case: "updatesWithheldPress",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "an offer at the release this piercloud already runs invites a press",
    file: "src/server.ts",
    from: '  const above = state === "available" && to !== "" && compareVersions(to, running) > 0;',
    to: '  const above = state === "available" && to !== "";',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "a state the console never writes is read as an answer",
    file: "src/server.ts",
    from: '  if (!UPDATE_INTENT_STATES.includes(raw.state)) return updateIntentUnknown("state");',
    to: '  if (false) return updateIntentUnknown("state");',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the read is made for a name this build may not put in a URL",
    file: "src/server.ts",
    from: '  if (!TENANT_ALIAS.test(alias)) return updateIntentUnknown("no-alias");',
    to: '  if (false) return updateIntentUnknown("no-alias");',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "a console that does not answer is waited on",
    file: "src/server.ts",
    from: "const UPDATE_INTENT_TIMEOUT_MS = 2000;",
    to: "const UPDATE_INTENT_TIMEOUT_MS = 10000;",
    case: "updatesPlatform",
  },
  // LANE pill-fellback (user-walk run 48, NEW-1, pier, 2026-12-20 17:04:22Z): the
  // restart came up on the chain the piercloud ran before, and this card said the
  // piercloud "runs version 0.3.178009, the current release" with a stale restart under
  // it while the pill said "Everything is up to date. Version 0.3.178009." One record,
  // three facts, no press -- and never a claim the record disproves.
  // LANE plugin-0252: the new word, in the three places it is read (the vocabulary, the arm,
  // and the line). One mutant each, and each is a claim this card makes.
  {
    claim: CHAIN_UNAPPROVED_CLAIM,
    name: "a word this build does not know is not a state, so the document fails closed again",
    file: "src/server.ts",
    from: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "fell_back", "chain_unapproved"];',
    to: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "fell_back"];',
    case: "updatesChainUnapproved",
  },
  {
    claim: CHAIN_UNAPPROVED_CLAIM,
    name: "an update whose boot chain nobody approved falls through to the up-to-date answer",
    file: "src/app.ts",
    from: '  if (view.state === "chain_unapproved") {',
    to: '  if (false) {',
    case: "updatesChainUnapproved",
  },
  {
    claim: CHAIN_UNAPPROVED_CLAIM,
    name: "the card says the update whose chain nobody approved is up to date",
    file: "src/app.ts",
    from: '      headline: UPDATE_COPY.chainUnapproved,',
    to: '      headline: UPDATE_COPY.upToDate(running),',
    case: "updatesChainUnapproved",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "an update that went back falls through to the up-to-date answer",
    file: "src/app.ts",
    from: '  if (fellBackLine !== "" && primary === null && platformOffer(view) === "") {',
    to: '  if (false) {',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the fallback's sentence forgets that nothing was lost",
    file: "src/app.ts",
    from: '  fellBackPledge: "Nothing was lost, and there is nothing here to press: the next release is offered when it arrives.",',
    to: '  fellBackPledge: "",',
    case: "updatesFellBack",
  },
  // THE RELEASE THAT BOOTED AND WHEN IT WENT BACK (carried NW51-3/V1, user walk run 87,
  // 2026-12-21 06:39Z, pier). The sentence named the release that did not take and then said
  // nothing about the piercloud -- its version lines stand aside over a fallback -- so "what do
  // I run?" had no answer on the page and a 26-hour-old rollback read as just now. Two mutants,
  // one per fact: the release, and the instant.
  {
    claim: FELLBACK_CLAIM,
    name: "the fallback's sentence names the release that did not take instead of the one that runs",
    file: "src/app.ts",
    from: '  const head = running === ""\n    ? UPDATE_COPY.fellBackHead(fell.version)\n    : UPDATE_COPY.fellBackBack(running, updateWhen(fell.at));',
    to: '  const head = UPDATE_COPY.fellBackHead(fell.version);',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the fallback's sentence drops the instant it went back",
    file: "src/app.ts",
    from: ': UPDATE_COPY.fellBackBack(running, updateWhen(fell.at));',
    to: ': UPDATE_COPY.fellBackBack(running, "");',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the version line claims the current release over a fallback",
    file: "src/app.ts",
    from: '  const fellBack = updateFellBack(view) !== null;',
    to: '  const fellBack = false;',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the next step asks for the restart the fallback already took",
    file: "src/app.ts",
    from: '  if (updateFellBack(view) !== null) return "";\n  // A CHAIN WAITING FOR THE PERSON COMES BEFORE THE RESTART IT LEADS TO',
    to: '  // A CHAIN WAITING FOR THE PERSON COMES BEFORE THE RESTART IT LEADS TO',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the foot of the card keeps the updater's line about the restart that went back",
    file: "src/app.ts",
    from: '  if (updateFellBack(view) !== null) return "";\n  if (supersededFailure(last, updateInFlight(view))) return "";',
    to: '  if (supersededFailure(last, updateInFlight(view))) return "";',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the fallback record never reaches the view, so the phase says updated",
    file: "src/server.ts",
    from: '    fell_back: fellBack,',
    to: '    fell_back: null,',
    case: "updatesFellBack",
  },
  // THE DECIDER, AND THE SENTENCE OVER IT (main's ruling 2026-12-21, user walk run 99, NEW-99-A).
  // Three mutants, one per half: a record that names the marker's release is dropped again, the
  // decider answers with the marker, and the current-release sentence comes back over a chain
  // that is waiting for a passkey.
  {
    claim: BOOTED_RELEASE_CLAIM,
    name: "the record that names the marker's release is dropped, so its back_to is never what runs",
    file: "src/server.ts",
    from: '  if (runs !== "" && runs === version && (backTo === "" || backTo === version)) return null;',
    to: '  if (runs !== "" && runs === version) return null;',
    case: "updatesFellBack",
  },
  {
    claim: BOOTED_RELEASE_CLAIM,
    name: "the view reports the userspace marker's release instead of the one that booted",
    file: "src/server.ts",
    from: '  const release = backTo !== "" && updateVersion(backTo) !== ""',
    to: '  const release = false && backTo !== "" && updateVersion(backTo) !== ""',
    case: "updatesFellBack",
  },
  {
    // pc-tenant #4139's second leg, dropped: the card goes back to the userspace marker's
    // release, and pier's card reads "Update available: 0.3.178009 -> 0.3.192001" over a
    // machine booting 0.3.175008.
    claim: CHAIN_HELD_CLAIM,
    name: "the boot chain's own release never outranks the userspace marker, so the card draws the release that did not take",
    file: "src/server.ts",
    from: '  if (booted === "" || typeof release !== "string" || release === "") return release;',
    to: '  return release;',
    case: "updatesChainHeld",
  },
  {
    // ... AND THE SHAPE THAT LEG MUST NOT TOUCH (pc-tenant's own second test): the userspace
    // converged and runs 0.3.178009 over 0.3.175008's chain while its own chain waits for the
    // passkey. Without the guard the card would name the OLD chain's release as what runs.
    claim: CHAIN_HELD_CLAIM,
    name: "a release whose own chain is awaiting or armed is outranked by the chain before it",
    file: "src/server.ts",
    from: '  if (record.version === release && UPDATE_CHAIN_HELD.includes(record.outcome)) return release;',
    to: '  if (false) return release;',
    case: "updatesChainHeld",
  },
  {
    // THE PROMISE ITSELF: the sentence the card must not make over a release its updater holds.
    claim: CHAIN_HELD_CLAIM,
    name: "the window's promise is drawn over a release the updater is holding for its boot chain",
    file: "src/app.ts",
    from: '    windowSet && !heldForChain',
    to: '    windowSet',
    case: "updatesChainHeld",
  },
  {
    // ... AND THE DECIDER UNDER IT: no release is ever read as held, so nothing ever replaces
    // the promise and the card goes back to promising what the gate refuses.
    claim: CHAIN_HELD_CLAIM,
    name: "no release is read as held for its boot chain",
    file: "src/app.ts",
    from: '  if (chain.outcome !== "awaiting-consent") return "";',
    to: '  return "";',
    case: "updatesChainHeld",
  },
  {
    claim: CURRENT_RELEASE_CLAIM,
    name: "the current-release sentence is drawn over a boot chain waiting for a passkey",
    file: "src/app.ts",
    from: '  const chainWaiting = view.state === "chain_unapproved" || updateChainAwaitingApproval(view) !== null;',
    to: '  const chainWaiting = false;',
    case: "updatesFellBack",
  },
  {
    // THE HOLD IS A PAINT THAT HAS NOT SETTLED (NEW-99-B): the walk's own detector accepted the
    // card because nothing on it reported a read outstanding.
    claim: HOME_CARD_HOLD_CLAIM,
    name: "the home card reports itself settled while it holds the reading line",
    file: "src/app.ts",
    from: '  if (readOut) shell["aria-busy"] = "true";',
    to: '  if (readOut) shell["aria-busy"] = "false";',
    case: "homeHold",
  },
  {
    claim: HOME_CARD_HOLD_CLAIM,
    name: "the hold is drawn as a settled line, with nothing announcing it",
    file: "src/app.ts",
    from: '      role: readOut ? "status" : undefined,',
    to: '      role: undefined,',
    case: "homeHold",
  },
  {
    // THE RELEASE THE CONSOLE HAS TAKEN BACK (user walk run 59, NEW-59-A, 2026-12-20): 0.3.183
    // was withdrawn, the console answered 404 "There is no update to offer this piercloud right
    // now.", and this card drew "Update available: 0.3.175 -> 0.3.183" with a live Approve for
    // nineteen minutes, because a non-200 was read as a read that did not happen.
    claim: PLATFORM_OFFER_CLAIM,
    name: "a withdrawn release is offered from the slice's own staged tree",
    file: "src/app.ts",
    from: '  if (platformSaysNoOffer(view) && view.own_machine !== true) {\n    return { headline: noOfferSays(view, primary === null ? "" : primary.version), action: null };\n  }',
    to: '  if (false) {\n    return { headline: noOfferSays(view, primary === null ? "" : primary.version), action: null };\n  }',
    case: "updatesPlatform",
  },
  // THE SAME FACT IN THE CONSOLE'S OWN WORDS (user walk run 75, NEW-75-C, 2026-12-21, tutto):
  // pc-control answers state=withdrawn with the release it took back and the sentence about it
  // (pc_update.go's pcUpdateIntentWithdrawn, 200 since #2833). Reading the word as unknown made
  // no claim, and the card kept offering what its own staged tree held over a live Approve.
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the console's withdrawn word is read as a read that did not happen",
    file: "src/server.ts",
    from: 'const UPDATE_INTENT_STATES = ["available", "current", "updating", "unavailable", "none", "withdrawn"];',
    to: 'const UPDATE_INTENT_STATES = ["available", "current", "updating", "unavailable", "none"];',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the console's withdrawn answer is read as an offer it does not make",
    file: "src/app.ts",
    from: '  return platform.state === "none" || platform.state === "withdrawn";',
    to: '  return platform.state === "none";',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the withdrawal is told in the card's own words over the console's sentence",
    file: "src/app.ts",
    from: '  return withdrawn.said !== "" ? withdrawn.said : UPDATE_COPY.offerWithdrawn(withdrawn.version);',
    to: '  return UPDATE_COPY.offerWithdrawn(withdrawn.version);',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the withdrawal is an answer the check line cannot date",
    file: "src/server.ts",
    // the answer set is one constant since NEW-92-B, so this mutant drops the word from
    // the ONE list both the check line and the answer cache read
    from: 'const UPDATE_INTENT_ANSWERS = ["available", "current", "updating", "none", "withdrawn"];',
    to: 'const UPDATE_INTENT_ANSWERS = ["available", "current", "updating", "none"];',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the fallback names the staged release over the one the console took back",
    file: "src/app.ts",
    from: '  return withdrawn.said !== "" ? withdrawn.said : UPDATE_COPY.offerWithdrawn(withdrawn.version);',
    to: '  const staged = Array.isArray(view?.offers) && view.offers[0] ? view.offers[0].version : withdrawn.version;\n  return withdrawn.said !== "" ? withdrawn.said : UPDATE_COPY.offerWithdrawn(staged);',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "a withdrawal that names no release is read as one that does",
    file: "src/server.ts",
    from: '  if (raw.state === "withdrawn" && to === "") return updateIntentUnknown("release");',
    to: '  if (false) return updateIntentUnknown("release");',
    case: "updatesPlatform",
  },
  {
    claim: PLATFORM_OFFER_CLAIM,
    name: "the console's refusal is read as an offer it does not make",
    file: "src/server.ts",
    from: '        if (refused !== "") return { state: "none", from: "", to: "", offer: "", reason: refused, said: "", attempt: null };',
    to: '        if (refused !== "" || true) return { state: "none", from: "", to: "", offer: "", reason: refused, said: "", attempt: null };',
    case: "updatesPlatform",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "the release that did not take is offered again, over the door's own refusal",
    file: "src/server.ts",
    from: '  const retried = (offer: any) => fellBack === null || offer.version !== fellBack.version;',
    to: '  const retried = (offer: any) => true;',
    case: "updatesFellBack",
  },
  {
    // THE OTHER HALF OF THE SAME RULE (main's ruling 2026-12-21, user walk run 99, NEW-99-A):
    // a record that names the marker's release AND names no other chain has nothing to print --
    // the release that did not take would be the only one there is, so the sentence would say
    // "the update to X did not take, so your piercloud runs X" (pc-control #2354). That shape
    // stays the chain's fault and is never a move. (The mutant this replaces mutated the old
    // rule INTO the new one; the code now does what this one forbids.)
    claim: BOOTED_RELEASE_CLAIM,
    name: "a record with no other chain to name is drawn as a move, so the release that did not take is also the one that runs",
    file: "src/server.ts",
    from: '  if (runs !== "" && runs === version && (backTo === "" || backTo === version)) return null;',
    to: '  if (runs !== "" && runs === version && backTo === version) return null;',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "a fallback the piercloud has applied past is drawn over the release that runs",
    file: "src/server.ts",
    from: '  if (runs !== "" && compareVersions(runs, version) > 0) return null;',
    to: '  if (false) return null;',
    case: "updatesFellBack",
  },
  {
    claim: FELLBACK_CLAIM,
    name: "an update that went back is drawn as the one in progress",
    file: "src/server.ts",
    from: '    return { phase: "fellback", percent: 0, eta_seconds: 0 };',
    to: '    return { phase: "updated", percent: 100, eta_seconds: 0 };',
    case: "updatesFellBack",
  },
  // LANE pill-fellback, part 2 (pc-tenant progress-state contract, 2026-12-20; user-walk
  // run 49 on pier): the state word, the boot's own release, and the press that must not
  // be drawn over a chain the piercloud went back from.
  {
    claim: FELLBACK_STATE_CLAIM,
    name: "the updater's fell_back state is not a word this build reads, so the whole document fails closed",
    file: "src/server.ts",
    from: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "fell_back", "chain_unapproved"];',
    to: 'const UPDATE_STATES = ["never_checked", "up_to_date", "staged", "applying", "failed", "chain_unapproved"];',
    case: "updatesFellBackState",
  },
  {
    claim: FELLBACK_STATE_CLAIM,
    name: "a fell_back with no record falls through to the up-to-date answer",
    file: "src/server.ts",
    from: '  if (view.state === "fell_back" && view.fell_back === null) return { ...view, state: "unreadable", unreadable_reason: "state" };',
    to: '  if (false) return { ...view, state: "unreadable", unreadable_reason: "state" };',
    case: "updatesFellBackState",
  },
  {
    claim: FELLBACK_STATE_CLAIM,
    name: "the boot's own release is passed through unread, so a path reads as a version",
    file: "src/server.ts",
    from: '  const booted = updateVersion(raw.booted);',
    to: '  const booted = raw.booted;',
    case: "updatesFellBackState",
  },
  {
    claim: FELLBACK_STATE_CLAIM,
    name: "the chain a piercloud went back from still asks for a passkey, beside an offer the door draws",
    file: "src/app.ts",
    from: '  const waitingChain = fellBackLine === "" ? updateChainAwaitingApproval(view) : null;',
    to: '  const waitingChain = updateChainAwaitingApproval(view);',
    case: "updatesFellBackState",
  },
  // LANE pill-fellback, part 2 (user-walk run 50, tutto, 2026-12-20 18:00Z): the whole
  // document used to be thrown away for one half it could not vouch for, and the sentence
  // it drew told the person to reload.
  {
    claim: UNREADABLE_FACTS_CLAIM,
    name: "a state word this build does not know throws the whole document away",
    file: "src/server.ts",
    from: '  const knownState = UPDATE_STATES.includes(doc.state) ? doc.state : "unreadable";',
    to: '  const knownState = UPDATE_STATES.includes(doc.state) ? doc.state : "";',
    case: "updatesUnreadableFacts",
  },
  {
    claim: UNREADABLE_FACTS_CLAIM,
    name: "a staged release with no offer above what runs throws the whole document away",
    file: "src/server.ts",
    from: '  if (view.state === "staged" && view.offers.length === 0) return { ...view, state: "unreadable", unreadable_reason: "offer" };',
    to: '  if (view.state === "staged" && view.offers.length === 0) return unreadable;',
    case: "updatesUnreadableFacts",
  },
  {
    claim: UNREADABLE_FACTS_CLAIM,
    name: "the attempt that ended is not read off a document this build could not vouch for",
    file: "src/app.ts",
    from: 'export function attemptEnded(view: any = undefined) {',
    to: 'export function attemptEnded(view: any = undefined) {\n  if (true) return view !== null && view !== undefined && typeof view === "object" && view.state === "failed";',
    case: "updatesUnreadableFacts",
  },
  {
    claim: UNREADABLE_FACTS_CLAIM,
    name: "a document this build could not vouch for claims everything is up to date",
    file: "src/app.ts",
    from: '  if (view.state === "unreadable") return carries ? { headline: unreadableSays(view), action: null } : null;',
    to: '  if (view.state === "unreadable") return null;',
    case: "updatesUnreadableFacts",
  },
  {
    claim: UNREADABLE_FACTS_CLAIM,
    name: "the page tells a person to reload instead of reading again by itself",
    file: "src/app.ts",
    from: "  unreadable: \"We cannot show all of your piercloud's updates right now. This page reads them again by itself in a minute.\",",
    to: "  unreadable: \"We cannot show all of your piercloud's updates right now. Reload this page in a minute.\",",
    case: "updatesUnreadableFacts",
  },
  {
    claim: FAILED_ATTEMPT_CLAIM,
    name: "a failed attempt is followed by the release that did NOT stand",
    file: "src/app.ts",
    from: '  if (offer !== attempted) return UPDATE_COPY.nextOffer(offer);',
    to: '  if (offer === attempted) return UPDATE_COPY.nextOffer(offer);',
    case: "app",
  },
  {
    claim: FAILED_ATTEMPT_CLAIM,
    name: "a machine of the person's own is told what a console it is not on offers it",
    file: "src/app.ts",
    from: '  if (view.own_machine === true) return UPDATE_COPY.stillWaiting;',
    to: '  if (false) return UPDATE_COPY.stillWaiting;',
    case: "app",
  },
  {
    claim: FAILED_ATTEMPT_CLAIM,
    name: "the platform's own attempt is read as a retry it never said yes to",
    file: "src/server.ts",
    from: '  const retry = raw.retry === true ? true : raw.retry === false ? false : null;',
    to: '  const retry = raw.retry === true;',
    case: "updatesFellBackState",
  },
  {
    claim: UPDATES_PENDING_CLAIM,
    name: "the waiting line goes on calling itself a check however long the read has not answered",
    file: "src/app.ts",
    from: '  if (typeof waitedMs === "number" && Number.isFinite(waitedMs) && waitedMs >= UPDATE_PENDING_MS) {\n    return UPDATE_COPY.notAnswered;\n  }\n',
    to: "",
    case: "updatesPendingPage",
  },
  {
    claim: UPDATES_PENDING_CLAIM,
    name: "a page with nothing read replaces its settings with the one line again (run 51's blank tab)",
    file: "src/app.ts",
    from: '  if (!haveDoc) {\n    // ... AND IT SAYS SO TO A SCREEN READER (run 57, NEW-57-4): the paint whose lines say a\n    // read is still out must not report itself settled while it does.\n    return h("div", { className: "flex flex-col gap-4 text-sm", "aria-busy": "true" },',
    to: '  if (!haveDoc) {\n    return h("p", { className: "text-muted-foreground" }, pending.update);\n    return h("div", { className: "flex flex-col gap-4 text-sm", "aria-busy": "true" },',
    case: "updatesPendingPage",
  },
  {
    claim: UPDATES_PENDING_CLAIM,
    name: "the security section is gone again while the update read is out",
    file: "src/app.ts",
    from: '      h("div", { className: "flex flex-col gap-1" },\n        h("p", { className: "font-medium" }, UPDATE_COPY.patchTitle),\n        h("p", { className: "text-muted-foreground" }, pending.security)),',
    to: "      null,",
    case: "updatesPendingPage",
  },
  {
    claim: UPDATES_PENDING_CLAIM,
    name: "the window line claims no window is set over a window this page never read",
    file: "src/app.ts",
    // ... the anchor moved with NEW-256-A: the unreadable arm draws its lines through one
    // reader now, so the mutation is written over that shape and the claim is unchanged.
    from: '    })() : windowUnreadableLines(read).map((line: any, at: number) =>\n      h("p", { key: at, className: "text-muted-foreground" }, line)))\n      : h("p", { className: "text-muted-foreground" }, pending.window),',
    to: '    })() : windowUnreadableLines(read).map((line: any, at: number) =>\n      h("p", { key: at, className: "text-muted-foreground" }, line)))\n      : h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowNone),',
    case: "updatesPendingPage",
  },
  // ... and the mutant that used to sit here ("the form is live over a window nobody has read")
  // mutated `windowFormOff`, and a disabled control no longer exists to enable: the form is not
  // drawn. WINDOW_NOT_READ_CLAIM's mutant covers the defect it was written for.
  {
    claim: HOME_STATE_LINE_CLAIM,
    name: "the home card drops its own read-state line and falls back to an empty title",
    file: "src/app.ts",
    from: '  const stateLine = story === null ? homeStateLine(read, view) : "";',
    to: '  const stateLine = "";',
    case: "homeStateLine",
  },
  {
    claim: HOME_STATE_LINE_CLAIM,
    name: "the unreadable sentence is drawn twice, once by the read and once by the answer",
    file: "src/app.ts",
    from: '  const headline = story === null && answer !== null && !countdown && !updateBarOnHome(view) && stateLine === ""\n    ? answer.headline : "";',
    to: '  const headline = story === null && answer !== null && !countdown && !updateBarOnHome(view)\n    ? answer.headline : "";',
    case: "homeStateLine",
  },
  {
    claim: HOME_STATE_LINE_CLAIM,
    name: "a document nobody could read is drawn as a check under way",
    file: "src/app.ts",
    from: '  if (view.state === "unreadable") return unreadableSays(view);\n  return "";',
    to: '  return "";',
    case: "homeStateLine",
  },
  {
    // The fallback itself: every unknown address draws the first row's page again.
    claim: PANE_ROUTE_CLAIM,
    name: "an unknown address draws the first row's page again",
    file: "src/app.ts",
    from: "  return panels.find((panel: any) => panel.id === wanted) || null;",
    to: "  return panels.find((panel: any) => panel.id === wanted) || panels[0];",
    case: "paneRouting",
  },
  {
    // The sidebar's own half of it: no row is the page, so no row may be marked.
    claim: PANE_ROUTE_CLAIM,
    name: "the sidebar marks the first row as the page an unknown address is on",
    file: "src/app.ts",
    from: '  const current = chosen === null ? "" : chosen.id;',
    to: '  const current = (chosen === null ? panels[0] : chosen).id;',
    case: "paneRouting",
  },
  {
    // The address is the router's text, not the card's: quoting it whole prints a
    // path, a query or a stranger's URL as this page's own sentence.
    claim: PANE_ROUTE_CLAIM,
    name: "the address is quoted back whole, whatever shape it has",
    file: "src/app.ts",
    from: '  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(wanted) ? wanted : "";',
    to: "  return wanted;",
    case: "paneRouting",
  },
// NEW-115-C: the half-sentence that read as a check that had stopped. Three ways back.
  {
    // The line dates the slice's own run and the card says nothing about it: the run-115 frame.
    claim: CHECK_WHY_CLAIM,
    name: "a machine of the person's own dates its hourly run as if it were a live look",
    file: "src/app.ts",
    from: "  return UPDATE_COPY.checkHourly;",
    to: '  if (view.own_machine === true) return "";\n  return UPDATE_COPY.checkHourly;',
    case: "checkWhy",
  },
  {
    // A platform that did not answer is left unnamed, so the growing age is the only thing the
    // person has to go on.
    claim: CHECK_WHY_CLAIM,
    name: "a platform that did not answer is silently dated by the slice's own run",
    file: "src/app.ts",
    from: "  return UPDATE_COPY.checkHourly;",
    to: '  if (view.own_machine !== true) return "";\n  return UPDATE_COPY.checkHourly;',
    case: "checkWhy",
  },
  {
    // The sentence explains a check the card never dated: the guard becomes its own stamp test, so a
    // stamp releaseCheckLine refuses still gets a sentence under no line at all (maintainer pass).
    claim: CHECK_WHY_CLAIM,
    name: "the sentence explains a check the card never dated",
    file: "src/app.ts",
    from: '  if (releaseCheckLine(view) === "") return "";',
    to: '  if (typeof view.generated_at !== "string" && typeof view.checked_at !== "string") return "";',
    case: "checkWhy",
  },
  {
    // The card's own sentence is drawn over an ANSWER, which is a claim the view does not carry:
    // every hosted card would then say the platform has not answered while it had.
    claim: CHECK_WHY_CLAIM,
    name: "an answered read is still told the platform did not answer",
    file: "src/app.ts",
    from: "  if (platformAnswered(view)) return \"\";",
    to: "  if (false) return \"\";",
    case: "checkWhy",
  },
  {
    // NEW-72-B's own frame, put back: the sentence the walk photographed, drawn over a page
    // that has read nothing (the shipped state of the card's line).
    claim: FIRST_PAINT_CLAIM,
    name: "the first paint tells three sign-ins the piercloud needs an update",
    file: "src/app.ts",
    from: '  if (!readAnswered(read)) return card.plan;',
    to: '  if (!readAnswered(read)) return CONNECT_COPY.needsUpdate;',
    case: "settingsFirstPaint",
  },
  {
    // Run 43's other half: the slot is blank again until an answer arrives.
    claim: FIRST_PAINT_CLAIM,
    name: "the first paint draws no line at all where the connected line goes",
    file: "src/app.ts",
    from: '  return failure === "" ? [{ kind: "checking", text: CONNECT_COPY.checking }] : [];',
    to: "  return [];",
    case: "settingsFirstPaint",
  },
  {
    // A read that FAILED is not a read under way, so its own sentence must not come back as a wait.
    claim: FIRST_PAINT_CLAIM,
    name: "a read that failed draws the checking line again",
    file: "src/app.ts",
    from: '  return failure === "" ? [{ kind: "checking", text: CONNECT_COPY.checking }] : [];',
    to: '  return [{ kind: "checking", text: CONNECT_COPY.checking }];',
    case: "settingsFirstPaint",
  },
  {
    // The walk's settle detector believed the frame because nothing reported a read outstanding.
    claim: FIRST_PAINT_CLAIM,
    name: "the paint reports itself settled while it is still reading",
    file: "src/app.ts",
    from: '  if (state.busy) shell["aria-busy"] = "true";',
    to: '  if (!answered) shell["aria-busy"] = "false";',
    case: "settingsFirstPaint",
  },
  // NEW-115-B: the wait that never ended. Three ways to put it back.
  {
    // The page goes on reporting itself busy after it gave up: a screen reader is told a
    // settled page has not arrived, which is the run-115 frame exactly.
    claim: CONNECT_BOUND_CLAIM,
    name: "a page that gave up still reports itself busy",
    file: "src/app.ts",
    from: '  return { busy: lines.some((line: any) => line.kind === "checking"), lines, alert: said };',
    to: "  return { busy: !readAnswered(read), lines, alert: said };",
    case: "connectReadBound",
  },
  {
    // A give-up that belongs to the page instead of to the read it timed out on: the sentence
    // then stands over the NEXT read (a saved key, a sign-in), which is the frame the maintainer
    // pass found -- and that read had no timer of its own.
    claim: CONNECT_BOUND_CLAIM,
    name: "a give-up outlives the read it timed out on",
    file: "src/app.ts",
    from: "  return Number.isInteger(attempt) && attempt > 0 && attempt === gaveUpAttempt;",
    to: "  return Number.isInteger(attempt) && attempt > 0;",
    case: "connectReadBound",
  },
  {
    // The give-up sentence becomes the checking line again: the page reads as working when
    // nobody is working, which is the sentence the walk photographed.
    claim: CONNECT_BOUND_CLAIM,
    name: "a read that did not answer keeps saying it is checking",
    file: "src/app.ts",
    from: '  const said = failure === "" && missed ? CONNECT_COPY.noAnswer : (typeof failure === "string" ? failure : "");',
    to: '  const said = typeof failure === "string" ? failure : "";',
    case: "connectReadBound",
  },
  {
    // The server half keeps a write's bound on a read: the page's own bound then waits on a
    // socket that may hold it for thirty seconds, and the run-115 frame is one relay away.
    claim: CONNECT_BOUND_CLAIM,
    name: "the settings reads keep a write's thirty-second bound",
    file: "src/server.ts",
    from: 'await adminRequest("GET", "/v1/providers", undefined, { timeoutMs: ADMIN_READ_TIMEOUT_MS })',
    to: 'await adminRequest("GET", "/v1/providers")',
    case: "connectReadBound",
  },
  // NEW-75-A : the one sentence, and the three ways it can be broken.
  {
    // The walk's own state: the card said "stopped partway ... may be left switched off" and then
    // the updater's sentence under it, while the piercloud's page said "did not apply".
    claim: FAIL_STORY_CLAIM,
    name: "a failed attempt goes back to a sentence of its own, with a pledge under it",
    file: "src/app.ts",
    from: "  return UPDATE_COPY.failStory(attempted, failStoryPartial(view, attempted));",
    to: "  return UPDATE_COPY.failed(attempted, running, next);",
    case: "updatesFailStory",
  },
  {
    // The ring's own partial=yes is one of the two words that earns the clause; a card that
    // reads only the pass record says nothing about the disk the ring described.
    claim: FAIL_STORY_CLAIM,
    name: "the ring's own partial record is dropped, so only a stopped pass can earn the clause",
    file: "src/app.ts",
    from: '  return convergeRecordedLater(view) || (partial !== "" && sameRelease(partial, attempted));',
    to: "  return convergeRecordedLater(view) || false;",
    case: "updatesFailStory",
  },
  {
    // The mismatch pc-tenant #3953 drew (an attempt for 0.3.185 beside a ring whose
    // partial=yes belongs to another release): the sentence claiming part of the release it
    // NAMES is on a disk that holds part of a different one. The clause has to name a release.
    claim: FAIL_STORY_CLAIM,
    name: "any partial record earns the clause, whatever release it names",
    file: "src/app.ts",
    from: '  return convergeRecordedLater(view) || (partial !== "" && sameRelease(partial, attempted));',
    to: '  return convergeRecordedLater(view) || partial !== "";',
    case: "updatesFailStory",
  },
  {
    // The ring's record and the pass record are an OR on both surfaces. An if/else is the
    // stricter side of one sentence: a partial about ANOTHER release would suppress the pass
    // this card did record, while the page draws the clause for it.
    claim: FAIL_STORY_CLAIM,
    name: "a ring record about another release suppresses the pass this card recorded",
    file: "src/app.ts",
    from: '  return convergeRecordedLater(view) || (partial !== "" && sameRelease(partial, attempted));',
    to: '  return partial !== "" ? sameRelease(partial, attempted) : convergeRecordedLater(view);',
    case: "updatesFailStory",
  },
  {
    // A self-built release is numbered X.Y.(base*1000+local), so the page folds the name back
    // to its base before comparing. A card that compares the raw triple calls one release two.
    claim: FAIL_STORY_CLAIM,
    name: "the self-built numbering is compared as a text triple, so one release reads as two",
    file: "src/app.ts",
    from: "  return patch >= 1000 ? [out[0], out[1], Math.floor(patch / 1000), patch % 1000] : [out[0], out[1], patch, 0];",
    to: "  return [out[0], out[1], patch, 0];",
    case: "updatesFailStory",
  },
  {
    // The second telling the walk read: the root tool's own sentence, directly under the one
    // sentence that has just said it.
    claim: FAIL_STORY_CLAIM,
    name: "the updater's own sentence comes back under the headline",
    file: "src/app.ts",
    from: '  const interrupted = last !== null && last.outcome === "interrupted";',
    to: "  const interrupted = true;",
    case: "updatesFailStory",
  },
  {
    // A release the host took back is not one a press retries, whatever the sentence's last
    // clause says.
    claim: FAIL_STORY_CLAIM,
    name: "the sentence's last clause overrules a platform that says a press cannot change the outcome",
    file: "src/app.ts",
    from: "  if (!pressRetries) return UPDATE_COPY.failed(attempted, running, next);",
    to: "  if (!pressRetries && false) return UPDATE_COPY.failed(attempted, running, next);",
    case: "updatesFailStory",
  },
  {
    // pc-control cut this promise on 2026-12-20 (c8dc49d7) after proving the play re-runs from
    // its first task: a resumption is the one thing the sentence may not say.
    claim: FAIL_STORY_CLAIM,
    name: "the sentence promises a run that starts where the failed one stopped",
    file: "src/app.ts",
    from: '    + ", and approving it again retries it.",',
    to: '    + ", and approving it again picks it up where it stopped.",',
    case: "updatesFailStory",
  },
  // NEW-81-B : a run that ended without applying the update is named on the card, and no press
  // rides on it that would replay the same refusal (pc-tenant #4003, the door's own two arms).
  {
    // The defect itself: the card offered the release the run had already refused while the door
    // beside it said the update did not start.
    claim: RUN_ENDED_CLAIM,
    name: "an ending recorded for another release is drawn over this one",
    file: "src/app.ts",
    from: '  if (candidate !== "" && !sameRelease(candidate, to)) return null;',
    to: '  if (candidate !== "" && !sameRelease(candidate, to) && false) return null;',
    case: "updatesRunEnded",
  },
  {
    // ONE ENDING, ONE RELEASE: a record that names a release is dropped outright, so the arm
    // never draws for the ending this case is about.
    claim: RUN_ENDED_CLAIM,
    name: "any record that names a release is thrown away, so the arm never draws",
    file: "src/app.ts",
    from: '  if (candidate !== "" && !sameRelease(candidate, to)) return null;',
    to: '  if (candidate !== "") return null;',
    case: "updatesRunEnded",
  },
  {
    // A RUN THAT APPLIED ITS RELEASE IS THE NEWS, NOT THIS ARM.
    claim: RUN_ENDED_CLAIM,
    name: "a run that applied its release is drawn as a run that ended without applying it",
    file: "src/app.ts",
    from: '  if (run === null || typeof run.result !== "string" || run.result === "" || run.result === "applied") return null;\n  // THE RELEASE THIS CARD IS SHOWING.',
    to: '  if (run === null || typeof run.result !== "string" || run.result === "") return null;\n  // THE RELEASE THIS CARD IS SHOWING.',
    case: "updatesRunEnded",
  },
  {
    // AN ATTEMPT THAT STARTED IS NOT A RUN THAT NEVER APPLIED: the document's own record of a
    // pass on this release is the failure arms' subject.
    claim: RUN_ENDED_CLAIM,
    name: "a pass the document recorded on this release is still called a run that never started",
    file: "src/app.ts",
    from: '  if (last !== null && typeof last.version === "string" && sameRelease(last.version, to)\n    && typeof last.at === "string" && last.at !== "") return null;',
    to: '  if (last !== null && typeof last.version === "string" && sameRelease(last.version, to)\n    && typeof last.at === "string" && last.at !== "" && false) return null;',
    case: "updatesRunEnded",
  },
  {
    // A RELEASE THAT HAS SINCE COME UP IS A SUCCESS no record undoes.
    claim: RUN_ENDED_CLAIM,
    name: "a release that has since come up is still drawn as an ended run",
    file: "src/app.ts",
    from: '  if (running !== "" && releaseNotBelow(running, to)) return null;',
    to: '  if (running !== "" && releaseNotBelow(running, to) && false) return null;',
    case: "updatesRunEnded",
  },
  {
    // THE PRESS: no-intent is the one reason a press cannot change, and the door draws no tap
    // over it either (its own retryReplaysARefusal).
    claim: RUN_ENDED_CLAIM,
    name: "the approval is drawn again over a run that ended for want of an intent",
    file: "src/app.ts",
    from: '  if (runEndedNoPressOn(view, version)) return true;',
    to: "  if (false) return true;",
    case: "updatesRunEnded",
  },
  {
    // ... AND ONLY THAT REASON: staged-not-applied is a run with no approval at all, and
    // attempt-failed is a press that did matter, so the tap stays for both.
    claim: RUN_ENDED_CLAIM,
    name: "every unapplied reason withdraws the press, taking the only act a person has",
    file: "src/app.ts",
    from: '  if (run.reason !== "no-intent") return false;',
    to: '  if (run.reason !== "no-intent" && false) return false;',
    case: "updatesRunEnded",
  },
  {
    // THE SENTENCE IS THE DOOR'S, BYTE FOR BYTE: one ending owes one account on every surface.
    claim: RUN_ENDED_CLAIM,
    name: "the card says the update did not finish, over a run that never started",
    file: "src/app.ts",
    from: '  runEndedLead: (version: any) => "The update to " + (String(version) === "" ? "the new version" : "version " + version)\n    + " did not start: the run that installs updates ended without applying it.",',
    to: '  runEndedLead: (version: any) => "The update to " + (String(version) === "" ? "the new version" : "version " + version)\n    + " did not finish.",',
    case: "updatesRunEnded",
  },
  {
    // WHAT HAPPENS INSTEAD: the console's silence about a retry is not the answer over a run
    // that refused, and it was the sentence on the card the walk measured.
    claim: RUN_ENDED_CLAIM,
    name: "the withheld block goes back to the account's silence about a retry",
    file: "src/app.ts",
    from: "  if (runEndedNoPressOn(view, named)) return UPDATE_COPY.runEndedNext;",
    to: "  if (false) return UPDATE_COPY.runEndedNext;",
    case: "updatesRunEnded",
  },
  {
    // NEW-129-A: the press is withheld again by the stale no-intent run_end over a failed
    // attempt (the state test and tutto were measured in at 19:18Z).
    claim: FAILED_RETRY_CLAIM,
    name: "the card reads a stale no-intent run_end over a failed attempt and withholds its retry",
    file: "src/app.ts",
    from: '  if (runEndedNoPressOn(view, version)) return true;',
    to: '  if (retryReplaysARefusal(view, RELEASE_RE.test(String(version)) ? String(version) : pressTarget(view))) return true;',
    case: "updatesFailedRetryCard",
  },
  {
    // THE ENDING IS DATED BY ITS OWN RECORD, never by the run's start (NEW-71-B's rule).
    claim: RUN_ENDED_CLAIM,
    name: "the ending draws no date at all",
    file: "src/app.ts",
    from: '  return when === "" ? "" : UPDATE_COPY.runEndedWhen(when);',
    to: '  return "";',
    case: "updatesRunEnded",
  },
  {
    // ONE VERSION ONCE: the pledge names the release it runs, so the line above stands aside.
    claim: RUN_ENDED_CLAIM,
    name: "the release line is drawn beside the pledge that already names it",
    file: "src/app.ts",
    from: '    : (namedByNews || fellBack || runEnded ? "" : UPDATE_COPY.running(running));',
    to: '    : (namedByNews || fellBack ? "" : UPDATE_COPY.running(running));',
    case: "updatesRunEnded",
  },
  {
    // HOME ANSWERS TOO, and with no control: this is the line the person reads first.
    claim: RUN_ENDED_CLAIM,
    name: "home goes on offering the update the run ended without applying",
    file: "src/app.ts",
    from: "  const endedRun = runEndedNotInstalled(view);\n  if (endedRun !== null) {",
    to: "  const endedRun = runEndedNotInstalled(view);\n  if (endedRun !== null && false) {",
    case: "updatesRunEnded",
  },
  {
    // NOTHING ON THE CARD ASKS FOR A PRESS over an ended run (the door's panel has no actions).
    claim: RUN_ENDED_CLAIM,
    name: "the card still counts the ended run's release as its next step",
    file: "src/app.ts",
    from: '  if (runEndedNotInstalled(view) !== null) return "";',
    to: '  if (runEndedNotInstalled(view) !== null && false) return "";',
    case: "updatesRunEnded",
  },
  {
    // THE PANE'S OFFER BLOCKS STAND ASIDE, as the withdrawn release's block does.
    claim: RUN_ENDED_CLAIM,
    name: "the pane draws its offer block over the run that ended",
    file: "src/app.ts",
    from: '    endedRun !== null || (view as any).state === "applying" || updateWaitingNow(view) || sliceInstallRunning(view)',
    to: '    (view as any).state === "applying" || updateWaitingNow(view) || sliceInstallRunning(view)',
    case: "updatesRunEnded",
  },
  {
    // THE NARROWNESS IS THE RULE (a maintainer review of the first cut drew this red): the card
    // stands its offer blocks and home down for NO-INTENT, and a version that stood them down for
    // every unapplied reason withdrew the only act a run with no approval at all needs.
    claim: RUN_ENDED_CLAIM,
    name: "every unapplied ending stands the offer and home down, taking the press that matters",
    file: "src/app.ts",
    from: "  return retryReplaysARefusal(view, ended.to) ? ended : null;",
    to: "  return ended;",
    case: "updatesRunEnded",
  },
  {
    // ... AND THE SECTION IS PINNED ON ITS RENDER, not on the source: an arm that never draws
    // leaves the card offering the release the run had already refused.
    claim: RUN_ENDED_CLAIM,
    name: "the card's own block is gated off, so the ending is drawn nowhere on the pane",
    file: "src/app.ts",
    from: "      : endedRun !== null\n",
    to: "      : endedRun !== null && false\n",
    case: "updatesRunEnded",
  },
  {
    // THE SIDEBAR ICON IS ONE OF THE SURFACES: an icon that lit over an ending no press can
    // answer is the same contradiction one surface over.
    claim: RUN_ENDED_CLAIM,
    name: "the sidebar icon lights over an ending no press can answer",
    file: "src/app.ts",
    from: '  if (runEndedNotInstalled(view) !== null) return false;',
    to: '  if (runEndedNotInstalled(view) !== null && false) return false;',
    case: "updatesRunEnded",
  },
  {
    // THE READER'S OWN FOLD: a writer that named no result still leaves rc, and 3 is the tool's
    // own unapplied class (scripts/pc-release-update's UNAPPLIED_EXIT).
    claim: RUN_ENDED_CLAIM,
    name: "an ending with no word is read as a fault whatever its exit status",
    file: "src/server.ts",
    from: '  return rc === UPDATE_RUN_UNAPPLIED_EXIT ? "unapplied" : "failed";',
    to: '  return "failed";',
    case: "updatesRunEnded",
  },
  {
    // ... AND A REASON IS THE WRITER'S WORD: a reader that tidied one would be writing it.
    claim: RUN_ENDED_CLAIM,
    name: "a reason in words is carried as if it were a reason word",
    file: "src/server.ts",
    from: '  return /^[a-z0-9-]+$/.test(reason) ? reason : "";',
    to: "  return reason;",
    case: "updatesRunEnded",
  },
  {
    // The defect of run 83 as it shipped: the "from" taken from the finished update whether or
    // not the finished update is the record the sentence's instant came from, so a countdown
    // being finished by a fresh apply named the release the update BEFORE it came from.
    claim: FROM_RECORD_CLAIM,
    name: "the from of the update before this one is named as this update's",
    file: "src/app.ts",
    from: '  const namedFrom = instantFromFinished && typeof updated.from_version === "string" && updated.from_version !== ""',
    to: '  const namedFrom = typeof updated.from_version === "string" && updated.from_version !== ""',
    case: "app",
  },
  {
    // The defect of run 85 as it shipped, on the answer: a standing countdown answers every
    // question, so the newer release the door names is never mentioned.
    claim: NEWER_OFFER_CLAIM,
    name: "a standing restart withholds a newer offer from the card's answer",
    file: "src/app.ts",
    from: "  if (countedRestart && !(primary !== null && offerAboveCountdown(view, primary.version))) {",
    to: "  if (countedRestart) {",
    case: "app",
  },
  {
    claim: WINDOW_NOT_READ_CLAIM,
    name: "the window form is drawn over a window nobody has read",
    file: "src/app.ts",
    from: "  return haveDoc === true && windowFormReadable(view);",
    to: "  return true;",
    case: "updatesPendingPage",
  },
  {
    // The defect of run 87 as it shipped: the countdown was the seconds the server read PLUS the
    // card's own mount time, so it started over on every re-mount and a reload could read a
    // number frozen in a minute and a half.
    claim: COUNTDOWN_FROM_DUE_CLAIM,
    name: "the countdown starts over from the seconds the server read",
    file: "src/app.ts",
    from: "  const left = countdownLeft(restart);",
    to: "  const left = Math.max(0, restart.remaining_seconds);",
    case: "app",
  },
  {
    // ... and the same defect one block down: the answer names the offer and the page draws none.
    claim: NEWER_OFFER_CLAIM,
    name: "the offer block is withheld over a standing restart even for a newer release",
    file: "src/app.ts",
    // The gate reads the one countdown reader now (NEW-113-B): the mutant is the same claim, a
    // standing countdown withholding the offer block over a NEWER release.
    from: '      || (shownRestart !== null && !offerAboveCountdown(view, primary.version))',
    to: '      || (shownRestart !== null)',
    case: "updatesRestartNewerOffer",
  },
  {
    // The record rows, as they shipped: the browser's locale string, numeric day and all.
    claim: RECORD_ROWS_CLOCK_CLAIM,
    name: "a platform record row prints the browser's locale string again",
    file: "src/app.ts",
    from: "  return updateWhen(value);",
    to: "  if (typeof value !== \"string\") return \"\";\n  const parsed = Date.parse(value);\n  if (Number.isNaN(parsed)) return \"\";\n  return new Date(parsed).toLocaleString();",
    case: "recordRowsOneClock",
  },
  {
    // The day, as it shipped: the browser's numeric date, which reads as two different days.
    claim: DAY_FORM_CLAIM,
    name: "a day older than yesterday is a numeric date again",
    file: "src/app.ts",
    from: 'when.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })',
    to: "when.toLocaleDateString([], {})",
    case: "updatesDayForm",
  },
  {
    // The style itself, as it shipped: the browser's locale string for every instant, which is the
    // 12-hour form the two "checked" lines disagreed in.
    claim: ONE_CLOCK_CLAIM,
    name: "an instant is drawn in the browser's own locale string again",
    file: "src/app.ts",
    from: "  return updateNewsWhen(parsed, clockNow);",
    to: "  return new Date(parsed).toLocaleString();",
    case: "updatesOneClock",
  },
  {
    // ... and the sentence that carries one of them, with its own preposition back in front of a
    // stamp that already opens with its day: "updates at today at 14:18".
    claim: ONE_CLOCK_CLAIM,
    name: "the read line adds its own preposition in front of the stamp",
    file: "src/app.ts",
    from: '  pageRead: (when: any) => "Last refreshed " + when + ".",',
    to: '  pageRead: (when: any) => "Last refreshed at " + when + ".",',
    case: "updatesOneClock",
  },
  {
    // A TURN THAT NEVER BEGINS (dev-zone-home, 2026-12-22): the test slice's chat
    // sat two minutes in front of nothing because the harness took the submit and
    // never opened a turn, and the bridge had no bound of its own. This is that
    // bound, and the mutant silences it.
    claim: START_CLAIM,
    name: "the accepted turn that never starts is left to bb's own clocks",
    file: "src/host.ts",
    from: '  const stillWaiting = () => state.turns.get(threadId) === turn && !turn.boundarySent && turn.turn === null;',
    to: '  const stillWaiting = () => false;',
    case: "turnStart",
  },
  {
    // ... and the bound is a bound on the WAIT: a turn that has begun answers
    // when it answers, and the start timer may not fail it.
    claim: START_WAIT_CLAIM,
    name: "the start bound measures a turn that has already started",
    file: "src/host.ts",
    from: '  const stillWaiting = () => state.turns.get(threadId) === turn && !turn.boundarySent && turn.turn === null;',
    to: '  const stillWaiting = () => state.turns.get(threadId) === turn && !turn.boundarySent;',
    case: "turnStartLive",
  },
  {
    // The person's first fact is that nothing is dead: the still-starting line is
    // drawn at 15 s, fails nothing, and is never drawn over a turn that began.
    claim: START_NOTICE_CLAIM,
    name: "a turn that has not started says nothing until it is failed",
    file: "src/host.ts",
    from: '    const step = runInFlight(threadId);\n    if (step) turn.stepSaid = true;\n    sendDeltas(threadId, [{',
    to: '    const step = runInFlight(threadId);\n    if (step) turn.stepSaid = true;\n    return;\n    sendDeltas(threadId, [{',
    case: "turnStart",
  },
  {
    // bb has no turn for a submit that never started one: the acceptance lands in
    // its pending list only without a provider turn id, and turn.open is what
    // opens a turn for it. Without that open, the boundary and its sentence are
    // dropped and the page keeps its own error with nothing under it.
    claim: UNSTARTED_TURN_OPEN_CLAIM,
    name: "the never-started turn's close names no turn for bb to close",
    file: "src/host.ts",
    from: '        : [{ kind: "input.accepted", clientRequestId: turn.requestId }]),\n      { kind: "turn.open" },',
    to: '        : [{ kind: "input.accepted", clientRequestId: turn.requestId }]),',
    case: "turnStart",
  },
  {
    // #1505 at the other close: a failed turn that ends without the main-run idle
    // leaves bb working under the sentence that says the turn is over.
    claim: FAILED_TURN_CLOSE_CLAIM,
    name: "a failed turn's close carries its reason and no idle",
    file: "src/host.ts",
    from: '    { kind: "turn.boundary", status: event.status, error: { message: words }, claimIfIdle: true, providerTurnId: event.turn },\n    // The SECOND fact of a close, exactly as sendTurnClose sends it (#1505): bb\n    // shows "Working..." until the main run is idle, and a failed turn that ends\n    // without it leaves the thread busy under the sentence that says it is over.\n    { kind: "turn.mainRun", state: "idle" },',
    to: '    { kind: "turn.boundary", status: event.status, error: { message: words }, claimIfIdle: true, providerTurnId: event.turn },',
    case: "failedTurn",
  },
  {
    // The count the card draws wins, and the second line goes: with this removed, the walk's card
    // prints the converge's "step 9 of 34" over the executor's "step 4 since today at 15:39" again.
    claim: ONE_STEP_CLAIM,
    name: "a card that counts the converge's roles also draws the executor's step and its clock",
    file: "src/app.ts",
    from: '  if (homeCardProgress(view) !== null) return "";',
    to: '  if (false) return "";',
    case: "updatesOneStepNumberSurfaces",
  },
  {
    // The window's sentence, with the attempt given back to the person's window: the shipped line,
    // and the one that told him his own passkey press never happened.
    claim: WINDOW_HOLD_COPY_CLAIM,
    name: "the window's line gives the attempt to the person's window again",
    file: "src/app.ts",
    from: '  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again.",',
    to: '  windowHeld: "This update is stopped: the attempt your window made did not finish, and the window does not try it again.",',
    case: "updatesWindowHeld",
  },
  {
    // ... and with the place it is not: an approval "above" that the offer block may not be drawing.
    claim: WINDOW_HOLD_COPY_CLAIM,
    name: "the window's line sends the reader to an approval above that may not be there",
    file: "src/app.ts",
    from: '  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again.",',
    to: '  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again. Approve it above and your piercloud tries once more.",',
    case: "updatesWindowHeld",
  },
  {
    // ... and with the held line drawn over a slice that is retrying the release by itself
    // (NEW-205-A, pier's 0.3.212004: retry {try:1,of:6}, the gate's own retry at 23:47:03Z).
    claim: WINDOW_HOLD_COPY_CLAIM,
    name: "the window's line says nobody will try it again while the slice is retrying",
    file: "src/app.ts",
    from: '  if (retryLive(view) !== null) return false;',
    to: '  if (retryLive(view) !== null && window === undefined) return false;',
    case: "updatesWindowHeld",
  },
  {
    // ... and with a press promised from a page that may carry none (NEW-204-A, user walk run 204,
    // pier): the shipped clause this lane deleted, put back.
    claim: WINDOW_HOLD_COPY_CLAIM,
    name: "the window's line promises an approval the page may not carry",
    file: "src/app.ts",
    from: '  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again.",',
    to: '  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again. It waits for your approval.",',
    case: "updatesWindowHeld",
  },
  {
    // The offer block's sentence, the same blame one surface over.
    claim: WINDOW_HOLD_COPY_CLAIM,
    name: "the offer's held line gives the attempt to the person's window again",
    file: "src/app.ts",
    from: '  approveWindowHeld: "The attempt did not finish, so the window will not install it by itself: the next attempt needs your approval.",',
    to: '  approveWindowHeld: "Your window tried it once and it did not finish, so the window will not install it by itself: the next attempt needs your approval.",',
    case: "updatesWindowHeld",
  },
  {
    // The other half of the same rule, and the one run 176 caught (NEW-176-B): the card's count
    // does not always come from the slice's progress line, it also comes from the decider's own
    // sentence. With this removed, a slice whose line this build cannot read draws
    // "step 10 of 35" over the executor's "step 4 since today at 19:42" again.
    claim: ONE_STEP_CLAIM,
    name: "a card whose story counts the steps also draws the executor's step and its clock",
    file: "src/app.ts",
    from: '  if (storyNamesAStep(updateStory(view))) return "";',
    to: '  if (false) return "";',
    case: "updatesOneStepNumberSurfaces",
  },
  {
    // The count the card draws has to be readable in the first place: this is the line pc_timer.py
    // writes today, and the reader that did not accept its last four fields read every load of a
    // current converge as no progress at all.
    claim: ONE_STEP_CLAIM,
    name: "the converge's own line with the half's budget is read as no count",
    file: "src/server.ts",
    from: "(?: part=([0-9]{1,2}) parts=([0-9]{1,2}))?(?: part_step=([0-9]{1,4}) part_of=([0-9]{1,4}) base=([0-9]{1,4}) total=([0-9]{1,4}))?",
    to: "(?: part=([0-9]{1,2}) parts=([0-9]{1,2}))?",
    case: "updatesOneStepNumberSurfaces",
  },
  {
    // ... and the window it is read through: the whole line is 80-odd bytes, so a 64-byte read cut
    // every count the converge writes today before its end.
    claim: ONE_STEP_CLAIM,
    name: "the converge's line is read through a window that cuts it before its end",
    file: "src/server.ts",
    from: 'readFileSync(CONVERGE_PROGRESS, "utf8").slice(0, 256)',
    to: 'readFileSync(CONVERGE_PROGRESS, "utf8").slice(0, 64)',
    case: "updatesOneStepNumberSurfaces",
  },
];



// --case keeps the smoke-sized lane independent of the full mutant inventory;
// each selected mutant still gets its own copy and the exact run.ts case.
const onlyCaseIndex = process.argv.indexOf("--case");
const onlyCase = onlyCaseIndex < 0 ? null : process.argv[onlyCaseIndex + 1];
const PROVENANCE_MUTANTS = [
  {
    claim: PLATFORM_PROVENANCE_CLAIM,
    name: "the platform's offer is drawn without the signer the console named",
    file: "src/app.ts",
    from: '  if (platform.signed_by === "piercloud") return UPDATE_COPY.signedPlatform;',
    to: '  if (platform.signed_by === "never") return UPDATE_COPY.signedPlatform;',
    case: "platformOfferProvenance",
  },
  {
    claim: PLATFORM_PROVENANCE_CLAIM,
    name: "a signer this build was not taught is drawn as the platform's key",
    file: "src/app.ts",
    from: '  if (platform.signed_by === "piercloud") return UPDATE_COPY.signedPlatform;',
    to: '  if (typeof platform.signed_by === "string") return UPDATE_COPY.signedPlatform;',
    case: "platformOfferProvenance",
  },
  {
    claim: PLATFORM_PROVENANCE_CLAIM,
    name: "the platform's offer drops what an update keeps",
    file: "src/app.ts",
    from: '      UPDATE_COPY.body + " " +',
    to: '      "" +',
    case: "platformOfferProvenance",
  },
  // ===== a move the console says is running is DRAWN (NEW-90-A) =====
  // User walk run 90, tenant test, 2026-12-21 07:37-07:41Z: 0.3.188 approved and installing, the
  // door saying so, the console's intent answering {"state":"updating","from":"0.3.187",
  // "to":"0.3.188","step":"incus.volume.release.ensure","since":"2026-12-21T07:39:38Z"} -- and the
  // card's own page drawing one line, "Your piercloud runs version 0.3.187.", with no move on it
  // and a sidebar row that said nothing either.
  {
    // The block itself: without it the page says what runs and nothing about the install.
    claim: PLATFORM_MOVE_CLAIM,
    name: "the page drops the move the console says is running",
    file: "src/app.ts",
    from: "      || movingPlatform === null || releasedWithdrawn(view, movingPlatform.to) ? null : h(\"div\", {",
    to: "      || true ? null : h(\"div\", {",
    case: "updatesPlatformMove",
  },
  {
    // The instant: "how long has this been going" is the one fact that tells a person whether the
    // install they are watching is fresh or stuck.
    claim: PLATFORM_MOVE_CLAIM,
    name: "the move's start is dropped and the page says nothing about it",
    file: "src/app.ts",
    from: '    platformStepLine(movingPlatform) === ""',
    to: "    true",
    case: "updatesPlatformMove",
  },
  {
    // The row: the walk read a bare "Your piercloud" while tutto's named the update.
    claim: PLATFORM_MOVE_CLAIM,
    name: "the sidebar row says nothing over a move that is running",
    file: "src/app.ts",
    from: '    return moving === null ? "" : UPDATE_COPY.badgeUpdating(moving.to);',
    to: '    return "";',
    case: "updatesPlatformMove",
  },
  {
    // The end of a move: the console's record lagged test by hours still naming the release the
    // slice had already booted.
    claim: PLATFORM_MOVE_CLAIM,
    name: "a move the console still names over the release this piercloud runs is drawn again",
    file: "src/app.ts",
    from: '  if (running !== "" && running === to) return null;',
    to: "  if (false) return null;",
    case: "updatesPlatformMove",
  },
  {
    // The read: the console's own instant, from the answer that carries it.
    claim: PLATFORM_MOVE_CLAIM,
    name: "the server drops the instant the console says the move began",
    file: "src/server.ts",
    from: '  const since = typeof base.since === "string" ? base.since : "";',
    to: '  const since = "";',
    case: "updatesPlatform",
  },
  {
    // ... and it is that state's fact only: an offer's answer carries no move to date.
    claim: PLATFORM_MOVE_CLAIM,
    name: "an instant is read off an answer that names no move",
    file: "src/server.ts",
    from: '  const stepInstant = (value: any) => raw.state === "updating" && typeof value === "string"',
    to: '  const stepInstant = (value: any) => raw.state !== "" && typeof value === "string"',
    case: "updatesPlatform",
  },
  {
    // ... and an instant this build cannot place is no instant.
    claim: PLATFORM_MOVE_CLAIM,
    name: "an instant this build cannot place rides the view as a date",
    file: "src/server.ts",
    from: '    && value.length <= 64 && Number.isFinite(Date.parse(value)) ? value : "";',
    to: '    ? value : "";',
    case: "updatesPlatform",
  },
  // ===== the ending the slice persisted is the card's answer (NEW-91-A) =====
  {
    // THE WALK'S OWN SHAPE: tutto's door said the run ended without applying while its card drew
    // the console's "updating" nineteen minutes later.
    claim: RUN_END_PERSISTED_CLAIM,
    name: "the persisted ending is never read, so the card draws the console's move over a dead run",
    file: "src/server.ts",
    from: "      if ((view as any).run === null || (view as any).run === undefined) {",
    to: "      if (false) {",
    case: "updatesRunEndPersisted",
  },
  {
    // A DOCUMENT THAT SPEAKS IS NEVER OVERRULED: the fallback is for the document that has none.
    claim: RUN_END_PERSISTED_CLAIM,
    name: "the persisted ending overrules the document's own ending",
    file: "src/server.ts",
    from: "      if ((view as any).run === null || (view as any).run === undefined) {",
    to: "      if (true) {",
    case: "updatesRunEndPersisted",
  },
  {
    // A file this card cannot vouch for says nothing: the validator is the same one the document's
    // block goes through.
    claim: RUN_END_PERSISTED_CLAIM,
    name: "the persisted file rides the view unvalidated",
    file: "src/server.ts",
    from: "        (view as any).run = updateRunEnd(await runEndSnapshot());",
    to: "        (view as any).run = await runEndSnapshot();",
    case: "updatesRunEndPersisted",
  },
  {
    // ... and so is the bound every reader here has (a truncated write is the commonest shape).
    claim: RUN_END_PERSISTED_CLAIM,
    name: "the persisted file's size bound is dropped",
    file: "src/server.ts",
    from: "    if (!info.isFile() || info.size > UPDATE_RUN_END_MAX) return null;",
    to: "    if (!info.isFile()) return null;",
    case: "updatesRunEndPersisted",
  },
  {
    claim: PLATFORM_PROVENANCE_CLAIM,
    name: "the console's answer is read for any signer word at all",
    file: "src/server.ts",
    from: '    signed_by: raw.state === "available" && UPDATE_INTENT_SIGNERS.includes(raw.signed_by) ? raw.signed_by : "",',
    to: '    signed_by: raw.state === "available" ? raw.signed_by : "",',
    case: "updatesPlatform",
  },
  {
    // A REFUSED READ REPLACES THE ANSWER AGAIN (the walk's alternation): the unknown state is kept
    // as if it were the console's answer, so the check line falls back to the document's older
    // write and the platform's last_attempt leaves the card with it.
    claim: CHECK_ANSWER_CLAIM,
    name: "a read that did not happen replaces the answer the card already held",
    file: "src/server.ts",
    from: "        if (!updateIntentIsAnswer(value)) return { at: 0, value, staged: want };",
    to: "        if (false) return { at: 0, value, staged: want };",
    case: "updatesCheckStamp",
  },
  {
    // THE STAMP IS THE LAST READ'S, NOT THE ANSWER'S: the answer drawn is the one held (08:17:48Z)
    // while a read the card did not make dates it (08:20:05Z in the case's own fixture).
    claim: CHECK_ANSWER_CLAIM,
    name: "the check is dated by the last read rather than by the answer it draws",
    file: "src/server.ts",
    // (the line moved when the slice's own stored answer became a source of the stamp: 227-A)
    from: '        ? updateIntentStamp(platformAt) : "";',
    to: '        ? updateIntentStamp(Date.now()) : "";',
    case: "updatesCheckStamp",
  },
  // ===== the piercloud's own release, on a page of bb's (NEW-111-A, NEW-112-B) =====
  {
    // THE ANSWER IS THE TENANT'S: bb's own default (local) is the whole gate on it, and a
    // slice's update state is not something an unauthenticated caller may read.
    claim: RELEASE_ROUTE_CLAIM,
    name: "the release route is offered to a caller with no session",
    file: "src/server.ts",
    from: '    { auth: "local" },',
    to: '    { auth: "none" },',
    case: "updatesReleaseRoute",
  },
  {
    // ... AND IT IS NOT CACHED: a page that read it once must read the slice again, or an
    // install that finished keeps reading as one under way.
    claim: RELEASE_ROUTE_CLAIM,
    name: "the answer may be cached by the browser",
    file: "src/server.ts",
    from: 'headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },',
    to: 'headers: { "content-type": "application/json; charset=utf-8" },',
    case: "updatesReleaseRoute",
  },
  {
    // A READER'S WORD IS NOT A STATE A PAGE MAY DRAW: "unreadable" is this plugin's own name
    // for a document it could not vouch for, and publishing it would put a word on bb's page
    // that bb's page has no vocabulary for.
    claim: RELEASE_ROUTE_CLAIM,
    name: "the reader's own word for an unreadable document reaches the page as a state",
    file: "src/server.ts",
    from: '    state: UPDATE_STATES.includes(source.state) ? source.state : "",',
    to: '    state: typeof source.state === "string" ? source.state : "",',
    case: "updatesReleaseRoute",
  },
  // --- NEW-119-A/C AND NEW-120: THE ONE STORY ---
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the reader refuses the approve action kind, so a hosted restart-owed story falls back to the legacy card",
    file: "src/server.ts",
    from: 'const UPDATE_STORY_ACTIONS = ["chain", "install", "restart", "approve"];',
    to: 'const UPDATE_STORY_ACTIONS = ["chain", "install", "restart"];',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "an oversized story file is read instead of failing closed",
    file: "src/server.ts",
    from: '    if (!info.isFile() || info.size > UPDATE_STORY_MAX) return null;',
    to: '    if (!info.isFile() || info.size > (1 << 30)) return null;',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "an action kind this build cannot map is accepted",
    file: "src/app.ts",
    from: '    if (raw.action.kind !== "chain" && raw.action.kind !== "install" && raw.action.kind !== "restart" && raw.action.kind !== "approve") return null;',
    to: '    if (raw.action.kind === "") return null;',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the story's sentences are dropped from the block",
    file: "src/app.ts",
    from: '    story.sentences.map((line: string, index: number) =>',
    to: '    ([] as string[]).map((line: string, index: number) =>',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the story's action label is rewritten instead of drawn verbatim",
    file: "src/app.ts",
    from: '    return { kind: "approve", href: approvalPageURL(), label: story.action.label, version: story.action.version };',
    to: '    return { kind: "approve", href: approvalPageURL(), label: story.action.label + "!", version: story.action.version };',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the sidebar label goes back to its own state word over the story",
    file: "src/app.ts",
    from: '  if (story !== null) return story.headline;',
    to: '  if (story !== null) return "An update to " + String(answer.action.version || "") + " needs your approval";',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the sidebar door darkens over an install story",
    file: "src/app.ts",
    from: '  if (story !== null) return story.action !== null && (story.action.kind === "chain" || story.action.kind === "install");',
    to: '  if (story !== null) return story.action !== null && story.action.kind === "chain";',
    case: "updatesStoryDecider",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "a run that ended without installing the release is not read as not installed",
    file: "src/app.ts",
    from: '  return ended.run.reason === "chain-not-approved" ? ended : null;',
    to: '  return null;',
    case: "updatesCardNotInstalled",
  },
  {
    claim: STORY_DECIDER_CLAIM,
    name: "the held chain's own sentence is replaced by the nothing-to-approve line again",
    file: "src/app.ts",
    from: '      heldForChain\n        ? chainHeld',
    to: '      heldForChain\n        ? UPDATE_COPY.ownMachineNothingToApprove',
    case: "updatesCardNotInstalled",
  },
];
// Lane member-frame: in a shared space the bridge puts the members and the
// authenticated sender on submit and steer; a dedicated slice (no shared
// marker) asks bb nothing and sends no space field.
const MEMBER_FRAME_CLAIM = "a shared space's members and authenticated sender ride submit and steer, and a dedicated slice sends no space and asks nothing";
const MEMBER_FRAME_MUTANTS = [
  {
    claim: MEMBER_FRAME_CLAIM,
    name: "a dedicated slice asks bb for the space anyway",
    file: "src/host.ts",
    from: '  if (!sharedSpaceMarker()) return undefined;',
    to: '  if (false) return undefined;',
    case: "memberFrame",
  },
  {
    claim: MEMBER_FRAME_CLAIM,
    name: "the members are sent unsorted, so two turns disagree about the space",
    file: "src/host.ts",
    from: '  const members = [...new Set(answer.members.filter((name: any) => typeof name === "string" && SPACE_ALIAS.test(name)))].sort().slice(0, SPACE_MEMBERS_MAX);',
    to: '  const members = [...new Set(answer.members.filter((name: any) => typeof name === "string" && SPACE_ALIAS.test(name)))].slice(0, SPACE_MEMBERS_MAX);',
    case: "memberFrame",
  },
  {
    claim: MEMBER_FRAME_CLAIM,
    name: "the authenticated sender is dropped from the space field",
    file: "src/host.ts",
    from: '  return sender === undefined ? { members } : { members, sender };',
    to: '  return { members };',
    case: "memberFrame",
  },
];
// Lane bb-model-choice: the model catalog, the per-chat model and thinking
// level on create/submit, and the legacy fallback for an older daemon/relay.
const MODEL_CHOICE_MUTANTS = [
  {
    claim: MODELS_CLAIM,
    name: "a catalog model's reasoning efforts go back to bare strings",
    file: "src/host.ts",
    from: "          supportedReasoningEfforts: supported.map((level: string) => ({ reasoningEffort: level, description: LEVEL_COPY[level] })),",
    to: "          supportedReasoningEfforts: supported.map((level: string) => level),",
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "the catalog's default entry is not moved first",
    file: "src/host.ts",
    from: "    if (defaultAt > 0) entries.unshift(...entries.splice(defaultAt, 1));",
    to: "    if (false) entries.unshift(...entries.splice(defaultAt, 1));",
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "no catalog entry is marked the default",
    file: "src/host.ts",
    from: "    entries[defaultAt].model.isDefault = true;",
    to: "    entries[defaultAt].model.isDefault = false;",
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "a model's row qualifier is lost",
    file: "src/host.ts",
    from: "          routeProviderId: rowId,",
    to: "          routeProviderId: canonical,",
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "a model's default reasoning effort is not its own",
    file: "src/host.ts",
    from: "          defaultReasoningEffort: chosen,",
    to: '          defaultReasoningEffort: "none",',
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "the 1000-entry list cap is dropped to half",
    file: "src/host.ts",
    from: "const MODEL_LIST_CAP = 1000;",
    to: "const MODEL_LIST_CAP = 500;",
    case: "modelCatalog",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "bb's none is sent as pi's none, not off",
    file: "src/host.ts",
    from: 'const CHOICE_LEVELS: Record<string, string> = { none: "off", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" };',
    to: 'const CHOICE_LEVELS: Record<string, string> = { none: "none", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" };',
    case: "modelChoice",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "the legacy mode sends choice fields to an old daemon",
    file: "src/host.ts",
    from: '  if (state.modelCatalog?.mode !== "catalog") return out;',
    to: "  if (false) return out;",
    case: "modelChoiceLegacy",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "a catalog model that is not a canonical pair is still sent",
    file: "src/host.ts",
    from: '  if (typeof model === "string" && MODEL_ID.test(model)) out.model = model;',
    to: '  if (typeof model === "string") out.model = model;',
    case: "modelChoice",
  },
  {
    claim: MODEL_CHOICE_CLAIM,
    name: "the model catalog is declared workspace-scoped",
    file: "src/server.ts",
    from: 'models: { fallback: [], scope: "host" },',
    to: 'models: { fallback: [], scope: "workspace" },',
    case: "server",
  },
  // ===== the checking word outlived its own answer (NEW-229-A) =====
  {
    // THE WORD STANDS OVER THE ANSWER AGAIN: the ask is claimed whatever the view already says, which
    // is exactly the measured card (checking above a withdrawal it was printing one line lower).
    claim: CHECK_ENDS_CLAIM,
    name: "the asking word is claimed over the answer the page is already drawing",
    file: "src/server.ts",
    from: "      (view as any).checking = asked && !updateCheckAnswered(view, read.doc);",
    to: "      (view as any).checking = asked && Boolean(read.doc);",
    case: "checkEndsOnAnswer",
  },
  {
    // ... AND THE CARD PUTS IT BACK WHEREVER IT IS HANDED ONE: the drawn line ignores the dated check
    // it has, so a bundle with an older reader still loses the line the walk found missing.
    claim: CHECK_ENDS_CLAIM,
    name: "the card draws the asking word over the dated check it has",
    file: "src/app.ts",
    from: "  if (dated !== \"\") return dated;\n  if (view !== null && view !== undefined && typeof view === \"object\" && view.checking === true) {",
    to: "  if (view !== null && view !== undefined && typeof view === \"object\" && view.checking === true) {",
    case: "checkEndsOnAnswer",
  },
  {
    // THE ASKER FORGETS ITS OWN ASK: every read of the card spends another ask on a slice that has
    // not written since, which is the twelve-minute loop the walk measured.
    claim: CHECK_PACE_CLAIM,
    name: "the asker forgets the ask it made, so every page read spends another one",
    file: "src/server.ts",
    from: "    updateCheckAskedMs = Date.now();\n    return true;",
    to: "    updateCheckAskedMs = 0;\n    return true;",
    case: "checkEndsOnAnswer",
  },
  {
    // THE WITHDRAWAL FREEZES THE PAGE AGAIN: the answer that lifts it is only drawn after a person
    // reloads by hand, which is what walk 231 measured minutes after the publish.
    claim: CHECK_WITHDRAWN_CLOCK_CLAIM,
    name: "a settled withdrawal is drawn with no clock, so the release published over it waits for a reload",
    file: "src/app.ts",
    from: "    if (platformWithdrawal(drawn) !== null) return UPDATE_DOOR_POLL_MS;",
    to: "    if (platformWithdrawal(drawn) !== null) return 0;",
    case: "checkAfterWithdrawal",
  },
];
// Lane bb-keep-warm: the per-provider Keep cache warm switch.
const KEEP_WARM_MUTANTS = [
  {
    claim: KEEP_WARM_CLAIM,
    name: "a row without an explicit keep_warm reads as off instead of on",
    file: "src/server.ts",
    from: "      keep_warm: row.keep_warm !== false,",
    to: "      keep_warm: row.keep_warm === true,",
    case: "keepWarm",
  },
  {
    claim: KEEP_WARM_CLAIM,
    name: "a prompt-caching row loses its prompt_caching fact",
    file: "src/server.ts",
    from: "      prompt_caching: row.prompt_caching === true,",
    to: "      prompt_caching: false,",
    case: "keepWarm",
  },
  {
    claim: KEEP_WARM_CLAIM,
    name: "the switch writes the opposite bool to the relay",
    file: "src/server.ts",
    from: 'const answer: any = await adminRequest("PUT", "/v1/providers/keep-warm", JSON.stringify({ provider: input.provider, keep_warm: input.warm }));',
    to: 'const answer: any = await adminRequest("PUT", "/v1/providers/keep-warm", JSON.stringify({ provider: input.provider, keep_warm: !input.warm }));',
    case: "keepWarm",
  },
  {
    claim: KEEP_WARM_CLAIM,
    name: "a switch with no keep_warm from the relay renders unchecked instead of on",
    file: "src/app.ts",
    from: "          checked: row.keep_warm !== false,",
    to: "          checked: row.keep_warm === true,",
    case: "keepWarm",
  },
  {
    claim: KEEP_WARM_CLAIM,
    name: "the switch calls provider.warm.set with the opposite bool",
    file: "src/app.ts",
    from: 'const answer: any = await rpc.call("provider.warm.set", { provider, warm });',
    to: 'const answer: any = await rpc.call("provider.warm.set", { provider, warm: !warm });',
    case: "keepWarm",
  },
  {
    claim: KEEP_WARM_WORDS_CLAIM,
    name: "the switch's label is not Roam's",
    file: "src/app.ts",
    from: 'export const KEEP_WARM_LABEL = "Keep cache warm";',
    to: 'export const KEEP_WARM_LABEL = "Keep warm";',
    case: "keepWarm",
  },
];
// Lane harness-accounts: a provider's accounts (pc-tenant #4485).
const ACCOUNTS_MUTANTS = ([
  [ACCOUNT_WORDS_CLAIM, "a nickname no longer wins over the email", "src/accounts.ts", 'if (account.nickname !== "") return account.nickname', 'if (account.nickname !== "" && account.email === "") return account.nickname', "accountWords"],
  [ACCOUNT_WORDS_CLAIM, "an account nobody named shows its id", "src/accounts.ts", 'if (account.email === "") return "Account " + String(account.number);', 'if (account.email === "") return account.id;', "accountWords"],
  [ACCOUNT_WORDS_CLAIM, "the time is UTC, not the person's", "src/accounts.ts", 'new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options })', 'new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options })', "accountWords"],
  [ACCOUNT_SETTING_CLAIM, "a removal without its account id forgets every key", "src/server.ts", '"/v1/model?provider=" + encodeURIComponent(input.id)', '"/v1/model"', "accounts"],
  [ACCOUNT_SETTING_CLAIM, "a change is answered but never sent to the harness", "src/server.ts", 'await agentRequest("accounts", input) === null', 'await agentRequest("accounts") === null', "accounts"],
  [ACCOUNT_SETTING_CLAIM, "a new account replaces the first one", "src/server.ts", 'return { slot: input.account, ...(input.nickname', 'return { ...(input.nickname', "accounts"],
  [ACCOUNT_SETTING_CLAIM, "a renewed account keeps resting", "src/server.ts", 'await agentRequest("accounts", { row, wake: id }).catch(() => null);', "", "accounts"],
  [ACCOUNT_SETTING_CLAIM, "a signed-out account looks like any other", "src/server.ts", 'await markSignedOut(bb, input.from, true)', 'await markSignedOut(bb, input.from, false)', "accounts"],
  [ACCOUNT_PAGE_CLAIM, "the first account is called in use while it rests", "src/accounts.ts", "account.usable && (!row.auto || account.until <= now)", "account.usable", "accountsPage"],
  [ACCOUNT_PAGE_CLAIM, "one provider gets two names", "src/accounts.ts", '"anthropic": "Claude"', '"anthropic": "Anthropic"', "accountsPage"],
  [ACCOUNT_SETTING_CLAIM, "an agent that is down takes the list with it", "src/server.ts", 'agentRequest("accounts").catch(() => null)', 'agentRequest("accounts")', "accounts"],
  [ACCOUNT_SETTING_CLAIM, "a new sign-in's email is kept under the first account", "src/server.ts", "await rememberEmail(bb, added[0], view.account)", "await rememberEmail(bb, view.provider, view.account)", "accounts"],
  [ACCOUNT_CHAT_CLAIM, "a failure is told before the switch can arrive", "src/host.ts", 'if (event.status === "failed" && event.error === "model_error") {', "if (false) {", "accountSwitch"],
  [ACCOUNT_CHAT_CLAIM, "every failure is held", "src/host.ts", 'if (event.status === "failed" && event.error === "model_error") {', 'if (event.status === "failed") {', "accountSwitch"],
  [ACCOUNT_CHAT_CLAIM, "the next account's turn keeps its own id in bb", "src/host.ts", "event = { ...event, turn: turn.turn };", "event = { ...event };", "accountSwitch"],
  [ACCOUNT_CHAT_CLAIM, "the answer does not wait behind the line", "src/host.ts", "  turn.waiting = [];\n", "", "accountSwitch"],
  [ACCOUNT_CHAT_CLAIM, "when all rest the turn says the old failure", "src/host.ts", "failHeldTurn(threadId, turn, text));", "failHeldTurn(threadId, turn));", "accountSwitch"],
  [ACCOUNT_CHAT_CLAIM, "a late switch opens no turn", "src/host.ts", "      turn.boundarySent = false;\n", "", "accountSwitch"],
  // The wallet a call spends (owner, 2026-12-24; pc-tenant #6902): a plan account drawn
  // with the pay-per-use word is the one sentence this claim exists to keep true.
  [ACCOUNT_PAGE_CLAIM, "a plan account is drawn as pay per use", "src/app.ts", 'if (budget === "plan") return ACCOUNTS_COPY.walletPlan;', 'if (budget === "plan") return ACCOUNTS_COPY.walletApi;', "accountsPage"],
  [ACCOUNT_PAGE_CLAIM, "Remove does not ask", "src/app.ts", "onClick: () => onAskRemove(account.id),", "onClick: () => onRemove(account.id),", "accountsPage"],
  [ACCOUNT_PAGE_CLAIM, "up moves down", "src/app.ts", "order: movedOrder(ids, account.id, -1)", "order: movedOrder(ids, account.id, 1)", "accountsPage"],
  [ACCOUNT_PAGE_CLAIM, "controls are drawn where the harness cannot keep them", "src/app.ts", "several && row.managed ? [", "several ? [", "accountsPage"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
const QUIET_NOTICE_MUTANTS = ([
  [QUIET_NOTICE_CLAIM, "an agent's line never reaches the main chat", "src/host.ts", 'if (typeof place.main !== "string" || typeof event.above !== "string") return;', "return;", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a resting main chat's line is drawn in the agent's chat", "src/host.ts", "if (state.open.has(place.main)) return sayWarning(place.main, above);", "return sayWarning(place.main, above);", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a stopped main chat counts as open", "src/host.ts", "      state.open.delete(params.threadId);\n      // A person's Stop", "      // A person's Stop", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a waiting line is said again", "src/host.ts", "      unlinkSync(join(root, name));\n", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a waiting line is said where its chat is not open", "src/host.ts", "      if (!state.open.has(threadId)) continue;\n", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a main chat in another bridge hears it only when it opens again", "src/host.ts", "{ persistent: false }, sayWaitingNotices)", "{ persistent: false }, () => {})", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a chat that opens does not look for its lines", "src/host.ts", "        sayWaitingNotices();\n", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "the main chat hears the agent's id and not its name", "src/host.ts", "event.above.replaceAll(threadId, () => place.name ?? threadId)", "event.above", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a line drawn before is drawn again", "src/host.ts", "if (place?.show !== true) return;", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "a drawn line is not remembered", "src/server.ts", "await kv.set(NOTICES_SHOWN_KEY, [...shown, mark].slice(-NOTICES_SHOWN_KEPT));", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "two at once lose one", "src/server.ts", "noticesTail = answer.catch(() => undefined);", "", "quietNotice"],
  [QUIET_NOTICE_CLAIM, "the list of drawn lines grows for ever", "src/server.ts", "[...shown, mark].slice(-NOTICES_SHOWN_KEPT)", "[...shown, mark]", "quietNotice"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
// Lane turn-watch: the frozen row (NEW-175-A) and the 409 its close was filed with.
// Lane chat-cut (2026-12-22): a bb restart is not the end of the turn. Pier's
// slice cut a 330 s bash tool by restarting bb, bb interred the thread, and his
// Continue died on the bridge's own start bound behind a run that had never
// stopped. Two claims: the next life takes the thread back on the run still in
// flight (re-attach), and a message queued behind a live step is working, never a
// wedge, and never told to restart a healthy piercloud.
const REATTACH_CLAIM = "a bb restart is not the end of the turn: the next life draws the run still in flight, its cut call and its answer, and closes it once";
const QUEUED_CLAIM = "a message queued behind a live step is working, not a wedge, and its verdict never asks for a restart";
const ONE_TOOL_ROW_CLAIM = "one call is one row: a settled call closes the row the bridge drew instead of opening a second";
const OLD_DAEMON_CLAIM = "a daemon too old to say which run is live changes nothing: nothing is re-attached and the bound keeps its own sentence";
// Lane kept-working (2026-12-23): bb's own row tells a person to retry a run that
// never stopped. The bridge cannot withhold that row; it can say the one fact
// beside it, once, on the reconnect that really took a live run back.
const KEPT_WORKING_CLAIM = "the reconnect that took a live run back says the agent kept working, as a row of the thread, and only about a run the daemon still names as live";
const WAKE_CLAIM = "a chat the daemon is still running is woken by every life of bb, whatever bb calls its status, once per life, and a chat that failed for any other reason is never woken";
// The plugin's #612 (pier, 2026-12-24): after a bb restart the wake's own retry was
// submitted into the run it meant to reach.
const RESTART_RETRY_CLAIM = "the wake bb makes for a chat whose run pc-agentd still holds is answered with that run, never sent to the model as a prompt, and a person's own message is always sent";
const REPLAY_FINISHED_CLAIM = "a run that ended while bb was down puts its answer in the chat: a duplicate submit replays from the turn's own start";
const TURN_REATTACH_MUTANTS = ([
  [REATTACH_CLAIM, "the new life takes nothing back instead of asking the daemon", "src/host.ts", "  const run = (await runningRuns()).find(", "  const run = ([] as any[]).find(", "reattach"],
  [REATTACH_CLAIM, "any run that is going is taken into the chat bb opened", "src/host.ts", "candidate.threadId === threadId && candidate.conversation === String(record.conversation)", "true", "ownRuns"],
  [REATTACH_CLAIM, "the thread is taken back without its journal, so the cut call and the answer are lost", "src/host.ts", "  await openWatch(threadId, record, Math.max(0, Number(run.fromSeq) - 1));", "  await openWatch(threadId, record, Number.MAX_SAFE_INTEGER);", "reattach"],
  [ONE_TOOL_ROW_CLAIM, "a settled call opens a second row under the same key", "src/host.ts", '        ...(drawn === null ? [{ kind: "item.open", key, item, providerTurnId: event.turn }] : []),', '        { kind: "item.open", key, item, providerTurnId: event.turn },', "reattach"],
  [QUEUED_CLAIM, "a message queued behind a live step is failed as a wedge", "src/host.ts", "    if (step && bounded) {", "    if (false) {", "startQueued"],
  [QUEUED_CLAIM, "the bound guesses instead of asking the daemon about a run it has no entry for", "src/host.ts", "    if (!step && bounded) step = (await runningRuns()).some((run) => run.threadId === threadId);", "    if (false) step = runInFlight(threadId);", "queuedNoRecord"],
  [OLD_DAEMON_CLAIM, "an answer that names no run is read as one, so an older daemon re-attaches threads it cannot vouch for", "src/host.ts", "      running: entry.running === true,", "      running: entry.running !== false,", "oldDaemon"],
  [QUEUED_CLAIM, "the still-starting line promises a give-up it cannot keep beside a live run", "src/host.ts", "      summary: step ? turnStartStepWords() : turnStartNoticeWords(noticeMs, timeoutMs),", "      summary: turnStartNoticeWords(noticeMs, timeoutMs),", "startQueued"],
  [QUEUED_CLAIM, "the verdict tells a healthy piercloud to restart", "src/host.ts", '    + "Send your message again.";', '    + "Send your message again; if this keeps happening, restart your piercloud.";', "startQueued"],
  [KEPT_WORKING_CLAIM, "the reconnect says nothing, so bb's retry that cannot work is all the person has", "src/host.ts", '    sendDeltas(threadId, [{ kind: "provider.warning", summary: keptWorkingWords(), category: "general" }]);', '        void keptWorkingWords();', "keptWorking"],
  [KEPT_WORKING_CLAIM, "the kept-working line is filed inside a turn instead of beside bb's own row", "src/host.ts", '    sendDeltas(threadId, [{ kind: "provider.warning", summary: keptWorkingWords(), category: "general" }]);', '    sendDeltas(threadId, [{ kind: "provider.warning", summary: keptWorkingWords(), category: "general", vouchedTurn: true }]);', "keptWorking"],
  [KEPT_WORKING_CLAIM, "a run that ended while bb was away is claimed as kept working", "src/host.ts", "  return (await daemonRuns()).filter((run) => run.running === true);", "  return (await daemonRuns());", "keptWorking"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
const REPLAY_FINISHED_MUTANTS = ([
  [REPLAY_FINISHED_CLAIM, "a duplicate submit watches from the newest seq, so the answer the chat missed never arrives", "src/host.ts", "    const run = (await daemonRuns()).find((candidate) => candidate.conversation === String(record.conversation));", "    const run = undefined as any;", "replayFinished"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
const WAKE_MUTANTS = ([
  [WAKE_CLAIM, "the start pass stops at the first chats it woke, so the third chat that was running stays cut", "src/server.ts", "if (runs !== null && runs.size > 0) await wakeRunningThreads(bb, signal);", "if (runs !== null && runs.size > 0) { if (((await wakeRunningThreads(bb, signal)) ?? []).length > 0) return; }", "wake"],
  [WAKE_CLAIM, "the interruption is not marked, so every bb start wakes the same cut turn again", "src/server.ts", "    if (mark !== null && !(await markWoken(bb, threadId, mark))) continue;", "    if (false) continue;", "wake"],
  [WAKE_CLAIM, "a run that ended while bb was down is left interred", "src/server.ts", "    if (!live && !run.moved) continue;", "    if (!live) continue;", "wake"],
  [WAKE_CLAIM, "any failure is woken, whatever cut it (a failed retry, a model error)", "src/server.ts", "    if (!(await cutByOurRestart(bb, threadId))) continue;", "    if (false) continue;", "wake"],
  [WAKE_CLAIM, "the same thread is woken twice in one life of bb", "src/server.ts", "    if (WOKEN_THIS_LIFE.has(threadId)) continue;", "    if (false) continue;", "wake"],
  [WAKE_CLAIM, "bb's own status is trusted, so a chat it calls active keeps the row it was interrupted with", "src/server.ts", '    const requestId = typeof thread.failedTurn?.turnRequestId === "string" ? thread.failedTurn.turnRequestId : "";', '    if (thread.status === "active") continue;\n    const requestId = typeof thread.failedTurn?.turnRequestId === "string" ? thread.failedTurn.turnRequestId : "";', "wake"],
  [WAKE_CLAIM, "the live arm's mark is the interruption, so a later bb start never re-attaches to the same run", "src/server.ts", "    const mark = live ? null : threadId + \":cut:\" + requestId;", '    const mark = live ? threadId + ":live:" + String(run.turn ?? "") : threadId + ":cut:" + requestId;', "wake"],
  // #612: the mark is bb's own (every block of a restart-retry is agent-only, an
  // accepted turn's is one "Please continue."). Dropping either half of the test lets
  // the retry through as a prompt; requiring both is what keeps a person's message.
  [RESTART_RETRY_CLAIM, "bb's restart-resume is submitted into the run it meant to reach", "src/host.ts", "  if (!runInFlight(threadId)) return false;", "  return false;", "restartRetry"],
  [RESTART_RETRY_CLAIM, "a message a person typed is mistaken for bb's own retry and never sent", "src/host.ts", '  return parts.every((part: any) => part !== null && typeof part === "object" && part.visibility === "agent-only");', "  return true;", "restartRetry"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
const TURN_WATCH_MUTANTS = ([
  [REWATCH_CLAIM, "the watch gives up once the fast burst is spent", "src/host.ts", "  const slow = watch.attempts > MAX_REWATCH;", "  const slow = watch.attempts > MAX_REWATCH; if (slow) { stopWatch(threadId); return; }", "daemonAway"],
  [REWATCH_CLAIM, "an absent daemon is sat out under a bare Working...", "src/host.ts", "  if (slow) sayAway(threadId, watch);", "  if (false) sayAway(threadId, watch);", "daemonAway"],
  [REWATCH_CLAIM, "the outage's line is never closed, so its present tense stands over a tool that works again", "src/host.ts", "      if (wasAway) {", "      if (false) {", "daemonAway"],
  [STALL_CLAIM, "the message gives up at the first try's bound", "src/host.ts", "      if (patience === undefined || Date.now()", "      if (true || patience === undefined || Date.now()", "stalledMessage"],
  [STALL_CLAIM, "the chat says nothing while it waits", "src/host.ts", "    sayWarning(threadId, messageWaitsWords());", "    void messageWaitsWords;", "stalledMessage"],
  [STALL_CLAIM, "a stopped message is sent again", "src/host.ts", "      if (state.stops.get(threadId) !== stops) throw error;", "      if (false) throw error;", "stalledMessage"],
  [STALL_CLAIM, "the second try draws the turn again", "src/host.ts", "watch.lastSeq > fromSeq) fromSeq = watch.lastSeq;", "false) fromSeq = watch.lastSeq;", "stalledMessage"],
  [ACCEPT_OPEN_CLAIM, "the acceptance rides a turn bb may never have been told about", "src/host.ts", '    : [{ kind: "turn.open", providerTurnId }, acceptance];', "    : [acceptance];", "acceptNeedsOpen"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
// Lane machine-usable (2026-12-23, pc-tenant #5720): a machine joined before the slice
// could name it said nothing before the press, and pressing it ended in a refusal that
// named a root verb. The owner's order is three claims on one row: it says why in his own
// words before any press, it offers only the two presses that work, and the old row goes by
// itself once the machine is on a usable row -- with no verb name on the page.
const MACHINE_USABLE_CLAIM = "an unusable machine says why before the press, in the owner's words, and its row offers only the presses that work";
const MACHINE_AGAIN_CLAIM = "a machine that connected again drops its old row by itself, on the read that follows the join, with no route invented for it";
const MACHINE_NO_CLI_CLAIM = "no verb name is on the machines page";
// The plugin's #613 (pier, 2026-12-24): the page read "81e21fa0-...: your computer", and
// nobody knows their computer by the id the cluster made.
const MACHINE_NAME_CLAIM = "a machine is called by the name the piercloud stored, and otherwise by what it is, never by the id the cluster made";
const WINDOW_BEAT_CLAIM = "the tab that opened a window keeps its marker until the slice says no window is open";
const MACHINE_USABLE_MUTANTS = ([
  [MACHINE_USABLE_CLAIM, "the unusable row offers the window press anyway, which is the one that dead-ends", "src/app.ts", '  return machineUsable(row) === "yes";', "  return true;", "machinesUsable"],
  [MACHINE_USABLE_CLAIM, "the row says nothing before the press", "src/app.ts", '  againSentence: "Connect this machine again to use it",', '  againSentence: "This machine needs attention.",', "machinesUsable"],
  [MACHINE_NO_CLI_CLAIM, "the row's sentence carries the verb name the owner refused", "src/app.ts", '        usable ? null : muted(MACHINES_COPY.againSentence, "again-" + row.node),', '        usable ? null : muted(MACHINES_COPY.againSentence + " (pc-teleport-node join mints it)", "again-" + row.node),', "machinesUsable"],
  [MACHINE_AGAIN_CLAIM, "the old row stays after the machine it belongs to is on a usable row", "src/app.ts", '  return list.filter((row: any) => machineUsable(row) === "yes"\n    || !machineIdentity(row).some((key: any) => named.has(key)));', "  return list.slice();", "machinesUsable"],
  [WINDOW_BEAT_CLAIM, "a beat the slice took clears the marker, so the window ends two minutes in", "src/app.ts", '    await windowPress({ mode: "beat", node, expires });', '    await windowPress({ mode: "beat", node, expires }); holderClear();', "windowBeat"],
  [WINDOW_BEAT_CLAIM, "any refusal clears the marker", "src/app.ts", 'error.status === 409 && windowHeld.mark === mark', 'error.status !== 0 && windowHeld.mark === mark', "windowBeat"],
  [WINDOW_BEAT_CLAIM, "a beat names no access, so an old tab holds a newer one", "src/app.ts", 'windowPress({ mode: "beat", node, expires })', 'windowPress({ mode: "beat" })', "windowBeat"],
  [MACHINE_AGAIN_CLAIM, "only the hostname ties two rows, so a machine whose host id is the same keeps its old entry", "src/app.ts", '  const hostId = typeof doc.host_id === "string" ? doc.host_id.trim() : "";', '  const hostId = "";', "machinesUsable"],
  [MACHINE_NAME_CLAIM, "the row falls back to the id the cluster made, which is the id nobody knows their computer by", "src/app.ts", '  return addr === "" ? which : which + " (" + addr + ")";', '  return typeof doc.node === "string" ? doc.node + ": " + machineKindWord(doc.machine) : which;', "machinesUsable"],
  [MACHINE_NAME_CLAIM, "the window's own sentence names the machine by a dash", "src/app.ts", '  return match === undefined ? "" : machineShownName(match);', '  return match === undefined ? "" : String(match.name ?? "");', "machinesUsable"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));
// A CHAT'S FIRST MESSAGE WAITS FOR ITS AGENT (2026-12-25): on a new piercloud the door opens about
// 80 s after the passkey press and the agent's first answer comes about 200 s later, so the minutes in
// between are a START. thread/start was one create with no retry, so a person writing there read
// "restart your piercloud" over a piercloud that was still starting and the message sat behind a
// Resend nobody had pressed. The wait is the start's own (patienceFor, forStart), on ONE deadline for
// the whole start, and its bound is bb's 2-minute thread-creation even a minute under.
const FIRST_MESSAGE_CLAIM = "a chat's first message waits for an agent that has not started yet, and ends in plain words, never over an agent that has answered";
const START_WAIT_MUTANTS = ([
  [FIRST_MESSAGE_CLAIM, "the start is tried once, so a new piercloud's first message is lost", "src/host.ts", "        const patience = patienceFor(code, true);", "        const patience: any = undefined;", "startWait"],
  [FIRST_MESSAGE_CLAIM, "a start waits the short bound over an agent that has never been up", "src/host.ts", "  if (!forStart || state.client.everReady === true) return patience;", "  return patience;", "timeout"],
  [FIRST_MESSAGE_CLAIM, "the start's bound is given to an agent that answered once", "src/host.ts", "  if (!forStart || state.client.everReady === true) return patience;", "  if (!forStart) return patience;", "startWait"],
  [FIRST_MESSAGE_CLAIM, "our 100 s start bound becomes an eight-minute one", "src/host.ts", "const AGENT_START_PATIENCE_MS = 100 * 1000;", "const AGENT_START_PATIENCE_MS = 8 * 60 * 1000;", "startWait"],
  [FIRST_MESSAGE_CLAIM, "every code starts its own clock, so a start can outlast its deadline", "src/host.ts", "        const until: number = began + patience;\n        if (deadline === undefined) deadline = until;", "        const until: number = began + patience;\n        deadline = until;", "timeout"],
  [FIRST_MESSAGE_CLAIM, "the waiting line is drawn over an agent that answered once", "src/host.ts", "    if (state.client.everReady === true) return;", "    if (false) return;", "startWait"],
  [FIRST_MESSAGE_CLAIM, "a start that never saw the agent sends the person to Restart", "src/host.ts", "throw state.client.everReady === true ? error : gaveUpOnStart(error);", "throw error;", "timeout"],
  [FIRST_MESSAGE_CLAIM, "a start that never saw the agent is answered in the transport's words", "src/host.ts", "  didNotStart: \"Your piercloud's agent did not answer. Your message is kept here: press Resend.\",", '  didNotStart: "pc-agentd connection failed",', "agentGone"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));

// A STOPPED UPDATE'S ONE PRESS REACHES A PAGE OF bb's (defect 3, main 2026-12-25; the user walk's
// 374-C). Settings > Updates printed the decider's own account -- "... You can still try it
// yourself." -- and offered nothing to press while the card one URL away offered it.
const RELEASE_PRESS_CLAIM = "a stopped update's one press is published beside the sentences it belongs to, word for word, and only where the piercloud's own page takes it";
const RELEASE_PRESS_MUTANTS = ([
  [RELEASE_PRESS_CLAIM, "the press is published over a console's account too, so two composers name what is owed", "src/server.ts", "  if (story.length > 0 && consoleStory.length === 0) {", "  if (story.length > 0) {", "updatesReleasePress"],
  [RELEASE_PRESS_CLAIM, "the restart this card taps in bb is published as the page's press", "src/server.ts", "  if (storyActionTransport(action.kind) !== \"page\") return null;", "  if (false) return null;", "updatesReleasePress"],
  [RELEASE_PRESS_CLAIM, "the label is rewritten on its way to the page, so one press has two names", "src/server.ts", "  return { kind: \"approve\", label: action.label, version: action.version };", "  return { kind: \"approve\", label: action.label + \".\", version: action.version };", "updatesReleasePress"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));

// A PAGE THAT OPENS ASKS ITS OWN QUESTION (376-A, user walk run 376, tenant test 2026-12-25): the
// console's card read the offer of 0.3.249 at 07:45:05, and a fresh tab opened on the piercloud's
// Settings > Updates at 07:45:30 drew the withdrawal from before it -- two loads inside a minute
// were answered as one read.
const OPEN_ASKS_CLAIM = "a page that opens asks the console itself, and what it draws is the answer to its own question -- never a field bb refuses, never the answer from before it";
const OPEN_ASKS_MUTANTS = ([
  [OPEN_ASKS_CLAIM, "an open page is answered from the minute's memory again, so the offer waits for a later load", "src/server.ts", "  const fresh = sameQuestion && now - held.at < (open === true ? UPDATE_INTENT_OPEN_MS : UPDATE_INTENT_TTL_MS);", "  const fresh = sameQuestion && now - held.at < UPDATE_INTENT_TTL_MS;", "updatesOpenAsksAgain"],
  [OPEN_ASKS_CLAIM, "the page does not wait for the read its own open started, so it draws the answer from before it", "src/server.ts", "      if (open === true) return start();", "      start();", "updatesOpenAsksAgain"],
  [OPEN_ASKS_CLAIM, "the open field is not declared on the rpc contract, so bb refuses the read before the handler runs", "src/server.ts", "  \"updates.status\": { input: updatesStatusInput, output: updatesOutput },", "  \"updates.status\": { input: emptyInput, output: updatesOutput },", "updatesOpenAsksAgain"],
] as string[][]).map(([claim, name, file, from, to, only]) => ({ claim, name, file, from, to, case: only }));

const allMutantsWithProvenance = allMutants.concat(PROVENANCE_MUTANTS as any).concat(MEMBER_FRAME_MUTANTS as any).concat(MODEL_CHOICE_MUTANTS as any).concat(KEEP_WARM_MUTANTS as any).concat(ACCOUNTS_MUTANTS as any).concat(QUIET_NOTICE_MUTANTS as any).concat(TURN_WATCH_MUTANTS as any).concat(TURN_REATTACH_MUTANTS as any).concat(MACHINE_USABLE_MUTANTS as any).concat(WAKE_MUTANTS as any).concat(REPLAY_FINISHED_MUTANTS as any).concat(START_WAIT_MUTANTS as any).concat(RELEASE_PRESS_MUTANTS as any).concat(OPEN_ASKS_MUTANTS as any);
const mutants = onlyCase === null ? allMutantsWithProvenance : allMutantsWithProvenance.filter((mutant: any) => mutant.case === onlyCase);
if (onlyCase !== null && mutants.length === 0) {
  console.error("unknown mutant case " + onlyCase);
  process.exit(2);
}

// The mutants are independent processes — each drives its own copy of the
// plugin, its own fake sockets and its own staging root — so four run at
// once, the same width the gate's job pool keeps (round 3: serial, this suite
// was the longest piece of the run and put the run over the whole-run
// budget). A case KILLED by the bound below is a harness failure, never a
// red: a timeout proves nothing about the claim, and the bound sits far above
// the longest wait a case ships (20 s) so a genuinely slow case reports its own
// failures first. A kill is never answered by raising the bound or by running
// the case again: the case is too slow because it waits on a clock where it
// could wait on an observable event, and that is what gets fixed (#382/#391,
// and #491 for this file — the pluginRequest case's 30 s and 60 s bounds are
// 8 s now, and four mutants that took 33 s apiece at 63d4a622 report in
// seconds). The message below says so, at the one place a future reader will
// be looking. an earlier fix closes the hole that message described from the
// other side: run.ts's check() throws a RedStop at a case's FIRST red, so a
// mutant's verdict lands where it diverged instead of after the case's
// clock-bound tail, and the bound below is left with nothing slow to kill.
// Two cases still spend a clock before they go red (resume, timeout), and what
// they spend it on is the CASE's own wait, never a product bound: measured at
// this head, the resume mutant exits 1 after 15 114 ms on "Error: timed out
// waiting for resumed boundary" (cases.resume's 15 000 ms wait). The timeout
// mutant is the same shape since 2026-12-25: a start is tried again, so its red is
// cases.timeout's own "a bounded refusal from a silent daemon" wait, spent at the
// FIRST exchange's 5 s — the case tunes the start's patience down
// (PC_AGENT_START_PATIENCE_MS) instead of waiting a minute and a half for it. The
// plugin's own REQUEST_TIMEOUT_MS cannot be the red for timeout — that
// mutant replaces the 5 s bound with 2147483647 — and RESUME_CLAIM is not a
// bound at all, so both reds are a test-side wait expiring. An expired wait is
// counted and the run exits 1; a case that answers on its own bound throws from
// that same wait.
const WIDTH = 4;
const CASE_BOUND_MS = 200000;
const outcomes = new Array(mutants.length);
let next = 0;
const runOne = async (index: any) => {
  const mutant = mutants[index];
  const copy = mkdtempSync(join(tmpdir(), "j4c-mutant-"));
  const started = Date.now();
  try {
    cpSync(pluginDir, copy, { recursive: true });
    const path = join(copy, mutant.file);
    const before = readFileSync(path, "utf8");
    if (!before.includes(mutant.from)) {
      outcomes[index] = { red: false, text: "FAIL " + mutant.name + ": anchor not found in " + mutant.file };
      return;
    }
    writeFileSync(path, before.replace(mutant.from, mutant.to));
    outcomes[index] = await new Promise((resolveOutcome) => {
      const child = spawn(process.execPath, [run, "--case", mutant.case], {
        env: { ...process.env, PC_PLUGIN_DIR: copy, PC_AGENT_SCHEMA: protocolPath },
        stdio: "ignore",
      });
      const bound = setTimeout(() => child.kill("SIGKILL"), CASE_BOUND_MS);
      child.on("error", (error) => {
        clearTimeout(bound);
        resolveOutcome({ red: false, text: "FAIL " + mutant.name + ": its case could not run: " + error.message });
      });
      child.on("close", (code, signal) => {
        clearTimeout(bound);
        if (signal !== null) resolveOutcome({ red: false, text: "FAIL " + mutant.name + ": this case is too slow: make it go red on an observable event (see #382); never re-run it, never raise the bound" });
        else if (code === INSTRUMENT_EXIT) resolveOutcome({ red: false, instrument: true, text: INSTRUMENT_WORD + " " + mutant.name + ": the fake bb CLI gave up on a held card, so this run says nothing about the claim" });
        else if (code === 0) resolveOutcome({ red: false, text: "SURVIVED " + mutant.name + " (" + mutant.claim + ")" });
        else resolveOutcome({ red: true, text: "red      " + mutant.name });
      });
    });
  } finally {
    if (outcomes[index] !== undefined) outcomes[index].wallMs = Date.now() - started;
    rmSync(copy, { recursive: true, force: true });
  }
};
await Promise.all(Array.from({ length: WIDTH }, async () => {
  while (next < mutants.length) {
    const index = next;
    next += 1;
    await runOne(index);
  }
}));
let survived = 0;
let instrument = 0;
for (const outcome of outcomes) {
  if (outcome.red) console.log(outcome.text);
  else { console.error(outcome.text); if (outcome.instrument) instrument += 1; else survived += 1; }
}
const counts = new Map();
for (const mutant of mutants) counts.set(mutant.claim, (counts.get(mutant.claim) ?? 0) + 1);
for (const [claim, count] of counts) console.log("claim " + count + " mutant(s): " + claim);
console.log(String(mutants.length) + " mutants over " + String(counts.size) + " claims");
// The slowest case is printed on every run, red or not: a case that is drifting
// toward the bound has to be visible in the job's own log long before it is
// killed, and the fraction is the number a reader needs to judge it (#491).
const slowest = mutants.map((mutant, index) => [outcomes[index]?.wallMs ?? 0, mutant]).sort((a, b) => b[0] - a[0])[0];
console.log("slowest case " + (slowest[0] / 1000).toFixed(1) + " s of the " + (CASE_BOUND_MS / 1000) + " s bound (" +
  (100 * slowest[0] / CASE_BOUND_MS).toFixed(1) + "%): " + slowest[1].name);
if (survived > 0) console.error(survived + " mutant(s) survived");
if (instrument > 0) console.error(instrument + " run(s) ended with the instrument giving up: no evidence about any claim");
if (survived > 0 || instrument > 0) process.exit(1);
console.log("all " + String(mutants.length) + " mutants went red");
