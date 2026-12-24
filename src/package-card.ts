// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// THE PI PACKAGE CARD, IN ONE PLACE: what a person is shown, what they press, and every sentence the door's
// answer becomes. The three artifacts import this (host.ts to compose the answer, server.ts to raise the card,
// app.ts to draw it), so the card and the call cannot drift — the pattern src/question.ts and src/rewind.ts
// already follow.
//
// WHERE THE LOGIC LIVES, AND WHY THIS FILE IS NOT A SECOND COPY OF IT. Resolving a package, hashing its bytes and
// installing them is pc-acts' — one root service on the slice (pc-tenant ansible/roles/slice_piroam/files/pc-acts),
// which Pi Roam's card asks through exactly the same two ops. So the two cards do not each answer "what would a yes
// install": they both ask the door, and the door's answer is the fact. What is left here is the WORDS and the
// SHAPE, and those are Pi Roam's cards' words (pc-tenant ansible/roles/slice_piroam/files/plugins/pc-approvals/
// packages.ts and web.tsx's PackageFacts), sentence for sentence: a person who reads this card in bb reads what
// they would read in Pi Roam. A change to either is a change to both, and pc-tenant's copy is the one the slice
// ships, so it wins.
//
// THE FACTS ARE THE DOOR'S, NEVER THE AGENT'S: the size, the publisher, how many packages come with it and the
// fingerprint all come back from pc-acts' package-check, which read them off the registry. The agent only says
// which package it wants.

export const PACKAGE_NAME = "pi-package";
/** The plugin id in front, as bb wants it from the bridge (see QUESTION_KIND). */
export const PACKAGE_KIND = "provider-pi-durable/" + PACKAGE_NAME;
/** The kind this question carries IN THE QUEUE, which is the word pc-acts reads: a record of any other kind is one
 *  it will not install from. It is also the kind Pi Roam's own package question carries, so the shared queue holds
 *  one sort of package question, whichever app asked. */
export const PACKAGE_QUEUE_KIND = "pi.package";
/** ONE LIMIT ON A NAME (reader, 2026-12-24): pc-agentd's answer frame holds 128 characters of a name while npm
 *  allows 214, so pc-acts refuses a longer one before any card and this side refuses the same length here. */
export const PACKAGE_NAME_MAX = 128;

/** What one look at the package came back with: the door's answer, as the card needs it, or null. */
export type PackageFactsShape = {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly bytes: number;
  readonly needs: number;
  readonly by: string;
  readonly replaces: string;
};

const isText = (value: any, max: number) => typeof value === "string" && value.length <= max;
const isCount = (value: any) => Number.isInteger(value) && value >= 0;

/** One package as pc-acts resolved it, whole, or null: a card never shows part of what would be installed. */
export function packageFactsFrom(value: any): PackageFactsShape | null {
  if (value === null || typeof value !== "object") return null;
  if (!isText(value.name, PACKAGE_NAME_MAX) || value.name === "") return null;
  if (!isText(value.version, 64) || value.version === "") return null;
  if (!isText(value.integrity, 512) || value.integrity === "") return null;
  if (!isCount(value.bytes) || !isCount(value.needs)) return null;
  if (!isText(value.by, 64) || !isText(value.replaces, 64)) return null;
  return {
    name: value.name,
    version: value.version,
    integrity: value.integrity,
    bytes: value.bytes,
    needs: value.needs,
    by: value.by,
    replaces: value.replaces,
  };
}

/** KB or MB, in the unit a person reads. The same rounding Pi Roam's card does, so the two agree to the digit. */
function packageSize(bytes: number): string {
  return bytes < 1_000_000 ? Math.max(1, Math.round(bytes / 1_000)) + " KB" : (bytes / 1_000_000).toFixed(1) + " MB";
}

/** What the install brings, and what it may then do — Pi Roam's PackageFacts, in the same sentences.
 *  All of it is npm's word (pc-acts), none of it the agent's. */
export function packageFactLines(facts: PackageFactsShape): string[] {
  const from = "It comes from npm, the public package library" + (facts.by === "" ? ". " : ", where " + facts.by + " published it. ");
  const brings = "It is " + packageSize(facts.bytes) + "."
    + (facts.needs === 0
      ? ""
      : facts.needs === 1
        ? " It names another package to come with it, and that one can bring more."
        : " It names " + String(facts.needs) + " other packages to come with it, and those can bring more.");
  const replaces = facts.replaces === "" ? "" : " It takes the place of version " + facts.replaces + ".";
  return [
    from + brings + replaces,
    "pi loads it the next time you start pi in the terminal. It then runs as you: it can read and change your files.",
    "Fingerprint " + facts.integrity.replace(/^sha512-/, "").slice(0, 16) + ", of this package only."
      + (facts.needs === 0 ? "" : " npm picks the versions of what it brings when it is installed."),
  ];
}

/** WHAT A REFUSAL IS TOLD IN — the one place the words are decided (Pi Roam's packages.ts, sentence for
 *  sentence). A person reads it, and the agent has to know what to do next. The code itself never reaches a
 *  chat: it goes to the journal, where a diagnosis reads it.
 *
 *  NOTHING NAMES A PERSON'S OWN PI AS THE PLACE TO LOOK WHEN IT CANNOT BE: the door is the slice's, and a
 *  piercloud that carries no door says exactly that instead of refusing the request. */
export function packageRefusalText(
  answer: { readonly code?: string; readonly detail?: string },
  name: string = "",
  where: "check" | "install" = "check",
): string {
  const code = typeof answer.code === "string" ? answer.code : "refused";
  const which = name === "" ? "That package" : '"' + name + '"';
  switch (code) {
    case "bad_source":
    case "bad_name":
      return "That is not the name of a package on npm, so nothing was installed. Give the name as npm writes it, or the name, an @ and an exact version.";
    case "bad_version":
      return "A package is installed at one exact version, so nothing was installed. Give a version like 1.2.3, or only the name for the newest one.";
    // A NAME THIS PIERCLOUD CANNOT CARRY: the answer that says what was installed holds 128 characters of a name,
    // and npm allows 214 (Pi Roam's packages.ts, the same sentence).
    case "name_too_long":
      return "That package's name is longer than this piercloud can carry, so nothing was installed. A name of up to 128 characters is installed here, and this one is longer.";
    case "platform_package":
      return which + " is part of this piercloud and comes with its updates, so nothing was installed.";
    case "not_found":
      return "npm has no " + (name === "" ? "such package" : which) + " in that version, so nothing was installed. Check the name and the version.";
    case "registry":
      return "npm, where packages come from, did not answer as it should, so nothing was installed. Try again in a moment.";
    case "not_a_pi_package":
      return which + " is not a package pi can use, so nothing was installed. pi loads a package's extensions, skills, prompts and themes, and this one brings none of them: its files name no pi manifest and its folders hold nothing pi would load. Ask for a package that brings at least one of those.";
    // A CEILING, NOT A CONTENT: a package over either bound was never unpacked, so nothing is wrong with it and
    // nothing was looked inside (Pi Roam's packages.ts, the same sentence).
    case "too_big":
      return which + " is too big for this piercloud to read, so nothing was installed. It unpacks to more than 64 MB, or holds more than 20,000 files, and this piercloud stops at that and never unpacks it. Ask for a smaller package.";
    // TWO FAILURES, TWO TRUTHS. A refusal with pi never started left pi untouched; only a run that started and
    // stopped can have written a part of the package (pc-acts tells them apart by the helper's own exit status).
    case "install_partial":
      // A CUT INSTALL IS NOT ALWAYS THIS PACKAGE'S (reader, 2026-12-24): pc-acts answers the NEXT frame with this code
      // once, before it carries that frame out, and its detail names the door's record, not a package. Said to a person
      // who has just asked for something else, the install path's sentence would name the wrong package and send them to
      // remove a package that is not there.
      return where === "install"
        ? which + " did not install as you approved it. pi ran, so part of it may be in pi's folder, and none of it counts as approved. Remove it with pi remove npm:" + (name === "" ? "<name>" : name) + " before you ask again."
        : "The install this piercloud started before this one did not finish, so part of that package may be in pi's folder and none of it counts as approved. It is not the package you just asked for, so nobody was asked about it. Ask me again and I will ask you again.";
    case "install_failed":
      // No claim about asking again: the same refusal comes from a registry that was down for a minute and from
      // one that will never answer, and the person is the one who knows which.
      return which + " was not installed, and pi is unchanged: the install stopped before anything was written.";
    case "no_yes":
      return "The yes to this question could not be found, so nothing was installed. Ask me again and I will ask you again.";
    case "already_installed":
      return which + " is already installed in that version.";
    // THE TWO HALVES ARE DIFFERENT VERSIONS (main's condition, 2026-12-24): a question written before the facts
    // existed names no package, and one written in the old shape is not a kind pc-acts reads. Neither is a yes gone
    // wrong, and asking again would ask the same shape again — so the sentence names the skew, not the person's ask.
    case "no_facts":
      return "The question did not carry the package's name and fingerprint, so nothing was installed. This piercloud's bb is older than its install service; the next piercloud update brings them together.";
    case "wrong_kind":
      return "The question was written in a shape this piercloud's install service no longer reads, so nothing was installed. Its bb is older than its install service; the next piercloud update brings them together.";
    case "bad_record":
      return "The question's record did not hold a package this piercloud installs, so nothing was installed. Nothing was started.";
    // THIS SIDE'S OWN SKEW, found before the door is asked: pc-agentd refused the question frame (a daemon older
    // than these facts rejects the field), so there is no record to name and no point in asking the door anything.
    case "no_record":
      return "Your yes could not be put where the install reads it, so nothing was installed. This piercloud's bb and its agent are different versions; the next piercloud update brings them together.";
    case "spent":
      return "This question was already answered once, so nothing was installed a second time. Ask me again and I will ask you again.";
    // THE DOOR'S OWN THREE. pc-acts is on the slice and would not take bb's user, or is not answering, or is not
    // there at all: none of those is anything to do with what the agent asked for.
    case "no_door":
      return "This piercloud can't install packages yet, so nothing was installed. An update brings it: until then your agent can only use what is already in your pi.";
    // "denied" and "not_permitted" are the same fact said over the socket instead of by the kernel: a pc-acts that
    // does not admit this app at all (an older release, whose one peer is Pi Roam's user) or that does not name it for
    // these two acts. A person reads one sentence and knows it is the piercloud, not their request.
    case "door_refused":
    case "denied":
    case "not_permitted":
      return "This piercloud's install service will not accept the app's own user, so nothing was installed. This is a fault of how this piercloud is set up, not of your request. The agent can ask piercloud about it.";
    case "door_down":
      // A DOOR THAT DIED WHILE INSTALLING SAYS NOTHING ABOUT WHAT IT WROTE (reader, 2026-12-24): the sweep above is the
      // witness for a cut install, and it answers on the next press. Before a card, the door installed nothing.
      return where === "install"
        ? "This piercloud's install service stopped answering while it was installing " + which + ", so I cannot say whether it finished. Ask me again: the next answer says what is in pi's folder, and none of it counts as approved until then."
        : "This piercloud's install service did not answer, so nothing was installed. Ask again in a moment; if it keeps happening, the agent can ask piercloud about it.";
    case "busy":
      return "Other packages are being looked up right now, so nobody was asked. Ask again in a moment.";
    default:
      return where === "install"
        ? "This piercloud could not finish the install, so I cannot say the package is there. Ask me again and I will ask this piercloud."
        : "This piercloud can't install packages right now, so nothing was installed. Nothing is wrong with what was asked for. Try again later.";
  }
}

/** How far the install got, as the line above the composer says it. */
export type PackageStage = "installing" | "installed" | "refused";

/** One package's line: the door's own answer, carried from the host artifact to the app's, keyed by request. */
export type PackageLine = {
  readonly requestId: string;
  readonly name: string;
  readonly version: string;
  readonly stage: PackageStage;
  readonly sentence: string;
  /** True when pi ran and did not finish: the one case where a part of the package may be in pi's folder. */
  readonly partial: boolean;
};

export function packageLineFrom(value: any): PackageLine | null {
  if (value === null || typeof value !== "object") return null;
  if (!isText(value.requestId, 128) || value.requestId === "") return null;
  if (!["installing", "installed", "refused"].includes(value.stage)) return null;
  if (!isText(value.sentence, 2048) || value.sentence === "") return null;
  return {
    requestId: value.requestId,
    name: isText(value.name, 214) ? value.name : "",
    version: isText(value.version, 64) ? value.version : "",
    stage: value.stage,
    sentence: value.sentence,
    partial: value.partial === true,
  };
}

/** The schema bb checks the line's state against when it ingests a delta: the same
 *  shape src/question.ts uses for its own state, because a kind a plugin has not declared (and a payload its own
 *  schema refuses) is dropped at ingest and draws nowhere. */
const schema = (check: (value: any) => string | null) => ({
  "~standard": {
    version: 1 as const,
    vendor: "provider-pi-durable",
    validate(value: any) {
      const problem = value === null || typeof value !== "object" || Array.isArray(value) ? "expected an object" : check(value);
      return problem === null ? { value } : { issues: [{ message: problem }] };
    },
  },
});

export const packageLinesSchema = schema((value) => (Array.isArray(value.lines) && value.lines.every((line: any) => packageLineFrom(line) !== null)
  ? null
  : "lines must be the card's own lines"));

/** The card's words: Pi Roam's package card, and the two places bb needs a word of its own (the button that
 *  puts the question away without answering it, and the line the door leaves while it installs). */
export const PACKAGE_COPY = {
  title: "Install a package",
  ask: (name: string, version: string) => 'Install "' + name + '" ' + version + " for pi in the terminal?",
  install: "Install",
  decline: "Decline",
  notNow: "Not now",
  waiting: "Waiting for you to say yes",
  installing: (name: string, version: string) => "Installing " + (name === "" ? "it" : '"' + name + '" ' + version) + "…",
  installed: (name: string, version: string) => '"' + name + '" ' + version + " is installed. pi loads it the next time it starts in the terminal.",
  nothing: "nothing was installed",
};

/** The press, from the app artifact to the server artifact: the two answers Pi Roam's ChoiceForm offers, and
 *  the fingerprint the person was shown, so a press cannot land on bytes nobody saw. */
export const PACKAGE_DECISIONS = ["install", "decline"] as const;
