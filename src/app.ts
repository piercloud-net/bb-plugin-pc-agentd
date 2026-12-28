// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// provider-pi-durable — the bb app SOURCE (the adapter lane, OQ-R1); bb 0.49.0 bundles
// it into dist/app.js itself at install and at load.
//
// The tenant's key entry: a settings section with the provider select, set /
// delete / status only. The key is typed into a password field, posted once
// through the plugin's backend rpc (which PUTs it to the relay's admin
// socket), and dropped from this component's state; nothing here reads a key
// back, echoes it or stores it. bb's own backend runs as pc-bb, the member of
// pc-model-admin that the relay's admin socket admits.
//
// SURFACES (day/bb-section, owner steer 2026-12-13: "the initial screen is huge,
// all of this stuff needs to be moved to another section"):
//   navPanel "piercloud"        "Your piercloud", the one section the surfaces
//                               this plugin owns live in: Updates,
//                               Certificates and names, Access, Security
//                               records, Sites, each its own page inside the
//                               panel and its own row in the panel's sidebar.
//   homepageSection "piercloud" the home's ONE compact line: is anything
//                               waiting, its one action, and the link into the
//                               section. Nothing else lives on the home.
//   settingsSection "model-key" the model key form (a provider setting).
//   pendingInteraction          the plugin approval card, and pi's three
//                               choices for the branch a fork leaves (#17).
//
// bb has the slot this needed: navPanel IS the sidebar-destination slot, and
// bb's own Skills and Automations sections are built-in plugins' navPanels
// (server/dist/builtin-plugins/{skills,automations} register exactly this),
// so a section here costs no patch to bb's document at all.
import { Component, createElement as h, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { registerAppsFooter } from "./apps.ts";
import {
  Markdown,
  definePluginApp,
  experimental_usePluginId,
  experimental_useThreadExtensionState,
  useBbContext,
  useBbNavigate,
  useComposer,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { ACCOUNTS_PLACE, KEYS_IN_SECRETS, MODEL_WALK_COPY, PROVIDERS_FROM_RELEASE, accountInUse, accountName, modelLabel, movedOrder, nicknameFrom, providerName, removeWords, restCause, untilWords } from "./accounts.ts";
import { QUESTION_COPY, QUESTION_NAME, openQuestions } from "./question.ts";
import { REWIND_KIND, REWIND_NAME, rewindTitle } from "./rewind.ts";
import { PACKAGE_COPY, PACKAGE_NAME, packageLineFrom } from "./package-card.ts";
import { providerSummaryLines } from "./provider-summary.ts";
import { OtherAppsQuestions, OtherAppsQuestionsBanner } from "./other-apps.ts";
import { storyActionTransport } from "./story-action.ts";

function labelFor(status: any = undefined, id: any = undefined) {
  const row = (status?.providers ?? []).find((entry: any) => entry.id === id);
  return row && row.label !== "" ? row.label : id;
}

function describe(status: any = undefined) {
  if (!status) return "Loading your model settings…";
  const parts = [status.key_set ? "a key is set" : "no key is set"];
  if (status.kv_version > 0) parts.push("version " + status.kv_version);
  if (!status.store_ok) parts.push("the secret store is not reachable");
  if (status.last_upstream_status > 0) parts.push("last upstream status " + status.last_upstream_status);
  // No record yet: the provider is "". This line is the DETAIL line under the
  // page's title; what to do about a missing key is noKeyLine's sentence, drawn
  // above the choices by connectLines. It used to repeat it here in a second
  // wording, and gen1create's walk (0.3.243, 2026-12-24) read "No model key is
  // set yet" twice, one under the other, on the page it had been sent to.
  // Nothing to add above the form while that sentence is already on screen.
  if (!status.provider) return "";
  return labelFor(status, status.provider) + ": " + parts.join(", ") + ".";
}

// modelName is what a person reads for a row's model: the catalog's display
// name ("Claude Opus 5.5"), or the id when the relay predates the name.
export function modelName(row: any = undefined) {
  if (!row) return "";
  return row.default_model_name || row.default_model || "";
}

export function describeRow(rows: any = undefined, provider: any = undefined) {
  const row = rows.find((entry: any) => entry.id === provider);
  if (!row) return "";
  // Said as "<provider> serves model X": a bare "Model X … sent to <host>"
  // read as a mismatch when a row's default model carries another vendor's
  // name (Mistral serves deepseek-v4-1-flash-1017, the owner's 2026-11-16
  // ruling).
  // A classifier row is named as what it is: the person keying it must not
  // expect the chat model to move (it never does: the relay's MakesDefault
  // refuses a classifier row).
  const role = row.role === "classifier"
    ? " Classifier: it only answers classification, and keying it does not change the chat model your conversations run on."
    : "";
  const account = row.account_required === true ? " Its requests go to an account URL, so enter its account id with the key." : "";
  // A row the release serves through its own helper (managed_proxy) sends the
  // key to the helper on THIS machine, not to the provider's host: the helper
  // attests the enclave and encrypts the request before it goes. "Your key will
  // be sent to 127.0.0.1:8080" would be true and unreadable.
  const where = typeof row.managed_proxy === "string" && row.managed_proxy !== ""
    ? " The " + row.managed_proxy + " proxy this piercloud installs serves it: it checks the enclave, then sends your prompt, encrypted."
    : " Your key will be sent to " + row.host + ".";
  return (row.label || row.id) + " serves model " + modelName(row) + " (thinking " + row.thinking_level
    + ")." + where + role + account;
}

export { providerSummaryLines };
const MODEL_SETTINGS_PLACE = "Settings → Pi (durable) → Model";


// keyFields names the inputs the key form shows for a row. A row whose upstream
// carries the provider's account placeholder takes the account id WITH the key —
// the relay requires one exactly there and refuses one everywhere else — and every
// other row takes the key alone.
export function keyFields(row: any = undefined) {
  return row !== null && typeof row === "object" && row.account_required === true ? ["key", "account_id"] : ["key"];
}

function KeyForm({ initialProvider = null, onSaved = null }: any = {}) {
  const rpc = useRpc();
  const [status, setStatus] = useState(null);
  const [rows, setRows] = useState([]);
  const [picked, setPicked] = useState(initialProvider);
  const [key, setKey] = useState("");
  // The provider's own account id, for a row whose upstream carries the account
  // placeholder (Cloudflare's Workers AI origin): it is typed WITH the key and
  // travels with it, and every other row never shows the field at all.
  const [accountId, setAccountId] = useState("");
  const [message, setMessage] = useState("");
  // U6 (owner report 2026-12-18): "Save gives no inline confirmation". The
  // confirmation existed and was a muted `text-xs` line under the standing
  // helper sentence, indistinguishable from it; a failure and a success were
  // the same grey paragraph. The tone is what tells them apart, and the
  // sentence now sits directly under the buttons it answers.
  const [tone, setTone] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, listed] = await Promise.all([rpc.call("model.status"), rpc.call("provider.list")]);
      setStatus(nextStatus);
      setRows(listed.providers ?? []);
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [rpc]);

  useEffect(() => { void refresh(); }, [refresh]);

  // A sign-in-only row (ChatGPT, Copilot) takes no pasted key: it is offered
  // by the sign-in cards above, never in this select.
  const options = (status?.providers ?? []).filter((row: any) => row.auth !== "subscription");
  // The preselection is the active provider, else the first offered row; a
  // pick the tenant already made always wins over a refresh.
  const provider = picked ?? (status?.provider || options[0]?.id || "");
  const chosen = rows.find((entry: any) => entry.id === provider);
  const needsAccount = keyFields(chosen).includes("account_id");

  const submit = async (event: any) => {
    event.preventDefault();
    if (busy || key.length === 0 || provider === "" || (needsAccount && accountId.trim().length === 0)) return;
    setBusy(true);
    setMessage("");
    try {
      const answer = await rpc.call("model.set", { provider, key, account_id: needsAccount ? accountId.trim() : "" });
      setKey("");
      setAccountId("");
      setMessage("Key saved.");
      setTone("ok");
      await refresh();
      if (typeof onSaved === "function") onSaved(provider);
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setTone("");
    try {
      await rpc.call("model.delete");
      setMessage("Key deleted.");
      setTone("ok");
      await refresh();
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    } finally {
      setBusy(false);
    }
  };

  // One read of the detail line, so an empty answer is asked once and the page
  // draws nothing where it used to repeat the sentence above the choices.
  const detail = describe(status);
  return h("div", { className: "flex flex-col gap-3 text-sm" },
    detail === "" ? null : h("p", { className: "text-muted-foreground" }, detail),
    h("form", { onSubmit: submit, className: "flex flex-col gap-2" },
      h("select", {
        name: "provider",
        value: provider,
        disabled: busy || options.length === 0,
        onChange: (event: any) => setPicked(event.target.value),
        className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
      }, options.map((option: any) => h("option", { key: option.id, value: option.id },
        option.label + (option.role === "classifier" ? " (Classifier)" : "")))),
      h("p", { className: "text-xs text-muted-foreground" }, describeRow(rows, provider)),
      // The account id, only where the relay says the row's upstream carries one
      // (rowJSON's account_required): 32 lower-case hex digits, and the relay
      // refuses a key for such a row without it.
      needsAccount
        ? h("input", {
          type: "text",
          value: accountId,
          autoComplete: "off",
          spellCheck: false,
          placeholder: "The provider's account id",
          disabled: busy,
          onChange: (event: any) => setAccountId(event.target.value),
          "aria-label": "The provider's account id",
          className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
        })
        : null,
      h("div", { className: "flex flex-col gap-2 sm:flex-row" },
        h("input", {
          type: "password",
          value: key,
          autoComplete: "off",
          spellCheck: false,
          placeholder: "Model provider key",
          disabled: busy,
          onChange: (event: any) => setKey(event.target.value),
          className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
        }),
        h("button", { type: "submit", disabled: busy || key.length === 0 || provider === "" || (needsAccount && accountId.trim().length === 0), className: "rounded-md border border-border px-3 py-2 text-sm" }, busy ? "Saving…" : "Save"),
        h("button", { type: "button", disabled: busy, onClick: remove, className: "rounded-md border border-border px-3 py-2 text-sm" }, "Delete key"),
      ),
      // The answer to the press, where the press was: one line under the
      // buttons it belongs to. A confirmation is a status, a failure is an
      // alert, and the two do not share a style any more (U6).
      message === ""
        ? null
        : tone === "error"
          ? h("p", { className: "text-sm text-destructive", role: "alert" }, message)
          : h("p", { className: "text-sm", role: "status" }, message),
    ),
    h("p", { className: "text-xs text-muted-foreground" },
      "The key goes to your piercloud with the provider you pick, and is never shown again."),
  );
}

// --- "Which AI do you already use?" (cad0p/pc-tenant#1778) ----------------
//
// One component, two places: the first section of bb's setup guide (the
// slice patches bb's Agent step to mount this plugin's setupGuideSection) and
// the Model settings section. A card either signs in to a subscription the
// person already pays for, or takes an API key. The relay runs every sign-in:
// this component holds a sign-in id, a link, a short user code and the code
// the person pastes, and never a token.
//
// TWO SECTIONS (owner, 2026-12-20: "It should be two sections, api pricing and
// sub pricing"). The first question a person answers is which of their two
// wallets this spends, so a card belongs to exactly one section: the plan they
// already pay for, or a key the provider bills per use. Mistral sells both and
// is the owner's example; today its one row takes a key and is billed as an API
// call, so it sits in the API section and no card claims a plan the relay
// cannot bill (pc-tenant #3039's rule: a row the relay cannot carry is a fake).
export const CONNECT_SECTIONS = [
  { id: "subscription", title: "Subscription",
    line: "A plan you already pay for. Sign in once and your agent runs on it." },
  { id: "api", title: "API, pay per use",
    // The pricing MODEL, which is what the section is: not a promise of a bill.
    // Gemini's card is the reason (its own hint says the key is free), so this
    // line must not read as "you will be charged".
    line: "A key you paste. Pay for what you use, not a plan." },
];

export const CONNECT_CARDS = [
  { id: "claude", section: "subscription", provider: "anthropic", kind: "paste", title: "Claude", plan: "Pro or Max",
    hint: "Sign in with Claude. Claude shows a code; paste it here." },
  { id: "chatgpt", section: "subscription", provider: "openai-codex", kind: "device", title: "ChatGPT", plan: "Plus or Pro",
    hint: "Sign in with ChatGPT and type the code we show." },
  { id: "copilot", section: "subscription", provider: "github-copilot", kind: "device", title: "GitHub Copilot", plan: "Any Copilot plan",
    hint: "Sign in with GitHub and type the code we show." },
  { id: "mistral", section: "api", provider: "mistral", kind: "key", title: "Mistral", plan: "API key",
    hint: "Create a key in the Mistral console and paste it here." },
  // Gemini's "Get a key" page is NOT here any more (pc-tenant #3431): it is the
  // google row's own key_url, read from the table like every other row's, so the
  // page on this card moves when the table moves and this file writes no URL.
  { id: "gemini", section: "api", provider: "google", kind: "key", title: "Google Gemini", plan: "API key",
    hint: "Google has no sign-in for hosted apps yet: create a free key in Google AI Studio and paste it." },
  { id: "key", section: "api", provider: null, kind: "key", title: "I have an API key", plan: "Any provider",
    hint: "Pick the provider and paste its key." },
];

// --- confidential inference, FEATURED (pc-tenant #3039) --------------------
//
// The owner's shape (2026-12-19): "we can feature for example maple.ai in a
// similar way to how helium features good search engines in their welcome page
// when selecting a search engine". Helium does not bury the good engines in a
// help page: it puts them inside the choice, each with one line saying why.
//
// Which rows are featured is the ROW's own fact, never a list here. The relay
// names the helper this release installs and serves a row through
// (managed_proxy, pc-tenant #3087), and that helper is what checks the enclave
// on this machine and encrypts the request before it leaves. A row without one
// is not featured, whatever its label says: #3039's other rule is that the
// sentence printed beside a confidential row says only what this slice can
// stand behind, and "we cannot check this one" belongs in the row's own label
// (Tinfoil carries exactly that) rather than in a badge here.
//
// The sentence names WHO checks, and it stops there. It cannot say the provider
// never reads the prompt: the enclave decrypts it to answer the turn, and that
// enclave is the provider's own code. What this slice can stand behind is that
// the request is encrypted HERE, that the proxy here checks the enclave before
// it goes, and that nothing outside that enclave can read it (#3039 item 3; a
// reviewer's finding, 2026-12-20).
export const CONFIDENTIAL_LINE =
  "Your prompt is encrypted on this machine, and the proxy checks the enclave before it goes. Only that enclave can read it.";

export function featuredRows(rows: any = undefined) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row: any) => row !== null && typeof row === "object" && typeof row.managed_proxy === "string" && row.managed_proxy !== "");
}

// hasFeatured is the block's own condition, named so a test can hold it: a relay
// that offers no helper-served row draws NO block (an older relay, a slice whose
// release predates #3087), rather than an empty box with a claim in it.
export function hasFeatured(rows: any = undefined) {
  return featuredRows(rows).length > 0;
}

// cardsInSection is the page's grouping, named so a test can hold it: the render
// asks this for each section, so a card whose section nobody declared cannot be
// drawn at all, and a section cannot grow a card that belongs to the other one.
export function cardsInSection(section: any = undefined) {
  return CONNECT_CARDS.filter((card: any) => card.section === section);
}

// featuredLabel splits the relay's own name for a row into what it is called and
// the note the table wrote beside it ("Maple (confidential inference, attested
// by the local proxy)"): the note is the honest half and it belongs under the
// name, not swallowed inside it. A label with no note stays whole.
export function featuredLabel(row: any = undefined) {
  const label = typeof row?.label === "string" && row.label !== "" ? row.label : (typeof row?.id === "string" ? row.id : "");
  const at = label.indexOf(" (");
  if (at <= 0 || !label.endsWith(")")) return { name: label, note: "" };
  // The note is printed on a line of its own, so it starts with a capital: the
  // table writes these inside parentheses ("confidential inference, attested by
  // the local proxy") and a fragment under a name reads as a typo.
  const note = label.slice(at + 2, -1);
  return { name: label.slice(0, at), note: note.charAt(0).toUpperCase() + note.slice(1) };
}

// --- where a PERSON gets a key (pc-tenant #3431) ---------------------------
//
// The featured confidential block offers "Choose <provider>" over a key form, and
// for the first release that drew it, it said nothing about where a key comes
// from: a tenant who had never held one tapped the row, faced a password field,
// and had to know on their own that a Maple key comes from a Maple account. The
// one "Get a key" link on that page was Google's, hardcoded HERE, which is the
// shape #3039 forbade for a provider's own copy.
//
// So the page is the row's: key_url in the table, one https URL with no query, in
// the row document the relay serves (agent/internal/modelrelay/config.go:
// validateKeyURL). This file draws the sentence around it -- "Get a key at
// maple.ai" -- and never the URL itself, and a row that names none draws no link
// at all: silence is the honest answer for a provider nobody has read a page for.
//
// The check below is the second half of the relay's rule and not a second rule:
// these rows arrive from a socket, so the page is narrowed again where it becomes
// an href (the same reason HELPER_PATTERN is asked again server-side).
const KEY_PAGE_MAX = 200;

export function rowKeyPage(row: any = undefined) {
  const value = row?.key_url;
  if (typeof value !== "string" || value === "" || value.length > KEY_PAGE_MAX) return "";
  let url: URL;
  try { url = new URL(value); } catch { return ""; }
  if (url.protocol !== "https:" || url.search !== "" || url.username !== "" || url.password !== "") return "";
  return value;
}

// keySite names the page in words: "maple.ai", not a URL in a sentence. The
// leading "www." is dropped because nobody writes it, and a page this file cannot
// read names nothing.
export function keySite(href: any = undefined) {
  if (typeof href !== "string" || href === "") return "";
  let url: URL;
  try { url = new URL(href); } catch { return ""; }
  return url.hostname.replace(/^www\./u, "");
}

// cardKeyPage is a card's page, read from the row its provider names. The cards
// used to carry their own link; after #3431 they carry a provider and the TABLE
// carries the page, so a card for a row with no page draws no link.
export function cardKeyPage(card: any = undefined, rows: any = undefined) {
  if (card === null || card === undefined || typeof card.provider !== "string" || card.provider === "") return "";
  const row = (Array.isArray(rows) ? rows : []).find((entry: any) => entry !== null && typeof entry === "object" && entry.id === card.provider);
  return rowKeyPage(row);
}

const LOGIN_POLL_MS = 3000;

export function connectedLine(status: any = undefined, rows: any = undefined) {
  if (!status || !status.key_set || !status.provider) return "";
  const row = (rows ?? []).find((entry: any) => entry.id === status.provider);
  const label = labelFor(status, status.provider);
  const model = modelName(row) ? " Your agent uses " + modelName(row) + "." : "";
  if (status.auth === "subscription") {
    // A sign-in is named the way the person chose it (Claude, not Anthropic).
    const card = CONNECT_CARDS.find((entry) => entry.provider === status.provider && entry.kind !== "key");
    return "Connected to " + (card ? card.title : label) + (status.account ? " as " + status.account : "") + "." + model;
  }
  return "Connected to " + label + " with an API key." + model;
}

// noKeyLine is the sentence the settings page draws where a piercloud WITH a
// key draws its connected line, and it is drawn in the home banner's own words
// (pc-tenant's pc-agent-banner: "No model key is set on this piercloud yet, so
// your agent cannot answer." / "Add one in Settings → Pi (durable) → Model
// key."). user-walk run 43 (2026-12-20 15:38Z, tutto 0.3.175) pressed the
// banner's own button, landed here, and found the words "model key" nowhere and
// a BLANK slot where test's identical page printed "Connected to Mistral with an
// API key." — the one page the person was sent to said nothing about the one
// thing it is for. An empty slot is not an empty state.
//
// Nothing is claimed before the relay answers: a line that said "no key" while
// the read was still in flight would accuse a piercloud that has one.
export function noKeyLine(status: any = undefined) {
  if (!status || status.key_set) return "";
  if (status.waiting === true) return "You are signed in, but your chats can't use it before you confirm it. Press \"" + ACCOUNTS_COPY.finish + "\" in " + ACCOUNTS_PLACE + ".";
  return "No model key is set yet, so your agent cannot answer. Pick a provider below and paste its key.";
}

// statusLines is every sentence the page prints above the choices, in the order
// it prints them: the missing key in the banner's words, or the connected line,
// and never an empty slot where one of the two belongs. It is one exported
// answer so a test can hold the page to it without a renderer: the harness's
// react stub draws nothing (createElement returns null), so the claim is proved
// here and the component below is a map over this list.
export function statusLines(status: any = undefined, rows: any = undefined) {
  const empty = noKeyLine(status);
  if (empty !== "") return [{ kind: "none", text: empty }];
  const line = connectedLine(status, rows);
  return line === "" ? [] : [{ kind: "connected", text: line }];
}

export function cardAvailable(card: any = undefined, logins: any = undefined) {
  return card.kind === "key" || (Array.isArray(logins) && logins.includes(card.provider));
}

// --- the first paint (user-walk run 72, NEW-72-B) --------------------------
//
// THE FINDING, measured on both hosted slices and reproduced 11 times out of 11
// (test 8/8, tutto 3/3, 2026-12-21 01:1xZ, CacheDisabled, a fresh tab): for
// 0.05-0.33 s after a cold load of /settings/agent the page read
//
//   Claude "Needs a piercloud update" / ChatGPT "Needs a piercloud update" /
//   GitHub Copilot "Needs a piercloud update", no connected line, no
//   confidential block -- 1218 characters on test against 1482 settled,
//
// and one load kept that frame for 0.4 s, long enough for the walk's own settle
// detector to accept it as the page (text stable, aria-busy 0). A person who
// landed there read that his subscriptions need a newer piercloud while his
// slice ran the newest release and his key was connected and in use.
//
// THE CAUSE is one default. The page reads model.status and provider.list in one
// Promise.all, and until it answered `logins` was [], which is indistinguishable
// from "the relay names no sign-in": cardAvailable said no, the card's line was
// the release sentence, and the connected line and the featured block were read
// off an answer that had not arrived. Every sentence the page prints about THIS
// piercloud is a claim, and a claim may only be drawn over an answer.
//
// THE FIX is the shape the sister fix on bb's own /settings document uses
// (pc-tenant #3859: one role="status" line that says work is running, until
// content arrives), and the same shape this plugin's Updates page already has
// for a card whose first read is out (UPDATE_COPY.loading, NEW-51-2): the
// page holds ONE answer or none, and while it has none it
//
//   - says so once, in the slot the connected line takes, as a role="status"
//     line (so a screen reader hears work is running), and marks the section
//     aria-busy="true" (so nothing reports a reading page as settled);
//   - draws every card's PLAN -- a fact about the card, true before any read --
//     instead of a sentence about a piercloud it has not asked, and offers no
//     sign-in press, because a press over an unread relay is a guess;
//   - draws neither the connected line nor the confidential block, because
//     neither exists until an answer does. Their absence claims nothing; the
//     line above says why the page is thin.
export const CONNECT_COPY: Record<string, any> = {
  // The register is the Updates page's own ("Checking for updates…"): a sentence
  // about work under way, naming the subject it is about -- never the page's
  // plumbing (run 57, NEW-57-4) and never a state of the piercloud's.
  checking: "Checking which AI this piercloud offers…",
  // ... AND WHAT IT SAYS WHEN THE ANSWER DOES NOT COME (user-walk run 115, NEW-115-B,
  // tenant tutto, 2026-12-21). The line above is a sentence about work under way, and it
  // was drawn for as long as the read took: 9.27 s on tutto -- the one slice with no model
  // key -- with the section still marked aria-busy, and a screen reader told a page that
  // had arrived that it was still reading. A read that has not answered is not work under
  // way for ever: past CONNECT_READ_BOUND_MS it is a read that did not answer, and this is
  // the sentence that says so, in the same register and about the same subject. It names no
  // provider, claims nothing about this piercloud's release, and asks the person for the
  // one thing that can help -- the page read again.
  noAnswer: "This piercloud has not answered, so this page cannot say which AI it offers. Reload the page to ask it again.",
  // The sentence under a sign-in whose relay row is not there. It is a claim
  // about this piercloud's release, so it may only be drawn over an ANSWER, and
  // this is the only place it is written (the walk quotes it verbatim).
  needsUpdate: "Needs a piercloud update",
};

// readAnswered is the page's whole state in one predicate: the three facts
// arrive together (one Promise.all, one batch of setState), so the answer is one
// object and a null is exactly "this page has read nothing yet".
export function readAnswered(read: any = undefined) {
  return read !== null && read !== undefined && typeof read === "object";
}

// CONNECT_READ_BOUND_MS is HOW LONG THIS SECTION MAY SAY IT IS READING (user-walk run
// 115, NEW-115-B). It is the page's own bound, not the read's: the plugin's server half
// bounds its socket (server.ts's ADMIN_READ_TIMEOUT_MS), a relay that accepts and then says
// nothing bounds nothing, and the two halves have to agree in the one direction that
// matters -- a person's page settles. Eight seconds is one sentence's patience: longer than
// any answer this section has been measured with (80-150 ms), and longer than the server's own
// five seconds plus the round trip that follows it, so the relay's OWN failure (a sentence that
// names what went wrong) always arrives first and this bound is the last resort, not the common
// path. The ordering is the point: the page never invents a give-up over a failure it could have
// had.
export const CONNECT_READ_BOUND_MS = 8000;

// gaveUpFor is WHICH READ a give-up belongs to (maintainer pass on this branch, 2026-12-21).
// The give-up is not a page state, it is one read's ending: the timer records the attempt it was
// armed for, and the sentence stands only while that attempt is still the one under way. Without
// this, the page's own main verb broke the bound it adds -- a section that gave up at 8 s, then
// had its key saved, drew "the relay has not answered, reload" OVER the fresh read the save had
// just started, and that read had no timer at all (the effect's dependencies had not moved).
// Every read the page starts is a new number, so an old give-up cannot outlive its own read.
export function gaveUpFor(attempt: any = undefined, gaveUpAttempt: any = undefined) {
  return Number.isInteger(attempt) && attempt > 0 && attempt === gaveUpAttempt;
}

// connectLines is what the page prints above the choices: the answer's own line
// once it has one (statusLines), and while it has none the line that says it is
// reading. A read that FAILED is not a read under way, so its failure speaks
// alone: the section draws that sentence as its alert, and this returns nothing.
export function connectLines(read: any = undefined, failure: any = "") {
  if (readAnswered(read)) return statusLines(read.status, read.rows);
  return failure === "" ? [{ kind: "checking", text: CONNECT_COPY.checking }] : [];
}

// connectState is the WHOLE of what the section says and how it marks itself, as one
// answer the render reads and nothing re-decides (the shape this page already uses for
// connectLines and cardLine):
//
//   - busy: the section reports a read outstanding ONLY while one is (aria-busy is what
//     tells a screen reader and the walk's settle detector that this page has not
//     arrived); a read that gave up is a read that ended, so the flag goes;
//   - lines: the checking line while the read is under way, the answer's own line once
//     it has one, and nothing while a failure speaks;
//   - alert: the read's own failure, or -- where the read simply did not answer inside
//     CONNECT_READ_BOUND_MS -- the sentence that says so. A failure the relay named always
//     wins: the give-up may not overwrite a sentence that names what went wrong.
export function connectState(read: any = undefined, failure: any = "", gaveUp: any = false) {
  const missed = gaveUp === true && !readAnswered(read) && failure === "";
  const said = failure === "" && missed ? CONNECT_COPY.noAnswer : (typeof failure === "string" ? failure : "");
  const lines = connectLines(read, said);
  // ONE RULE, NO SECOND SOURCE: the section reports a read outstanding exactly while it is
  // drawing the wait, because that line IS the read under way. A failure is the read's own
  // end too (the relay refused, the socket timed out), so a page that could not read stops
  // saying it is reading -- which it used to do for ever, one aria-busy over a red sentence.
  return { busy: lines.some((line: any) => line.kind === "checking"), lines, alert: said };
}

// cardLine is the sentence under a card's name. A card's plan is its own fact
// ("Pro or Max" is what the sign-in requires, whoever is reading), so it stays
// through every state; the release sentence replaces it only where an ANSWER
// left this card's provider out.
export function cardLine(card: any = undefined, read: any = undefined) {
  if (!readAnswered(read)) return card.plan;
  const logins = Array.isArray(read.logins) ? read.logins : [];
  return cardAvailable(card, logins) ? card.plan : CONNECT_COPY.needsUpdate;
}

/** The last step of a sign-in the secret gate keeps (gatesignins.ts): the person's yes, on their passkey page. Also
 * drawn in the account's own row, for a person who left before it. */
function ConfirmPasskey({ account, person = "", note = "", onDone, onCancel }: any = undefined) {
  const rpc = useRpc();
  const [page, setPage] = useState("");
  const [asks, setAsks] = useState(1);
  const [refused, setRefused] = useState("");
  const [lost, setLost] = useState("");

  // Not onDone in either: a parent that draws again must not ask for another page.
  useEffect(() => {
    let live = true;
    setRefused("");
    rpc.call("login.confirm", { account }).then((answer: any) => {
      if (live && answer.on === true) onDone();
      else if (live) setPage(answer.page);
    }).catch((error: any) => { if (live) setRefused(error instanceof Error ? error.message : String(error)); });
    return () => { live = false; };
  }, [rpc, account, asks]);
  useEffect(() => {
    let live = true;
    const poll = setInterval(() => {
      rpc.call("login.confirmed", { account }).then((answer: any) => {
        if (!live) return;
        setLost("");
        if (answer.on === true) onDone();
      }).catch((error: any) => { if (live) setLost(error instanceof Error ? error.message : String(error)); });
    }, LOGIN_POLL_MS);
    return () => { live = false; clearInterval(poll); };
  }, [rpc, account]);
  const message = refused || lost;

  return h("div", { className: "flex flex-col gap-3 text-sm", "data-login-confirm": account },
    h("p", null, "You are signed in" + (person === "" ? "" : " as " + person) + ". Confirm with your passkey, and your chats can use it."),
    note === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, note),
    page !== "" ? h("a", { href: page, target: "_blank", rel: "noreferrer noopener", className: CONNECT_PRIMARY }, "Confirm with your passkey")
      : refused !== "" ? h("button", { type: "button", onClick: () => setAsks((n: number) => n + 1), className: "min-h-11 self-start rounded-md border border-border px-3 py-2 text-sm" }, "Try again")
        : null,
    message === "" ? null : h("p", { className: "text-xs text-destructive", role: "alert" }, message),
    h("button", { type: "button", onClick: onCancel, className: "min-h-11 self-start rounded-md px-3 py-2 text-sm text-muted-foreground" }, "Later"));
}

// account "new" makes the sign-in one more account of its provider, an account id
// renews that one in place; nickname is the person's own name for a new one.
function SignIn({ card, account = undefined, nickname = "", onDone, onCancel }: any = undefined) {
  const rpc = useRpc();
  const [view, setView] = useState(null as any);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let live = true;
    rpc.call("login.start", account === undefined
      ? { provider: card.provider }
      : { provider: card.provider, account, ...(nickname === "" ? {} : { nickname }) }).then((next: any) => {
      if (!live) return;
      setView(next);
      if (next.status === "failed") setMessage(next.message || "The sign-in could not start. Try again.");
    }).catch((error: any) => { if (live) setMessage(error instanceof Error ? error.message : String(error)); });
    return () => { live = false; };
  }, [rpc, card.provider, account, nickname]);

  // A device sign-in finishes on the provider's page: poll until it does.
  useEffect(() => {
    if (!view || view.flow !== "device" || view.status !== "pending" || view.id === "") return undefined;
    const timer = setTimeout(async () => {
      try {
        const next: any = await rpc.call("login.poll", { id: view.id });
        setView(next);
        setMessage("");
        if (next.status === "done" && !next.confirm && next.message === "") onDone(next);
        if (next.status === "failed") setMessage(next.message || "The sign-in did not finish. Try again.");
      } catch (error: any) {
        setMessage(error instanceof Error ? error.message : String(error));
        // Ask again: the person may be approving it right now.
        setView({ ...view });
      }
    }, LOGIN_POLL_MS);
    return () => clearTimeout(timer);
  }, [rpc, view, onDone]);

  const cancel = async () => {
    if (view && view.id !== "" && view.status === "pending") {
      try { await rpc.call("login.cancel", { id: view.id }); } catch { /* the relay forgets it on its own */ }
    }
    onCancel();
  };

  const finish = async (event: any) => {
    event.preventDefault();
    if (busy || !view || code.trim() === "") return;
    setBusy(true);
    setMessage("");
    try {
      const next: any = await rpc.call("login.finish", { id: view.id, code });
      setCode("");
      setView(next);
      if (next.status === "done") { if (!next.confirm && next.message === "") onDone(next); }
      else setMessage(next.message || "That code did not work. Start again.");
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const open = view && view.url
    ? h("a", { href: view.url, target: "_blank", rel: "noreferrer noopener", className: CONNECT_PRIMARY },
      "Open " + card.title + " sign-in")
    : null;
  let body: any = h("p", { className: "text-muted-foreground" }, "Starting the sign-in…");
  if (view && view.status === "pending" && view.flow === "paste") {
    body = h("form", { onSubmit: finish, className: "flex flex-col gap-2" },
      h("p", null, "1. Sign in with your " + card.title + " account."),
      open,
      h("p", null, "2. Claude shows a code. Paste it here."),
      h("div", { className: "flex flex-col gap-2 sm:flex-row" },
        h("input", {
          type: "password", value: code, autoComplete: "off", spellCheck: false, disabled: busy,
          placeholder: "Paste the code", "aria-label": "The code " + card.title + " shows",
          onChange: (event: any) => setCode(event.target.value),
          className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
        }),
        h("button", { type: "submit", disabled: busy || code.trim() === "", className: "rounded-md border border-border px-3 py-2 text-sm" }, busy ? "Connecting…" : "Connect"),
      ),
    );
  } else if (view && view.status === "pending" && view.flow === "device") {
    body = h("div", { className: "flex flex-col gap-2" },
      h("p", null, "1. Open the " + card.title + " page and sign in."),
      open,
      h("p", null, "2. Type this code there:"),
      h("p", { className: "font-mono text-2xl tracking-widest", "aria-live": "polite" }, view.user_code || "…"),
      h("p", { className: "text-xs text-muted-foreground" }, "This page notices by itself when you are done."),
    );
  } else if (view && view.status === "done" && view.confirm) {
    return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm" },
      h("p", { className: "font-medium" }, card.title + " (" + card.plan + ")"),
      h(ConfirmPasskey, { account: view.confirm, person: view.account, note: view.message, onDone, onCancel: onDone }));
  } else if (view ? view.status === "failed" : message !== "") {
    body = null;
  } else if (view && view.status === "done") {
    body = h("p", null, "Connected" + (view.account ? " as " + view.account : "") + "." + (view.message ? " " + view.message : ""));
  }
  const finished = view && view.status === "done";
  return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm" },
    h("p", { className: "font-medium" }, card.title + " (" + card.plan + ")"),
    body,
    message === "" ? null : h("p", { className: "text-xs text-destructive", role: "alert" }, message),
    h("button", { type: "button", onClick: finished ? () => onDone(view) : cancel, className: "self-start rounded-md px-3 py-2 text-sm text-muted-foreground" }, finished ? "Done" : "Back"),
  );
}

const CONNECT_PRIMARY = "self-start rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground no-underline";

export function ConnectAI({ inGuide = false, onSetupStarted = null, onSaved = null, onRelayOff = null }: any = {}) {
  const rpc = useRpc();
  // ONE ANSWER, OR NONE (NEW-72-B). status, the rows and the sign-ins are three
  // facts of ONE read (a single Promise.all, one batch of setState), so the page
  // holds them as one object: a null is the state a browser paints first, and
  // "the relay named nothing" is an object that carries nothing. Kept as three
  // separate []s, the first paint could not tell them apart, which is the bug.
  const [read, setRead] = useState(null as any);
  const [open, setOpen] = useState(null as any);
  const [later, setLater] = useState(false);
  const [message, setMessage] = useState("");
  // THE WAIT HAS AN END, AND EVERY WAIT IS ITS OWN (NEW-115-B). attempt counts the reads this
  // page has started; gaveUpAttempt records which one the timer gave up on. The section's
  // give-up is gaveUpFor(attempt, gaveUpAttempt) -- a read that starts (a save, a sign-in, a
  // remount) is a new number, so the sentence cannot stand over it and its own timer arms.
  const [attempt, setAttempt] = useState(0);
  const [gaveUpAttempt, setGaveUpAttempt] = useState(0);

  const refresh = useCallback(async () => {
    setAttempt((n: number) => n + 1);
    try {
      const [nextStatus, listed]: any = await Promise.all([rpc.call("model.status"), rpc.call("provider.list")]);
      setRead({ status: nextStatus, rows: listed.providers ?? [], logins: listed.logins ?? [] });
      // The page's own line lives with the card (see MODEL_KEY_LINE): the card is what knows whether
      // this piercloud keeps its keys in Secrets, so it says which line fits.
      if (typeof onRelayOff === "function") onRelayOff(nextStatus?.relay_off === true);
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [rpc]);
  useEffect(() => { void refresh(); }, [refresh]);
  // One timer per wait: armed while THIS attempt is under way and nothing has spoken yet, and
  // disarmed the moment an answer, a failure or a new attempt arrives (the cleanup), so a page
  // that read fine never draws the give-up sentence and a read that started after one never
  // inherits it.
  useEffect(() => {
    if (read !== null && read !== undefined) return undefined;
    if (message !== "") return undefined;
    const mine = attempt;
    const timer = setTimeout(() => setGaveUpAttempt(mine), CONNECT_READ_BOUND_MS);
    return () => clearTimeout(timer);
  }, [read, message, attempt]);

  const choose = (card: any) => {
    setOpen(card);
    setMessage("");
    if (typeof onSetupStarted === "function") onSetupStarted();
  };
  const done = useCallback(() => {
    setOpen(null);
    void refresh();
    if (typeof onSaved === "function") onSaved();
  }, [refresh, onSaved]);
  // The one state the page used to draw as nothing: no key, no line (run 43) --
  // and, since NEW-72-B, the state no claim of the piercloud's may be drawn over:
  // nothing read.
  const answered = readAnswered(read);
  const rows = answered ? read.rows : [];
  const state = connectState(read, message, gaveUpFor(attempt, gaveUpAttempt));
  const lines = state.lines;

  // A PIERCLOUD WITHOUT THE MODEL RELAY (/etc/pc/model-relay-off): the secret gate keeps
  // the keys, and the form has nowhere to put one. The card then says where a key is set
  // now, in the words Pi Roam's Accounts screen uses, instead of drawing tiles that cannot
  // work. Every hook above has run: this return changes no hook order.
  if (read?.status?.relay_off === true) {
    return h("section", { className: "flex flex-col gap-2", "data-relay-off": "keys" }, keysInSecretsLine());
  }

  if (later) {
    return h("p", { className: "text-sm text-muted-foreground" },
      "No AI connected yet. You can connect one later in Settings, under Pi (durable), Configuration, Model.");
  }
  let content: any;
  if (open && open.kind !== "key") {
    content = h(SignIn, { card: open, onDone: done, onCancel: () => setOpen(null) });
  } else if (open) {
    content = h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm" },
      h("p", { className: "font-medium" }, open.title),
      h("p", { className: "text-muted-foreground" }, open.hint),
      // The card's own page, from the row it names (pc-tenant #3431): Gemini's used
      // to be written here, and a card that carries a URL is a provider's copy
      // living in this file.
      cardKeyPage(open, rows) === "" ? null : h("a", {
        href: cardKeyPage(open, rows), target: "_blank", rel: "noreferrer noopener",
        "data-connect-key-url": "panel-" + open.id, className: CONNECT_PRIMARY,
      }, "Get a key at " + keySite(cardKeyPage(open, rows))),
      h(KeyForm, { initialProvider: open.provider, onSaved: done }),
      h("button", { type: "button", onClick: () => setOpen(null), className: "self-start rounded-md px-3 py-2 text-sm text-muted-foreground" }, "Back"),
    );
  } else {
    // One card, one button. The wrapped card and the featured card share this
    // shape so a person reads the same thing whether they came through a
    // section or the confidential block.
    const cardButton = (card: any) => {
      const available = cardAvailable(card, answered ? read.logins : []);
      return h("button", {
        key: card.id, type: "button", disabled: !available, onClick: () => choose(card),
        "data-connect-card": card.id,
        className: "flex flex-col items-start gap-1 rounded-lg border border-border p-3 text-left text-sm hover:bg-surface-raised disabled:opacity-50",
      },
      h("span", { className: "font-medium" }, card.title),
      // The sentence is cardLine's, so "needs a piercloud update" cannot be drawn
      // over a read that has not answered (NEW-72-B).
      h("span", { className: "text-xs text-muted-foreground" }, cardLine(card, read)));
    };
    const featured = featuredRows(rows).map((row: any) => {
      const { name, note } = featuredLabel(row);
      // The page the key comes from, when the table names one (pc-tenant #3431).
      const page = rowKeyPage(row);
      return h("div", {
        key: "featured-" + row.id, "data-connect-featured": row.id,
        className: "flex flex-col items-start gap-1 rounded-lg border border-border p-3 text-left text-sm hover:bg-surface-raised",
      },
      h("span", { className: "font-medium" }, name),
      note === "" ? null : h("span", { className: "text-xs text-muted-foreground" }, note),
      // One featured row per line, and the action reads as one: the block is
      // the feature (owner's Helium shape), so what it offers is a full-width
      // choice above the plain list, not another cell in a grid. Beside it, on the
      // same line, is where a key comes from -- the row's own page and nobody's
      // sentence, and nothing at all for a row the table names none for.
      h("span", { className: "flex flex-wrap items-center gap-3" },
        // The panel it opens is the key form, on the row the block names: the
        // relay only ever takes a key for it, and the person signs in nowhere.
        h("button", {
          type: "button", "data-connect-featured-choose": "featured-" + row.id,
          onClick: () => choose({ id: "featured-" + row.id, provider: row.id, kind: "key", title: name, plan: "API key", hint: note }),
          className: "text-xs underline",
        }, "Choose " + name),
        page === "" ? null : h("a", {
          href: page, target: "_blank", rel: "noreferrer noopener",
          "data-connect-key-url": "featured-" + row.id,
          className: "text-xs text-muted-foreground underline",
        }, "Get a key at " + keySite(page))));
    });
    content = h("div", { className: "flex flex-col gap-4" },
      CONNECT_SECTIONS.map((section: any) => h("div", {
        key: section.id, "data-connect-section": section.id, className: "flex flex-col gap-2",
      },
      // The heading names the wallet, the line says how it is paid.
      h("div", { className: "flex flex-col gap-1" },
        h("h4", { className: "text-sm font-medium" }, section.title),
        h("p", { className: "text-xs text-muted-foreground" }, section.line)),
      h("div", { className: "grid grid-cols-1 gap-2 sm:grid-cols-2" },
        cardsInSection(section.id).map(cardButton)))),
      !hasFeatured(rows) ? null : h("div", {
        "data-connect-section": "confidential", className: "flex flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3",
      },
      h("h4", { className: "text-sm font-medium" }, "Confidential inference"),
      h("p", { className: "text-xs text-muted-foreground" }, CONFIDENTIAL_LINE),
      h("div", { className: "flex flex-col gap-2" }, featured)),
      inGuide ? h("button", {
        type: "button", onClick: () => setLater(true), "data-connect-card": "later",
        className: "flex flex-col items-start gap-1 rounded-lg border border-dashed border-border p-3 text-left text-sm",
      }, h("span", { className: "font-medium" }, "Not now"), h("span", { className: "text-xs text-muted-foreground" }, "Connect one later in Settings")) : null,
    );
  }
  const shell: any = { className: "flex flex-col gap-3", "aria-label": "Connect your AI" };
  // ... AND THE PAINT SAYS SO TO ANYTHING THAT ASKS (the Updates page's waiting block, run 57
  // NEW-57-4): the walk's own settle detector believed the 0.15-0.33 s frame because nothing on
  // it reported a read outstanding, so this is what stops a page that is reading from settling.
  if (state.busy) shell["aria-busy"] = "true";
  return h("section", shell,
    inGuide ? h("div", { className: "flex flex-col gap-1" },
      h("h3", { className: "text-base font-medium" }, "Which AI do you already use?"),
      h("p", { className: "text-sm text-muted-foreground" },
        "Connect whichever you already have. Both kinds stay encrypted in your piercloud.")) : null,
    lines.map((line: any) => h("p", {
      key: line.kind,
      className: line.kind === "connected" ? "text-sm" : "text-sm text-muted-foreground",
      "data-connect-status": line.kind,
      // The wait is said to a screen reader too, in the vocabulary pc-tenant #3859's
      // line uses: a paint that is reading is not a paint that settled.
      role: line.kind === "checking" ? "status" : undefined,
    }, line.text)),
    content,
    state.alert === "" ? null : h("p", { className: "text-xs text-destructive", role: "alert" }, state.alert),
  );
}

// --- the tenant's own provider rows (pc-tenant #2815 item 7) ---------------
//
// The Models form can now do by hand what an agent can only ASK for: add a
// provider of the person's own (custom-*), edit it, or remove it. The editor is
// the agent's card, in reverse: fill the row in, REVIEW it (the relay's own dry
// run, which writes nothing) and read back the same summary the card shows, then
// save it against the rows version that review named.
//
// A row is the relay's own document, so the fields are the relay's: the id, the
// label, the upstream, the header the key goes in and its prefix, the wire kind,
// the models it offers, the role, and the thinking level those turns run at. The
// relay decides whether the row can be served (its ValidateRow, behind the dry
// run) and this form shows its sentence when it cannot.
const PROVIDER_API_KINDS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai", "mistral-conversations", "pi-messages"];
const PROVIDER_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const INPUT_CLASS = "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground";
const LABEL_CLASS = "text-xs text-muted-foreground";

function blankProviderRow() {
  return {
    id: "custom-",
    label: "",
    upstream: "",
    auth_header: "authorization",
    auth_prefix: "Bearer ",
    api: "openai-completions",
    default_model: "",
    thinking_level: "medium",
    models: [],
    role: "",
  };
}

function modelIdsText(row: any = undefined) {
  return (Array.isArray(row?.models) ? row.models : [])
    .map((entry: any) => String(entry !== null && typeof entry === "object" ? entry.id ?? "" : ""))
    .filter((id: string) => id !== "")
    .join("\n");
}

/** The row the editor sends: every field the person changed, and every field they
 * cannot see (the extra headers, the compatibility flags, a model entry's name
 * and context window) travelling back unchanged, so an edit of a label cannot
 * silently drop them. A model id typed in new is a model the person states; one
 * that was already there keeps everything the relay gave it. */
function editorDraftRow(draft: any = undefined, modelsText: any = undefined) {
  const known = new Map((Array.isArray(draft?.models) ? draft.models : [])
    .filter((entry: any) => entry !== null && typeof entry === "object")
    .map((entry: any): [string, any] => [String(entry.id ?? ""), entry]));
  const models = String(modelsText ?? "").split("\n").map((line: string) => line.trim()).filter((line: string) => line !== "");
  return { ...draft, models: models.map((id: string) => known.get(id) ?? { id }) };
}

function ProviderEditor({ row, rowsVersion, title, editing, onCancel, onSaved }: any = undefined) {
  const rpc = useRpc();
  const initial = row !== null && typeof row === "object" ? row : blankProviderRow();
  const [draft, setDraft] = useState(initial);
  const [modelsText, setModelsText] = useState(modelIdsText(initial));
  const [view, setView] = useState(null as any);
  const [version, setVersion] = useState(Number.isInteger(rowsVersion) ? rowsVersion : 0);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (name: any) => (event: any) => {
    setDraft({ ...draft, [name]: event.target.value });
    // A changed row is a different question: the review below belongs to the row
    // the person read it for.
    setView(null);
  };

  const review = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setTone("");
    try {
      const answer: any = await rpc.call("provider.dryrun", { row: editorDraftRow(draft, modelsText) });
      setView(answer.view ?? null);
      setVersion(answer.rows_version ?? 0);
    } catch (error: any) {
      setView(null);
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (busy || view === null) return;
    setBusy(true);
    setMessage("");
    setTone("");
    try {
      const answer: any = await rpc.call("provider.put", { row: editorDraftRow(draft, modelsText), rows_version: version });
      setMessage("Provider saved.");
      setTone("ok");
      if (typeof onSaved === "function") onSaved(answer);
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    } finally {
      setBusy(false);
    }
  };

  const textField = (label: string, name: string, placeholder: string, fixed: boolean) => h("label", { className: "flex flex-col gap-1" },
    h("span", { className: LABEL_CLASS }, label),
    h("input", {
      type: "text",
      value: String(draft[name] ?? ""),
      placeholder,
      disabled: busy || fixed,
      onChange: set(name),
      className: INPUT_CLASS,
    }));

  const selectField = (label: string, name: string, options: any[]) => h("label", { className: "flex flex-col gap-1" },
    h("span", { className: LABEL_CLASS }, label),
    h("select", {
      value: String(draft[name] ?? ""),
      disabled: busy,
      onChange: set(name),
      className: INPUT_CLASS,
    }, options.map((option: any) => h("option", { key: option.value, value: option.value }, option.label))));

  const lines = view === null ? [] : providerSummaryLines(view);
  return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm" },
    h("p", { className: "font-medium" }, title),
    h("p", { className: LABEL_CLASS },
      "A provider you add is your own row: it leaves your piercloud only on the upstream you name, over TLS."),
    textField("Id", "id", "custom-mine", editing === true),
    textField("Name", "label", "My provider", false),
    textField("Upstream", "upstream", "https://api.example.com/v1", false),
    textField("Key header", "auth_header", "authorization", false),
    textField("Key prefix", "auth_prefix", "Bearer ", false),
    selectField("Wire kind", "api", PROVIDER_API_KINDS.map((kind: string) => ({ value: kind, label: kind }))),
    textField("Default model", "default_model", "some-model", false),
    h("label", { className: "flex flex-col gap-1" },
      h("span", { className: LABEL_CLASS }, "Models, one id per line"),
      h("textarea", {
        value: modelsText,
        rows: 3,
        disabled: busy,
        onChange: (event: any) => { setModelsText(event.target.value); setView(null); },
        className: INPUT_CLASS,
      })),
    selectField("Thinking level", "thinking_level", PROVIDER_THINKING_LEVELS.map((level: string) => ({ value: level, label: level }))),
    selectField("Role", "role", [
      { value: "", label: "Chat: your conversations can run on it" },
      { value: "classifier", label: "Classifier: only answers classification" },
    ]),
    draft.role === "classifier"
      ? h("p", { className: LABEL_CLASS }, "A classifier row is shown as Classifier, and keying it does not change the chat model your conversations run on.")
      : null,
    h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", { type: "button", disabled: busy, onClick: review, className: "rounded-md border border-border px-3 py-2 text-sm" }, busy ? "Checking…" : view === null ? "Review" : "Review again"),
      view === null ? null : h("button", { type: "button", disabled: busy, onClick: save, className: "rounded-md border border-border px-3 py-2 text-sm" }, busy ? "Saving…" : "Save provider"),
      h("button", { type: "button", disabled: busy, onClick: onCancel, className: "rounded-md px-3 py-2 text-sm text-muted-foreground" }, "Back"),
    ),
    lines.length === 0 ? null : h("div", { className: "flex flex-col gap-1 rounded-md border border-border p-3" },
      h("p", { className: LABEL_CLASS }, "What saving this provider changes"),
      h("ul", { className: "flex flex-col gap-1" }, lines.map((line: any, index: any) => h("li", { key: index }, line)))),
    message === ""
      ? null
      : tone === "error"
        ? h("p", { className: "text-sm text-destructive", role: "alert" }, message)
        : h("p", { className: "text-sm", role: "status" }, message),
  );
}

// --- the per-provider keep-warm switch ------------------------------------
//
// Matching Roam's provider settings: the switch sits in the Model key section
// for each provider whose row keeps a prompt prefix (the relay's prompt_caching
// fact: today Anthropic, GitHub Copilot and Radius), on by default, and is
// written live through provider.warm.set so the running daemon's next check
// sees it without a restart. Retention is not offered here: pc-agentd passes no
// retention, so a warming refresh uses the provider's default cache lifetime.
export const KEEP_WARM_LABEL = "Keep cache warm";
export const KEEP_WARM_HINT = "Refreshes a conversation's cache before it expires, while that costs less than writing it again.";

/** The rows whose provider keeps a prompt prefix: the only rows the switch is
 * shown for. A relay that predates prompt_caching answers none, so the block
 * draws nothing. */
export function warmableProviders(rows: any = undefined) {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row: any) => row !== null && typeof row === "object"
    && row.prompt_caching === true && typeof row.id === "string" && row.id !== "");
}

export function KeepWarmSettings() {
  const rpc = useRpc();
  const [rows, setRows] = useState([] as any[]);
  const [pending, setPending] = useState(null as any);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const listed: any = await rpc.call("provider.list");
      setRows(listed.providers ?? []);
    } catch (next: any) {
      setError(next instanceof Error ? next.message : String(next));
    }
  }, [rpc]);
  useEffect(() => { void refresh(); }, [refresh]);

  const warmable = warmableProviders(rows);
  if (warmable.length === 0) return null;

  const save = async (provider: string, warm: boolean) => {
    if (pending !== null) return;
    setPending(provider);
    setError("");
    try {
      const answer: any = await rpc.call("provider.warm.set", { provider, warm });
      if (answer?.ok !== true || answer.provider !== provider || answer.warm !== warm) {
        throw new Error("the relay did not confirm the keep-warm setting");
      }
      setRows((current: any[]) => (Array.isArray(current) ? current : []).map((row: any) =>
        row !== null && typeof row === "object" && row.id === provider ? { ...row, keep_warm: warm } : row));
    } catch (next: any) {
      setError(next instanceof Error ? next.message : String(next));
    } finally {
      setPending(null);
    }
  };

  return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm", "data-prompt-cache": "" },
    h("p", { className: "font-medium" }, "Prompt cache"),
    warmable.map((row: any) => h("div", { key: row.id, className: "flex flex-col gap-1", "data-provider-warm": row.id },
      h("span", { className: "font-medium" }, providerName(row.id, row.label)),
      h("label", { className: "flex items-start gap-2" },
        h("input", {
          type: "checkbox",
          checked: row.keep_warm !== false,
          disabled: pending !== null,
          "data-providers-keep-warm": row.id,
          onChange: (event: any) => { void save(row.id, event.target.checked === true); },
          className: "mt-1",
        }),
        h("span", null,
          h("span", { className: "font-medium" }, KEEP_WARM_LABEL),
          h("span", { className: "block text-xs text-muted-foreground" }, KEEP_WARM_HINT))))),
    error === "" ? null : h("p", { className: "text-xs text-destructive", role: "alert" }, error),
  );
}

// --- a provider's accounts (main's screen of 2026-12-22) --------------------
//
// One block per provider the person has an account for: the accounts in THEIR order,
// how to change it, and the one switch. The order, the switch and "Use it anyway" are
// the harness's own setting (accounts.set reaches pc-agentd, never the relay). Every
// name and time is accounts.ts's, so this page and the chat line say the same words.
export const ACCOUNTS_COPY = {
  title: "Accounts",
  auto: "Switch accounts automatically when one runs out",
  autoHint: "Your chat moves to the next account in this order and says so.",
  one: "Add a second account and your chats can move to it when this one runs out.",
  unmanaged: "Your piercloud needs an update before it can switch between these accounts.",
  // A sign-in this window cannot start, in the words Pi Roam's Accounts screen uses for the same state
  // (2026-12-25): the gate's sign-in is not switched on for this piercloud, and Secrets holds no sign-in
  // at all, so there is no place to send the person and the card does not pretend there is.
  signInOff: "Signing in on this piercloud is not switched on yet, so no new sign-in is started here.",
  // Over what is wrong with a provider the person added, when it can't be read as far as its name.
  ownProvider: "Your own provider",
  inUse: "In use",
  signIn: "Needs a new sign-in",
  newKey: "Needs a new key",
  confirm: "Needs your passkey",
  // A key the gate keeps and nothing uses yet. The broker does not say WHY it is off
  // (no passkey yet, or a value it cannot carry), so the page states the one fact it has.
  notInUse: "Not in use yet",
  finish: "Finish signing in",
  signInAgain: "Sign in again",
  replaceKey: "Replace key",
  anyway: "Use it anyway",
  /** WHICH WALLET AN ACCOUNT SPENDS, in the same two words Pi Roam's Accounts screen
   * uses ("Subscription" / "Pay per use"), so a person who has moved between the two
   * apps reads one name per wallet. The relay decides which (pc-tenant #6902). */
  walletPlan: "Subscription",
  walletApi: "Pay per use",
  add: "+ Add account",
  nickname: "Name (optional), like work",
  // The arrival from Pi Roam (lane roam-signin, 2026-12-23): the same words Pi Roam's
  // own entry uses, so a person who followed "Accounts" reads the same word back.
  backTitle: "You came from Pi Roam",
  back: "Back to Pi Roam",
  backHint: "Adding or removing an account here changes what your Pi Roam chats use.",
  backNowhere: "Your Pi Roam is on another name of this piercloud, so this page cannot link back: open Pi Roam itself and your conversation is where you left it.",
};
const ACCOUNT_BUTTON = "min-h-11 rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50";
const ACCOUNT_ARROW = "h-11 w-11 shrink-0 rounded-md border border-border text-base disabled:opacity-30";

function browserZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

/** The wallet's word, ahead of the state, as Pi Roam's screen spells it; "" when
 * nobody answered, so an account whose wallet is unknown keeps its one line. */
export function walletWord(budget: any = undefined) {
  if (budget === "plan") return ACCOUNTS_COPY.walletPlan;
  if (budget === "api") return ACCOUNTS_COPY.walletApi;
  return "";
}

/** What one account's second line says: which wallet it spends, how it signs in, and
 * what stops it. */
export function accountState(account: any = undefined, now: any = undefined, zone: any = undefined) {
  const wallet = walletWord(account?.budget);
  const line = (state: string) => (wallet === "" ? state : state === "" ? wallet : wallet + " · " + state);
  if (account.off === true) return line(ACCOUNTS_COPY.notInUse);
  if (account.confirm === true) return line(ACCOUNTS_COPY.confirm);
  if (account.usable !== true) return line(account.kind === "subscription" ? ACCOUNTS_COPY.signIn : ACCOUNTS_COPY.newKey);
  const kind = account.kind === "subscription" ? "Signed in" : "API key";
  if (!(account.until > now)) return line(kind);
  // THE REASON, AND A CLOCK ONLY WHEN THE PROVIDER NAMED ONE (2026-12-23): this
  // line said "At its limit until 06:25" for two Claude keys out of credit, which
  // sent the person to a settings page for a bill only a top-up can pay.
  const cause = restCause(account, now, zone);
  return line(kind) + ". " + cause[0].toUpperCase() + cause.slice(1) + ".";
}

/** Add one account to a row: a name if they want one, then the same sign-in or key
 * every first account uses. With an account it renews that one instead, in the way
 * it signs in already, and asks for no name: its name and place stay. */
export function AddAccount({ row, account = undefined, keyAllowed = true, onDone, onCancel }: any = undefined) {
  const [name, setName] = useState("");
  const [step, setStep] = useState(account === undefined ? "" : account.kind === "subscription" ? "login" : "key");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rpc = useRpc();
  const nickname = nicknameFrom(name);
  if (step === "login") {
    const card = CONNECT_CARDS.find((entry: any) => entry.provider === row.row && entry.kind !== "key")
      ?? { provider: row.row, title: row.label, plan: "sign-in" };
    return h(SignIn, { card, account: account?.id ?? "new", nickname, onDone, onCancel });
  }
  const save = async (event: any) => {
    event.preventDefault();
    if (busy || key === "") return;
    setBusy(true);
    setError("");
    try {
      await rpc.call("model.set", { provider: row.row, key, account: account?.id ?? "new", ...(nickname === "" ? {} : { nickname }) });
      setKey("");
      onDone();
    } catch (next: any) {
      setError(next instanceof Error ? next.message : String(next));
    } finally {
      setBusy(false);
    }
  };
  const keyStep = row.login !== true || step === "key";
  return h("form", { onSubmit: save, className: "flex flex-col gap-2 rounded-md border border-border p-3", "data-account-add": row.row },
    account !== undefined ? null : h("input", {
      type: "text", value: name, maxLength: 32, autoComplete: "off", spellCheck: false, disabled: busy,
      placeholder: ACCOUNTS_COPY.nickname, "aria-label": "A name for this account",
      onChange: (event: any) => setName(event.target.value),
      className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
    }),
    keyStep ? h("input", {
      type: "password", value: key, autoComplete: "off", spellCheck: false, disabled: busy,
      placeholder: row.label + " key", "aria-label": row.label + " key",
      onChange: (event: any) => setKey(event.target.value),
      className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
    }) : null,
    h("div", { className: "flex flex-wrap gap-2" },
      keyStep
        ? h("button", { type: "submit", disabled: busy || key === "", className: ACCOUNT_BUTTON }, busy ? "Saving…" : "Save")
        : h("button", { type: "button", onClick: () => setStep("login"), className: ACCOUNT_BUTTON }, "Sign in"),
      // A key pasted here is saved through the relay, so where this window has none the step
      // is not offered at all (the section's sentence names Secrets).
      keyAllowed && row.login === true && row.key === true && !keyStep
        ? h("button", { type: "button", onClick: () => setStep("key"), className: ACCOUNT_BUTTON }, "Paste a key instead")
        : null,
      h("button", { type: "button", disabled: busy, onClick: onCancel, className: "min-h-11 rounded-md px-3 py-2 text-sm text-muted-foreground" }, "Cancel")),
    error === "" ? null : h("p", { className: "text-sm text-destructive", role: "alert" }, error),
  );
}

/** One provider's block, drawn from facts alone: AccountsSettings holds the calls. */
export function AccountsBlock({ row, now, zone, busy, removing, adding, renewing = "", keysInSecrets = false, signInsHere = true, onSet, onAskRemove, onRemove, onAdd, onAdded, onRenew }: any = undefined) {
  const inUse = accountInUse(row, now);
  const ids = row.accounts.map((account: any) => account.id);
  const several = ids.length > 1;
  // TWO FORMS, TWO HOMES. A key's form saves through the RELAY (model.set): with the switch on
  // there is no client for it, and the section's sentence names Secrets. A sign-in's form is the
  // GATE's own verbs (login.confirm and friends), so it is drawn wherever the piercloud says the
  // gate keeps sign-ins (signins_on_gate, on the list), relay or no relay. A form that cannot save
  // is not drawn. The rest stays: Remove is the BROKER's delete of that secret where the switch is
  // there (the relay's own, or the gate's for a sign-in, without it), and the order, the automatic
  // switch and "use it anyway" are the HARNESS's accounts op (accounts.set).
  const keyFormHere = !keysInSecrets;
  const signInFormHere = signInsHere;
  const addHere = (row.login === true && signInFormHere) || keyFormHere;
  return h("section", { className: "flex flex-col gap-3", "data-accounts": row.row, "aria-label": row.label + " accounts" },
    h("p", { className: "font-medium" }, row.label),
    h("ol", { className: "flex flex-col gap-2" }, row.accounts.map((account: any, index: number) => {
      const name = accountName(account, row.accounts);
      const resting = account.usable && account.until > now;
      // What a person can do about an account that cannot be used: a sign-in is finished or redone
      // on the gate, a key is replaced here only where this window can save one.
      const repair = account.confirm ? (signInFormHere ? ACCOUNTS_COPY.finish : "")
        : account.kind === "subscription" ? (signInFormHere ? ACCOUNTS_COPY.signInAgain : "")
          : keyFormHere ? ACCOUNTS_COPY.replaceKey : "";
      return h("li", { key: account.id, className: "flex flex-col gap-2 rounded-md border border-border p-3", "data-account-place": String(index + 1) },
        h("div", { className: "flex flex-wrap items-center gap-2" },
          h("div", { className: "min-w-0 flex-1 basis-32" },
            h("p", { className: "break-words font-medium" }, name,
              several && account.id === inUse ? h("span", { className: "ml-2 rounded-md border border-border px-2 text-xs font-normal", "data-account-in-use": row.row }, ACCOUNTS_COPY.inUse) : null),
            h("p", { className: "text-xs text-muted-foreground" }, accountState(account, now, zone))),
          several && row.managed ? [
            h("button", { key: "up", type: "button", disabled: busy || index === 0, "aria-label": "Move " + name + " up",
              onClick: () => onSet({ row: row.row, order: movedOrder(ids, account.id, -1) }), className: ACCOUNT_ARROW }, "↑"),
            h("button", { key: "down", type: "button", disabled: busy || index === ids.length - 1, "aria-label": "Move " + name + " down",
              onClick: () => onSet({ row: row.row, order: movedOrder(ids, account.id, 1) }), className: ACCOUNT_ARROW }, "↓"),
          ] : null,
          removing === account.id ? null : h("button", { type: "button", disabled: busy, "aria-label": "Remove " + name, onClick: () => onAskRemove(account.id),
            className: "min-h-11 rounded-md px-2 py-2 text-sm text-muted-foreground" }, "Remove")),
        removing === account.id
          ? h("div", { className: "flex flex-col gap-2", role: "alertdialog", "aria-label": "Remove " + name },
            h("p", { className: "text-sm" }, "Remove " + name + "? " + removeWords(row, account)),
            h("div", { className: "flex flex-wrap gap-2" },
              h("button", { type: "button", disabled: busy, onClick: () => onRemove(account.id), className: ACCOUNT_BUTTON + " text-destructive" }, "Remove"),
              h("button", { type: "button", disabled: busy, onClick: () => onAskRemove(""), className: ACCOUNT_BUTTON }, "Keep it")))
          : renewing === account.id && account.confirm && signInFormHere
            ? h(ConfirmPasskey, { account: account.id, person: account.email, onDone: onAdded, onCancel: () => onRenew("") })
          : renewing === account.id && (account.kind === "subscription" ? signInFormHere : keyFormHere)
            ? h(AddAccount, { row, account, keyAllowed: keyFormHere, onDone: onAdded, onCancel: () => onRenew("") })
          : !account.usable && repair !== ""
            ? h("button", { type: "button", disabled: busy, onClick: () => onRenew(account.id), className: ACCOUNT_BUTTON + " self-start" }, repair)
          : !account.usable && account.kind === "subscription"
            ? h("p", { className: "text-xs text-muted-foreground", "data-signin-off": account.id }, ACCOUNTS_COPY.signInOff)
          : resting && row.managed
            ? h("div", { className: "flex items-center gap-2" },
              h("button", { type: "button", disabled: busy, onClick: () => onSet({ row: row.row, wake: account.id }), className: ACCOUNT_BUTTON + " shrink-0" }, ACCOUNTS_COPY.anyway),
              h("span", { className: "min-w-0 flex-1 text-xs text-muted-foreground" }, "It may be refused" + untilWords(account.until, now, zone) + "."))
            : null);
    })),
    addHere
      ? (adding
        ? h(AddAccount, { row, keyAllowed: keyFormHere, onDone: onAdded, onCancel: () => onAdd("") })
        : h("button", { type: "button", disabled: busy, onClick: () => onAdd(row.row), className: ACCOUNT_BUTTON + " self-start" }, ACCOUNTS_COPY.add))
      : null,
    // "Add a second account and your chats can move to it" only where a second one can actually be
    // added (main's reading, 2026-12-25): with the switch a row of keys has no form, and the line
    // would offer something the card cannot do. A row of sign-ins keeps it where the gate keeps them.
    !several && addHere ? h("p", { className: "text-xs text-muted-foreground" }, ACCOUNTS_COPY.one)
      : !row.managed ? h("p", { className: "text-xs text-muted-foreground" }, ACCOUNTS_COPY.unmanaged)
        : h("label", { className: "flex min-h-11 items-start gap-3" },
          h("input", { type: "checkbox", role: "switch", checked: row.auto, disabled: busy, "data-accounts-auto": row.row,
            onChange: (event: any) => onSet({ row: row.row, auto: event.target.checked === true }), className: "mt-1 h-5 w-5 shrink-0" }),
          h("span", { className: "min-w-0" },
            h("span", { className: "font-medium" }, ACCOUNTS_COPY.auto),
            h("span", { className: "block text-xs text-muted-foreground" }, ACCOUNTS_COPY.autoHint))),
  );
}


/** The model walk: ONE switch and ONE ordered list, drawn in the accounts section
 * because that is the page Pi Roam links to — one screen for both apps, and the
 * list one document for both halves (accounts.ts says where).
 *
 * OFF unless the person turns it on: every read here comes from the relay's own
 * answer, and the relay stores `auto` false until asked. Nothing is drawn from a
 * guess: the picker's models are the rows' own catalogs, and an entry the release
 * dropped stays listed so a person can still remove it. */
export function ModelWalk({ busy = false }: any = undefined) {
  const [models, setModels] = useState({ order: [] as string[], auto: false });
  const [choices, setChoices] = useState([] as any[]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const rpc = useRpc();
  const run = useCallback(async (input: any = undefined) => {
    setLoading(true);
    setError("");
    try {
      const answer: any = await rpc.call("accounts.models", input ?? {});
      setModels({
        order: Array.isArray(answer?.models?.order) ? answer.models.order : [],
        auto: answer?.models?.auto === true,
      });
      setChoices(Array.isArray(answer?.choices) ? answer.choices : []);
    } catch (next: any) {
      setError(next instanceof Error ? next.message : String(next));
    } finally {
      setLoading(false);
    }
  }, [rpc]);
  useEffect(() => { void run(); }, [run]);
  const working = busy || loading;
  const offered = choices.filter((choice: any) => !models.order.includes(choice.value));
  const pickValue = pick !== "" && offered.some((choice: any) => choice.value === pick) ? pick : "";
  return h("div", { className: "flex flex-col gap-3 border-t border-border pt-3", "data-model-walk": "" },
    h("p", { className: "font-medium" }, MODEL_WALK_COPY.title),
    h("label", { className: "flex min-h-11 items-start gap-3" },
      h("input", { type: "checkbox", role: "switch", checked: models.auto, disabled: working, "data-models-auto": "",
        onChange: (event: any) => { void run({ auto: event.target.checked === true }); }, className: "mt-1 h-5 w-5 shrink-0" }),
      h("span", { className: "min-w-0" },
        h("span", { className: "font-medium" }, MODEL_WALK_COPY.auto),
        h("span", { className: "block text-xs text-muted-foreground" }, MODEL_WALK_COPY.autoHint))),
    models.order.length === 0
      ? h("p", { className: "text-xs text-muted-foreground" }, MODEL_WALK_COPY.empty)
      : h("div", { className: "flex flex-col gap-2" },
        h("p", { className: "text-xs text-muted-foreground" }, MODEL_WALK_COPY.listTitle),
        h("ol", { className: "flex flex-col gap-2" }, models.order.map((entry: string, index: number) => {
          const name = modelLabel(choices, entry);
          return h("li", { key: entry, className: "flex flex-wrap items-center gap-2 rounded-md border border-border p-3", "data-model-place": String(index + 1) },
            h("p", { className: "min-w-0 flex-1 basis-32 break-words", "data-model-entry": entry }, name),
            h("button", { key: "up", type: "button", disabled: working || index === 0, "aria-label": "Move " + name + " up",
              onClick: () => { void run({ order: movedOrder(models.order, entry, -1) }); }, className: ACCOUNT_ARROW }, "\u2191"),
            h("button", { key: "down", type: "button", disabled: working || index === models.order.length - 1, "aria-label": "Move " + name + " down",
              onClick: () => { void run({ order: movedOrder(models.order, entry, 1) }); }, className: ACCOUNT_ARROW }, "\u2193"),
            h("button", { type: "button", disabled: working, "aria-label": "Remove " + name,
              onClick: () => { void run({ order: models.order.filter((other: string) => other !== entry) }); },
              className: "min-h-11 rounded-md px-2 py-2 text-sm text-muted-foreground" }, MODEL_WALK_COPY.remove));
        }))),
    h("div", { className: "flex flex-wrap items-center gap-2" },
      h("select", {
        value: pickValue, disabled: working || offered.length === 0, "aria-label": MODEL_WALK_COPY.pick, "data-models-pick": "",
        onChange: (event: any) => setPick(event.target.value),
        className: "min-h-11 min-w-0 flex-1 basis-40 rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
      },
        h("option", { value: "" }, MODEL_WALK_COPY.pick),
        offered.map((choice: any) => h("option", { key: choice.value, value: choice.value }, choice.label))),
      h("button", { type: "button", disabled: working || pickValue === "", "data-models-add": "",
        onClick: () => { void run({ order: [...models.order, pickValue] }).then(() => setPick("")); }, className: ACCOUNT_BUTTON }, MODEL_WALK_COPY.add)),
    error === "" ? null : h("p", { className: "text-sm text-destructive", role: "alert" }, error));
}

/** The providers the person added themselves that don't count: the name and why. There is nothing to press. */
export function ownOffRows(off: any[]) {
  return off.map((one: any, index: number) => h("section", { key: "own-off-" + index, className: "flex flex-col gap-1", "data-own-off": "" },
    h("p", { className: "break-words font-medium" }, one.name === "" ? ACCOUNTS_COPY.ownProvider : one.name),
    h("p", { className: "break-words text-muted-foreground" }, one.why)));
}

export function AccountsSettings({ onChanged = undefined, reload = 0, onRelayOff = null }: any = {}) {
  const [rows, setRows] = useState([] as any[]);
  // A credential saved in the models section is an account this list has not read
  // yet, and Pi Roam's entry lands on this same page: one word between the two.
  const [said, setSaid] = useState(0);
  useEffect(() => {
    const heard = () => setSaid((n: number) => n + 1);
    window.addEventListener(ACCOUNTS_CHANGED, heard);
    return () => window.removeEventListener(ACCOUNTS_CHANGED, heard);
  }, []);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState("");
  const [adding, setAdding] = useState("");
  const [renewing, setRenewing] = useState("");
  const [error, setError] = useState("");
  // relay_off rides accounts.list: the model walk's switch lives with the relay, so it is
  // not drawn where it cannot work (its own sentence says where that lives). Set by the list
  // alone, never by a write's answer.
  const [off, setOff] = useState(false);
  // The gate keeps the sign-ins on such a piercloud (#682), so a sign-in's form still saves: the
  // list says which (signins_on_gate). Set by the list alone, like off.
  const [signinsOnGate, setSigninsOnGate] = useState(false);
  // The model walk's own switch lives with the relay, so it is drawn only on a list that ANSWERED
  // and did not carry relay_off. A list that failed says nothing about the relay, and a walk drawn
  // then offers a switch whose save the relay answers with the sentence: a refused write under the
  // person's hand. Here the walk waits for the next answer.
  const [walkHere, setWalkHere] = useState(false);
  // The person's own providers that don't count, each with the sentence why. Set by the list alone, like off.
  const [ownOff, setOwnOff] = useState([] as any[]);
  const [now, setNow] = useState(Date.now());
  const rpc = useRpc();
  const run = useCallback(async (method: any, input: any = undefined) => {
    setBusy(true);
    setError("");
    try {
      const answer: any = method === "accounts.set" ? await rpc.call("accounts.set", input)
        : method === "accounts.remove" ? await rpc.call("accounts.remove", input)
          : await rpc.call("accounts.list");
      setRows(Array.isArray(answer?.rows) ? answer.rows : []);
      // ONLY the list says it: accounts.set and accounts.remove answer { rows } alone, and a
      // press of either would otherwise turn the model walk back on under the person.
      if (method === "accounts.list") {
        setOff(answer?.relay_off === true);
        setSigninsOnGate(answer?.signins_on_gate === true);
        setOwnOff(Array.isArray(answer?.own_off) ? answer.own_off : []);
        setWalkHere(answer?.relay_off !== true);
        // The section's own grey line is drawn by AccountsSection, and it says which piercloud this
        // is: the list is the one answer that says it, so it is the one that tells it.
        if (typeof onRelayOff === "function") onRelayOff(answer?.relay_off === true);
      }
      setNow(Date.now());
      setRemoving("");
      if (typeof answer?.error === "string") setError(answer.error);
    } catch (next: any) {
      setError(next instanceof Error ? next.message : String(next));
    } finally {
      setBusy(false);
    }
  }, [rpc, onRelayOff]);
  useEffect(() => { void run("accounts.list"); }, [run, reload, said]);
  // An account that is back stops saying it rests without a reload.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  if (rows.length === 0 && ownOff.length === 0 && error === "") return null;
  const changed = () => { if (typeof onChanged === "function") onChanged(); };
  return h("div", { className: "flex flex-col gap-4 rounded-lg border border-border p-3 text-sm", "aria-busy": busy },
    h("p", { className: "font-medium" }, ACCOUNTS_COPY.title),
    // THE SENTENCE IS DRAWN ONCE ON THIS PAGE, under Model key (main, 2026-12-25). The card below
    // it draws the gate's own list, and its own line above says what can be done here.
    rows.map((row: any) => h(AccountsBlock, {
      key: row.row, row, now, zone: browserZone(), busy, removing, adding: adding === row.row, renewing, keysInSecrets: off, signInsHere: !off || signinsOnGate, onRenew: setRenewing,
      onSet: (input: any) => { void run("accounts.set", input); },
      onAskRemove: setRemoving,
      // With its kind: a sign-in and a key can have one name, and this list may be old.
      onRemove: (id: any) => { void run("accounts.remove", { id, kind: row.accounts.find((account: any) => account.id === id)?.kind }).then(changed); },
      onAdd: setAdding,
      onAdded: () => { setAdding(""); setRenewing(""); void run("accounts.list").then(changed); },
    })),
    ownOffRows(ownOff),
    // THE MODEL WALK IS THIS SECTION'S, NOT THE MODELS FORM'S: it is what a chat may
    // go on with when a model's accounts are spent, and the person sent here because
    // an account ran out is the one who needs it (both apps link to this page).
    walkHere ? h(ModelWalk, { busy }) : null,
    error === "" ? null : h("p", { className: "text-sm text-destructive", role: "alert" }, error),
  );
}

/** WHERE A KEY IS ADDED, REPLACED OR REMOVED on a piercloud that keeps its keys in Secrets: the
 * panel the piercloud installs for them (pc-tenant's bb-plugin-pc-secrets, a nav panel whose own
 * path is "secrets") and bb serves a plugin's panel at /plugins/<plugin id>/<path>; pc-tenant's own
 * featured card already opens it at that address (ansible/roles/slice_bb/files/pc-featured/src/
 * featured.js, panel: "/plugins/pc-secrets/secrets"). One word of the shared sentence becomes the way
 * there: the words stay KEYS_IN_SECRETS, character for character. */
const SECRETS_PAGE_PATH = "/plugins/pc-secrets/secrets";

/** The one sentence, with "Secrets" as a link (main's reading, 2026-12-25: a person who reads
 * "your piercloud keeps keys in Secrets" does not know where that is). */
function keysInSecretsLine(className: any = "text-sm text-muted-foreground") {
  const parts = KEYS_IN_SECRETS.split("Secrets");
  const before = parts[0] ?? "";
  const after = parts.length > 1 ? parts.slice(1).join("Secrets") : "";
  return h("p", { className, "data-keys-in-secrets": "" },
    before,
    h("a", { href: SECRETS_PAGE_PATH, className: "font-medium underline underline-offset-4", "data-secrets-link": "" }, "Secrets"),
    after);
}

/** The Model key section's own grey line, drawn by the card so that it can be absent where it would
 * be false: it promises a pasted key and a sign-in, and with the switch file the card has a form for
 * neither (main's reading, 2026-12-25). Without the switch the words are exactly today's. */
export const MODEL_KEY_LINE = "Connect the AI you already pay for, or paste an API key. Your model key and your sign-in stay encrypted in your piercloud and are never shown again.";

/** Tells the piercloud the person's time zone, once per window: the chat's switch
 * line is written on the server, and "until 17:00" must be their 17:00. */
export function ZoneReporter() {
  const rpc = useRpc();
  useEffect(() => {
    // A piercloud that did not take it says "for about 5 hours" instead.
    rpc.call("accounts.zone", { zone: browserZone() }).catch(() => undefined);
  }, [rpc]);
  return null;
}

function ProviderRows() {
  const rpc = useRpc();
  const [rows, setRows] = useState([] as any[]);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null as any);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState("");
  const [busy, setBusy] = useState(false);
  // A piercloud without the model relay takes its providers from its own release: no
  // row is added or edited, and this box says that instead of offering a dead Add.
  const [off, setOff] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const listed: any = await rpc.call("provider.list");
      setRows((listed.providers ?? []).filter((entry: any) => entry.custom === true));
      setVersion(Number.isInteger(listed.rows_version) ? listed.rows_version : 0);
      setOff(listed.relay_off === true);
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    }
  }, [rpc]);
  useEffect(() => { void refresh(); }, [refresh]);

  const remove = async (id: any) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setTone("");
    try {
      await rpc.call("provider.delete", { id });
      setMessage("Provider removed.");
      setTone("ok");
      await refresh();
    } catch (error: any) {
      // The relay refuses a row that still holds a key or that new conversations
      // start on, with its own sentence: it says which of the two it is.
      setMessage(error instanceof Error ? error.message : String(error));
      setTone("error");
    } finally {
      setBusy(false);
    }
  };

  if (off) {
    return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm", "data-relay-off": "providers" },
      h("p", { className: "font-medium" }, "Your own providers"),
      h("p", { className: LABEL_CLASS }, PROVIDERS_FROM_RELEASE));
  }

  if (editing !== null) {
    return h(ProviderEditor, {
      row: editing.row,
      rowsVersion: version,
      title: editing.title,
      editing: editing.editing,
      onCancel: () => setEditing(null),
      onSaved: () => { setEditing(null); void refresh(); },
    });
  }

  return h("div", { className: "flex flex-col gap-3 rounded-lg border border-border p-3 text-sm" },
    h("p", { className: "font-medium" }, "Your own providers"),
    h("p", { className: LABEL_CLASS },
      "A provider you add yourself is your own row. You set its key afterwards, in this page."),
    rows.length === 0
      ? h("p", { className: LABEL_CLASS }, "You have not added a provider of your own yet.")
      : h("ul", { className: "flex flex-col gap-2" }, rows.map((entry: any) => h("li", { key: entry.id, className: "flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between" },
        h("span", null, (entry.label || entry.id) + " (" + entry.id + ")" + (entry.role === "classifier" ? " (Classifier)" : "")),
        h("span", { className: "flex gap-2" },
          h("button", {
            type: "button",
            disabled: busy,
            onClick: () => setEditing({ row: entry.row ?? entry, title: "Edit this provider", editing: true }),
            className: "rounded-md border border-border px-3 py-2 text-sm",
          }, "Edit"),
          h("button", {
            type: "button",
            disabled: busy,
            onClick: () => remove(entry.id),
            className: "rounded-md border border-border px-3 py-2 text-sm",
          }, "Remove"))))),
    h("button", {
      type: "button",
      disabled: busy,
      onClick: () => setEditing({ row: blankProviderRow(), title: "Add a provider", editing: false }),
      className: "self-start rounded-md border border-border px-3 py-2 text-sm",
    }, "Add provider"),
    message === ""
      ? null
      : tone === "error"
        ? h("p", { className: "text-sm text-destructive", role: "alert" }, message)
        : h("p", { className: "text-sm", role: "status" }, message),
  );
}

function ConnectAIGuide({ onSetupStarted }: any = undefined) {
  return h(ConnectAI, { inGuide: true, onSetupStarted });
}

function ConnectAISettings() {
  // The models section is what a person CONNECTS and the switch for each provider
  // that caches prompts (owner ruling 2026-12-21), plus the provider rows of their
  // own (pc-tenant #2815 item 7) — the same rows an agent can only ASK for, on the
  // card above.
  //
  // THE ACCOUNTS ARE THEIR OWN SECTION SINCE 2026-12-23, and the reason is Pi Roam:
  // a person whose chat ran out of credit is sent to one page, and that page has to
  // be findable by name. A sign-in saved here is a new account on that page, and bb
  // mounts the two sections independently, so the save says so out loud and the
  // accounts section reads again (ACCOUNTS_CHANGED).
  // THE LINE ABOVE THE CARDS IS THE CARD'S OWN (main, 2026-12-25): with the switch there it promised a
  // pasted key and a sign-in this page has no form for, so the settings section declares none and
  // the card draws it — today's words where the relay is there, and no promise where it is not.
  const [off, setOff] = useState(false);
  return h("div", { className: "flex flex-col gap-4", "data-model-key-settings": "" },
    off ? null : h("p", { className: "text-sm text-muted-foreground", "data-model-key-line": "" }, MODEL_KEY_LINE),
    h(ConnectAI, { inGuide: false, onSaved: () => sayAccountsChanged(), onRelayOff: setOff }),
    h(KeepWarmSettings, {}),
    h(ProviderRows, {}),
  );
}

/** The accounts section's own page: bb's Settings, under this plugin, under the name
 * the person was sent to. The address is /settings/plugins/<pluginId>, so Pi Roam's
 * entry can name it and its own line can send the person here (pc-tenant's
 * slice_piroam, lane roam-signin).
 *
 * THE NAME IN THAT ADDRESS IS THE PLUGIN'S FOLDER, not its id (measured 2026-12-23 in
 * a real bb: /settings/plugins/pc-agentd answers "This plugin is not installed", and
 * every sibling settings route is a folder name: provider-acp, provider-codex, ...).
 *
 * WHAT A PERSON MAY ARRIVE WITH: `from=roam`, and `return`, the Pi Roam page they
 * left. The return target is a value out of the address bar, so it is a stranger's
 * until roamReturnTarget has answered; a refused one is simply not drawn, and the
 * person still has bb's own way back. Nothing here frames bb: a page the agent's
 * own zone serves could cover a frame, and the whole point of coming here is that
 * this page is served from the origin the agent does not serve. */
export function AccountsSection() {
  const here = browserHost();
  const asked = accountArrival(here);
  // THE ACCOUNTS LINE IS DRAWN HERE, NOT DECLARED IN THE SETTINGS SLOT (main, 2026-12-25): it said
  // "add an account with a sign-in or a key, or remove one" and with the switch file there is no form
  // for either, so it would promise what the card cannot do. The card knows which piercloud it is on
  // and says so; today's words are the ones a person reads where the relay is there.
  const [off, setOff] = useState(false);
  // NO SCROLL HERE, AND THAT IS A MEASUREMENT (2026-12-23, a real bb): the id below
  // names the section, and the browser's own hash handling is what a person's address
  // works with — but an explicit scrollIntoView on this page moves NOTHING. Measured
  // with the section rendered and its banner on screen: element top 826 px before,
  // 826 px after, and the page's scrolling container at 198 px either way. An effect
  // that scrolls on mount, one on a frame and one on a timer all measured the same.
  // So this section does not pretend to place the page: it draws the one thing the
  // other sections do not have — the banner that says the person came from Pi Roam —
  // and a person arriving reads it where they land.
  return h("div", { className: "flex flex-col gap-4", id: ACCOUNTS_ANCHOR, "data-accounts-section": "" },
    asked.from === "roam"
      ? h("div", { className: "flex flex-col gap-2 rounded-lg border border-border p-3 text-sm", "data-back-to-roam": "" },
        h("p", { className: "font-medium" }, ACCOUNTS_COPY.backTitle),
        h("p", { className: "text-xs text-muted-foreground" }, ACCOUNTS_COPY.backHint),
        asked.returnTo === ""
          ? h("p", { className: "text-xs text-muted-foreground" }, ACCOUNTS_COPY.backNowhere)
          : h("a", { href: asked.returnTo, className: ACCOUNT_BUTTON + " self-start no-underline" }, ACCOUNTS_COPY.back))
      : null,
    off ? h("p", { className: "text-sm text-muted-foreground", "data-accounts-line": "off" }, ACCOUNTS_OFF_LINE)
      : h("p", { className: "text-sm text-muted-foreground", "data-accounts-line": "relay" }, ACCOUNTS_LINE),
    h(AccountsSettings, { onRelayOff: setOff }),
  );
}

/** The accounts line where the relay is there: exactly the words it had as a slot description. */
export const ACCOUNTS_LINE = "The AI accounts your chats may use, in the order they are tried, and the models a chat may go on with when one is used up. Add an account with a sign-in or a key, or remove one.";

/** And where the keys live in Secrets: what this page still does — the order and the removal — and
 * nothing about adding (that happens in Secrets) and nothing about the model walk, which such a
 * piercloud does not draw at all. */
export const ACCOUNTS_OFF_LINE = "The AI accounts your chats may use, in the order they are tried. Move an account, or remove one.";

/** The id the arriving page scrolls to, and the address's anchor. */
const ACCOUNTS_ANCHOR = "accounts";

/** This window's own name, for the check below: an address that cannot be read is a
 * page with no name, which no return target then matches. */
function browserHost() {
  try { return window.location.host; } catch { return ""; }
}

/** The two words Pi Roam's entry asks with, and the return target that survived
 * them: from=roam, and a page on one of this piercloud's own names. */
export function accountArrival(here: string) {
  let from = "", back = "";
  try {
    const params = new URLSearchParams(window.location.search);
    from = params.get("from") ?? "";
    back = params.get("return") ?? "";
  } catch { return { from: "", returnTo: "" }; }
  return { from, returnTo: roamReturnTarget(back, here) };
}

/** WHERE A RETURN TARGET MAY POINT: a name of this same piercloud, never a site
 * somebody else chose. The target arrives in the address bar, so it is a stranger's
 * value; this is the one rule that turns it into a link.
 *
 * Two shapes are the slice's own. The page's own name (a sandbox serves both apps
 * from one 127.0.0.1, and a BYOH machine's two names can be one), and a sibling
 * name — <label>.<alias>.<domain>, which is how every piercloud names Pi Roam, bb,
 * the console and the rest: same alias and domain, a different first label. Anything
 * else — another domain, a scheme that is not http(s), a name with a user in it — is
 * refused (""), and the caller draws no link rather than a wrong one. */
export function roamReturnTarget(value: any, here: any) {
  if (typeof value !== "string" || value === "" || typeof here !== "string" || here === "") return "";
  let target;
  try { target = new URL(value); } catch { return ""; }
  if (target.protocol !== "https:" && target.protocol !== "http:") return "";
  if (target.username !== "" || target.password !== "") return "";
  if (target.host === here) return target.toString();
  const mine = here.split("."), theirs = target.host.split(".");
  if (mine.length < 3 || theirs.length !== mine.length) return "";
  if (mine.slice(1).join(".") !== theirs.slice(1).join(".")) return "";
  if (theirs[0] === "" || theirs[0] === mine[0]) return "";
  return target.toString();
}

/** The one signal between this plugin's sections: a credential saved in the models
 * section is an account the accounts section has not read yet. bb mounts the two
 * independently and neither owns the other, so the page carries the word. */
const ACCOUNTS_CHANGED = "pc-accounts-changed";

function sayAccountsChanged() {
  try { window.dispatchEvent(new Event(ACCOUNTS_CHANGED)); } catch { /* a page with no window hears nothing */ }
}

// The plugin approval card (W3, an earlier fix). bb replaces the thread's
// composer with this component only while a pending interaction names this
// slot's id, and the id must equal the server artifact's rendererId
// (frontend-core-slots.md: "id must equal the backend request's rendererId").
// The answer is the button the owner clicks: submit() returns it to the waiting
// backend call, and nothing the agent writes can reach it.
function ApprovalCard({ interaction, submit, cancel }: any = undefined) {
  const payload = (interaction && interaction.payload) || {};
  const [busy, setBusy] = useState(false);
  const answer = (decision: any) => {
    if (busy) return;
    setBusy(true);
    submit({ decision });
  };
  const headline = typeof payload.headline === "string" && payload.headline !== ""
    ? payload.headline
    : "Your agent asks about a plugin.";
  const body = typeof payload.body === "string" ? payload.body : "Plugins run inside this app and can read your files.";
  const yes = typeof payload.install === "string" && payload.install !== "" ? payload.install : "Install";
  const no = typeof payload.decline === "string" && payload.decline !== "" ? payload.decline : "Decline";
  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", { className: "font-medium" }, headline),
    h("p", { className: "text-muted-foreground" }, body),
    h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => answer("install"),
      }, yes),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => answer("decline"),
      }, no),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md px-3 py-2 text-sm text-muted-foreground",
        onClick: () => { if (!busy) cancel(); },
      }, "Not now"),
    ),
  );
}


// THE PI PACKAGE CARD (t875, owner ruling 2026-12-18; the door since 2026-12-24). One question, two buttons, and
// the facts: the person approves BYTES, so the card shows what Pi Roam's card shows — where the package comes from,
// what it may do once it is loaded, and the fingerprint of these bytes and of nobody else's. The words, the facts'
// order and both choices are src/package-card.ts's, which is also where the server artifact composes the card: a
// person who reads this in bb reads what they would read in Pi Roam, and there is no second copy to drift.
//
// NOTHING HERE DECIDES ANYTHING. A submit is the person's click and the backend reads it; the install is pc-acts'.
// And the card only ever exists for a yes that CAN be carried out: the host artifact asks the door what this package
// is, and a piercloud with no door answers the agent in one sentence instead of raising a card.
function PiPackageCard({ interaction, submit, cancel }: any = undefined) {
  const payload = (interaction && interaction.payload) || {};
  const [busy, setBusy] = useState(false);
  const answer = (decision: any) => {
    if (busy) return;
    setBusy(true);
    submit({ decision });
  };
  // No title of this plugin's: bb draws the card's own header from the interaction (the same words,
  // src/package-card.ts's PACKAGE_COPY.title), and a second heading above the question read the sentence twice.
  const ask = typeof payload.ask === "string" ? payload.ask : "";
  // Stored text is a trust boundary: every line is drawn as a string, and only strings are drawn.
  const facts = Array.isArray(payload.facts) ? payload.facts.filter((line: any) => typeof line === "string" && line !== "") : [];
  const yes = typeof payload.install === "string" && payload.install !== "" ? payload.install : PACKAGE_COPY.install;
  const no = typeof payload.decline === "string" && payload.decline !== "" ? payload.decline : PACKAGE_COPY.decline;
  const notNow = typeof payload.notNow === "string" && payload.notNow !== "" ? payload.notNow : PACKAGE_COPY.notNow;
  return h("div", { className: "flex flex-col gap-3 text-sm" },
    ask === "" ? null : h("p", { className: "font-medium" }, ask),
    ...facts.map((line: string, at: number) => h("p", {
      key: at,
      className: at === 0 ? "text-muted-foreground" : at === 1 ? "text-muted-foreground" : "font-mono text-xs text-muted-foreground",
    }, line)),
    h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60",
        onClick: () => answer("install"),
      }, yes),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm disabled:opacity-60",
        onClick: () => answer("decline"),
      }, no),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md px-3 py-2 text-sm text-muted-foreground disabled:opacity-60",
        onClick: () => { if (!busy) cancel(); },
      }, notNow),
    ),
  );
}

// The model route card (lane classifier-models). Your agent asked to add or
// change one of your model provider rows; the harness dry-ran it against the
// relay, so what is drawn here is a row the relay would accept. The owner
// approves with one button, and nothing is written until they do. Every sentence
// is providerSummaryLines' (above), which is the SAME function the Models form's
// editor renders, so the two surfaces cannot drift.
//
// The key is never part of an answer here: this card's whole reply is one word,
// and the key is typed afterwards in the Models form, straight to the relay.
function ModelRouteCard({ interaction, submit, cancel }: any = undefined) {
  const payload = (interaction && interaction.payload) || {};
  const [busy, setBusy] = useState(false);
  const answer = (decision: any) => {
    if (busy) return;
    setBusy(true);
    submit({ decision });
  };
  const headline = typeof payload.headline === "string" && payload.headline !== ""
    ? payload.headline
    : "Your agent asks to change a model provider.";
  const lines = providerSummaryLines(payload);
  const yes = typeof payload.approve === "string" && payload.approve !== "" ? payload.approve : "Approve";
  const no = typeof payload.decline === "string" && payload.decline !== "" ? payload.decline : "Decline";
  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", { className: "font-medium" }, headline),
    h("ul", { className: "flex flex-col gap-1 text-muted-foreground" }, lines.map((line: any, index: any) => h("li", { key: index }, line))),
    h("p", { className: "text-xs text-muted-foreground" },
      "Nothing is written until you approve. You can set its key in " + MODEL_SETTINGS_PLACE + " afterwards."),
    h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => answer("approve"),
      }, yes),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => answer("decline"),
      }, no),
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md px-3 py-2 text-sm text-muted-foreground",
        onClick: () => { if (!busy) cancel(); },
      }, "Not now"),
    ),
  );
}

// The V14 rate-limit card : the tenant's own blocked requests,
// read from the snapshot pc-seen.service writes. Read-only: no control here
// changes anything, and every string is the owner-approved set of 2026-11-06
// , never a sentence this file invents.
//
// CARD_COPY is that set and nothing more. The timestamp line used to carry the
// window as " · <n> days"; no approved line has that suffix, so it was dropped
// whole (r2 of #461, PCT461-F3) rather than reworded. The disclosure is the
// owner-approved monitoring line (approved 2026-11-05) and is printed from
// THIS constant: the snapshot's
// bytes are never the sentence on the screen.
export const CARD_COPY: Record<string, any> = {
  heading: "Rate-limit records for your sites",
  empty: "No blocked requests in the last 30 days.",
  sampled: "This list may not be complete.",
  unavailable: "These records are unavailable right now.",
  // THE OWNER'S CLOCK (user-walk 2026-12-20, Y2): this line printed the raw UTC
  // stamp the snapshot was written with ("as of 2026-12-20T07:36:53Z") while every
  // sibling page of the same card printed the owner's local time ("Checked
  // 12/20/2026, 8:38:57 AM"). The instant it is handed is already on that clock
  // (cardModel runs it through when(), the helper the siblings use); the copy's own
  // job is the sentence and the full stop.
  // Re-approved 2026-12-20 (pc-control decision tenantcopy:56, option A): the
  // instant is the platform's last-processed point, up to about eleven minutes
  // old, and the old words ("Updated every few minutes; as of") read as a frozen
  // page. The ledger's line is "Checked up to %s, refreshed about every 10
  // minutes"; the words here are that line, verbatim.
  asOf: (asOf: any) => "Checked up to " + asOf + ", refreshed about every 10 minutes",
  row: (day: any, site: any, count: any) => day + " · " + site + " · " + String(count) + " requests limited",
  disclosure: "Requests to /waitlist and /e on every piercloud.site address, your sites included, share one rate limit at Cloudflare. When it blocks a request, we see when it happened, which address it was for, and the visitor's connection details, such as their IP address. You see the same records for your own sites in your piercloud.",
};

// groupRows is shape C: one row per UTC day and site, newest first, each
// opening to the per-request rows behind it.
export function groupRows(rows: any = undefined) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== "object") continue;
    const at = typeof row.at === "string" ? row.at : "";
    const site = typeof row.address === "string" ? row.address : "";
    if (at.length < 10 || site === "") continue;
    const day = at.slice(0, 10);
    const key = day + " " + site;
    if (!groups.has(key)) groups.set(key, { key, day, site, rows: [] });
    groups.get(key).rows.push(row);
  }
  const out = [...groups.values()];
  for (const group of out as any[]) {
    group.rows.sort((a: any, b: any) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    group.count = group.rows.length;
  }
  out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.site < b.site ? -1 : a.site > b.site ? 1 : 0));
  return out;
}

// seenRowLine is one expanded request row: its own instant, the path and the
// visitor. THE OWNER'S CLOCK, AGAIN (user-walk 2026-12-20, Y2): the freshness line
// above this list printed the raw stamp the snapshot carried, and so did every row
// behind the disclosure, on the one page of the card that did not speak the owner's
// clock. Both go through when() now. A part that cannot be said is left out of the
// line rather than printed as itself, so a row whose instant its writer mangled
// reads as its path and visitor instead of as an ISO string in the middle of the
// list.
export function seenRowLine(row: any = undefined) {
  const object = row !== null && typeof row === "object" ? row : {};
  const at = when(object.at);
  const path = typeof object.path === "string" ? object.path : "";
  const ip = typeof object.ip === "string" ? object.ip : "";
  return [at, path, ip].filter((part) => part !== "").join(" · ");
}

// cardModel turns the server's view into what the card renders. null means
// "not loaded yet": the card draws no state it has no words for. Never_fetched
// and unavailable share the one approved unavailable line (the card cannot
// tell the tenant's data from nothing), and an answer whose rows the platform
// had to cut or sample, or whose last fetch failed, carries the one approved
// completeness line.
//
// The disclosure is the approved constant in every state, including the two
// that carry no answer at all: it describes the platform's monitoring, which is
// true whether or not the list loaded, and it is the one approved sentence for
// it. The timestamp line prints the answer's as_of and stops there; the pair
// as_of/window_days is still required before it prints (the reader refuses a
// snapshot without both), but the window itself has no approved words.
export function cardModel(view: any = undefined) {
  if (view === null || view === undefined) return null;
  const model: any = { lines: [], groups: [], asOf: "", disclosure: CARD_COPY.disclosure };
  if (view.state === "never_fetched" || view.state === "unavailable") {
    model.lines.push(CARD_COPY.unavailable);
    return model;
  }
  if (view.state === "empty") model.lines.push(CARD_COPY.empty);
  if (view.state === "rows") model.groups = groupRows(view.rows);
  if (view.sampled === true || view.truncated === true || view.stale === true) model.lines.push(CARD_COPY.sampled);
  if (typeof view.as_of === "string" && view.as_of !== "" && Number.isInteger(view.window_days)) {
    // ... AND ON THE OWNER'S CLOCK (Y2): the stamp is said in the same form every
    // sibling page prints an instant in, and one no clock can read says nothing
    // rather than the raw string it arrived as.
    const stamp = when(view.as_of);
    if (stamp !== "") model.asOf = CARD_COPY.asOf(stamp);
  }
  return model;
}

function SeenCard() {
  const rpc = useRpc();
  const [view, setView] = useState(null);
  useEffect(() => {
    let live = true;
    rpc.call("seen.status").then((next: any) => {
      if (live) setView(next);
    }).catch(() => {
      if (live) setView({ state: "unavailable", reason: "rpc_failed" });
    });
    return () => { live = false; };
  }, [rpc]);
  const model = cardModel(view);
  if (model === null) return null;
  return h("div", { className: "flex flex-col gap-2 text-sm" },
    model.groups.length === 0 ? null : h("ul", { className: "flex flex-col gap-2" },
      model.groups.map((group: any) => h("li", { key: group.key },
        h("details", null,
          h("summary", { className: "cursor-pointer" }, CARD_COPY.row(group.day, group.site, group.count)),
          h("ul", { className: "mt-1 flex flex-col gap-1 text-xs text-muted-foreground" },
            group.rows.map((row: any) => h("li", { key: row.at + " " + row.path + " " + row.ip },
              seenRowLine(row)))))))),
    model.lines.map((line: any) => h("p", { key: line, className: "text-muted-foreground" }, line)),
    model.asOf === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, model.asOf),
    h("p", { className: "text-xs text-muted-foreground" }, model.disclosure),
  );
}

// --- the Certificates card (websites plan piece P2) -----------------------
//
// COPY-PENDING (D10): these sentences are this release's own, and the owner has
// not approved copy for the card yet. The claim is the slice's: "only your
// piercloud can get a certificate for these names" holds only after measured
// boot, so the pre-SNP floor is stated next to it (V9) and no unqualified
// "cannot" appears here.
//
// The card is READ-ONLY (V15): it shows what the witness recorded and, when a
// topic exists, the one link that subscribes the tenant's phone. Anything it
// would change is the agent's job.
const FINDING_SENTENCE: Record<string, any> = {
  "foreign-cert": "A certificate for one of your names was issued and your piercloud did not ask for it.",
  "caa-drift": "Another account is still allowed to get certificates for one of your names.",
  "ct-blind": "The last check could not get up-to-date certificate records, so a new certificate may not show here yet.",
  "ledger-gap": "Your piercloud has a certificate that is missing from its list of certificates it asked for.",
  "registry-unread": "The last check could not read your piercloud's public names, so it checked the names it already knew.",
};
// --- what is true of each graded node (2026-12-17) ------------------------
//
// One sentence per verdict was wrong for three of the four nodes the witness
// grades: an edge name carries no CAA at all and read "only your piercloud's
// account may issue here", the bare name read the same while nothing is served
// there, and the unlock page's own node has TWO accounts where the wildcard has
// one. The witness now names the node (kind) and the card says what is true of
// that node, and whether anything needs doing.
const CAA_KINDS = ["wildcard", "base", "unlock", "edge"];

// caaKind is the node's own kind. A document written by a witness older than
// this release carries none for the unlock node and the edge names, and then the
// name is the only clue: the wildcard and the base are the witness's own two
// words for them. Anything else returns "" and the card makes NO claim about
// that node, which is the only honest answer when the card cannot tell which
// node it is.
export function caaKind(node: any = undefined) {
  const kind = node !== null && typeof node === "object" ? node.kind : "";
  if (CAA_KINDS.includes(kind)) return kind;
  const name = node !== null && typeof node === "object" ? node.name : "";
  if (name === "wildcard" || name === "base") return name;
  return "";
}

// caaSentence is one true sentence for (node, verdict), and it says what to do
// or that nothing is needed.
export function caaSentence(node: any = undefined) {
  const kind = caaKind(node);
  const verdict = node !== null && typeof node === "object" ? node.verdict : "";
  if (verdict === "drift") {
    return "Another account can still get a certificate for this name, and your piercloud keeps reporting it until the record is tightened.";
  }
  if (verdict !== "ok" && verdict !== "unpinned" && verdict !== "drift") {
    // WHAT AN UNREAD NODE SAYS (W3, user-walk 2026-12-20): the old live build
    // printed "not checked yet" as the last item of the list of nodes the check HAD
    // read, under "Checked 12/20/2026, 7:51:21 AM" -- a finished-check date over an
    // unanswered question. The sentence stays about the record it could not read; the
    // "nothing needs doing, it is read again" half is the block's own line now
    // (CERT_COPY.unreadLead), said once for every row that is not a read, so it is not
    // repeated per node and cannot be read as a promise about a node still listed above.
    return "The last check could not read the record that decides this.";
  }
  if (kind === "edge" || verdict === "unpinned") {
    return "Any certificate authority may get a certificate for this name. The platform's own edge serves it and obtains the certificate, so nothing needs doing here.";
  }
  if (kind === "wildcard") {
    return "Only your piercloud's own account may get a certificate for the names it serves.";
  }
  if (kind === "unlock") {
    return "Only your piercloud's two accounts may get a certificate for this name: the one that serves your names and the one that unlocks the disk.";
  }
  if (kind === "base") {
    return "No certificate authority may get a certificate for the bare name itself. That is on purpose: nothing is served there.";
  }
  return "";
}

// WHAT THE CHECK DID NOT READ IS ITS OWN LIST (W3, user-walk 2026-12-20, tutto and
// test): the card drew one list of "CAA at <node>: …" rows and then dated it. One of
// those rows was an unread node -- on the live build, "not checked yet" -- so a
// finished check's own time sat under a question no read had answered, and nothing on
// the page said which list the time covered. The rows are split by whether the check
// read the node at all: the graded ones stay with the facts, and the unread ones join
// the certificate logs the check could not read, under a heading that says so.
//
// caaUnreadVerdict is the one rule both halves read: a node the check did not read.
// "drift" is a read (the record was read and names another account), and "ok" and
// "unpinned" are reads too, so only the rest -- witness "unread", and anything a
// future document writes that this build does not grade -- is not one.
export function caaUnreadVerdict(node: any = undefined) {
  const verdict = node !== null && typeof node === "object" ? node.verdict : "";
  return verdict !== "ok" && verdict !== "unpinned" && verdict !== "drift";
}

// caaGraded is the nodes whose record the check read, in the witness's own order: the
// nodes drawn beside the findings, above the check's time.
export function caaGraded(caa: any[] = []) {
  return (Array.isArray(caa) ? caa : [])
    .filter((node) => caaSentence(node) !== "" && !caaUnreadVerdict(node));
}

// caaUnread is the nodes it did not read: the ones the page must not date, and must
// not let a reader think are covered by "Checked <instant>".
export function caaUnread(caa: any[] = []) {
  return (Array.isArray(caa) ? caa : [])
    .filter((node) => caaSentence(node) !== "" && caaUnreadVerdict(node));
}

// caaLabel is the node's name as a person reads it: the witness's own two words for the
// nodes that have no name of their own, and the name itself for the rest.
export function caaLabel(node: any = undefined) {
  const name = node !== null && typeof node === "object" ? node.name : "";
  if (name === "wildcard") return "the wildcard node";
  if (name === "base") return "the name itself";
  return typeof name === "string" ? name : "";
}

// CERT_COPY is the card's own words for the half of the page that is not a reading:
// the heading over what the check could not read, and the one sentence about what
// follows from that. It says "nothing here needs doing" ONCE, for the whole list, so
// no per-node sentence has to repeat it and no node can look like a standing task.
export const CERT_COPY: Record<string, any> = {
  unreadTitle: "What the last check could not read",
  unreadLead: "Nothing in this list needs doing: the check reads it again the next time it runs.",
  // ... AND ITS INSTANT CARRIES ITS OWN DAY: "at " in front of a stamp that opens with one read
  // "The check ran at today at 07:51", the doubled preposition the page's read line was fixed for
  // on 2026-12-21. The stamp says when; the sentence says what happened.
  checkedUnread: "The check ran ",
  checkedUnreadUnknown: "The check ran, but the time of that run is not known",
  checkedRead: "Checked ",
  checkedReadUnknown: "Checked at an unknown time",
  // A PAGE THAT IS READING IS NOT A PAGE WITH NOTHING TO SAY (user-walk 2026-12-20,
  // Y1: on tutto the card drew a blank body for 7-10 s on the load where its check had
  // just re-run). While one read is in flight this is what the page says; with nothing
  // yet to draw it says this ALONE, never the sentence below it ("The certificate check
  // has not run on your piercloud yet."), which is a fact about a piercloud that
  // answered and not something to print while the answer is still on its way.
  checking: "Reading the last certificate check…",
  // AND WHEN THE READ NEVER COMES BACK: one read is bounded (READ_DEADLINE_MS, the
  // same bound #171 gave the updates card), so this is what a read that never answers
  // leaves behind -- the wait said out loud and the one act a person has. The last
  // answer this tab read stays drawn above it.
  readStalled: "Your piercloud's certificate records did not answer in time. Press Refresh to read them again.",
  audience: ". Anyone with these names can see the records above.",
  stale: ". This check is outside the watch's freshness window, so what is above may be out of date",
};

// certCheckedLine is the card's date line, in the one form the page can stand behind:
// where the check read everything it printed, the line says "Checked <instant>"; where
// it did not, the line is about the RUN ("The check ran at <instant>") and the sentence
// about what it could not read is the list above it. The two are never interchanged, so
// a finished check's own time can no longer be read as covering a node no read answered
// (W3, user-walk 2026-12-20). An instant the document does not carry is said as missing
// rather than printed as a time.
export function certCheckedLine(generatedAt: any = undefined, unread: any = undefined, fresh: any = undefined) {
  const count = Number.isInteger(unread) && unread > 0 ? unread : 0;
  const at = typeof generatedAt === "string" && generatedAt !== "" ? when(generatedAt) : "";
  const lead = count === 0
    ? (at === "" ? CERT_COPY.checkedReadUnknown : CERT_COPY.checkedRead + at)
    : (at === "" ? CERT_COPY.checkedUnreadUnknown : CERT_COPY.checkedUnread + at);
  return lead + (fresh === true ? "" : CERT_COPY.stale) + CERT_COPY.audience;
}

// caaAllPinned is the claim's CAA half: every node the platform pins reads ok.
// An edge name is not pinned by anyone and its "unpinned" is the truth, so it is
// excluded rather than allowed to hold the strong claim down forever.
export function caaAllPinned(caa: any[] = []) {
  const rows = (Array.isArray(caa) ? caa : []).filter((node) => caaKind(node) !== "edge");
  return rows.length > 0 && rows.every((node) => node !== null && typeof node === "object" && node.verdict === "ok");
}

// sourceName is the public list of certificates as a person can look it up.
export function sourceName(source: any = undefined) {
  const id = source !== null && typeof source === "object" ? source.id : "";
  if (id === "crtsh") return "crt.sh";
  if (id === "certspotter") return "Cert Spotter";
  return typeof id === "string" ? id : "";
}

// sourceReason is why a certificate log could not be read. The witness asks a log once per
// name and writes "<class>: <reason>" for each, joined by "; ", so one outage was printed as
// often as it was asked (pier, 2026-12-24: "refused: the source answered 502; refused: the
// source answered 502"). Here each reason is said once, and in plain words.
function plainReason(part: string) {
  const code = /answered (\d{3})\b/.exec(part);
  switch (part.split(":")[0]) {
    case "rate-limited": return "it allows only so many reads an hour, and they are used up";
    case "timeout": return "it took too long to answer";
    case "refused":
      if (code === null) return "it did not answer the question";
      return (code[1].startsWith("5") ? "it has a fault of its own right now" : "it did not answer the question") + " (error " + code[1] + ")";
    case "unreachable": return "it could not be reached";
    case "malformed": return "its answer could not be read";
    case "no-coverage": return "it has no certificates on record for these names, though there are some";
    case "backlog": return "it listed more than one check reads, and the rest is read next time";
    default: return part.replace(/\.$/, "");
  }
}

export function sourceReason(source: any = undefined) {
  const detail = source !== null && typeof source === "object" ? source.detail : "";
  const state = source !== null && typeof source === "object" ? source.state : "";
  const retry = source !== null && typeof source === "object" ? when(source.retry_after) : "";
  if (typeof detail === "string" && detail !== "") {
    const reasons = [...new Set(detail.split("; ").map((part) => part.trim()).filter((part) => part !== "").map(plainReason))];
    return reasons.join(", and ") + "." + (retry === "" ? "" : " Your piercloud asks it again " + retry + " or later.");
  }
  return state === "blind" ? "no read has succeeded recently" : "the last read did not finish";
}

// ownCertificateNote is the one calm entry about the addresses this piercloud serves with a
// certificate it made itself, or null. The words are the ones its Alerts page uses for the same
// thing (pc-tenant, pc-notify's alert-words.ts), and the link is the page that hands it out.
export function ownCertificateNote(status: any = undefined) {
  const names = status !== null && typeof status === "object" && Array.isArray(status.own_certificates) ? status.own_certificates : [];
  if (names.length === 0) return null;
  const base = (Array.isArray(status.names) ? status.names : [])
    .find((name: any) => typeof name === "string" && names[0].endsWith("." + name));
  return {
    title: "Your piercloud made its own certificate for " + (names.length === 1 ? names[0] : names.length + " addresses"),
    text: "That's normal and safe. A device that doesn't have your piercloud's certificate yet shows a warning there; add it once and the warning is gone.",
    names: names.length === 1 ? "" : names.join(", "),
    href: base === undefined ? "" : "https://id." + base + "/pca/",
  };
}

// firstSeenSentence is a finding's own line, and its instant is SAID ONLY WITH ITS LABEL
// (2026-12-22, the record-rows sweep): when() answers "" for an instant no clock on this tree can
// vouch for (pier's guest clock wrapped into 2217 and its card printed the year), so a guard on
// the FIELD alone left "First seen " with nothing after it. The label goes with the instant or it
// does not go.
export function firstSeenSentence(firstSeen: any = undefined) {
  const at = when(firstSeen);
  return at === "" ? "" : "First seen " + at;
}

// ledgerRecordedClause is the same rule for the ledger's own instant: the clause is a fragment
// that opens with a comma, so an instant that cannot be said leaves nothing behind.
export function ledgerRecordedClause(lastAt: any = undefined) {
  const at = when(lastAt);
  return at === "" ? "" : ", last recorded " + at;
}

// sourcesLines replaces "Watching: certspotter delayed, crtsh delayed", which
// told a tenant neither what was wrong nor whether anything was: no log could be
// read means a new certificate would not show yet, and each source says why.
//
// THE TWO HALVES ARE DRAWN IN TWO PLACES (W3, user-walk 2026-12-20): what the check
// READ belongs with the facts it read, and what it could NOT read belongs in its own
// list under the check's own time, never mixed into the list of things that were
// checked. sourcesRead and sourcesUnread are those halves, and sourcesLines is the
// two in the order this card drew them before the split (kept whole for the suite and
// for any reader that wants the paragraph in one piece).
export function sourcesRead(sources: any[] = []) {
  const rows = (Array.isArray(sources) ? sources : [])
    .filter((row) => row !== null && typeof row === "object" && row.id !== "");
  const read = rows.filter((row) => row.state === "ok");
  if (read.length === 0) return "";
  if (read.length === rows.length) return "Every certificate log was read this check.";
  return "Certificate logs read this check: " + read.map(sourceName).join(", ") + ".";
}

export function sourcesUnread(sources: any[] = []) {
  const rows = (Array.isArray(sources) ? sources : [])
    .filter((row) => row !== null && typeof row === "object" && row.id !== "");
  const lines: string[] = [];
  if (rows.length > 0 && rows.every((row) => row.state !== "ok")) {
    lines.push("No certificate log could be read this check, so a new certificate for these names would not show here yet.");
  }
  for (const row of rows) {
    if (row.state === "ok") continue;
    lines.push(sourceName(row) + ": " + sourceReason(row));
  }
  return lines;
}

export function sourcesLines(sources: any[] = []) {
  const read = sourcesRead(sources);
  return (read === "" ? [] : [read]).concat(sourcesUnread(sources));
}

export function when(value: any = undefined) {
  // THE RECORD ROWS SPEAK THE CARD'S ONE STYLE (main's ruling on the walk's carried item,
  // 2026-12-22). This helper dates every instant the plugin prints from a platform record: the
  // seen rows, the certificates block's two "checked" lines, a source's own retry, the ledger's
  // "last recorded" and the access card's "last used". It printed `toLocaleString()` — the
  // browser's numeric day with a 12-hour clock, "12/20/2026, 4:00:52 AM": the same day in two
  // orders, on the cards whose every other instant is "today at 21:02". It is `updateWhen` now,
  // which is one style for the whole plugin and one home for it.
  //
  // The walls ride along, and that is the second half of the fix rather than a side effect: an
  // instant before this tree's epoch or at 2100 and later is not a reading any clock here can
  // vouch for, and an instant more than a day ahead of the reader's clock is a wrong clock, not a
  // future one. The card has refused both since pier's guest clock wrapped into 2217 and its card
  // printed "Last run 4/3/2217, 9:05:30 AM"; these rows printed the same string beside it.
  return updateWhen(value);
}

// THE PAGE DRAWS BEFORE IT READS (user-walk 2026-12-20, Y1: on tutto the card's
// page painted NOTHING for 7-10 s -- first paint 8.74 s of a 9.98 s load, 6.99 s on
// the next, 1.34 s once the check was cached -- while the same page on test and pier
// painted in 0.82-0.89 s, and the page's own navigation timing said the network was
// not the problem (ttfb 77 ms, DOMContentLoaded 176 ms). The whole view was one
// awaited rpc with no placeholder: a person opening the tab that tells them who can
// get certificates for their names saw an empty screen for as long as the check took.
//
// Two things fix that, and neither weakens a claim:
//   1. the last answer this page drew is drawn again at once, before the next read
//      (in memory and only in memory: this artifact carries no storage of its own,
//      which the suite pins, so this is the page session remembering itself);
//   2. the read itself is bounded like every other read in this file (readWithin,
//      READ_DEADLINE_MS), so a read nobody answers ends in a sentence instead of an
//      empty page.
//
// The bound the server puts on a subscribe URL (WITNESS_TEXT). The link is the one
// field on this page that becomes a URL, so a link the page draws out of its own
// memory passes the same rule the server applied to the one it projected.
const CERT_LINK_MAX = 400;

// certLastAnswer is what the section drew last: one page session's own memory, never
// written anywhere (this artifact keeps no storage of its own -- the suite's rule),
// so it survives a panel that unmounts and comes back, and nothing else.
let certLastAnswer: any = null;

// certStatusShape is the shape the server writes, and the whole gate a cached
// document passes: a document that is not this one is refused WHOLE rather than
// drawn in part, because a page drawn from half a document is a page whose claims
// nothing graded. It is not a trust boundary (the cache is this tab's own memory);
// it is what keeps a half-written entry from becoming a certificate page.
function certStatusShape(status: any = undefined) {
  if (status === null || typeof status !== "object" || Array.isArray(status)) return false;
  if (typeof status.generated_at !== "string") return false;
  if (typeof status.fresh !== "boolean" || typeof status.caa_complete !== "boolean") return false;
  if (!Array.isArray(status.names) || !status.names.every((name: any) => typeof name === "string")) return false;
  if (!Array.isArray(status.findings) || !Array.isArray(status.sources) || !Array.isArray(status.caa)) return false;
  if (status.ledger === null || typeof status.ledger !== "object") return false;
  if (status.ntfy === null || typeof status.ntfy !== "object") return false;
  return true;
}

// certCachedView narrows an answer this page already drew back into the view it
// draws, or refuses it whole. The subscribe link is re-checked against the server's
// own https rule: a link the page remembers is not more trustworthy than one that
// came out of a file.
export function certCachedView(doc: any = undefined) {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
  const status = doc.status === undefined ? null : doc.status;
  if (status !== null && !certStatusShape(status)) return null;
  const url = doc.subscribe !== null && typeof doc.subscribe === "object" ? doc.subscribe.url : "";
  const subscribe = typeof url === "string" && url !== "" && url.length <= CERT_LINK_MAX && /^https:\/\/[^\s]+$/.test(url)
    ? { url }
    : null;
  // No problems: those are the last READ's own report, and a stale report drawn
  // beside a remembered document says something about a read that is not this one.
  return { status, subscribe, problems: [] };
}

// certRemember keeps the answer this page just drew, so the next mount can draw it
// before it reads again. A document that does not narrow is not remembered: the page
// then waits for the read, which is what it did before.
export function certRemember(view: any = undefined) {
  const narrowed = certCachedView(view);
  if (narrowed !== null) certLastAnswer = narrowed;
}

// certLast is what the section draws on its first render (null the first time).
export function certLast() {
  return certLastAnswer;
}

// certProven is the card's strong claim, and the one thing it needs besides the
// document is that the document came from a read made NOW. A cached document was
// judged fresh at the instant of the read it came from, and the witness's own window
// (2700 s on this release) may have passed since: a cached paint prints the facts and
// the date line, and never the earned claim (r3's STALE-HEADLINE rule, carried to the
// client's own memory this time).
export function certProven(status: any = undefined, drawn: any = undefined) {
  if (drawn !== true) return false;
  if (status === null || typeof status !== "object") return false;
  const findings = Array.isArray(status.findings) ? status.findings : [];
  const sources = Array.isArray(status.sources) ? status.sources : [];
  const caa = Array.isArray(status.caa) ? status.caa : [];
  const ledger = status.ledger !== null && typeof status.ledger === "object" ? status.ledger : {};
  return status.fresh === true && status.caa_complete === true && findings.length === 0 &&
    ledger.readable === true &&
    caaAllPinned(caa) &&
    sources.length > 0 && sources.every((source: any) => source.state === "ok");
}

function CertificatesSection() {
  const rpc = useRpc();
  // The last answer this page drew, on the first render (Y1).
  const [view, setView] = useState(() => certLast());
  const [message, setMessage] = useState("");
  // busy starts TRUE: the effect below reads on the same commit, and an initial
  // false was this page claiming "the certificate check has not run on your
  // piercloud yet" about a piercloud it had not asked.
  const [busy, setBusy] = useState(true);
  // A read that never answers is its own state, never an error message: the
  // sentence names the wait, and the answer that was drawn stays drawn.
  const [stalled, setStalled] = useState(false);
  // drawnNow is what earns the strong claim: true only for an answer that arrived in
  // this mount (certProven).
  const [drawnNow, setDrawnNow] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setMessage("");
    setStalled(false);
    try {
      const next: any = await readWithin(() => rpc.call("certificates.status", {}), READ_DEADLINE_MS, "certificates.status");
      setView(next);
      setDrawnNow(true);
      certRemember(next);
    } catch (error: any) {
      if (error !== null && typeof error === "object" && error.code === READ_TIMEOUT_CODE) setStalled(true);
      else setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [rpc]);

  useEffect(() => { void refresh(); }, [refresh]);

  const status = view !== null && view.status !== null && typeof view.status === "object" ? view.status : null;
  const findings = status !== null ? status.findings : [];
  const sources = status !== null ? status.sources : [];
  const caa = status !== null ? status.caa : [];
  const names = status !== null ? status.names : [];
  const subscribe = view !== null && view.subscribe !== null && typeof view.subscribe === "object" ? view.subscribe : null;
  const problems = view !== null && Array.isArray(view.problems) ? view.problems : [];
  const own = ownCertificateNote(status);

  // The strong claim is earned, not printed: it holds only while the last
  // check inside the witness's own freshness window saw no finding, a
  // readable ledger, every source fresh and every CAA node ok — and its
  // "you are told" half needs an alerts topic to exist (r2: TM1, TOLD-NOTOPIC,
  // PollEarlyStale, CAA-CLAIM-UNREAD — a card that claims what the state
  // cannot prove is the failure the witness exists to prevent). The window
  // is judged server-side now (r3: STALE-HEADLINE, CARD-CLOCK-SKEW): the
  // witness writes its own bound into the status document and the slice's
  // clock, not this browser's, decides — a document that carries no bound
  // reads as not fresh. And the graded CAA set must be complete
  // (CAA-CAP-DROP): an answer the cap cut is not "every node ok".
  const fresh = status !== null && status.fresh === true;
  // THE CLAIM IS EARNED BY A READ MADE NOW (Y1, certProven): a document this page
  // painted out of its own memory carries the freshness its read judged then, which is
  // not a judgement about now.
  const proven = certProven(status, drawnNow);
  const headline = proven && status.ntfy.topic_set === true
    ? "Only your piercloud can get a certificate for these names, and you are told about every certificate anyone obtains for them."
    : proven
      ? "As of the last check, only your piercloud can get a certificate for these names. Alerts are not set up yet, so a new certificate would show here but not on your phone."
      : "Your piercloud watches who gets certificates for these names. Below is what the last check found, and what it could not check.";

  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", null, headline),
    h("p", { className: "text-muted-foreground" },
      "Add an anchor, a tiny server only you own, and it unlocks itself and alerts you if anything looks wrong."),
    h("p", { className: "text-muted-foreground" },
      "Your anchor cannot alert you yet if your piercloud goes offline. That is coming. Until measured boot is available, whoever runs the server your piercloud is on could read its memory. We tell you this so nothing is hidden."),
    // "The check has not run yet" is a fact about a piercloud that ANSWERED (Y1).
    // While a read is in flight, or after one gave up, the page says which of the two
    // it is and nothing about a check it has not asked.
    status === null
      ? busy || stalled
        ? null
        : h("p", { className: "text-muted-foreground" }, "The certificate check has not run on your piercloud yet.")
      : h("div", { className: "flex flex-col gap-3" },
        names.length > 0
          ? h("p", { className: "text-muted-foreground" }, "Names: " + names.join(", "))
          : null,
        findings.length === 0
          ? h("p", null,
            proven
              ? "No certificate for these names came from anywhere but your piercloud, and the CAA records allow only its account."
              : "The last check saw no certificate for these names from anywhere but your piercloud. It could not read every record, and what it missed is listed below.")
          : h("ul", { className: "flex flex-col gap-2" },
            findings.map((finding: any) => h("li", { key: finding.class + ":" + finding.key, className: "rounded-md border border-border px-3 py-2" },
              h("p", { className: "font-medium" }, FINDING_SENTENCE[finding.class] || FINDING_SENTENCE["ledger-gap"]),
              finding.detail !== "" ? h("p", { className: "text-muted-foreground" }, finding.detail) : null,
              h("p", { className: "text-muted-foreground" },
                firstSeenSentence(finding.first_seen) +
                (finding.names.length > 0 ? " · " + finding.names.join(", ") : "")),
            )),
          ),
        own === null
          ? null
          : h("div", { className: "flex flex-col gap-1" },
            h("p", { className: "font-medium" }, own.title),
            h("p", { className: "text-muted-foreground" }, own.text),
            own.names === "" ? null : h("p", { className: "break-words text-muted-foreground" }, own.names),
            own.href === "" ? null : h("p", null,
              h("a", { href: own.href, className: "underline", rel: "noreferrer", target: "_blank" }, "Get the certificate"))),
        caaGraded(caa).length > 0
          ? h("ul", { className: "flex flex-col gap-1" },
            caaGraded(caa).map((node: any) => h("li", {
              key: "caa-" + node.name, className: "text-muted-foreground",
            },
            "CAA at " + caaLabel(node) + ": " +
            caaSentence(node) +
            (node.verdict === "drift" && node.detail !== "" ? " (" + node.detail + ")" : ""))))
          : null,
        sourcesRead(sources) === ""
          ? null
          : h("p", { className: "text-muted-foreground" }, sourcesRead(sources)),
        // W3: the nodes and the logs the check did NOT read are one list, under their
        // own heading, and the check's own time comes after it. A node that could not be
        // read is never printed among the ones that were, so no date can be read as
        // covering it.
        caaUnread(caa).length + sourcesUnread(sources).length === 0
          ? null
          : h("div", { className: "flex flex-col gap-1" },
            h("p", { className: "font-medium" }, CERT_COPY.unreadTitle),
            h("p", { className: "text-muted-foreground" }, CERT_COPY.unreadLead),
            caaUnread(caa).map((node: any) => h("p", {
              key: "caa-unread-" + node.name, className: "text-muted-foreground",
            }, "CAA at " + caaLabel(node) + ": " + caaSentence(node))),
            sourcesUnread(sources).map((line: string) => h("p", { key: line, className: "text-muted-foreground" }, line))),
        h("p", { className: "text-muted-foreground" },
          status.ledger.readable
            ? status.ledger.entries + " certificate" + (status.ledger.entries === 1 ? "" : "s") +
              " requested by this piercloud" + ledgerRecordedClause(status.ledger.last_at) + "."
            : "We cannot show the certificates your piercloud asked for right now. Reload this page in a minute."),
        subscribe !== null
          ? h("p", null, h("a", { href: subscribe.url, className: "underline", rel: "noreferrer", target: "_blank" },
            "Subscribe your phone to alerts"), " (this link does not work yet; it will in a coming update.)")
          // With alerts set up there is nothing to say: the link stays root-only on the slice on
          // purpose (t863), because this read can't tell the owner from another person here.
          : status.ntfy.topic_set
            ? null
            : h("p", { className: "text-muted-foreground" }, "Alerts are not set up on your piercloud yet."),
        subscribe !== null && status.ntfy.detail !== ""
          ? h("p", { className: "text-muted-foreground" }, status.ntfy.detail)
          : null,
        h("p", { className: "text-muted-foreground" },
          certCheckedLine(status.generated_at, caaUnread(caa).length + sourcesUnread(sources).length, fresh)),
      ),
    problems.length > 0 ? h("p", { className: "text-muted-foreground" }, problems.join(" ")) : null,
    // The read in flight under the answer that was drawn (Y1), then the read that
    // never came back, then any other failure in the server's own words.
    busy ? h("p", { role: "status", className: "text-muted-foreground" }, CERT_COPY.checking) : null,
    stalled ? h("p", { role: "alert", className: "text-muted-foreground" }, CERT_COPY.readStalled) : null,
    message !== "" ? h("p", { className: "text-muted-foreground" }, message) : null,
    h("div", null,
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => { void refresh(); },
      }, busy ? "Reading…" : "Refresh"),
    ),
  );
}

// --- the updates card (T-C, an earlier fix; the door #1041 lacked) --------
//
// The tenant's own path to an update: the root tool (pc-release-update.service,
// T-B) stages and verifies a release and writes /var/lib/pc-update/update-status.json;
// this card reads it through the server artifact and taps the spool. Nothing on
// this page names a path, a command, a unit or a secret, and no sentence here is
// invented from the browser: every fact printed comes from the document.
//
// Copy (V10): "your piercloud", never "slice"; no em dash; device neutral.
export const UPDATE_COPY: Record<string, any> = {
  // THE PANE'S OWN DESCRIPTION, WHICH IS TRUE IN EVERY STATE (user-walk run 112, NEW-112-C,
  // test AND tutto, 2026-12-21T13:43Z). It was an INSTRUCTION -- "Approve an update, or set
  // the window in which it installs by itself." -- drawn as the whole pane's subtitle, and the
  // walk read that line over a card whose body said "Installing 0.3.194 / About 1 minute left":
  // the update had been approved twenty minutes earlier (the console card carries the record,
  // "approved by test at 14:38:54"), so the one sentence a reader takes for the page's subject
  // asked them for something they had already done. A description of a pane may not be an
  // address to the reader at all: it names what the pane is for, and the card below says what
  // is happening to this piercloud right now.
  // ... AND THE WINDOW IS ABOUT A NEW VERSION, NOT ABOUT EVERY UPDATE (main's ruling
  // 2026-12-24; lane updates-words, user walk 299-B). "the window in which they install by
  // themselves" read as one promise over the Security updates block beside it, whose packages
  // install in a pass of their own (patchPass, from the machine's own timer).
  sectionDescription: "Your piercloud's updates, and the window in which a new version installs by itself.",
  loading: "Checking for updates…",
  // ... AND THE CHECKING LINE IS A WINDOW, NOT A STATE (user-walk run 51, NW51-2, on a hosted
  // slice, 2026-12-20 18:18Z): the first open of the Updates page drew this one line over the
  // WHOLE pane for as long as its read took -- measured at 1.52 s on the section and still at
  // 3.44 s on its updates sub-page, and the same URL read 100 s later carried the dead error.
  // A check that has not answered is not a check under way: past UPDATE_PENDING_MS this line
  // says what is true (no answer yet, the page keeps asking), and it names no state of a
  // piercloud it has not read.
  notAnswered: "Your piercloud has not answered yet, so this page has not read its updates. It keeps asking.",
  // The two blocks of the same page that need NOTHING from the document say the same thing
  // about themselves while the update read is out. They are drawn at once, and they claim no
  // window and no package state (V9: nothing is rounded up).
  // ... IN THE PIERCLOUD'S OWN TERMS, NEVER THE PAGE'S (user-walk run 57, NEW-57-4): "This page
  // has not read your piercloud's security updates yet." was the product talking about its own
  // machinery, twice on one screen, long enough to read as settled. Each line names the subject
  // it is about and nothing about this page's plumbing.
  windowReading: "Your piercloud's update window is not read yet.",
  patchReading: "Your piercloud's security updates are not read yet.",
  // A READ THAT FAILED IS NOT AN ANSWER ABOUT THE PIERCLOUD (defect A,
  // 2026-12-18): the last view that was read stands, and this says, in the same
  // muted register as loading, that the card is reading again rather than that
  // the piercloud has nothing to show.
  stillReading: "Still reading your piercloud's updates…",
  // AND THAT SENTENCE IS A WINDOW, NOT A STATE (F6, lane canary-ux, 2026-12-19, the
  // same BYOH canary, 0.3.168002): at t+96 s of the install the card was frozen on
  // "Still reading your piercloud's updates…" (shot 05-progress-120.png), and the
  // next successful read put the same frozen sentence back -- a page admitting it is
  // guessing, for as long as the reads kept failing. The card retries every
  // APPLY_POLL_MS, so READ_GAP_READINGS failed reads are a few seconds of a converge
  // restarting bb; past them the card says this instead, in the same muted register
  // and with the one act a person has, and the last view that was read stays drawn
  // above it. It is NOT UPDATE_COPY.unreadable: that sentence is about an answer this
  // build cannot read, and this one is about no answer at all.
  // ... AND THE SAME RULE FOR A READ THAT HAS GONE QUIET (owner ruling 2026-12-20): the card
  // reads again by itself, so this sentence says what it is doing instead of asking a person
  // to do it for the page.
  readStalled: "Your piercloud's updates have not answered for a while. This page keeps reading them by itself.",
  // AND WHEN THE READ FAILED BECAUSE THE AGENT IS NOT THERE (2026-12-18, the same
  // walk: with pc-agentd down the card still drew "We cannot show your piercloud's
  // updates right now", which is a claim about the piercloud's updates and not
  // about the thing that was missing). The one class this build can name is
  // readFailure's, and this is what it says: the agent is not running, and what
  // the person can do about it.
  // THE SAME RULE AS THE CHAT'S COPY (2026-12-23): this sentence is drawn as text by the
  // card's own lines (updatesLead / updatesReadingLine -> bb's surface), so the restart is
  // named in words and the console's address is not pasted into it.
  agentNotRunning: "Your piercloud's agent is not running. Your updates show again when it is back; if it does not come back, restart your piercloud from your piercloud page in the console.",
  neverChecked: "Your piercloud has not checked for updates yet. New versions show up here.",
  // THE ONE STATE THE VERSION LINE WENT MISSING IN, SAID OUT LOUD (main, 2026-12-23; user walk run 216's
  // NEW-216-C). A card that draws every other block and no release line leaves the reader to notice an
  // absence; this sentence is the honest one, and it says what the page does about it instead of asking
  // for a reload (the rule every other line on this pane follows).
  versionUnreadable: "This page cannot read which version your piercloud runs right now. It reads again by itself in a minute.",
  // ... AND NEVER AN INSTRUCTION TO RELOAD (owner ruling, restated after user-walk run 50 on
  // tutto, 2026-12-20): the card reads by itself every minute, so telling a person to
  // reload is advice that does nothing and blames them for a page that is already reading.
  // The sentence says what could not be read and what the page does about it.
  unreadable: "We cannot show all of your piercloud's updates right now. This page reads them again by itself in a minute.",
  // ... AND WHY, IN ITS OWN WORDS (2026-12-18: the console's own card on tutto said
  // the sentence above every time, and its advice -- reload -- is only true of one
  // of the five reasons. A record this page is not allowed to open will never be
  // readable by reloading it, and a lane reading a screenshot had no way to tell
  // "denied" from "being rewritten"). One sentence per reason the server names.
  unreadableReasons: {
    denied: "Your piercloud's update record is not readable by this page.",
    "not-a-file": "Your piercloud's update record is not a file this page can read.",
    "too-big": "Your piercloud's update record is bigger than this page can read.",
    "not-json": "Your piercloud's updates are changing right now. This page reads them again in a minute.",
    // The two halves of a document that WAS read: the record carries its facts, and this
    // line names exactly what this build could not vouch for. No reload, ever.
    state: "This page cannot read the state your piercloud recorded for its updates. The facts it could read are below.",
    offer: "This page cannot read the release your piercloud has ready for it. The facts it could read are below.",
  },
  // THE RELEASE IS WHAT IS CURRENT (owner report 2026-12-18: "It is up to date."
  // sat beside "39 other updates are waiting.", and on another piercloud beside
  // "121 security updates are waiting."). Two different things were drawn in one
  // breath: this sentence is about the piercloud RELEASE, and the operating
  // system's own packages are a separate fact, drawn below it.
  upToDate: (version: any) => "Your piercloud runs version " + version + ", the current release. Operating system packages are a separate thing.",
  // ... AND ONCE IS ONCE: under the news that already named the release (see
  // updateVersionLines), the sentence that says what runs carries no number.
  upToDateNews: "Operating system packages are a separate thing.",
  // THE RELEASE FACT ALONE, for the one surface with no room for the hedge
  // (2026-12-20, user-walk W4 on pier): the home's one line read "Everything is up to
  // date." while the Updates card, thirty seconds later, named 38 waiting operating
  // system packages. "Everything" is a claim about the whole machine and it was false;
  // this sentence is about the RELEASE and stays true while packages wait, so the pill
  // can say it and then name the count in the card's own words (patchWaitingLines).
  currentRelease: (version: any) => "Your piercloud runs version " + version + ", the current release.",
  // THE UPDATE THAT DID NOT TAKE (user-walk run 48, NEW-1, Pier's own laptop slice pier,
  // 2026-12-20 17:04:22Z): 0.3.178009 applied, the restart came up on the boot chain the
  // piercloud ran before, and this card said the piercloud "runs version 0.3.178009, the
  // current release" with a stale "Restart to finish the update" under it, while the
  // pill said "Everything is up to date. Version 0.3.178009." The updater's record and
  // the door both said otherwise. These are the door's own three facts, in this card's
  // words (pc-tenant f122acec): what did not take, what runs, and that nothing was lost
  // with nothing left to press. The NEXT release is the one a fallback gets its fix
  // from, and a version is never re-issued (owner ruling 2026-12-20), so the last
  // clause promises exactly what the updater will do.
  // THE MOVE THAT DID NOT TAKE, AND NOTHING ELSE (owner ruling 2026-12-21 02:16Z, relayed
  // by main: "all that fallback logic to show two different versions is bullshit and
  // should be gone", and "The card shows ONE version. booted stays only as a fault
  // detector"). What did not take, and that nothing was lost with nothing left to press.
  // The sentence this pair replaces named a SECOND release -- at first the chain the boot
  // came up on, then what "runs" -- and both are deleted, not reworded: a version is never
  // re-issued (owner ruling 2026-12-20), so the pledge promises exactly what the updater
  // will do, and the release that runs is the card's own version line, never this
  // sentence. Composed by updateFellBackLine, which is the only reader of it.
  fellBackHead: (version: any) => "The update to " + version + " did not take.",
  // THE RELEASE THAT BOOTED AND THE INSTANT IT WENT BACK (carried NW51-3/V1, user walk run 87,
  // 2026-12-21 06:39Z, pier's slice slice-7fa01b5b14cd). The card named the release that did
  // not take and then said nothing at all about the piercloud -- its version lines are
  // suppressed over a fallback -- so the one question a person opens this page with ("what do
  // I run?") had no answer on it, and the rollback had no date: a 26-hour-old fallback read as
  // something that had just happened. The slice's own record carries both (fell_back.at and the
  // running release) and this sentence names them. STILL ONE RELEASE: the version named is the
  // one that RUNS (owner ruling 2026-12-21 02:16Z, "the card shows ONE version"), and the
  // update it tried is the subject, never a second number.
  fellBackBack: (running: any, when: any) => "Your piercloud went back to " + running
    + (String(when) === "" ? "" : " on " + when)
    + " when the update it tried did not take.",
  fellBackPledge: "Nothing was lost, and there is nothing here to press: the next release is offered when it arrives.",
  // AN UPDATE WHOSE BOOT CHAIN NOBODY APPROVED (pc-tenant #3914, ee8e94771; the state word
  // "chain_unapproved", owner ruling 2026-12-21 02:13Z: "boot and release are one and they
  // ship together never weird mixes of version"). The release is installed and its boot
  // chain waits for the owner's own passkey, so the card says that in ONE line and sends
  // the person to the one page that can approve it -- the same link every approval on this
  // card draws. It never calls such a piercloud up to date, and it prints one version,
  // never two.
  // THE DOOR'S OWN SENTENCE, VERBATIM (pc-tenant dev, agent/cmd/pc-install/update_page.html,
  // asserted by update_chain_unapproved_test.go): no full stop, because the door's string has
  // none and one sentence on two surfaces is this product's rule. The card draws a headline
  // as it is written -- it appends nothing -- so the period would be a second wording.
  chainUnapproved: "Your update is waiting for your approval",
  restartHeadline: "An update is installed. A restart finishes it.",
  running: (version: any) => "Your piercloud runs version " + version + ".",
  available: (from: any, to: any) => "Update available: " + from + " → " + to + ".",
  availableNoRunning: (to: any) => "Update available: " + to + ".",
  // THE MOVE THAT IS RUNNING (user-walk run 56, NEW-56-1). The console's fourth state is a
  // move under way for this piercloud, and this bundle read it and drew nothing: on tenant
  // test at 20:06Z and 20:11Z the intent said updating 0.3.175 to 0.3.182 since 19:53Z
  // while home read "Your piercloud / Open your piercloud" with nothing between and the
  // Updates pane read its one dead sentence. A slice cannot see the executor's step (that
  // is the platform's), so this says exactly the two releases the intent names and sends
  // the person to the page that shows each step. It is the platform's own answer, drawn
  // once, and it claims no stage of its own.
  updatingTo: (to: any) => "Your piercloud is updating to " + to + ".",
  updatingFromTo: (from: any, to: any) => "Your piercloud is updating to " + to + " from " + from + ".",
  updatingDetail: "It keeps working while the update runs. Your piercloud's update page shows each step.",
  // WHEN THE MOVE BEGAN (NEW-90-A, user walk run 90, tenant test, 2026-12-21 07:39:38Z): the
  // console's updating answer carries the instant the tenant's tap was kept, which its own page
  // draws as the time the update started. It is drawn as an AGE and not as a clock because the
  // page keeps itself fresh (updateMoving's 5 s while an install runs), so "8 minutes ago" stays
  // true while a clock would go stale. Under a minute there is no line at all: a card that said
  // "0 minutes ago" would be reading its own stopwatch.
  updatingSince: (age: any) => "The update started " + age + ".",
  // THE STEP'S OWN CLOCK (pc-control #3020, main ruling 2026-12-21 20:56Z): the step's
  // number and when the executor began it (step_started_at), never the consent instant.
  updatingStep: (n: any, when: any) => "step " + n + " since " + when,
  // THE SIDEBAR ROW'S NAME WHILE A MOVE RUNS (the same walk, the same minute): the row read
  // "Your piercloud" over a card that offered nothing, while tutto's said "An update to 0.3.188
  // needs your approval". The move is the newer business and it is what the row is a door to.
  badgeUpdating: (to: any) => "An update to " + to + " is installing",
  // The one act while a move runs: the page that shows it, never a press this card cannot take.
  seeUpdate: "Open your piercloud's update page",
  // The owner's three labels (2026-12-13): "This update is low." was broken copy,
  // so the line is the priority word alone and the buckets are named rather than
  // adjectived.
  severityWord: { critical: "Critical", high: "High", medium: "Normal", low: "Low" },
  severity: (word: any) => word + " priority.",
  security: "This update closes a security hole.",
  body: "This update keeps your data.",
  bootBody: "This update restarts your piercloud and keeps all your data. You approve it with your passkey on your piercloud's update page. If your piercloud does not start after the update, it goes back to the version it had.",
  // A boot-image update is NOT installed by itself: it changes the boot chain, so
  // the owner ruling of 2026-12-12  makes it the tenant's own
  // passkey tap, on the piercloud's own page. The sentence that said otherwise is
  // what this line replaces.
  bootAvailable: (from: any, to: any) => "An update is waiting for your approval: " + from + " → " + to + ".",
  bootApprove: "Approve the update",
  // THE SECOND DOOR, for a release this piercloud can apply ITSELF (ownBuild). A
  // self-built release arrives on a medium the owner attached, and the console
  // never offers such a number to anyone: its update page asks pc-control for the
  // offer and gets "unavailable", so the approval link promises a tap that page
  // cannot take. The slice's own updater is the door that exists
  // (scripts/pc-release-update reads the request tap; docs/byoh-own-machine.md
  // section 10 tells the owner to press exactly this), and the copy promises only
  // what that door does: install here while the piercloud keeps working, and then
  // the restart THIS CARD performs -- never one the piercloud takes by itself
  // (installBody, and the measurement under it).
  install: "Update now",
  // WHO SIGNED what is offered (owner ruling 2026-12-18: a BYOH piercloud trusts the
  // platform's key and the owner's own, and the card says which one this release is
  // signed with). The words are the verifier's record, never a guess from the number.
  signedPlatform: "Signed by piercloud.",
  signedOwn: "Signed with your own key.",
  startInstall: "Starting the update…",
  // A SECOND PRESS IS NOT A FIRST ONE (2026-12-19, home.pier.piercloud.net). The
  // failed arm drew its action with bootApprove/install -- "Approve the update" and
  // "Update now", byte for byte what a FRESH offer's button says -- under a sentence
  // that had just said the attempt did not finish. One control, two meanings. These
  // are the words pc-tenant's own page uses for the same press on the same state
  // ("Try again with your passkey", walk.py's approve target), so the two surfaces a
  // tenant reads describe one retry in one vocabulary.
  retryApprove: "Try again with your passkey",
  // THE RELEASE THE PLATFORM TOOK BACK IS NOT AN OFFER (NEW-59-A): the slice's staged tree
  // outlives a withdrawal, and one press there would install what the platform has withdrawn.
  offerWithdrawn: (version: any) => String(version) === ""
    ? "There is no update to offer your piercloud right now."
    : "There is no update to offer your piercloud right now: version " + version + " was taken back, so there is nothing here to press.",
  // THE PRESS NOBODY SAID WOULD WORK (NEW-58-B, user-walk runs 58 and 64, 2026-12-20): test's
  // and tutto's 0.3.183 attempts both stopped on the same platform step, the card printed that
  // step, its instant and "It exited 2", and then handed the person "Approve the update" again
  // under it. An approval IS a promise that a tap can change the outcome; the console's own
  // answer carries that word (last_attempt.retry, pc-control's "whether a new tap can change
  // the outcome") and this card drew the press whether the answer said so or said nothing. An
  // attempt that failed on the release standing on offer is not an invitation: the press is
  // drawn only where the platform's answer vouches for a retry, and everywhere else the block
  // says the fact instead (pressWithheldSays).
  pressUnsaid: (version: any) => "The update to " + (String(version) === "" ? "the new version" : "version " + version)
    + " did not install, and we do not know yet whether approving it once more would work.",
  // THE RUN THAT WAS GOING TO INSTALL THE UPDATE ENDED WITHOUT APPLYING IT (user-walk run 81,
  // NEW-81-B, tenant tutto, 2026-12-21 04:32Z; pc-tenant #4003 963ab0242). These are pc-tenant's
  // own bytes -- update_page.html's drawRunEnded, sentence for sentence -- because one ending
  // owes one account on every surface the person reads, and the door and this card are two of
  // them. What they say: WHAT HAPPENED, WHAT THIS PIERCLOUD RUNS, and WHAT HAPPENS NEXT, and no
  // control anywhere on either, because the approval is recorded and a press would re-record it
  // for a run that had already refused.
  //
  // "DID NOT START" AND NOT "DID NOT FINISH": the other sentence (UPDATE_COPY.failed) is a pass
  // that RAN and did not switch anything, which is a different fact with a different next step
  // ("approving it again retries it"). This one never started: no converge of this release was
  // recorded, the run that was launched for it applied nothing of it, and its own reason word is
  // why (no-intent: launched for it, applied nothing, wrote no account of itself).
  runEndedLead: (version: any) => "The update to " + (String(version) === "" ? "the new version" : "version " + version)
    + " did not start: the run that installs updates ended without applying it.",
  runEndedRuns: (running: any) => "Your piercloud still runs "
    + (String(running) === "" ? "the version it had" : "version " + running)
    + ". Nothing changed on your piercloud.",
  runEndedWhen: (when: any) => "The run ended " + when + ".",
  // WHAT HAPPENS NEXT WHERE NO PRESS CAN HELP, in the door's own words (its nextRunSaid, the arm
  // where systemd named no instant this card could read): WHO tries again, and that nothing here
  // is a control. It promises no install and names no time it cannot measure.
  runEndedNext: "Your piercloud's own next run tries it, and this page follows it. There is nothing here to press.",
  retryInstall: "Try again",
  // NOTHING RESTARTS ITSELF ON THIS PATH (F3, lane canary-ux, 2026-12-19, the BYOH
  // canary slice-45925eed85f5, release 0.3.168002 updated from 0.3.167002 off an
  // attached disk image). This sentence said "then restarts itself to finish", and
  // the install ended with no restart at all: PCREL-UPDATE-END rc=0 came 224 s
  // after the press (21:05:43Z), the card then drew "The update is installed.
  // Restart your piercloud to finish it." with a Restart now button, and the
  // restart was that press -- the owner pressed it at 21:07:15Z and the machine
  // rebooted 37 s later (shots 03-updates-card.png before the press,
  // 06-card-after-install.png after the install). The offer promises the press the
  // card then asks for, and no act of the piercloud's own.
  installBody: "This update keeps your data. Approve it with your passkey on your piercloud's own page; it installs while your piercloud keeps working, and when it is done you press Restart now here to finish it.",
  // One approval takes an update from offer to running (pc-tenant
  // one-approval-update, ADR 2026-12-17): the tenant's passkey tap on the
  // piercloud's own update page stages, installs, restarts and checks it. This
  // page has no second button for half of that; it links to the one action and
  // shows what follows from the document.
  approveBody: "You approve it once, with your passkey on your piercloud's update page. Your piercloud then installs it, restarts and checks itself, without another tap.",
  approveWindow: "If you do not approve it, it installs by itself in your window.",
  // ... AND WHAT THE WINDOW CANNOT DO (2026-12-20, user-walk N6, Pier's own BYOH slice).
  // A window installs a staged release with nobody's press — ONCE. An attempt that ran and
  // did not switch the slice is held by the slice's updater and no clock relaunches it
  // (pc-release-update's held_line, reason=attempt-failed), so the sentence above was a
  // promise about a release nothing would ever try again. The fact comes from the document's
  // own held record (heldRelease); this is what the card says instead.
  // WHO MADE THE ATTEMPT IS NOT THIS CARD'S TO SAY (lane page-followups-4, 2026-12-22): the
  // updater's hold is reason=attempt-failed whichever door spent it -- the window's own timer,
  // or the person's passkey a minute before it -- so "your window tried it once" told him his
  // own press had never happened. The sentence states the one fact it has (the attempt did not
  // finish), what the window therefore will not do, and the one act left.
  approveWindowHeld: "The attempt did not finish, so the window will not install it by itself: the next attempt needs your approval.",
  // ... AND WHAT THE WINDOW CANNOT REACH AT ALL (pier's laptop slice, 2026-12-21; pc-tenant's
  // chain_gate). A release that brings new boot files is HELD by the slice's own updater until
  // its chain is approved: pc-release-update's chain gate runs before the approval is spent and
  // before anything is installed, and it runs on EVERY door to an apply, the window's included.
  // So "it installs by itself in your window" was a promise about a release no window can
  // install. The sentence drawn there is the updater's own (boot_chain.detail, the bytes the
  // door draws verbatim); these are the door's own fallback words for a document that carries
  // none (pc-tenant's update_page.html composes exactly these from the release), and this card
  // writes no third one.
  chainGateSaid: (version: any) => "Version " + version
    + " also updates the software your piercloud starts with. Approve it with your passkey to install both.",
  // ... AND THE SAME TWO DEFECTS ONE SURFACE OVER (lane page-followups-4, 2026-12-22): the
  // sentence gave the attempt to the person's own window, and it sent him to "Approve it above"
  // -- a place that is not on the page whenever the offer block above it stands down. It says
  // the release will not install by itself, why, and that it waits for his approval, which is
  // the press the offer block draws beside the release it is about.
  // ... AND IT ASKS FOR NOTHING (NEW-204-A, user walk run 204, pier, 2026-12-22 23:23Z): the
  // clause read "It waits for your approval" two blocks under the slice's own story ("There is
  // nothing to do until a newer version is offered"), on a page with no approve control at
  // all -- the attempt had failed, the retry gate had declined it, and no press anywhere
  // could install that release. The sentence's own subject is the WINDOW (it does not try it
  // again); where the card does carry the press, the control is the instruction and needs no
  // sentence promising it, and where it carries none, a promise is a control that is not
  // there. So the sentence says the fact and stops.
  windowHeld: "This update will not install by itself: the attempt did not finish, and the window does not try it again.",
  // ... AND WHAT IS HAPPENING INSTEAD, WHILE THE SLICE IS RETRYING (NEW-205-A, main 23:51Z off
  // pier's console): the retry gate is not a failure's epilogue, it is six automatic tries, and
  // a live one takes the slice's own home down for a moment each time. pier's 0.3.212004 record
  // carried retry {try:1,of:6} with no stopped word -- tries left, the gate's retry at 23:47:03Z
  // -- while this card said nobody would try it again. The sentence names the try, the count,
  // and the one consequence the reader will notice; the words are main's.
  windowRetrying: (t: any, n: any) => "Trying again (" + t + " of " + n + "), your chat will pause for a moment.",
  waiting: (version: any) => "The update to " + (version === "" ? "the new version" : version)
    + " is approved. It starts by itself when your piercloud finishes its own start-up work.",
  // NOTHING HERE IS FOR YOU TO APPROVE (2026-12-20, pc-tenant #3418). On a machine of the
  // person's own the stamp in the card's own header is wrong, not cheap: the approval this
  // card would link to is piercloud's console and its page answers own_machine/unavailable
  // there, because a release on such a machine is installed from the piercloud's own card and
  // a new boot chain is approved with the owner's OWN passkey on its own update page. The card
  // says that instead of drawing a control that can only end in nothing.
  ownMachineNothingToApprove: "This piercloud is on your own machine: you approve its updates with your own passkey, on your piercloud's update page.",
  // ... AND WHERE THE APPROVAL PAGE ITSELF HAS NO CONTROL (2026-12-20, the user walk's X1
  // on Pier's laptop slice). A build of the owner's own is in no catalog the platform has,
  // so the console offers it to nobody and the piercloud's own update page draws no approval
  // for it -- the walk's card drew "Approve the update" and the page it opened answered
  // "There is nothing to update right now", twice, byte-identical. A card may not link to a
  // control that page does not draw, and it may not promise one either: this sentence says
  // where a new boot chain IS approved (the piercloud's own page, with the owner's own
  // passkey) without claiming that page draws it today.
  ownChainNeedsYourPasskey: "This version also updates the software your piercloud starts with. Approve it with your own passkey, on your piercloud's update page.",
  // THE STEP, AND WHICH PASS IT IS IN (F5, lane canary-ux, 2026-12-19, the BYOH
  // canary slice-45925eed85f5, 0.3.168002): the converge runs the play twice when
  // the first pass dies in a queued handler, and every pass starts its own count at
  // 1, so the card's number goes BACKWARDS -- 32 of 32, then 11 of 32 -- and a
  // person who watched it do that read it as a failure (the canary's console:
  // step=10 of=32, 15/32, 32/32, then 11/32, 16/32, 23/32). It says which pass, and
  // only when there is more than one: a single pass is one number, and a line with
  // no pair at all is said exactly as it was before.
  installing: (version: any, progress: any, since: any) => {
    const started = Date.parse(typeof since === "string" ? since : "");
    const minutes = Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 60000)) : -1;
    const pass = progress !== null && typeof progress === "object"
      && Number.isInteger(progress.pass) && Number.isInteger(progress.passes)
      && progress.pass >= 1 && progress.passes >= 2 && progress.pass <= progress.passes
      ? ", pass " + String(progress.pass) + " of " + String(progress.passes) : "";
    // AND THE SENTENCE NAMES WHY IT IS INSTALLING (user-walk run 112, NEW-112-C): the console
    // card had the record of the approval and this card had none of it, so the body of the card
    // said "Installing 0.3.194" with nothing anywhere on it to say an approval had happened.
    // "Approved" is the word this card already uses for exactly this fact on the arm beside it
    // (waiting: "The update to X is approved."), and it is true for both ways an install starts:
    // a press on the piercloud's own page, and a window the owner set (drawn by the updater from
    // the same approval). The instant stays the attempt's own -- this card does not read the
    // platform's approvals, so it dates the install, never claims when the press was made.
    return "Approved, and installing " + (version === "" ? "the update" : version)
      + (progress !== null && typeof progress === "object" ? ": " + UPDATE_COPY.position(progress) : "")
      + pass
      + (minutes < 0 ? "" : minutes === 0 ? ", started less than a minute ago" : ", started " + String(minutes) + " min ago")
      + ". Your piercloud keeps working while it runs.";
  },
  // THE POSITION, IN THE PIERCLOUD'S OWN WORDS (user walk run 102, NEW-102-D,
  // 2026-12-21 on test and tutto): the slice's own update page read "Installing
  // 0.3.192: part 2 of 2, step 15 of 33" while this card read "Preparing 0.3.192"
  // with no position at all, because the reader dropped the one line the half is on
  // (cases.updatesPosition). The words here are that page's, in that order: the half
  // before the count (update_page.html's partWord), and only where the half is a real
  // position — part 1 of 1 is not a half of anything, so it says nothing, exactly as
  // the page's own partWord does.
  position: (progress: any) => {
    const step = Number.isInteger(progress.step) && progress.step >= 1 && Number.isInteger(progress.of) && progress.of >= 1
      ? "step " + String(progress.step) + " of " + String(progress.of) : "";
    const half = Number.isInteger(progress.part) && Number.isInteger(progress.parts)
      && progress.part >= 2 && progress.parts >= progress.part
      ? "part " + String(progress.part) + " of " + String(progress.parts) : "";
    return half === "" ? step : step === "" ? half : half + ", " + step;
  },
  restart: "Restart to finish the update",
  restarting: "Restarting…",
  restarted: "Your piercloud is restarting. This page comes back when it does.",
  restartFailed: "We could not restart your piercloud. Try again.",
  // THE TAP THAT DID NOT LAND (pier, 2026-12-18 17:02:59Z): the press wrote its
  // request and the piercloud did not restart, because the run that answers the
  // spool was already active and systemd does not queue a second start for it.
  // The card used to drop its promise in silence at the next document and draw
  // the same button again, so the owner could not tell a lost tap from a dead
  // one. These two lines are that silence said out loud, with the one thing a
  // person can do about it.
  restartNotStarted: "Your piercloud has not restarted yet. Press Restart now again if nothing happens within a minute.",
  applyNotStarted: "Your piercloud has not started the update yet. Press Update now again if nothing happens within a minute.",
  // The progress bar and the restart countdown (apple-update, ADR 2026-12-17
  // amendment): one approval, then the install while the piercloud keeps
  // working, then a countdown the piercloud owns, then "Updated to".
  phase: { preparing: "Preparing", installing: "Installing", ready: "Ready to restart", restarting: "Restarting" },
  eta: (seconds: any) => (seconds < 60 ? "Less than a minute left." : Math.round(seconds / 60) === 1 ? "About 1 minute left." : "About " + String(Math.round(seconds / 60)) + " minutes left."),
  keepsWorking: "Your piercloud keeps working while it installs.",
  restartIn: (seconds: any) => "Restart in " + String(seconds) + " s",
  restartingNow: "Restarting your piercloud now.",
  restartAt: (when: any) => "Your piercloud restarts " + when + ".",
  restartOverdue: "The restart has not started yet. Your piercloud keeps working; it restarts as soon as its host picks it up.",
  unlock: {
    auto: "Your piercloud restarts and opens by itself. If it cannot reach its unlock service, it asks for your passkey.",
    passkey: "Your piercloud restarts and asks for your passkey.",
    unknown: "Your piercloud restarts. It may ask for your passkey.",
  },
  restartNow: "Restart now",
  notNow: "Not now",
  remindHour: "Remind me in 1 hour",
  restartNowSaid: "Restarting now.",
  restartHourSaid: "Your piercloud restarts in an hour.",
  restartWindowSaid: "Your piercloud restarts in your window.",
  updatedTo: (version: any) => "Updated to " + version + ".",
  // THE UPDATE THAT HAPPENED, IN WORDS (owner report 2026-12-18 20:17Z): pier-laptop
  // went 0.3.145001 -> 0.3.147001 and its Updates page never said so. "today" /
  // "yesterday" and the clock are the reader's own, and the ISO the document wrote
  // rides the paragraph's title (V10: the instant is the record's, the words are
  // the person's).
  updatedNews: (to: any, when: any, from: any) => "Updated to " + to + " " + when
    + (from === "" ? "" : ", from " + from) + ".",
  // THE RESTART THAT FINISHED THE UPDATE, WHERE THE CARD CANNOT PROVE THE INSTALL DID (lane
  // stale-dates, main's ruling, 2026-12-22). updateNews draws "Updated to <v> …" only from the
  // finished-update record with chain "confirmed", and on Pier's own laptop slice that line was
  // absent over a release the slice had installed and restarted into that morning (run 160: the
  // card said "Your piercloud is up to date / runs version 0.3.207001" and nothing about today).
  // The document's last_result is the restart's own record — {action: "restart", outcome:
  // "restarted", version: the release the restart finished, at: the instant it was asked} — and a
  // restart the boot settled over the release this piercloud RUNS is an update that happened. So
  // the card says what happened, in the reader's own words, and at most ONE of these two lines is
  // drawn: the news when the card can prove the install took, this when it cannot.
  restartedNews: (version: any, when: any) => "Restarted to finish version " + version + " " + when + ".",
  windowTitle: "When a new version installs by itself",
  // THE FORM OVER A DOCUMENT THIS BUILD COULD NOT READ (user-walk run 58, NEW-58-1, tutto):
  // "We cannot show your piercloud's updates right now" stood over a LIVE Save-window form --
  // Every day 03:00, 1 h, Europe/Rome, an enabled Save -- with no version line and no check
  // line. A page that cannot name the release it would schedule restarts of may not offer to
  // schedule them; it says what it could not read and shows the form off.
  windowUnreadable: "This page cannot read your piercloud's update state, so it does not show the window your piercloud set or save a new one.",
  // ... AND IT IS ABOUT THE UPDATE THAT COMES NEXT (user-walk run 112, NEW-112-C, the same
  // card, the same minute). "No window is set, so an update waits for your approval." was drawn
  // four lines under "Installing 0.3.194: started 2 min ago": read together, one screen said an
  // update was installing and that an update was waiting for a press. The sentence is about the
  // schedule -- with no window, nothing installs by itself -- and the one that is installing now
  // is not waiting for anything, so it says which update it means.
  //
  // ... AND IT NAMES WHICH UPDATE, BECAUSE ITS NEIGHBOUR IS A DIFFERENT ONE (user-walk 301-A,
  // tutto, 2026-12-24 06:44Z; still on tutto's card in run 358). The waiting-count sentence a
  // few lines above this one promises the security packages install themselves; this one said
  // "the next update waits for your approval", and one bare word carried two installs — the
  // reader takes the promise and the wait as one fact about one thing. The window governs a
  // PIERCLOUD VERSION (windowSet, the other arm of this same line, already says "A new piercloud
  // version installs by itself"); the packages go in the machine's own daily pass (patchPass).
  // So this arm names its subject the way that one does, and keeps "next": the word is what
  // makes the sentence true over a converge this arm cannot see (updateInFlight reads the root
  // tool's state alone), and it is what the two comments below rely on.
  windowNone: "No window is set, so the next piercloud version waits for your approval.",
  // A HEADING IS NEVER LEFT ALONE (user-walk run 256, NEW-256-A, tenant test, 2026-12-23
  // 15:10:01Z). The sentence above is withheld while an update installs (walk row 243-A: it
  // is about the update that comes NEXT, and this minute's is not waiting for a press), and
  // the form is withheld with it -- so with no window set the section drew its heading and
  // then nothing at all until restartDesc. The fact that no window is set is still true on
  // that paint, and it is not a promise about anybody's next update: this sentence says it,
  // and says when the form comes back, so the section reads as a section in every state.
  windowNoneInstalling: "No window is set. You can set one when this update finishes.",
  // ONE SUBJECT, ONE SENTENCE (main's ruling 2026-12-24; lane updates-words, user walk 299-B
  // on pier, 2026-12-24). This line read "Updates install by themselves every day at 04:00 for
  // 1 h (Europe/Rome)" beside "17 security updates are waiting. Your piercloud installs them
  // by itself, usually within a day" and "The last system patch run finished today at 07:03":
  // a reader takes one promise from the first and the third, and the two installs are
  // different things (a piercloud version, inside the owner's window; system packages, in the
  // machine's own daily pass). The window's sentence names its subject, and patchPass names
  // the other, with a clock read from the machine's timer -- never a constant.
  windowSet: (text: any) => "A new piercloud version installs by itself " + text + ".",
  // ... AND THE SAME SENTENCE, WITH THE WINDOW THE PAGE READ BEFORE THE READ STOPPED ANSWERING
  // (NEW-256-A): the state sentence first, then the schedule it could read, so the section
  // says what it cannot do and what it knows in the same breath.
  windowUnreadableLast: "This page cannot read your piercloud's update state right now, so this is the window it read last, and it cannot save a new one.",
  windowDay: "Day",
  windowEveryDay: "Every day",
  windowStart: "Start",
  windowMinutes: "Length",
  windowZone: "Time zone",
  windowSave: "Save window",
  windowSaving: "Saving…",
  // THE TOAST IS THE SAME PROMISE, SO IT NAMES THE SAME THING (301-A): one press away from
  // the paragraph above, and "an update" there is the word this change exists to stop using
  // over the packages.
  windowSaved: "Your window is saved. A new piercloud version installs inside it.",
  windowFailed: "We could not save your window. Try again.",
  // THE WAY BACK OUT (Pier's own BYOH slice, 2026-12-20). A saved window is a
  // STANDING authorisation: while a slot is open, a release this piercloud stages
  // installs itself with nobody's press. The card offered [Save window] and nothing
  // that took it back, so a person who tried a window could never return to "an update
  // waits for your approval" — the only route left was a hand edit on the slice.
  windowClear: "Remove window",
  windowClearing: "Removing…",
  // ... AND THE SAME SUBJECT IN THE ARM THAT ANSWERS THE REMOVE PRESS (301-A): the sentence
  // that comes back after a window is taken away is the standing one above, so it names the
  // same thing, or the two arms of one line would say two things.
  windowCleared: "The window is removed: the next piercloud version waits for your approval again.",
  windowClearFailed: "We could not remove your window. Try again.",
  // AND THE CARD DOES NOT DENY A TAP IT HAS JUST TAKEN (roll-0170, 03:00Z). The
  // window line is drawn from the slice's document, which only its NEXT updater run
  // rewrites, so the page said "No window is set" right after saving one and the ring
  // said window=open. Until the document catches up the card draws what was just
  // saved, and says which of the two it is looking at.
  windowPendingSave: " (saved: your piercloud reads it on its next update check)",
  windowPendingClear: " (removed: your piercloud reads it on its next update check)",
  minutesOption: (minutes: any) => (minutes % 60 === 0 ? String(minutes / 60) + " h" : String(minutes) + " min"),
  // NO SEPARATE RESTART SWITCH (owner, 2026-12-18, twice: "I don't think that
  // Apple has this checkbox to restart for updates by itself ... the user gets a
  // notification to restart, a warning before the restart, and if the user
  // doesn't cancel it, it restarts automatically"). The window is the whole
  // answer: it says when, and inside it the piercloud installs and then restarts
  // by itself, exactly as it already installs. There was a toggle here ("Restart
  // for updates by itself") and it is gone: a piercloud with a window restarts
  // inside it, and the countdown's own Not now is what postpones one (the slice
  // starts it after an approved install, and the card's owed sentence names the
  // window while a restart waits).
  restartOn: "Your piercloud then restarts by itself to finish it.",
  // The sentence the owner asked for, in the tenant's own words: a restart the
  // platform runs can leave the disk locked, and only the owner can unlock it.
  // It stays, and it stays next to the window, because that is the promise the
  // window makes.
  restartDesc: "A restart can leave your piercloud locked until you unlock it.",
  lastApplied: (version: any, when: any) => "Last update: version " + version + ", installed " + when + ".",
  // THE ONE SENTENCE A FAILED ATTEMPT GETS WHEN IT IS NOT THE CARD'S BLOCK, drawn on BOTH surfaces
  // word for word (user-walk runs 71 and 72, NEW-71-B and NEW-72-A, 2026-12-21). Its instant is the
  // slice's own record of the stop (convergeFailureSaid) and never last_result.at, the moment the
  // run began; where that record cannot date it there is no parenthesis at all.
  lastFailed: (version: any, when: any) => "The update to version " + version + " did not install"
    + (when === "" ? "" : " (" + when + ")") + ".",
  // ... AND WHAT THE PASS LEFT BEHIND, in the words home, the card and the console all use
  // (UPDATE_COPY.partway, pc-control's bootPartwaySaid): the ring's partial=yes, carried by the
  // slice's own record as converge.failed naming a release ABOVE the one this piercloud runs.
  lastFailedPartial: (version: any, when: any) => "The update to version " + version + " did not install"
    + (when === "" ? "" : " (" + when + ")")
    + ", and what it had already set up may be left switched off.",
  // The root tool's "failed": an attempt ran and nothing was switched, and the
  // release stays staged so the next press retries it (scripts/pc-release-update
  // says both). It says what failed, when, and what happens next, because the
  // tenant's only part in it is the next press.
  //
  // THE WORDS ARE THE PIERCLOUD'S OWN PAGE'S (2026-12-18). pc-tenant's
  // /pc-update/ page draws a failed attempt as "did not finish, so nothing
  // changed: your piercloud still runs <version>", and two surfaces describing
  // one state in two vocabularies is how a tenant learns not to trust either.
  // "did not finish" and "Nothing changed: your piercloud still runs" are that
  // page's, line for line.
  // THE TAIL IS NOT ALWAYS "approve it again" (W1, lane byoh-approve-b, user-walk
  // 2026-12-20T03:38Z on pier's own BYOH slice). The document's last_result is written by
  // the updater's run, and an update the EXECUTOR runs writes no document at all, so the
  // attempt it records can be superseded by passes the slice itself tried afterwards: pier
  // read "did not finish (4:00:52 AM) ... approve it again and your piercloud tries once
  // more" about an attempt that two later converges (rc=143, then rc=2) had already gone
  // past — the owner was told the update stopped because HE had not approved it. Where the
  // slice's own record is the later one, the card says what that record says and asks for
  // nothing (recorded).
  //
  // NO INSTANT IN THIS SENTENCE, AND THAT IS THE FIX (2026-12-20, lane plugin-stopped; the
  // standing BYOH canary). It read "did not finish (12/20/2026, 7:04:45 AM)" and 7:04:45 was
  // when the update STARTED -- pc-release-update writes last_result.at as iso(when), the
  // run's own start -- while the pass that stopped ended at 7:12:41Z. A moment attached to
  // "did not finish" is read as the failure's, so the start left this sentence and the one
  // instant the card draws is the labelled one the pass's own record dates (failureInstant
  // in the detail: "It failed at ...", or "It started at ..." where that is all the slice
  // knows). The interrupted arm below keeps its parenthesis: there last.at is the instant
  // settle_applying found the run gone, which IS when the interruption was recorded.
  // The five sentences a failed attempt can be followed by, one per answer the platform can
  // give: it answered with another release (nextOffer), with the same one (stillWaiting or
  // nextNoRetry), with nothing (nextNothing), or it did not answer at all (stillWaiting, the
  // document's own stance). They are constants so the card and its tests read one wording.
  stillWaiting: "The update is still waiting: approve it again and your piercloud tries once more.",
  nextWaiting: "The update is still waiting for your approval.",
  nextNoRetry: "Approving it again would not change what happens.",
  nextNothing: "No update is ready for your approval right now.",
  nextOffer: (version: any) => "Version " + version + " is ready for your approval.",
  // THE ATTEMPT ITSELF, where the slice's own record could not be read and the platform's could:
  // no "Nothing changed" (that is the document's claim, and this card has no document), no
  // instant (the platform dates the record, not the stop), and the next step from the same
  // answer (updateNextAfterFailure).
  failedFromPlatform: (version: any) => "The update to version " + version + " did not finish.",
  // ... AND THE SENTENCE THAT SAYS WHAT HAPPENS NEXT IS THE PLATFORM'S ANSWER, NOT THE
  // DOCUMENT'S HOPE (user-walk run 60, N60-1; and 0.3.179 was WITHDRAWN on the host the same
  // night). This tail used to be hardcoded: "The update is still waiting: approve it again and
  // your piercloud tries once more." A release the host has taken back is NOT still waiting --
  // an offer stands only while nobody has withdrawn the release (pc-host's own invariant,
  // release-keep-follows-an-op) -- and the platform's answer says which release stands instead.
  // A failed attempt is therefore followed by the platform's own next step (updateNextAfterFailure),
  // and by today's words only where the platform did not answer at all.
  failed: (version: any, running: any, next: any = UPDATE_COPY.stillWaiting) => "The update to "
    + (version === "" ? "the new version" : "version " + version) + " did not finish"
    + ". Nothing changed" + (running === "" ? " on your piercloud" : ": your piercloud still runs version " + running)
    + ". " + next,
  // THE ONE SENTENCE A FAILED UPDATE OWES, ON EVERY SURFACE, IN THE SAME BYTES (NEW-75-A,
  // user walk run 75, 2026-12-21 02:38Z; the owner's ruling, conveyed by main). That walk read
  // two pages of ONE failed 0.3.185 install in the same minute and they contradicted each
  // other: the piercloud's own page said "The update did not apply" and "Part of version
  // 0.3.185 may already be in place", this card said "stopped partway ... what it had already
  // set up may be left switched off" and then "could not be set up, so it was not switched to
  // it" -- "not applied" and "partly there", as if one excluded the other.
  //
  // They do not exclude each other, and the guest's own PCREL-UPDATE-FAILED line says why: the
  // pass ran (roles run in order, stop at the first failure, and the ones before it rewrote
  // units, installed packages and stopped services), the piercloud was NOT switched to the new
  // release, part of its files may be on the disk, and the next approval retries that pass.
  // Those are three facts of one state, so they are ONE sentence -- and pc-tenant's own page
  // composes these same bytes (update_page.html's failStory) the way it composes every other
  // sentence this card borrows: one layer, one sentence, on every surface.
  //
  // "RETRIES IT" AND NOT "PICKS IT UP WHERE IT STOPPED": a second approval runs the guest's
  // play from its FIRST task (pc-tenant c8dc49d7; no --start-at-task anywhere in either
  // repo) and the tasks are idempotent, so the second run mostly re-checks. The sentence
  // promises the attempt and never a resumption.
  //
  // THE PARTIAL CLAUSE IS THIS SLICE'S OWN WORD, AND EITHER RECORD IS THAT WORD: this
  // piercloud's own unconverged pass (convergeRecordedLater) and the ring's partial=yes
  // (view.partial, read by server.ts's convergePartial) both say part of the release may be on
  // the disk, because a pass that ran and stopped rewrote units on its way to the failure.
  // "EITHER" IS AN OR AND NOT A FALLBACK, and the ring's half is COMPARED: the clause names
  // the release the sentence names, so a partial record about ANOTHER release earns nothing
  // (pc-tenant #3953) and a mismatched one may not suppress the pass arm either. Where
  // neither record says it, the sentence claims nothing about the disk.
  failStory: (version: any, partial: any) => "The update to "
    + (version === "" ? "the new version" : "version " + version)
    + " did not finish: your piercloud was not switched to it"
    + (partial ? ", part of it may already be in place" : "")
    + ", and approving it again retries it.",
  // THE OTHER WAY AN ATTEMPT ENDS WITHOUT SWITCHING ANYTHING (pc-release-update's
  // settle_applying): the run that was applying was killed between "applying" and
  // its verdict, so nothing refused anything. The document says "interrupted",
  // and the card says that word rather than "did not finish" -- with the same
  // pledge in the same words: nothing changed, what still runs, the next press.
  interrupted: (version: any, when: any, running: any, next: any = UPDATE_COPY.stillWaiting) => "The update to "
    + (version === "" ? "the new version" : "version " + version) + " was interrupted before it finished"
    + (when === "" ? "" : " (" + when + ")")
    + ". Nothing changed" + (running === "" ? " on your piercloud" : ": your piercloud still runs version " + running)
    + ". " + next,
  // THE STEP IT STOPPED AT AND THE PASS'S EXIT STATUS ARE NOT THIS CARD'S COPY ANY MORE
  // (NEW-61, main's ruling, 2026-12-20). "The update stopped at one step: Assert Pocket ID is
  // up before the unlock client is touched (slice_pocketid). It exited 2." is an ansible
  // task's name, its role's and a converge's rc: this platform's vocabulary for its own play,
  // which the console stopped printing for exactly that reason (pc-control 84e0aae9: "the
  // task is the gate and not the sentence"). The fact the record CARRIES -- a pass ran and
  // stopped -- is what the partway sentence says, and this card has no technical-details
  // disclosure to put the name behind, so it is not drawn here at all: pc-tenant's own page
  // keeps it under its Technical details row, and that page is the door this card hands the
  // owner.
  // WHEN IT STOPPED, WHICH IS NOT WHEN IT STARTED (2026-12-20, lane plugin-stopped; the
  // standing BYOH canary, arm64 0.3.172002 on byohcanary1218, that slice's own 06:04Z
  // update). pc-tenant's own page draws this pair of sentences and this is that pair, line
  // for line (update_page.html's stoppedWhen and attemptWhen): the failure's own instant
  // where the slice records one, and where it does not, the start said for what it is. The
  // two are never interchanged: a card that dated a failure by the moment the update began
  // told its owner the machine had stopped eight minutes before it did.
  // ... AND NO PREPOSITION IN FRONT OF A STAMP THAT CARRIES ITS OWN (NEW-111-C): every instant this
  // card draws now opens with its day ("today at 14:47", "yesterday at 22:50", "on 12/18/2026 at
  // 00:31"), so an "at" of the sentence's own would read "It failed at today at 14:47" -- the
  // doubled preposition the page's own read line had. The sentence hands the stamp straight over.
  failedAt: (when: any) => "It failed " + when + ".",
  startedAt: (when: any) => "It started " + when + ".",
  lastRestarted: (when: any) => "Last restart requested " + when + ".",
  switchedOff: "Updates are turned off on your piercloud. Nothing installs until you turn them back on.",
  lastChecked: (when: any) => "Checked " + when + ".",
  // an earlier fix / pc-status/5: the security updates the piercloud installs by
  // itself, and the restart that finishes them in the window.
  patchTitle: "Security updates",
  // The secondary line under the card's one headline: the security patches install
  // by themselves, so they are a sentence and never a second headline beside a
  // pending update (owner report 2026-12-13).
  patchUpToDate: "Security updates are up to date. They install by themselves.",
  // THE RUN THE LINE DATES (main, 2026-12-20; the 23rd user walk): this line used to
  // read "Security updates install by themselves. Last run <t>." -- and "Last run" over
  // a card titled "Security updates" is the piercloud's OWN update check to every reader
  // who has one, so two pierclouds whose apt runs fell 2 h 11 m apart (07:40:51 against
  // 09:51:48) read as one of them stuck. The stamp is apt's: pc-tenant's
  // patch.last_success is the newest /var/lib/apt/periodic stamp, written by the DAILY
  // apt-daily and apt-daily-upgrade timers. So this sentence states the fact that is
  // about the system patches and nothing else, the run is DATED once (patchLastRun,
  // which names it), and the piercloud's own check has its own sentence
  // (releaseCheck, dated from the document's generated_at).
  patchSecondary: "System patches install by themselves.",
  // AND WHEN THERE IS NOTHING TO SAY, THE HEADING DOES NOT STAND ALONE (user walk 331,
  // 330-A, test 2026-12-24 17:45Z): with a run stamp this page CAN vouch for and a pass
  // timer it can read, the zero arm pushed neither sentence, so the card read
  // "Security updates" straight into the kernel line. The 2026-12-24 ruling removed
  // patchUpToDate from that arm (the pass has its own dated line) and left nothing in its
  // place; this is that sentence, and it claims the counts and nothing about a schedule.
  patchNone: "No security updates are waiting.",
  // ... AND WHEN, FROM THE MACHINE'S OWN TIMER (main's ruling 2026-12-24; lane updates-words,
  // user walk 299-B). The sentence above is true and undated, and it sat under the window's
  // "every day at 04:00 for 1 h" as if the two were one schedule. The packages install in
  // their own daily pass, and its clock is the slice's: server.js reads the
  // apt-daily-upgrade.timer units (pc-tenant #6468's drop-in is 07:30 UTC with a 30 minute
  // jitter; a slice before it keeps the distro's 06:00 with an hour), so the words are the
  // document's own schedule and never a constant in this file. installPassText is the one
  // place the clock becomes words, and the sentence below is the one place it is drawn.
  patchPass: (text: any) => "System packages install by themselves " + text + ".",
  // ONE FACT, ONE SENTENCE (user walk run 113, NEW-113-A, pier's own laptop slice, 2026-12-21
  // 14:58:38Z). This line said "System patches install by themselves. It has run, but the time
  // of the last run is not known." and, four lines under it, patchLastRunUnknown said "The last
  // system patch run happened, but the time of that run is not known." -- one run whose time is
  // missing, claimed twice in two vocabularies, on a card that dated the restart for updates to
  // the second four lines above. The run's own line (patchLastRun/patchLastRunUnknown) is the
  // one that NAMES the run and says what is missing, so this line keeps the half that is about
  // the patches and claims no time at all.
  // ONE SENTENCE FOR A WAITING COUNT (owner report 2026-12-18: "39 other updates
  // are waiting." on one piercloud and "121 security updates are waiting." on
  // another read as two vocabularies for one fact). They are two different
  // numbers from two different fields of the document -- apt's security archive,
  // and every upgradable package -- so the sentence NAMES which count it is and
  // then says what that means. The security ones install by themselves
  // (unattended-upgrades, which pc-tenant's baseline enables); the others are not
  // security fixes, and nothing installs them by itself. With automatic updates
  // off, the pledge is not made here: DETAILS draws patchUnattendedOff.
  patchWaiting: (count: any, security: any, unattended: any, nextRun: any = "", passOff: any = false, failedText: any = "") => {
    const one = count === 1;
    const head = String(count) + " " + (security ? "security update" : "other update") + (one ? " is" : "s are") + " waiting.";
    if (!security) {
      // ... AND WHAT HAPPENS TO THEM (main, 2026-12-20, pc-tenant #3482 item 2): the count
      // named what those packages are and stopped there, so the one line on the card with no
      // control behind it also had no next step. They are not installed by anything on the
      // machine: unattended-upgrades is enabled for the SECURITY origin only
      // (slice_baseline's 20auto-upgrades, Ubuntu's own 50unattended-upgrades default), and
      // the packages come with the release image a piercloud installs -- the same image whose
      // apply is what "an update" means here. No new button and no privileged work: the
      // sentence says where they come from and that nothing else moves them.
      return head + (one
        ? " It is an operating system package that is not a security fix. It comes with a new piercloud version."
        : " They are operating system packages that are not security fixes. They come with a new piercloud version.");
    }
    if (unattended === false) return head;
    // ... AND WHEN, INSTEAD OF "USUALLY WITHIN A DAY" (main, 2026-12-24, after pier read
    // "17 security updates are waiting. Your piercloud installs them by itself, usually
    // within a day" minutes after a pass that left all 17 behind). "Usually within a day" is
    // a rate, and a reader standing on the exception reads it as a fault. The window is
    // known -- it is the same daily pass whose clock this card already prints, turned into
    // the NEXT occurrence, in the reader's own zone (installNextText) -- so the sentence
    // names the run instead of promising an average. With no readable timer it makes no
    // promise at all: "by itself" is the fact, the hour is not invented.
    // ... AND A TRY THAT FAILED IS NOT A RUN STILL TO COME (main's word, 2026-12-24, off
    // pc-tenant #6798; his words, and his correction of the first cut of this arm). apt stamps
    // its install pass only when the run SUCCEEDED, so a failed morning leaves yesterday's
    // stamp and the pass runs again at the next start -- and the timer still runs the next
    // morning whatever happens, which "the next time your piercloud starts" hid. So: the try
    // that failed, named by the day it happened on (an older failure is never "this morning"),
    // then BOTH arms of what comes next -- the timer's own hour, and a restart sooner.
    // failedText is built by patchWaitingLines, which holds the document's zone and now; ""
    // is "no failed try this build can vouch for", and the arm above then promises as before.
    //
    // ... AND THE PASS THAT IS OFF IS NOT A PASS THAT WILL COME (main's package-door-reader,
    // 2026-12-24): with the timer disabled or masked, "Your piercloud installs them by
    // itself" promised an install that nothing on the machine would make, and so would any
    // promise about the next try. The count stays, the promise goes, and the sentence names
    // what is true. A timer this build could not READ draws the old sentence: "cannot tell"
    // is not "off", and silence there would be this card guessing.
    if (passOff === true) {
      return head + " Automatic installs are turned off on this piercloud, so nothing installs " + (one ? "it" : "them") + ".";
    }
    // ... AND NOTHING FASTER IS PROMISED (patch-hour-reader, 2026-12-24, measured). The first
    // cut ended "or sooner if your piercloud restarts", which is false: systemd advances the
    // TIMER's own stamp to the trigger time even when the service failed, a restart reads that
    // stamp (not apt's upgrade-stamp), and a restart plus a stop-and-start each ran the pass
    // zero more times. So a failed try is retried at the next elapse and nowhere sooner, and
    // the sentence says exactly that: the try that did not finish, then the ordinary next run.
    if (typeof failedText === "string" && failedText !== "") {
      return head + " " + failedText
        + (typeof nextRun === "string" && nextRun !== "" ? " The next one is " + nextRun + "." : "");
    }
    if (typeof nextRun === "string" && nextRun !== "") {
      return head + " " + (one ? "It installs " : "They install ") + nextRun + ".";
    }
    return head + " Your piercloud installs " + (one ? "it" : "them") + " by itself.";
  },
  // The severity of the pending security updates (an earlier fix, owner answer
  // F2/B1 2026-12-09): Canonical's own words for what each one fixes.
  //
  // THE CAP IS NOT IN THE COPY (main's ruling 2026-12-24; lane updates-words, the same family
  // as the window sentence). These lines used to end "so each update installs within the safe
  // default of 7 days" / "so they keep the safe default of 7 days", and no seven days a person
  // can feel ever ran: the cap is a PROJECTION the slice publishes (pc-tenant's
  // scripts/pc-release-update, security_cap_at, counted on unlocked running time), pc-control's
  // patchladder turns it into a quarantine date, and the executor that would act on that date
  // is pc-host #261, which has no code. The packages install in the daily unattended pass
  // whatever Canonical's priority says; the priority only made the projected cap stricter. So
  // the sentence states the fact the feed gives and stops, and the packages' own clock is
  // patchPass's, below.
  patchSeverity: (parts: any) => "By Ubuntu's own priority: " + parts + ".",
  patchSeverityUnread: "We could not read Ubuntu's priority list today, so this page cannot say how urgent these updates are.",
  patchSeverityUnnamed: (count: any) => (count === 1
    ? "1 update is not on Ubuntu's priority list."
    : String(count) + " updates are not on Ubuntu's priority list."),
  patchUnknown: "Your piercloud cannot check for security updates right now.",
  // ... AND WHAT IT DID (main, 2026-12-24): a pass that may only download is not a patch
  // run, and a run that installed nothing is not a fault either -- but a card that dates it
  // without saying which it was leaves the reader to guess, and the guess beside a waiting
  // count is "it failed". The pass's own history says which (server.js
  // install_found_nothing), and only then is the clause drawn.
  patchLastRun: (when: any, foundNothing: any = false) => "The last system patch run finished " + when
    + (foundNothing === true ? " and found nothing to install." : "."),
  // THE RUN WITHOUT ITS TIME (user-walk 2026-12-20: pier's card read "Last run
  // 4/3/2217, 9:05:30 AM" and "The last automatic update run finished 4/3/2217,
  // 9:05:30 AM"). A wrapped clock takes the instant away, never the fact: the
  // stamp is on the disk, so a periodic apt run DID happen, and the card says
  // that plainly instead of drawing a date nothing can vouch for (or, worse,
  // reading as "your updates never ran").
  patchLastRunUnknown: "The last system patch run happened, but the time of that run is not known.",
  // ... AND THE CHECK THE PERSON WAS ACTUALLY ASKING ABOUT (main, 2026-12-20): the
  // piercloud's own look for a new release. Its instant is the document's generated_at
  // -- every run of pc-release-update.service, hourly on a hosted slice, and the
  // timer's own tick is what a stuck check would stop -- so the two numbers a reader
  // can compare are named for what they are: system patches (daily) here, the
  // piercloud's version check there.
  // ... AND HOW LONG AGO IT WAS (user-walk run 67, NEW-67-A, 2026-12-20, tutto): the stamp was
  // "12:00:01 AM" and nothing around it said whether that was a minute or an hour before the
  // person opened the card, so a check the slice had stopped running read as a fresh one. The
  // instant stays whole and the age rides beside it in brackets, drawn from the same rule
  // (updateAge) and never invented: an unreadable instant, or one under a minute old, adds
  // nothing.
  releaseCheck: (when: any, age: any = "") => "Checked for a new piercloud version " + when
    + (age === "" ? "" : " (" + age + ")") + ".",
  // A CHECK THIS PAGE OPEN ASKED FOR, STILL PENDING (main's rule 4, 2026-12-23; see
  // server.ts's updateCheckAsk). It replaces the dated line for at most ten seconds, then the
  // dated line comes back -- which is why this sentence promises nothing beyond the ask and
  // names no release: "Checking…" is a fact about a question asked, and "up to date" is a
  // claim the answer makes.
  checking: "Checking for a new piercloud version…",
  // ... AND WHY THAT IS NOT A LIVE LOOK, where it is not (user-walk run 115, NEW-115-C, pier,
  // 2026-12-21). pier's card read "Checked for a new piercloud version 12/21/2026, 3:02:20 PM
  // (38 minutes ago)" in run 115 and "(17 minutes ago)" in run 114 -- one instant, two runs --
  // while the same card's own "This page last read your piercloud's updates at …" advanced on
  // every load and test/tutto's cards re-checked inside the run. The stamp was true and the
  // sentence was not false; it was INCOMPLETE, and incomplete in the one direction that matters:
  // the line dats the slice's own hourly run and says nothing about the look the page also makes,
  // which on pier was not answering at all (the console refused every read: platform.state
  // "unknown", reason "http"). A person reads a growing age over a moving read clock as a check
  // that has stopped, and the card never said why it would move on the hour.
  //
  // So the line under such a check says when the next one comes, which is what a person reading an
  // old stamp wants to know, and nothing about who was asked and what went wrong (main,
  // 2026-12-24). True of every piercloud: pc-release-update.timer carries OnCalendar=hourly.
  checkHourly: "Your piercloud checks once an hour.",
  // ... AND THE ONE ABOUT THIS PANE'S OWN READ (NEW-63-4): the slice's check is its updater's run and
  // can be an hour old on the card that most needs to say it read something (see pageReadLine).
  // ... AND THE INSTANT THAT FOLLOWS IT ALREADY OPENS WITH ITS OWN PREPOSITION (NEW-111-C): every
  // stamp on this card is the "today at 13:51" style now, so the "at" this sentence used to carry in
  // front of a bare clock would have read "at today at 13:51". The sentence shows the stamp as the
  // one style names it, and the sentence itself adds no second one.
  pageRead: (when: any) => "Last refreshed " + when + ".",
  patchUnattendedOff: "Automatic security updates are turned off on your piercloud.",
  patchBlacklist: "Your piercloud's update settings have changed: kernel updates may now install outside piercloud updates.",
  patchKernelSame: (kernel: any) => "It runs the kernel that comes with its piercloud version (" + kernel + ").",
  patchKernelDiffers: (running: any, release: any) => "It runs kernel " + running + ". Kernel " + release + " starts at the next full restart.",
  patchRebootKernel: "A kernel update is waiting. It comes with the next piercloud update.",
  // The restart a patch needs is drawn with the window it happens in, because the
  // slice's own patch restart is window-gated by design (scripts/pc-release-update's
  // patch_restart: "a patch restart waits for it"). It used to be the one sentence
  // on the card with nothing behind it (owner report 2026-12-17): a restart was
  // owed and the only controls were the update's own.
  patchRebootWindowAt: (when: any) => "An installed update needs a restart. It happens in your window (" + when + ").",
  patchRebootWindowNoWindow: "An installed update needs a restart. No window is set, so nothing restarts it until you set one below.",
  // ... AND IT WAITS FOR THE INSTALL TO FINISH (owner report 2026-12-17: the
  // sentence was on the card at 14:14:13Z while the converge for the same
  // release was still running). A restart is owed by an install, so while one
  // runs the card says that instead of standing the claim beside it.
  patchRebootAfterInstall: "An installed update needs a restart. Your piercloud is installing one now: the restart comes after it finishes.",
  // What waits if the reader does not press it (the setting is on, so the window
  // takes it; off, so nothing will, and the card says so rather than promising).
  restartOwedWindow: "If you do not, your piercloud restarts for it inside your window.",
  restartOwedNoWindow: "If you do not, nothing restarts it: no window is set, and updates wait for you.",
  // A PANE THAT COULD NOT DRAW ITSELF IS NOT AN EMPTY ONE (main, 2026-12-23, run 259): the page
  // that failed one load and came back six minutes later said nothing at all in between, over a
  // piercloud that was installing. These are the sentences that replace the blank: what this
  // page could not do, and the age of the answer it still has.
  paneNotDrawn: "This page could not draw your piercloud's updates just now. It is still reading them, and what it last read is above.",
  paneLastRead: (age: any) => "It last read your piercloud " + age + ".",
  paneNeverRead: "It had not read your piercloud's updates before this.",
  paneJustRead: "less than a minute ago",
  // THE UPDATE THAT IS IN PLACE OVER A CHAIN THAT DID NOT TAKE (lane
  // card-restart-truth, the standing BYOH canary slice-45925eed85f5, release
  // 0.3.166002, 18:27Z: the converge went green, PCREL-BOOT-INSTALL faulted at
  // reason=efivar-default, and the card went on promising "Restart your piercloud
  // to finish it" over a chain that was not installed). The update IS in place --
  // the converge installed it against the live root -- and this piercloud keeps
  // starting the chain it is on, so there is nothing to press. The chain's own
  // sentence between these two lines is the updater's (boot_chain.detail, drawn
  // verbatim), because it is written where the fact is recorded and a second
  // author here would be a second thing this card and /pc-update/ could disagree
  // about.
  chainInPlace: "The update is in place.",
  // ... AND WHAT RUNS, WHERE THE CHAIN NAMED IT (user walk run 113, NEW-113-B). chainInPlace is
  // the sentence for a release the card cannot compare with its boot chain; where the chain's
  // own record names the release this piercloud RUNS, the lead says so and nothing has to be
  // inferred from an update the card also said was done.
  chainRuns: (version: any) => "Version " + version + " is running.",
  // The close of that block, in the one question a person has left: do I have to do something?
  // A chain the updater refused or could not install is not re-armed by a restart (the release
  // is applied) and the NEXT release carries a new one, so the answer is nothing at all -- and
  // it is said, because a card that stops after the fault leaves the person holding it.
  chainNothingToDo: "Nothing here is for you to do: the next update brings the new boot chain again.",
  // WHAT THE RESTART IS FOR (main's ruling, 2026-12-21, off run 113's NEW-113-B). "Ready to
  // restart 0.3.194001" over a release the card has just said it runs names a version and no
  // purpose: a person reads it as the update not being finished. Where the release's chain WAS
  // installed (boot_chain.outcome "armed") the restart is exactly the act that starts it, and
  // the card says so in one sentence. Where the chain did not take, no restart is offered at
  // all (updateRestartCannotFinish) and this sentence is never drawn.
  restartChainPurpose: (version: any) => "Restart to start on the new boot chain of " + version + ".",
  // THE ONE ACT THE CARD HAS NO TAP FOR (BYOH canary, 2026-12-19, lane canary-ux,
  // measured by lane byoh-canary-h on 0.3.169002). A release's own boot chain is armed
  // only after the tenant approves it with their passkey, and that ceremony lives on
  // the piercloud's own page (approvalPageURL, https://id.<alias>.piercloud.net/
  // pc-update/). This card drew the chain's states it has a button for -- fault,
  // refused, did-not-take -- and said NOTHING about the one that waits for the person,
  // so the product's own door led to a page that showed no approval and no link to it.
  // The approval is a link, never a button here, for the same reason every offer is:
  // the passkey is the piercloud's own ceremony (ADR 2026-12-17).
  // NOT "The update is installed": the chain gate stands before anything is installed
  // (NEW-119-A, pier, user-walk run 119: the card claimed an install the ring said never
  // happened while the slice ran the old release).
  chainAwaiting: "The update is not installed yet, and its new boot chain is waiting for your approval.",
  chainAwaitingNext: "Your piercloud does not put new boot files in place behind your back: approve them with the passkey that unlocks it, on its own page, and the next restart starts them.",
  chainRetries: "The next update tries the new boot chain again.",
  // The skipped hop: an earlier attempt that did not install, while a later one runs. It is not
  // the card's subject and not a headline a reader can mistake for the current one -- AND IT IS
  // NOT A FRAGMENT EITHER (NEW-63-3 / NEW-58-D, user-walk runs 58, 63 and 64, tutto and test,
  // 2026-12-20). This was a <details> whose summary read "An earlier attempt did not install.":
  // no release, no instant, no reason, collapsed, and drawn at the very bottom of the pane, so it
  // read as a piece of something that had not loaded. On tutto it REPLACED, within four minutes,
  // a line that did name "The update to version 0.3.179 did not install (12/20/2026, 6:48:58 PM)",
  // and on test the whole failure block became this one sentence the moment "Preparing 0.3.183"
  // appeared -- the version, the time and the reason of the attempt that failed disappeared
  // exactly when a new attempt started. Main's ruling: they stay on the card until a later
  // attempt SUCCEEDS. This sentence carries the release and the instant; the record's own
  // sentence is drawn under it as the reason.
  lastFailedSuperseded: (version: any, when: any) => "An earlier attempt to update to version " + version
    + " did not install" + (when === "" ? "" : " (" + when + ")") + ".",

  // THE RESTART SENTENCE NAMES ITS WINDOW (lane stale-dates, 2026-12-22; main's ruling). It read
  // "The last service restart for updates ran 12/20/2026, 4:00:52 AM." over a piercloud that
  // restarted at 15:01:39Z the same day to finish 0.3.207001 (user walk run 160, Pier's own laptop
  // slice). The fact is the document's patch_restart and its one writer is scripts/pc-release-update's
  // patch_restart(), which fires for the restart the tenant's WINDOW runs for their own packages --
  // a userspace soft-reboot, or needrestart's services -- while the restart that finishes a RELEASE
  // update is do_restart() and leaves last_result {action: "restart"} instead. So the instant was
  // right and the name was wrong: "for updates" reads as the last restart that finished an update.
  // The console prints the same fact as "Last restart in your update window", and both surfaces now
  // say the one phrase, so a person reading either knows WHICH restart they are being told about.
  // The kind is still read (and still the same closed vocabulary) but it no longer changes the
  // sentence: a services restart and a userspace reboot are one fact about one window, and the
  // console's own row is where the kind's tail is drawn.
  patchRestart: (_kind: any, when: any) => "The last restart in your update window was " + when + ".",
  patchRestartFailed: (when: any) => "The last restart in your update window (" + when + ") did not finish. We'll try again in your next window.",
};
const UPDATE_DAY_LABEL: Record<string, any> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const UPDATE_MINUTES = [60, 120, 180, 240, 360, 480, 720];

// minuteChoices is the preset list, plus the document's own length when it is not
// one of them (a window the root tool wrote at 90 minutes must show 90, not the
// select's first option).
function minuteChoices(minutes: any = undefined) {
  const list = UPDATE_MINUTES.includes(minutes) ? UPDATE_MINUTES : [...UPDATE_MINUTES, minutes].sort((a, b) => a - b);
  return list;
}

// A day, in milliseconds: the most a clock that is merely SLOW (un-synced at
// boot, one NTP step behind) can be out and still be describing the same run.
// Anything further ahead than this is not a slow clock, it is a wrong one.
const WHEN_AHEAD_MAX_MS = 24 * 3600 * 1000;

// updateWhen is the instant one stamp names, in the reader's own locale, or ""
// when this page will not print it. Two instants are refused: one that does not
// parse, and one MORE THAN A DAY AHEAD of the reader's clock -- pier's card
// printed "Last run 4/3/2217, 9:05:30 AM" twice from a guest kernel that wrapped
// its clock into that year (pc-tenant #3333), and a page that draws a year 200
// years away tells a person their machine is not patched when nothing is wrong
// with it. The reader's clock is the one this page can compare against: the
// slice's own is the thing that lied. The slice-side half of this guard is
// scripts/pc-release-update's last_apt_success, which does not publish such an
// instant at all (it publishes last_success_untrusted instead).
// THE TREE'S ONE WINDOW OF TRUSTED INSTANTS (pc-tenant #3482 item 3, 2026-12-20): an instant
// before the build epoch or at 2100 and later is not a reading any clock on this tree can
// vouch for, whichever surface prints it. The two walls are pc-tenant's own
// (agent/cmd/pc-install/clock.go's clockCeiling and 2026-01-01 build epoch), and #3445's
// home-down page applies them to every stamp it draws. The comparison below against the
// READER's clock cannot see this class: pier's card printed "Last run 4/3/2217, 9:05:30 AM"
// and "2/10/2122, 12:41:45 PM" from a boot whose clock had wrapped, and the writer and the
// reader were the same wrong clock within a second of each other -- no reading of one wrong
// clock can tell that it is wrong, only a wall outside it can.
const WHEN_FIRST_MS = Date.UTC(2026, 0, 1);
const WHEN_LAST_MS = Date.UTC(2100, 0, 1);

// ONE INSTANT, ONE READING (lane card-clock, user-walk run 250's NEW-250-B, 2026-12-23).
// A stamp with no zone is UTC, and that is not a guess: every writer on this tree emits
// RFC3339 UTC -- pc-status/5's apt_last_success, scripts/pc-release-update's iso(),
// pc-tenant's own UTC().Format(time.RFC3339) -- so a stamp that lost its trailing "Z" on
// the way here still names those digits in UTC. `Date.parse` reads a zoneless date-time as
// the READER's zone instead, which turns "2026-12-23T07:45:07" into an hour that never
// happened for a reader in Europe/Rome and into a different wrong hour for every other
// reader, one surface at a time. Reading it as UTC is also what keeps an OLDER slice
// readable: whichever form arrives, the card prints the reader's zone from the one helper
// below, and no surface has to trust the shape of the bytes to know whose clock they are.
const WHEN_ZONELESS = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

export function updateInstant(value: any = undefined) {
  if (typeof value !== "string") return NaN;
  const text = value.trim();
  if (text === "") return NaN;
  return Date.parse(WHEN_ZONELESS.test(text) ? text.replace(" ", "T") + "Z" : text);
}

// ... AND ONE STYLE FOR EVERY INSTANT THIS PAGE DRAWS (user-walk run 111, NEW-111-C, test AND tutto,
// 2026-12-21T13:17Z). The card put three instants on one screen in two formats -- "Updated to 0.3.193
// today at 13:51" (24-hour, updateNewsWhen), "Checked for a new piercloud version 12/21/2026, 2:18:32
// PM" and "This page last read your piercloud's updates at 12/21/2026, 2:18:44 PM" (this function's
// browser locale string) -- and two of them dated the same act, a check, so one fact was told twice
// in two alphabets, seconds apart, and only the second moved. The card now speaks the ONE style a
// person says out loud, the news line's ("today at 13:51", "yesterday at 13:51", the day itself once
// it is older), so no two lines of it can read as two accounts of one minute. What is NOT shared is
// the walls: an instant this page may not print is still refused here, before any naming.
export function updateWhen(value: any = undefined, now: any = undefined) {
  const parsed = updateInstant(value);
  if (!Number.isFinite(parsed)) return "";
  if (parsed < WHEN_FIRST_MS || parsed >= WHEN_LAST_MS) return "";
  const clockNow = Number.isFinite(now) ? Number(now) : Date.now();
  if (parsed - clockNow > WHEN_AHEAD_MAX_MS) return "";
  return updateNewsWhen(parsed, clockNow);
}

// UPDATE_CHECK_DAY_MS is when the release check's own instant starts needing its day named.
//
// THE DAY WORD IS FOR A CHECK A PERSON COULD HAVE LOST TRACK OF, NOT FOR ONE AN HOUR OLD (main,
// 2026-12-24; user walk run 350-A, test's home and 30-card at 00:04Z): the card read "Checked for a
// new piercloud version yesterday at 23:27 (37 minutes ago)." Every word of it was true -- the
// check was at 23:27 and it was yesterday -- and it reads wrong at half past midnight, where
// "yesterday" is the same evening the reader is still in. Under twelve hours the clock IS the
// date, and the age beside it (updateAge) is what says how fresh the look is; from twelve hours the
// day is named the way every other instant on this card names it (updateNewsWhen).
const UPDATE_CHECK_DAY_MS = 12 * 3600 * 1000;

// updateCheckWhen is the instant the release check line draws, and it is the ONE composer for it:
// "Checked for a new piercloud version at 23:27 (37 minutes ago)." under twelve hours, and the day
// word after that. The walls are updateWhen's, unchanged and read here rather than copied: an
// instant this card may not print is refused before any naming, and a value with no instant gets
// no clock.
//
// THE WORD "AT" IS WHAT MAKES IT A TIME (main, 2026-12-25; user walk run 366-A, test at 04:24Z and
// tutto mid-install). The twelve-hour arm printed the bare clock right after the word "version",
// so three loads running read "Checked for a new piercloud version 05:28." -- a sentence a person
// can only read one way: that the product checked for version 05:28. It is the first line of the
// Updates card. "At 05:28" cannot be a release number, so the sentence says it, and the age
// beside it says how fresh the look is. THE DAY WORD STAYS AWAY UNDER TWELVE HOURS (2026-12-24's
// ruling above, and it still holds): "at" is the smallest word that fixes the reading without
// bringing back "yesterday" for a check 37 minutes old.
//
// THE OTHER DRAWER OF THIS SENTENCE SAYS IT THE SAME WAY (pc-tenant's Pi Roam updates page,
// update_page.html: "at 15:08" under twelve hours, the day word after that). One sentence, one
// style, whichever page a person opens.
export function updateCheckWhen(value: any = undefined, now: any = undefined) {
  const when = updateWhen(value, now);
  if (when === "") return "";
  const parsed = updateInstant(value);
  // updateWhen vouched for this instant (its own walls), so an unreadable one cannot reach here;
  // where it somehow does, its words stand rather than a clock this file cannot draw.
  if (!Number.isFinite(parsed)) return when;
  const clockNow = Number.isFinite(now) ? Number(now) : Date.now();
  if (clockNow - parsed < UPDATE_CHECK_DAY_MS) return "at " + updateClock(new Date(parsed));
  return when;
}

// --- the update that happened (owner report 2026-12-18 20:17Z, pier-laptop) ---
//
// Pier opened this page fifteen minutes after his piercloud went 0.3.145001 ->
// 0.3.147001 and read "Your piercloud runs version 0.3.147001." twice: nothing on
// the page said an update had happened. The document holds three records of one,
// and updateNews reads all three, in the order the slice keeps them:
//   - updated, the restart's own record of the boot that closed its countdown
//     (written only when the update was approved on the piercloud's own page);
//   - last_result.outcome "applied", the apply that converged, before any restart
//     (a release the platform installs writes no updated record at all);
//   - last_result.action "restart" for a release this piercloud runs now, with no
//     restart owed: the restart that finished it, which is the shape pier-laptop
//     had.
// A record naming another release is history (the slice does not run it), and an
// update older than the updater keeps its own record (pc-tenant's 72 h) is not
// news. The "from" release is named only when the document names one: the
// countdown carries it, and the record a finished update leaves does not.
const UPDATE_NEWS_KEEP_MS = 72 * 3600 * 1000;

// updateClock is 24-hour local time, the way the owner's own example reads
// ("today at 21:02"), never the browser's locale guess.
function updateClock(at: any) {
  if (at === null || typeof at !== "object") return "";
  return String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0");
}

// readerTimes puts the times inside a story's sentences on the READER'S clock (main's ruling,
// 2026-12-24, user walk run 321). The story is composed where the reader's zone is unknown, so it
// names one: "18:40 UTC", "24 Dec 2026, 00:00 UTC", "at 04:00 (Europe/Rome)". The last keeps its
// name unless the reader is in that zone. pc-tenant's update page and its Settings > Updates line
// follow the same rule.
const STORY_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function readerTimes(text: string, now: any = Date.now()) {
  const said = text.replace(/(?:\b(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}), )?\b(\d{2}):(\d{2}) UTC\b/gu,
    (whole: string, day: any, month: any, year: any, hour: any, minute: any) => {
      if (day === undefined) return utcHourHere(hour + ":" + minute, now);
      if (!STORY_MONTHS.includes(month)) return whole;
      const at = Date.UTC(Number(year), STORY_MONTHS.indexOf(month), Number(day), Number(hour), Number(minute));
      return updateNewsWhen(at, now).replace(/^on /u, "");
    });
  return said.replaceAll(" (" + browserZone() + ")", "");
}

// utcHourHere is a UTC hour of the day ("07:30") on the reader's clock today.
function utcHourHere(hour: string, now: any = Date.now()) {
  const day = new Date(now);
  return updateClock(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(),
    Number(hour.slice(0, 2)), Number(hour.slice(3, 5)))));
}

// zoneLine names the reader's zone once per card, where the card shows a time. The console's
// Updates card says the same sentence (pc-control static/removal-time.js).
export function zoneLine() {
  return "Times are in your time zone, " + browserZone().replaceAll("_", " ") + ".";
}

function dayStart(ms: any) {
  const at = new Date(ms);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

// updateNewsWhen names the instant the way a person says it: "today at 21:02",
// "yesterday at 21:02", and the day itself once it is older than that.
//
// THE DAY IS NAMED, NOT NUMBERED (user-walk, carried item on pier's card, 2026-12-22;
// NEW-155-B). The third arm printed the browser's own numeric date -- pier's card read
// "The last service restart for updates ran on 12/20/2026 at 04:00" -- and a numeric date
// in that order is ambiguous by construction: the same sentence names 12 December in one
// house and 20 December in another, on the card whose OTHER two arms already say their day
// out loud ("today", "yesterday"). Every instant this arm draws rides it: the release
// check, the news line and the restart line, so one fix and no second alphabet. The clock
// is the card's own (updateClock, 24-hour, reader's zone): the locale picks the ORDER of
// the day, the month and the year, and never whether the reader can tell them apart.
export function updateNewsWhen(at: any, now: any = Date.now()) {
  const when = new Date(at);
  if (!Number.isFinite(when.getTime())) return "";
  const days = Math.round((dayStart(now) - dayStart(at)) / 86400_000);
  const clock = updateClock(when);
  if (days === 0) return "today at " + clock;
  if (days === 1) return "yesterday at " + clock;
  return "on " + when.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })
    + " at " + clock;
}

export function updateNews(view: any = undefined, now: any = Date.now()) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  // An install under way, an offer that waits, a failure and a document this
  // build could not read are each their own subject: none of them is news about
  // the update before this one.
  if (view.state !== "up_to_date") return null;
  // "UPDATED TO 0.3.170." IS NOT NEWS WHILE 0.3.175 WAITS (user-walk 2026-12-20, run 29,
  // V1): the platform's offer is a fact about the release this piercloud would move to,
  // and the card read that line as "you are current". The offer draws itself
  // (updateAnswer), and the news about the update before it stays in the record.
  if (platformOffer(view) !== "") return null;
  // ... AND NEITHER IS IT NEWS WHILE THE PLATFORM SAYS A MOVE IS RUNNING (run 56, NEW-56-1):
  // "Updated to 0.3.170 today" under "updating to 0.3.182" is the update before this one
  // talking over the one in flight.
  if (platformUpdating(view) !== null) return null;
  const running = typeof view.running === "string" ? view.running : "";
  if (running === "") return null;
  const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  const updated = view.updated !== null && view.updated !== undefined && typeof view.updated === "object"
    ? view.updated : null;
  let at = "";
  let summary = "";
  // WHICH RECORD THE SENTENCE'S INSTANT CAME FROM, because its "from" must come from
  // that same one (user walk run 83, NEW-83-B, tutto, 2026-12-21). The finished update
  // is written when a restart SPENDS the countdown, so between the apply and the
  // restart `updated` is still the PREVIOUS update's record; the instant below is
  // then last_result's. Taking the "from" from `updated` regardless paired a fresh
  // apply with an older update's from, and tutto's card read "Updated to 0.3.186 today
  // at 06:17, from 0.3.170" over a slice the same card had said ran 0.3.175
  // thirty-nine minutes earlier -- 0.3.170 being what the update BEFORE it came from.
  let instantFromFinished = false;
  if (updated !== null && updated.version === running) {
    // "UPDATED TO" IS A CLAIM ABOUT THE BOOT, and pc-tenant's own page makes it
    // for one word only: chain "confirmed" (the chain this piercloud came from
    // carried a different carrier, so the equal digest is the proof). A record
    // that cannot prove it, and a record an older updater wrote with no word at
    // all, say what RUNS instead -- and no weaker record steps in to claim the
    // update those two records are about.
    if (updated.chain !== "confirmed") return null;
    at = updated.at;
    instantFromFinished = true;
    summary = typeof updated.summary === "string" ? updated.summary : "";
  } else if (last !== null && last.version === running && last.outcome === "applied") {
    at = last.at;
  } else if (last !== null && last.version === running && last.action === "restart"
    && (last.outcome === "restarting" || last.outcome === "restarted") && view.restart_owed !== true) {
    at = last.at;
  }
  const then = typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(then)) return null;
  const age = now - then;
  if (age < -60_000 || age > UPDATE_NEWS_KEEP_MS) return null;
  const restart = view.restart !== null && view.restart !== undefined && typeof view.restart === "object"
    ? view.restart : null;
  // The release it came from, FROM THE RECORD THE INSTANT CAME FROM: the finished
  // update's own name for the sentence it dates (it is the record a restart leaves
  // behind), the countdown's while that is the one still standing -- pc-tenant serves
  // it on the countdown for exactly this window (its #4032). A record that names no
  // from, and one from an updater older than the field, claims none: the card says the
  // version without one rather than naming a release nobody recorded.
  const namedFrom = instantFromFinished && typeof updated.from_version === "string" && updated.from_version !== ""
    ? updated.from_version
    : restart !== null && typeof restart.from_version === "string" ? restart.from_version : "";
  const from = namedFrom;
  return { text: UPDATE_COPY.updatedNews(running, updateNewsWhen(then, now), from), at, summary };
}

// restartNews is the sentence for the restart that FINISHED an update, drawn where the card's news
// cannot prove the install took (updateNews's finished-update arm needs chain "confirmed").
//
// MEASURED (user walk run 160, Pier's own laptop slice, 2026-12-22 15:10Z): the slice installed
// 0.3.207001 at 14:44:14Z and restarted into it at 15:01:39Z, and the card said "Your piercloud is up
// to date / runs version 0.3.207001" with no line about either. Its document's last_result is
// {action: "restart", outcome: "restarted", version: "0.3.207001", at: the instant it was asked} —
// the record pc-release-update's do_restart writes and settle_restart settles (the boot that followed
// came up on that release) — so the card can say what happened in the reader's own words.
//
// WHAT IS NOT A RECORD, and each of these is a claim the card may not make: a restart still owed
// (restart_owed true: the update is not finished), a record about a release this piercloud does not
// run (history), an outcome this build does not know, an instant no clock can vouch for, an instant
// more than a day ahead of the reader's clock, and an update older than the news' own keep window.
export function restartNews(view: any = undefined, now: any = Date.now()) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  if (view.restart_owed === true) return null;
  const running = typeof view.running === "string" ? view.running : "";
  const last = view.last_result !== null && view.last_result !== undefined && typeof view.last_result === "object"
    ? view.last_result : null;
  if (running === "" || last === null) return null;
  if (last.action !== "restart" || last.version !== running) return null;
  if (last.outcome !== "restarting" && last.outcome !== "restarted") return null;
  const then = typeof last.at === "string" ? Date.parse(last.at) : NaN;
  if (!Number.isFinite(then)) return null;
  const age = now - then;
  if (age < -60_000 || age > UPDATE_NEWS_KEEP_MS) return null;
  return { text: UPDATE_COPY.restartedNews(running, updateNewsWhen(then, now)), at: "", summary: "" };
}

// updateVersionLines is every sentence the card opens with about the release it
// runs: the news first, then exactly ONE line naming that release. It used to
// draw both UPDATE_COPY.running and UPDATE_COPY.upToDate for an up-to-date
// piercloud with no offer, so "Your piercloud runs version 0.3.147001." was
// printed twice (the same report).
// runningOf is the release a document says it runs, or "" (the one read of that field, so every
// helper below asks it the same way).
export function runningOf(view: any = undefined) {
  return view !== null && view !== undefined && typeof view === "object" && typeof view.running === "string"
    ? view.running : "";
}

// versionView is the document the RELEASE LINE is drawn from, and it exists because that line is the
// one thing this card could lose in silence (main's ruling, 2026-12-23; user walk run 216's NEW-216-C:
// tutto's /settings/updates painted its "Your piercloud" pane with every block present and "Your
// piercloud runs version 0.3.217." absent, on 1 load in 4).
//
// THE CARD ALWAYS SHOWS THE VERSION THAT IS RUNNING, AND WHEN IT CANNOT READ IT, IT SAYS SO. The line
// comes from the document's running, and the pane paints whatever document the read returned: a record
// caught mid-rewrite that still parses, a document an older tool wrote, one the platform could not
// fill. Every other block renders from facts that paint carries, so the loss is exactly the version
// line -- and the reader's one question of this card is what their piercloud runs.
//
// So this paint's document is used where it names the release; otherwise the LAST document this pane
// could vouch for names it (the same one the rewritten arm already draws), with this paint's own facts
// winning everywhere else; and where neither names it, versionUnreadable says so rather than dropping
// the line.
export function versionView(view: any = undefined, known: any = undefined) {
  if (runningOf(view) !== "") return view;
  const last = runningOf(known);
  if (last === "") return view;
  const current = view !== null && view !== undefined && typeof view === "object" ? view : {};
  return { ...known, ...current, running: last };
}

// versionUnreadable answers whether NEITHER document this pane holds names the release: the one state
// in which the card must say it cannot read the version rather than draw the rest and leave the reader
// to notice what is missing.
export function versionUnreadable(view: any = undefined, known: any = undefined) {
  return runningOf(view) === "" && runningOf(known) === "";
}

export function updateVersionLines(view: any = undefined, now: any = Date.now()) {
  if (updateStory(view) !== null) return [];
  const lines = [];
  // ONE LINE ABOUT THE UPDATE THAT HAPPENED, AND AT MOST ONE (main, 2026-12-22). A restart the boot
  // settled over the release this piercloud RUNS is the record of the update that finished, and it
  // outranks the news: the news' own arms answer "when did this piercloud last take an update?", and
  // this one names the act and its instant — the shape Pier's own laptop slice was in on 2026-12-22
  // (0.3.207001 installed at 14:44:14Z, restarted into at 15:01:39Z) with nothing on the card about
  // either. Where no such record stands, the news is the sentence, exactly as before.
  const restarted = restartNews(view, now);
  const news = updateNews(view, now);
  if (restarted !== null) lines.push(restarted);
  else if (news !== null) lines.push(news);
  const running = runningOf(view);
  if (running === "") return lines;
  const offers = Array.isArray(view.offers) ? view.offers : [];
  // THE SAME RELEASE FACT, AND THE PLATFORM'S OFFER STANDS AGAINST IT (run 29, V1): an
  // offer the slice has not staged is still an offer, and "the current release" over it is
  // the sentence the walk measured ("Your piercloud runs version 0.3.170. It is up to
  // date.") while the door drew 0.3.175 with a live approval. The bare "runs version"
  // line is true of both and stays.
  // THE RELEASE IS NAMED ONCE, EVEN BESIDE ITS OWN NEWS (user walk 2026-12-20, run 41,
  // test and tutto on 0.3.175): the news "Updated to 0.3.175 today at 15:54, from
  // 0.3.170." already names the release that runs -- updateNews answers about no
  // other one -- so the sentence under it opened with the same number again and the
  // card said the release twice in a row. The line stays, because it carries one
  // fact the news does not (the operating system packages are a separate thing, which
  // is what stopped a count of waiting packages contradicting an "up to date" beside
  // it), and the number is left to the line that already has it. An offer the slice
  // has staged is the same rule: no line under the news says it again.
  // ... AND THE RESTART LINE IS THE SAME RULE: it names the release, so the line under it does not.
  const namedByNews = news !== null || restarted !== null;
  // AN UPDATE THAT WENT BACK IS NOBODY'S "CURRENT RELEASE" (user-walk run 48, NEW-1: the
  // card said "runs version 0.3.178009, the current release" over a chain that boots
  // 0.3.175008). The record is the updater's, and while it stands this line says only
  // what runs -- which updateFellBackLine says in full.
  const fellBack = updateFellBack(view) !== null;
  // ... AND NEITHER IS A RUN THAT ENDED WITHOUT APPLYING THE OFFER WHERE NO PRESS CAN HELP (NEW-81-B):
  // the sentence this card draws for it carries the pledge "your piercloud still runs version X", so
  // a release line above it would name one version twice on one card -- the duplicate this function
  // already deleted once. An ending the card still offers a press for keeps its release line, because
  // the offer block below names that version and the card's own line is where it says what runs.
  const runEnded = runEndedNotInstalled(view) !== null;
  // ... AND A MOVE THAT IS RUNNING IS NOBODY'S "CURRENT RELEASE" EITHER (run 56, NEW-56-1):
  // the console held 0.3.175 to 0.3.182 while this line said the piercloud runs the
  // current release.
  // ... AND NEITHER IS A BOOT CHAIN WAITING FOR A PASSKEY (user walk run 99, NEW-99-A, pier,
  // 2026-12-21): the release is installed and the half of the update that starts the machine is
  // not in force -- the document's own chain_unapproved word, or a boot_chain arm waiting for
  // the owner's passkey. Such a piercloud is not current, so the one claim this line may make is
  // the release that runs (UPDATE_COPY.running), and nothing about being current.
  const chainWaiting = view.state === "chain_unapproved" || updateChainAwaitingApproval(view) !== null;
  // ONE VERSION, AND IT IS THE ONE THIS PIERCLOUD RUNS (owner ruling 2026-12-21 02:16Z:
  // "The card shows ONE version. booted stays only as a fault detector"). The second
  // sentence v0.2.44 grew here -- the release the boot chain starts from -- is deleted and
  // nothing replaces it: an up-to-date document says the current release, a fallback says
  // what did not take (updateFellBackLine) and stands aside, and every other state says
  // what runs.
  // ... AND NEITHER IS A READ THAT DID NOT HAPPEN (lane offer-early, 2026-12-22; user-walk run 202,
  // NEW-202-A). Measured on tutto and test at 22:41-22:44Z while the console was already offering
  // 0.3.212 ("Version 0.3.212 is ready for your approval", from 22:40:51Z): both cards, Settings ->
  // Updates and progress read "runs 0.3.211 / up to date". This reader's console read is bounded at
  // 2 s and answers "unknown" when it fails, and the claim below was drawn from
  // platformOffer === "" ALONE -- so a read that FAILED was drawn exactly like the console's own
  // "there is nothing for you". "the current release" and "up to date" are claims about the whole
  // piercloud; a page that has not heard from the console has not earned them.
  // ... AND THE GATE IS THE HOSTED ARM'S ALONE: a piercloud on a machine of the person's own is
  // not offered the platform's release at all (pc-tenant #3418), so its document IS the reader of
  // truth and "up to date" there is a fact about its own chain, never a claim about a console read
  // that was never made (view.own_machine, the same word checkWhyLine branches on). A view with no
  // platform member is the document-only shape (platformPresent says why this is unreachable in
  // production), and it keeps the sentences it always had.
  const text = view.state === "up_to_date" && offers.length === 0 && platformOffer(view) === ""
    && (platformAnswered(view) || !platformPresent(view) || view.own_machine === true)
    && platformUpdating(view) === null && !sliceInstallRunning(view) && !fellBack && !runEnded
    && !chainWaiting
    ? (namedByNews ? UPDATE_COPY.upToDateNews : UPDATE_COPY.upToDate(running))
    : (namedByNews || fellBack || runEnded ? "" : UPDATE_COPY.running(running));
  if (text !== "") lines.push({ text, at: "", summary: "" });
  return lines;
}

// releaseCheckLine is the piercloud's OWN version check, dated (main, 2026-12-20).
// generated_at is the instant the updater's last run wrote its document, so it is the
// one fact that dates the check itself: without it the card could say what this
// piercloud runs and what it will run, and nothing about whether anything was still
// looking -- which is how two pierclouds whose DAILY apt runs fell 2 h 11 m apart read
// as one stuck release check. It is drawn the way every other instant on this page is
// (updateWhen), so a stamp no clock can vouch for (the wrapped apt clock, a document
// from an older tool) draws NO check rather than a date, and a document that carries no
// stamp invents none.
export function releaseCheckLine(view: any = undefined, now: any = Date.now()) {
  // THE CHECK, AND NOT THE DOCUMENT'S LAST WRITE (user-walk run 69, NEW-68-A, 2026-12-21).
  // This line drew the updater's generated_at, so on tutto and test it read "Checked for a
  // new piercloud version 1:00:04 AM" from 00:00:04Z until the next hourly run, while the
  // attempt beside it failed at 00:16:10Z and a retry started at 00:21:41Z -- the hour's
  // rewrite of the document claimed as an hour's worth of checks. checked_at is WHEN THIS
  // CARD'S QUESTION WAS REALLY ANSWERED (server.ts's updateIntentCheckedAt): the platform's
  // own answer to "is there a new piercloud version", read on this page's own behalf, and
  // its age said out loud beside it.
  //
  // generated_at is the fallback and never the subject: a piercloud whose releases are its
  // own (own_machine) and a platform that did not answer leave the slice's own hourly run as
  // the only check there was, and that is still a true date.
  const own = view !== null && view !== undefined && typeof view === "object" && typeof view.checked_at === "string"
    ? view.checked_at : "";
  const stamp = own !== "" ? own
    : view !== null && view !== undefined && typeof view === "object" && typeof view.generated_at === "string"
      ? view.generated_at : "";
  const checked = stamp === "" ? "" : updateCheckWhen(stamp, now);
  return checked === "" ? "" : UPDATE_COPY.releaseCheck(checked, updateAge(stamp, now));
}

// releaseCheckDrawn is the line the card draws for the check itself, and the order of the two facts
// is the rule: releaseCheckLine's dated fact wherever the page has one, and the pending ask
// (UPDATE_COPY.checking, for at most UPDATE_CHECK_BOUND_MS -- the bound is server.ts's, so no clock
// in this file can keep "Checking…" on the page) only where it has nothing else to say about the
// check (main's rule 4, 2026-12-23; the order is user walk 229's, NEW-229-A).
export function releaseCheckDrawn(view: any = undefined, now: any = Date.now()) {
  // A PAGE THAT HAS A DATED CHECK DRAWS IT, WHATEVER THE ASK IS DOING (user walk 229, NEW-229-A,
  // 2026-12-23, tutto, 5 settled reads over ~12 min). The asking word stood over the answer it was
  // asking about: the card read "Checking for a new piercloud version…" one line above "Version
  // 0.3.223 was withdrawn, so there is nothing to approve…" and never printed the dated line at all,
  // so the page never said when it last checked. "Checking…" is what a page says when it has nothing
  // else to say about the check; an answer is that something. server.ts draws the same line in the
  // same state (updateCheckAnswered), and this is the half that cannot be lost in a bundle whose
  // reader is older than the state it was handed.
  const dated = releaseCheckLine(view, now);
  if (dated !== "") return dated;
  if (view !== null && view !== undefined && typeof view === "object" && view.checking === true) {
    return UPDATE_COPY.checking;
  }
  return "";
}

// checkWhyLine is ONE sentence saying why the check line above is not a live look at the
// platform, or "" where it is one (user-walk run 115, NEW-115-C). It is the second half of
// releaseCheckLine's fact and it has the same rule: it claims nothing the view does not carry.
//
//   - no dated check at all: nothing here -- the missing line is already the fact;
//   - the console ANSWERED this page (platformAnswered): checked_at is that answer's instant, so
//     the line IS the look and nothing is added. (An answer that has gone stale while later reads
//     failed is still the last answer the console gave, dated with the moment it was read: that is
//     what "Checked … (N minutes ago)" means, and this file says nothing it cannot vouch for.)
//   - every other piercloud, hosted or on a machine of the person's own: the instant is its own
//     hourly run, and the sentence says how often that is, so an old stamp is not read as a check
//     that stopped.
export function checkWhyLine(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  // THE LINE ABOVE, NOT A STAMP OF MY OWN (maintainer pass on this branch): releaseCheckLine refuses
  // a stamp no clock can vouch for (updateWhen's wrapped-clock rule) and draws nothing for one, so a
  // stamp test here would put this sentence under NO line at all -- an explanation of a check the
  // card never dated. The one reader of "is there a dated check" is the function that draws it.
  if (releaseCheckLine(view) === "") return "";
  // AN ANSWER IS A LIVE LOOK, on a hosted piercloud and on a machine of the person's own alike:
  // checked_at is the instant the console's answer was read, so the line above dates a look that
  // happened and this function adds nothing to it.
  if (platformAnswered(view)) return "";
  return UPDATE_COPY.checkHourly;
}

// updateAge is how long ago an instant was, in the words a person uses for it: "" when the
// instant cannot be read, and "" under a minute, where the clock beside it is the whole fact.
// It is drawn only beside an instant the card already prints, so a page that keeps itself
// fresh (updateMoving's minute, which any offer holds open) keeps the age honest with it.
export function updateAge(at: any, now: any = Date.now()) {
  const then = typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(then) || !Number.isFinite(now)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : minutes + " minutes ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : hours + " hours ago";
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : days + " days ago";
}

// updateLastLine is the muted sentence at the foot of the card: what became of
// the last attempt the document records. It is drawn from the document's own
// closed vocabulary and never as a fallback:
//   - an attempt a later one superseded is under Details, not here;
//   - the update that just happened is the card's FIRST line, so it is not also
//     its last;
//   - a restart the updater records is history unless one is owed now, and then
//     it says when it was asked for;
//   - last_result.detail is drawn only for an attempt the document says FAILED
//     or was interrupted: that field is the updater's tenant-facing sentence for
//     a failed attempt, and for every other outcome it is the tool's log line.
//     "restarting to finish the update" (pc-release-update's do_restart) sat
//     under the restart toggle for exactly this reason (owner report 2026-12-18).
// sliceInstallRunning is the SLICE'S OWN record of an install under way: the converge it is
// running right now (converge_running, from the slice's own run record) and the root tool's
// "applying". It exists because the platform's answer is not the only thing that knows a move
// started, and it is the one that cannot lag one: user-walk run 63, 2026-12-20, on tutto -- the
// console said "Your piercloud is installing this update now" at 22:23:16Z while the card read
// "Your piercloud runs version 0.3.175. It is up to date." The updater rewrites its document
// hourly, so during the first minutes of a move its state is still the one BEFORE the move, and
// the only thing on the slice that knows otherwise is the converge's own record. "up to date" and
// "the current release" are claims about the whole piercloud; neither may be drawn over one.
export function sliceInstallRunning(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  if (updateInFlight(view)) return true;
  return view.converge_running !== null && view.converge_running !== undefined
    && typeof view.converge_running === "object";
}

export function updateLastLine(view: any = undefined, now: any = Date.now()) {
  if (updateStory(view) !== null) return "";
  const last = view !== null && view !== undefined && typeof view === "object"
    && view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  if (last === null) return "";
  // ... AND NOTHING AT THE FOOT OVER A FALLBACK (user-walk run 48, NEW-1): the block
  // above says what did not take, what runs and that nothing was lost, so the updater's
  // own line about the same move would say it twice -- and for a restart record it is
  // the very claim the fallback disproves ("restarting to finish the update" sat on
  // pier's card two hours after the chain went back).
  if (updateFellBack(view) !== null) return "";
  if (supersededFailure(last, updateInFlight(view))) return "";
  // AND THE SAME ATTEMPT IS NOT SAID TWICE (U1, pier's own BYOH card, 2026-12-20
  // 03:22:58Z: "did not finish … tries once more" above, and "The update to version
  // 0.3.170002 did not install (…)" at the foot, about one attempt in one minute). With
  // the document's own answer "failed" the block above the bar already draws this
  // attempt — its version, its instant, what did not change and the next press — so the
  // foot does not repeat the same two facts in a second sentence. What goes is exactly
  // the line that repeats them (the versioned lastFailed); the attempt the document
  // could not date a version for keeps the foot sentence it always had, because the
  // block has no version to put in its own.
  const when = updateWhen(last.at);
  if (last.outcome === "applied" && typeof last.version === "string" && last.version !== "") {
    return updateNews(view, now) === null ? UPDATE_COPY.lastApplied(last.version, when) : "";
  }
  if (last.outcome === "failed" && typeof last.version === "string" && last.version !== "") {
    if (attemptEnded(view)) return "";
    // THE RELEASE THE SLICE HAS TAKEN BACK IS NOT "DID NOT INSTALL" (run 72, NEW-72-A): the writer's
    // own sentence says withdrawn, nothing to do, in the same bytes the door prints.
    const takenBack = withdrawalOverFailure(view);
    if (takenBack !== "") return takenBack;
    // THE ONE INSTANT BOTH SURFACES READ (run 71, NEW-71-B): the slice's own record of the stop.
    const dated = convergeFailureSaid(view);
    return view.partial === last.version
      ? UPDATE_COPY.lastFailedPartial(last.version, dated)
      : UPDATE_COPY.lastFailed(last.version, dated);
  }
  if (last.outcome === "restarting" || last.outcome === "restarted") {
    return view.restart_owed === true ? UPDATE_COPY.lastRestarted(when) : "";
  }
  if (last.outcome === "failed" || last.outcome === "interrupted") {
    return typeof last.detail === "string" ? last.detail : "";
  }
  return "";
}

// EVERY_DAY is the seven-day window the form offers as "Every day"; the line above
// the form says it in words rather than listing the week (owner report
// 2026-12-13: the line listed Monday through Sunday while the form said "Every
// day", so a summary and its own form disagreed).
const EVERY_DAY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function daysText(days: any = undefined) {
  const list = Array.isArray(days) ? days : [];
  if (EVERY_DAY.every((day) => list.includes(day))) return UPDATE_COPY.windowEveryDay.toLowerCase();
  return list.map((day) => UPDATE_DAY_LABEL[day] || day).join(", ");
}

function windowText(window: any = undefined) {
  if (window === null || typeof window !== "object") return "";
  const parts = (window.slots || []).map((slot: any) =>
    daysText(slot.days) + " at " + slot.start +
    " for " + UPDATE_COPY.minutesOption(slot.minutes));
  // The window is in the piercloud's zone. It is named only where the reader is in another one.
  return parts.join("; ") + (window.timezone === browserZone() ? "" : " (" + window.timezone + ")");
}

// approvalPageURL is the piercloud's own approval page. This page runs on the
// piercloud's home name and the passkey page runs on its identity name: same zone,
// same piercloud, the first label apart. The control plane composes the same
// URL from the tenant's alias, and that page is the only
// origin whose passkey can sign a boot switch.
function approvalPageURL() {
  const host = typeof window === "object" && window.location ? String(window.location.hostname || "") : "";
  const dot = host.indexOf(".");
  const scheme = typeof window === "object" && window.location && window.location.protocol === "http:" ? "http:" : "https:";
  if (dot <= 0) return scheme + "//id." + host + "/pc-update/";
  return scheme + "//id." + host.slice(dot + 1) + "/pc-update/";
}

// passkeyDoor is the card's control for a release the piercloud itself holds (the owner's own
// build, its retry): a LINK to the piercloud's own update page, never a tap on this card (lane
// consent-fix, 2026-12-21; HIGH). "Update now" used to spool {action:"apply"} on the bb sign-in
// alone, and a session is not a tenant's approval of a release: the slice's updater now
// installs only over the passkey approval its update page verified (pc-tenant #4349), and that
// page's "Install it" is where the passkey signs the staged release. The label stays the
// card's own word for the act; where it goes is the page that can take it.
export function passkeyDoor(label: string, version: string) {
  return { kind: "approve", href: approvalPageURL(), label, version };
}

// heldRelease is the release the slice's updater has STOPPED relaunching by itself, or "".
//
// A saved window is a standing authorisation to install a staged release with nobody's
// press, and it is spent once: pc-release-update's attempt_answered_failed refuses to
// relaunch a release an attempt ran against and did not switch, and held_line records that
// as "held": {version, manifest_sha256, reason: "attempt-failed", at}. Measured on Pier's
// own BYOH slice, 2026-12-20 (user-walk N6): the card promised "it installs by itself in
// your window" and "Updates install by themselves every day at 04:00 for 1 h (Europe/Rome)"
// over a release whose window attempt had failed at 04:00:52 local and nothing would try
// again.
//
// TWO SPELLINGS, ONE FACT, and neither is a guess:
//   - the document's held record, when it carries one (0.3.148+ writes it);
//   - otherwise the same fact one field over, read exactly as the updater's own
//     attempt_answered_failed reads it: a document in "staged" or "failed" whose last
//     attempt was an apply of that release that came back failed. A document with neither
//     answers "" — the card then keeps the promise it always made, because nothing here
//     says the window stopped.
export function heldRelease(view: any = undefined) {
  if (view === null || typeof view !== "object") return "";
  const version = (value: any) => typeof value === "string" && /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value) ? value : "";
  const held = view.held !== null && typeof view.held === "object" && !Array.isArray(view.held) ? view.held : null;
  if (held !== null && held.reason === "attempt-failed") {
    const named = version(held.version);
    if (named !== "") return named;
  }
  if (view.state !== "staged" && view.state !== "failed") return "";
  const last = view.last_result !== null && typeof view.last_result === "object" && !Array.isArray(view.last_result)
    ? view.last_result : null;
  if (last === null || last.action !== "apply" || last.outcome !== "failed") return "";
  return version(last.version);
}

// ownBuild answers whether a version is the OWNER's own build: a patch of 1000
// or more is image/lib.sh's pc_release_cmp order (base = patch/1000, local =
// patch%1000), and the platform never publishes such a number. Such a release is
// staged from a medium the owner attached, on a piercloud the console never
// offers a release to, so nothing on the platform can move it and the approval
// page's console round trip has no offer to take.
export function ownBuild(version: any = undefined) {
  // The document's own shape (server.ts UPDATE_SEMVER: three decimal parts, no
  // leading zeros, no suffix), so nothing this function reads is a string the
  // server would refuse.
  const parts = String(typeof version === "string" ? version : "").split(".");
  if (parts.length !== 3) return false;
  const decimal = /^(0|[1-9][0-9]*)$/;
  if (!parts.every((part) => decimal.test(part))) return false;
  return Number(parts[2]) >= 1000;
}

// tapHere is the ONE offer whose action is this page's own tap: a `release` (no
// boot files move) that is the owner's own build. A boot-image move is the boot
// chain's and stays the passkey page's, and so does every platform release: on
// that slice the executor's op is the other half of the update, so the page's tap
// is the only action that finishes it (ADR 2026-12-17).
//
// WHO SIGNED IT decides, when the document says (staged.signer, the slice's own
// verifier's record): a release signed with the owner's own key is one the platform
// never offers, whatever its number -- a source build cut at a platform-shaped
// version is the case the number alone misread -- and a platform-signed release is
// the console's offer, whatever its number. Only a document that does not name the
// signer falls back to the number (ownBuild).
export function tapHere(offer: any = undefined) {
  if (offer === null || typeof offer !== "object" || offer.kind === "boot-image") return false;
  if (offer.signer === "own") return true;
  if (offer.signer === "platform") return false;
  return ownBuild(offer.version);
}

// ownMove is whether this offer is one the PLATFORM never offers: a release signed
// with the owner's own key, or -- when the document does not name its signer -- one
// whose number is a build of the owner's own (ownBuild). It is the fact that decides
// every door question on this card, and it is here because the two surfaces must not
// answer it two ways: the piercloud's own update page draws an approval ONLY for what
// the console offers (its offer arm), so an own move has no approval there to link to.
export function ownMove(offer: any = undefined) {
  if (offer === null || typeof offer !== "object") return false;
  if (offer.signer === "own") return true;
  if (offer.signer === "platform") return false;
  return ownBuild(offer.version);
}

// ownChainMove is the one own move whose tap is NOT this page's either (tapHere is
// false for every boot-image offer): nothing on the platform offers it, nothing here
// can apply it, and the card therefore has no control to draw at all. It is stated
// rather than left empty so no arm can fall back to the approval link.
export function ownChainMove(offer: any = undefined) {
  return offer !== null && typeof offer === "object" && offer.kind === "boot-image" && ownMove(offer);
}

// signedLine is the card's sentence naming the key a staged release verified under,
// or "" when the document does not say.
export function signedLine(offer: any = undefined) {
  if (offer === null || typeof offer !== "object") return "";
  if (offer.signer === "platform") return UPDATE_COPY.signedPlatform;
  if (offer.signer === "own") return UPDATE_COPY.signedOwn;
  return "";
}

// platformSignedLine is the same sentence for the release the CONSOLE offers, which this
// piercloud has not staged and its own verifier has not read: who signed it is the
// console's own answer (pc-control's updateSignedByPlatform, "piercloud", served on the
// available state), read by the server half and attached as view.platform.signed_by.
//
// WHY IT IS NOT A GUESS (user walk run 74, NEW-74-B, tenant test, 2026-12-21 03:00Z): the
// pane drew the platform's offer as a headline, a body and a live "Approve the update",
// and nothing said who signed the release that approval installs -- while the STAGED block
// on tutto, saying exactly the same offer sentence, carried "Signed by piercloud." because
// it read a staged object's own signer. The two surfaces are one offer; a person deciding
// about a press is owed the same fact on both. A console that named no signer, or a word
// this build does not know, draws nothing: one fact, one owner, and no inference from a
// release number.
export function platformSignedLine(view: any = undefined) {
  if (view === null || typeof view !== "object") return "";
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null) return "";
  if (platform.signed_by === "piercloud") return UPDATE_COPY.signedPlatform;
  return "";
}

function UpdateOffer({ offer, running, windowSet, held, chainHeld, busy, onApply, ownMachine, withheld, withheldSays, pressLabel }: any = undefined) {
  const here = tapHere(offer);
  // A RELEASE THE CHAIN GATE HOLDS IS ONE STORY, NOT TWO (NEW-119-C, pier, user-walk run
  // 119): the body used to say "there is nothing to approve here: it installs the build it
  // staged on its own" while the window line said "Approve it with your passkey to install
  // both" and a live Update now promised an apply the gate refuses. The updater's own held
  // sentence is the body now, the window promise is not made, and the one control is the
  // approval link (the card cannot consent for the boot chain).
  const heldForChain = typeof chainHeld === "string" && chainHeld !== "";
  const headline = offer.kind === "boot-image"
    ? UPDATE_COPY.bootAvailable(running === "" ? "the last one" : running, offer.version)
    : running === "" ? UPDATE_COPY.availableNoRunning(offer.version) : UPDATE_COPY.available(running, offer.version);
  return h("div", { className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2" },
    h("p", { className: "font-medium" }, headline),
    h("p", { className: "text-muted-foreground" },
      UPDATE_COPY.severity(UPDATE_COPY.severityWord[offer.severity] || UPDATE_COPY.severityWord.low) +
      (offer.security ? " " + UPDATE_COPY.security : "")),
    offer.summary === "" ? null : h("p", { className: "text-muted-foreground" }, offer.summary),
    signedLine(offer) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, signedLine(offer)),
    h("p", { className: "text-xs text-muted-foreground" },
      heldForChain
        ? chainHeld
        : ownChainMove(offer)
        ? UPDATE_COPY.ownChainNeedsYourPasskey
        : ownMachine === true
          ? UPDATE_COPY.ownMachineNothingToApprove
          : here
            ? UPDATE_COPY.installBody
            // ... AND A PRESS THIS BLOCK DOES NOT DRAW IS NOT EXPLAINED AS IF IT WERE HERE
            // (NEW-58-B): the platform did not vouch for a retry on the release this block names,
            // so the body is the reason there is no control instead of the approval sentence.
            : withheld === true
              ? (typeof withheldSays === "string" && withheldSays !== "" ? withheldSays : UPDATE_COPY.pressUnsaid(offer.version))
              : (offer.kind === "boot-image" ? UPDATE_COPY.bootBody : UPDATE_COPY.body) + " " + UPDATE_COPY.approveBody),
    // The offer's install-by date is not printed: with no window it read as a
    // date the update installs by itself (owner report 2026-12-16, "3/17/2027"),
    // which only a window does. A set window is the one thing that installs an
    // unapproved update, so only then does the card say so.
    // ... AND OVER A RELEASE THIS PIERCLOUD'S UPDATER IS HOLDING FOR ITS BOOT CHAIN (pier's
    // laptop slice, 2026-12-21) the promise is not made at all: chain_gate runs on every door to
    // an apply, the window's included, so no window installs it. The sentence drawn there is what
    // the door says over that release -- the updater's own line, or the door's own fallback words
    // -- and it comes first because the hold is the updater's and outranks a window's past try.
    windowSet && !heldForChain
      ? h("p", { className: "text-xs text-muted-foreground" },
        held === true ? UPDATE_COPY.approveWindowHeld : UPDATE_COPY.approveWindow)
      : null,
    // A platform update is the tenant's own tap (owner ruling 2026-12-12, ADR
    // 2026-12-17): its passkey's relying party is the piercloud's own identity
    // name, which only the piercloud's own page serves, so the action is a link
    // there. The owner's OWN build is the exception the ADR cannot cover, because
    // the console never offers that release to anyone: its tap is the request
    // door here (tapHere).
    // ... AND NO APPROVAL LINK ON A MACHINE OF THE PERSON'S OWN (pc-tenant #3418): the
    // page it points at answers own_machine/unavailable there. The tap above is the
    // slice's own updater and stays; the console's door is not drawn at all.
    h("div", null,
      heldForChain
        ? h("a", {
          href: approvalPageURL(),
          className: "rounded-md border border-border px-3 py-2 text-sm no-underline",
          rel: "noreferrer",
        }, typeof pressLabel === "string" && pressLabel !== "" ? pressLabel : UPDATE_COPY.bootApprove)
        : here
        ? h("button", {
          type: "button",
          disabled: busy,
          className: "rounded-md border border-border px-3 py-2 text-sm",
          onClick: () => { void onApply(offer.version); },
        }, busy ? UPDATE_COPY.startInstall : UPDATE_COPY.install)
        // ... AND NEVER THE PRESS THE PLATFORM DID NOT VOUCH FOR (NEW-58-B): the block used to
        // draw "Approve the update" for any staged platform release, whatever the attempt on
        // that same release had just been -- the pane's failure block sat right above it.
        : ownMachine === true || ownChainMove(offer) || withheld === true
          ? null
          : h("a", {
            href: approvalPageURL(),
            className: "rounded-md border border-border px-3 py-2 text-sm no-underline",
            rel: "noreferrer",
          // ONE NAME FOR ONE PRESS, THIS BLOCK TOO (run 57's rule; run 64's micro-note): this block
          // drew "Approve the update" over the attempt that had just failed, while home and the
          // failure block said "Try again with your passkey" for the same press in the same minute.
          }, typeof pressLabel === "string" && pressLabel !== "" ? pressLabel : UPDATE_COPY.bootApprove)),
  );
}

// A tap is answered by the root tool's next run, not by the RPC: settledStamp
// reads the status document's generated_at (and shows the document when a
// setter is given), so the tap can wait for the run that answered it.
const TAP_SETTLE_MS = 1000;
const TAP_SETTLE_TRIES = 20;
async function settledStamp(rpc: any = undefined, show: any = undefined) {
  try {
    const doc = await rpc.call("updates.status");
    if (typeof show === "function") show(doc);
    return doc !== null && typeof doc === "object" && typeof doc.generated_at === "string" ? doc.generated_at : "";
  } catch {
    return "";
  }
}

export const APPLY_POLL_MS = 5000;
// useWaitedForDoc arms a page's OWN clock: while it has no document, one timer turns at
// UPDATE_PENDING_MS so the waiting line stops calling itself a check (updatesLead), and it
// turns back to zero the moment the document is there. The page is not redrawn by a read here
// -- the read may never answer at all, which is the whole of user-walk run 51's NW51-2 -- so
// the sentence has to have a clock of its own.
function useWaitedForDoc(waiting: any = undefined) {
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    setWaited(0);
    if (waiting !== true) return undefined;
    const id = setTimeout(() => setWaited(UPDATE_PENDING_MS), UPDATE_PENDING_MS);
    return () => clearTimeout(id);
  }, [waiting]);
  return waited;
}

function UpdatesSection() {
  const rpc = useRpc();
  // One read state, decided by updatesAfterRead: the view being drawn, the last
  // one this build could vouch for, and whether the last read failed.
  const [read, setRead] = useState({ view: null, known: null, reading: false });
  const view = read.view;
  const reading = read.reading;
  const failure = read.failure;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // The document a tap's sentence was set against, so a promise about the
  // piercloud — the apply's "Starting the update…" — stops the moment a newer
  // document arrives (tapMessageStands). This page is where the Update now
  // button is and where the person watches the run, and it was the ONE surface
  // that drew the tap's own words raw: on the standing BYOH canary
  // slice-45925eed85f5 (2026-12-19, 0.3.164002) the card said "The update to
  // version 0.3.164002 did not install … Nothing changed" and "Starting the
  // update…" sat under it for the life of the page. The home card, wired to the
  // same rule, had already gone quiet.
  const [promise, setPromise] = useState(null);
  // The form starts at the piercloud's REAL window (owner report 2026-12-13: the
  // line said "Monday … Sunday at 03:00 for 1 h" while the form said Sunday and
  // 2 h, i.e. this file's old defaults). "every" is the seven-day slot the root
  // tool writes and is what the select offers for it.
  const [day, setDay] = useState("every");
  const [start, setStart] = useState("03:00");
  const [minutes, setMinutes] = useState(60);
  const [windowPicked, setWindowPicked] = useState(false);
  // The zone field starts at the piercloud's OWN zone, not the browser's
  // (owner report 2026-12-13: the window line said Europe/Rome while the field
  // said Europe/Dublin, i.e. the document and the form disagreed). The browser's
  // zone is only the first guess, used while no window is set and until the
  // tenant edits the field.
  const [zone, setZone] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  });
  const [zonePicked, setZonePicked] = useState(false);
  // windowNudged is what this card has just SAVED or CLEARED, before the slice's next
  // updater run has rewritten its document: undefined is "nothing pending", null is "a
  // clear is pending", an object is "this window is pending". It exists because the
  // window line is read from the document and the document lags a tap — the page said
  // "No window is set" over a window the ring already carried (roll-0170, 2026-12-20
  // 03:00Z), and a card that contradicts the slice it is reading is worse than one that
  // says which of the two it is drawing.
  // No type argument: the ambient shim types useState as `any`, and a call to an
  // untyped function cannot take one (TS2347) -- `undefined as any` is the same
  // state type without the generic, and it is what the rest of this file does.
  const [windowNudged, setWindowNudged] = useState(undefined as any);

  // apply is the one place a read's answer reaches the card, so the two paths
  // that read (the tick and a tap's own settle) cannot disagree about it.
  const apply = useCallback((doc: any) => {
    setRead((before: any) => updatesRemember(updatesAfterRead(before, doc)));
  }, []);

  // A REJECTION IS NOT AN ANSWER (defect A, 2026-12-18): the install runs this
  // piercloud's own converge, that restarts bb, and this plugin's server half is
  // gone for a moment. updatesAfterRead keeps the last view standing and says the
  // card is still reading; the tick below keeps going, so the card comes back by
  // itself instead of waiting for a reload only a person can do.
  // ... AND A READ THAT NEVER ANSWERS IS REFUSED (H3): readWithin bounds it, so the failure
  // is counted and the 5 s tick keeps trying instead of the card waiting on a promise nobody
  // will answer.
  // AND THE LOAD A PAGE OPENS WITH ASKS THE CONSOLE ITSELF (376-A, user walk run 376): a card
  // drawn from the answer another page's load left in memory showed the withdrawal of 0.3.248
  // over the console's own offer of 0.3.249, on the surface the person had just opened to ask.
  // The open read says so (server.ts's updateIntentRead); the tick below does not, so a card that
  // stays on screen asks the console no faster than it did.
  const refresh = useCallback(async (open = false) => {
    let doc: any = null;
    let error: any = undefined;
    try {
      doc = await readWithin(() => rpc.call("updates.status", open === true ? { open: true } : {}));
    } catch (rejection: any) {
      doc = null;
      error = rejection;
    }
    setRead((before: any) => updatesRemember(updatesAfterRead(before, doc, error)));
  }, [rpc]);

  useEffect(() => { void refresh(true); }, [refresh]);
  const moving = updateMoving(read);
  useEffect(() => {
    if (moving === 0) return undefined;
    const id = setInterval(() => { void refresh(); }, moving);
    return () => clearInterval(id);
  }, [moving, refresh]);

  // The document's own zone wins over the browser's guess (the window line and
  // the field must not disagree), and a tenant's edit wins over both.
  useEffect(() => {
    if (windowPicked) return;
    const window = view !== null && view !== undefined && view.window !== null && typeof view.window === "object"
      ? view.window : null;
    if (window === null) return;
    if (!zonePicked && typeof window.timezone === "string" && window.timezone !== "") setZone(window.timezone);
    const slot = Array.isArray(window.slots) && window.slots.length > 0 ? window.slots[0] : null;
    if (slot === null || slot === undefined) return;
    const days = Array.isArray(slot.days) ? slot.days : [];
    // A seven-day slot is "every"; a single day is itself. A window of two to
    // six days has no option in this form yet, so it keeps its first day and
    // saving it narrows the window (owed: a multi-day select).
    if (days.length === 7) setDay("every");
    else if (days.length > 0) setDay(days[0]);
    if (typeof slot.start === "string" && slot.start !== "") setStart(slot.start);
    if (Number.isInteger(slot.minutes) && slot.minutes > 0) setMinutes(slot.minutes);
  }, [view, windowPicked, zonePicked]);

  const tap = useCallback(async (method: any, input: any, done: any) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    // A press is not the previous press's promise: the sentence the catch below
    // sets (a refusal) is a verdict of its own and must survive, and the frame
    // it would be measured against belongs to a tap that is over.
    setPromise(null);
    try {
      const before = await settledStamp(rpc);
      await rpc.call(method, input);
      setMessage(done);
      // The same record the home card keeps: which tap this sentence is, and
      // the document it was made against (tapMessageStands reads it).
      setPromise({ method, stamp: before, input });
      await refresh();
      // The tap only writes a spool file; the root tool answers it a moment
      // later, so the first read above still shows the old document (a saved
      // window read "no maintenance window set" until a reload). Re-read until
      // the document is a newer run's, bounded.
      for (let attempt = 0; attempt < TAP_SETTLE_TRIES; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, TAP_SETTLE_MS));
        const next = await settledStamp(rpc, apply);
        if (next !== before) break;
      }
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [apply, busy, refresh, rpc]);

  // NOTHING READ YET IS ONE BLOCK'S WAIT, NEVER THE WHOLE PAGE'S (user-walk run 51, NW51-2, a
  // hosted slice, 2026-12-20 18:18Z): the first open of this page rendered 189 characters --
  // the section's nav, its one premise, and "Checking for updates…" -- with the window form,
  // the restart sentence and the whole "Security updates" section GONE, still the same at
  // 3.44 s, and the dead error only a hundred seconds later. The settings need NOTHING from
  // the document, so they are drawn at once, in the state that says they have not been read
  // yet; only the update block waits, and its line stops calling itself a check after a few
  // seconds (updatesPendingLines, updatesLead).
  const haveDoc = view !== null;
  const waited = useWaitedForDoc(haveDoc);
  const pending = updatesPendingLines(read, waited);
  const window = haveDoc ? view.window : null;
  const primary = haveDoc ? primaryOffer(view) : null;
  // THE MOVE THE CONSOLE SAYS IS RUNNING (NEW-90-A, user walk run 90, tenant test, 2026-12-21
  // 07:39:38Z): 0.3.188 had been approved and was installing, and this page drew only "Your
  // piercloud runs version 0.3.187." -- no offer (there was none to take: the press was already
  // made), no bar (this piercloud's own document had not seen the move start), and no word about
  // the move at all. The platform's answer is the one that knew, and the page had no arm for it;
  // home's answer block did, so the two surfaces of one card disagreed in the same minute.
  // It is read ONCE here so the block below cannot ask the same question twice.
  const movingPlatform = haveDoc ? platformUpdating(view) : null;
  // The release the updater has stopped relaunching by itself (heldRelease), or "": the one
  // fact that makes the window's promise false for the update this card is drawing. It is
  // drawn only when it names the offer ON SCREEN -- a hold about another release is that
  // release's history, and this card would be describing an update nobody is looking at.
  const heldHere = haveDoc ? heldRelease(view) : "";
  // ... AND THE RELEASE IT IS HOLDING FOR ITS BOOT CHAIN (chainHeldRelease): a release that brings
  // new boot files installs nothing until the passkey approves that chain, so the window's own
  // promise is not one this card may make over it. Read once, like the hold above.
  const chainHeldHere = haveDoc ? chainHeldRelease(view) : "";
  // A FORM OVER A WINDOW NOBODY HAS READ IS NOT A FORM: with no document its sentence and its
  // controls would be this browser's guesses, and Save would write them over the window the
  // piercloud really set.
  // ONE FACT, ASKED ONCE (see windowFormReadable): the form is off while the document is
  // missing AND while it is one this build could not vouch for.
  const windowReadable = windowFormReadable(haveDoc ? view : null);
  const windowFormOff = busy || !windowReadable;
  // AN UPDATE THAT IS INSTALLING IS NOT AN OPEN INVITATION TO SET A SCHEDULE (walk row 243-A,
  // main 2026-12-23). While an install runs, this card drew the window's form under its own
  // "installing now" story, and with no window set it also read the unset-window line (then
  // "…so the next update waits for your approval", now windowNone) three lines under an update
  // that was installing at that minute: a schedule nobody set, offered over a release nobody
  // scheduled. The next update is
  // a question for after this one lands, so neither the form nor that sentence is drawn while
  // one installs; the window's own facts (what is set, what it restarts) stay where they are.
  const windowInstalling = updateInFlight(view);
  // THE WINDOW'S OWN BLOCK, BUILT ONCE: the page that is still waiting and the page that has
  // read the document draw the same form, and a second copy is the copy that drifts.
  const windowBlock = h("div", { className: "flex flex-col gap-2" },
    h("p", { className: "font-medium" }, UPDATE_COPY.windowTitle),
    haveDoc ? (windowReadable ? (() => {
      // WHAT THE SLICE SAYS, UNLESS THIS CARD HAS JUST CHANGED IT (windowNudged). A
      // pending value stands only until the document agrees with it, so the sentence
      // never outlives the run that made it true.
      const saved = windowNudged !== undefined && windowText(windowNudged) !== windowText(window);
      const shown = saved ? windowNudged : window;
      if (shown === null || typeof shown !== "object") {
        // ... and not while one installs (windowInstalling): the unset-window line is true and
        // is not this minute's answer. What may not happen is the one
        // thing that arm used to do -- draw NOTHING (NEW-256-A): a heading with no body is a
        // section a person cannot read, so the fact is said in a sentence that promises
        // nothing about the next update.
        if (windowInstalling) return h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowNoneInstalling);
        return h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowNone +
          (saved ? UPDATE_COPY.windowPendingClear : ""));
      }
      return h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowSet(windowText(shown)) +
        (saved ? UPDATE_COPY.windowPendingSave : ""));
    })() : windowUnreadableLines(read).map((line: any, at: number) =>
      h("p", { key: at, className: "text-muted-foreground" }, line)))
      : h("p", { className: "text-muted-foreground" }, pending.window),
    // ... AND THE ONE THING A WINDOW CANNOT DO (user-walk N6): a window installs a staged
    // release once, and an attempt that did not finish is held by the updater, so nothing
    // in this schedule will try it again. Said here, beside the schedule it belongs to,
    // without repeating the attempt's own instant (the block above already carries it).
    // A WINDOW THAT IS NOT SET MADE NO ATTEMPT (user-walk run 57, NEW-57-3): this sentence
    // sat three lines under "No window is set, so an update waits for your approval", and both
    // cannot be true. The hold is the updater's; the ACTOR this sentence names is the window's,
    // and with no window there is no such actor. windowHeldShown is the one predicate.
    windowHeldShown(heldHere, primary, window, view)
      ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowHeld)
      : retrySaid(retryLive(view)),
    // The restart the window carries, in one sentence, and only when there is a
    // window to carry it: with no window the line above already says an update
    // waits for the owner's approval, and nothing restarts by itself.
    window === null ? null : h("p", { className: "text-muted-foreground" }, UPDATE_COPY.restartOn),
    h("p", { className: "text-xs text-muted-foreground" }, UPDATE_COPY.restartDesc),
    // DRAWN ONLY WHERE THE WINDOW WAS READ (windowFormDrawn, NEW-88-A): a disabled form still
    // shows this component's defaults, and a first option is a guess, not a setting.
    windowFormDrawn(view, haveDoc) && !windowInstalling ? h("div", { className: "flex flex-col gap-2 sm:flex-row sm:items-end" },
      h("label", { className: "flex flex-col gap-1 text-xs text-muted-foreground" }, UPDATE_COPY.windowDay,
        h("select", {
          value: day,
          disabled: windowFormOff,
          onChange: (event: any) => { setWindowPicked(true); setDay(event.target.value); },
          className: "rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-foreground",
        }, ["every", "mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((id) => h("option", { key: id, value: id },
          id === "every" ? UPDATE_COPY.windowEveryDay : UPDATE_DAY_LABEL[id])))),
      h("label", { className: "flex flex-col gap-1 text-xs text-muted-foreground" }, UPDATE_COPY.windowStart,
        h("input", {
          type: "time",
          value: start,
          disabled: windowFormOff,
          onChange: (event: any) => { setWindowPicked(true); setStart(event.target.value); },
          className: "rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-foreground",
        })),
      h("label", { className: "flex flex-col gap-1 text-xs text-muted-foreground" }, UPDATE_COPY.windowMinutes,
        h("select", {
          value: String(minutes),
          disabled: windowFormOff,
          onChange: (event: any) => { setWindowPicked(true); setMinutes(Number(event.target.value)); },
          className: "rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-foreground",
        }, minuteChoices(minutes).map((value) => h("option", { key: value, value: String(value) }, UPDATE_COPY.minutesOption(value))))),
      h("label", { className: "flex flex-col gap-1 text-xs text-muted-foreground" }, UPDATE_COPY.windowZone,
        h("input", {
          type: "text",
          value: zone,
          disabled: windowFormOff,
          spellCheck: false,
          onChange: (event: any) => { setZonePicked(true); setZone(event.target.value); },
          className: "w-full rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-foreground sm:w-48",
        })),
      // BOTH CONTROLS ON ONE ROW, ON THE INPUTS' LINE (lane update-surfaces-2, 2026-12-23;
      // user walk run 269, pier's card at 1280): the pair used to live in a plain div, so at
      // sm they stacked vertically beside the form -- "Save window" above the inputs' line and
      // "Remove window" below it, neither where a person reads a form's controls.
      //
      // ... AND THEY STILL STACKED (lane home-stale, user walk 20261223T2257Z, pier's card at 1280,
      // /data/tmp/user-walk/shots/20261223T2257Z/pier-31-card-updates.png): a wrap was left on the
      // pair, and the pair is the row's LAST child, so it was given what the four labelled fields
      // left over -- about one button's width -- and wrapped onto two lines with its top above the
      // fields' labels. A wrap that only ever fires crooked is not a wrap: the pair keeps its own
      // width (shrink-0) and never wraps, and where the form is a COLUMN (below sm) it is already on
      // its own line under the fields, which is where a 390-wide card wants it.
      h("div", { className: "flex shrink-0 flex-row items-end gap-2" },
        h("button", {
          type: "button",
          disabled: windowFormOff,
          className: "rounded-md border border-border px-3 py-2 text-sm",
          onClick: () => {
            setWindowNudged({ v: 1, timezone: zone, slots: [{
              days: day === "every" ? ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] : [day],
              start, minutes,
            }] });
            void tap("updates.setWindow", { timezone: zone, day, start, minutes }, UPDATE_COPY.windowSaved);
          },
        }, busy ? UPDATE_COPY.windowSaving : UPDATE_COPY.windowSave),
        // THE WAY OUT IS DRAWN ONLY WHERE THERE IS SOMETHING TO TAKE BACK: a control
        // over a window that is not set is one a person presses and learns nothing
        // from. It sends no version — a window is a schedule, and its absence is a
        // state, not a release.
        window !== null && typeof window === "object"
          ? h("button", {
            type: "button",
            disabled: windowFormOff,
            className: "rounded-md border border-border px-3 py-2 text-sm",
            onClick: () => {
              setWindowNudged(null);
              void tap("updates.clearWindow", {}, UPDATE_COPY.windowCleared);
            },
          }, busy ? UPDATE_COPY.windowClearing : UPDATE_COPY.windowClear)
          : null),
    ) : null,
  );

  // THE BLOCK THAT WAITS, AND THE ONE LINE IT WAITS ON: the update facts, the security
  // section's heading and the window's form are all drawn, and only the first of them says
  // the read is still out.
  if (!haveDoc) {
    // ... AND IT SAYS SO TO A SCREEN READER (run 57, NEW-57-4): the paint whose lines say a
    // read is still out must not report itself settled while it does.
    return h("div", { className: "flex flex-col gap-4 text-sm", "aria-busy": "true" },
      h("p", { className: "text-muted-foreground" }, pending.update),
      h("div", { className: "flex flex-col gap-1" },
        h("p", { className: "font-medium" }, UPDATE_COPY.patchTitle),
        h("p", { className: "text-muted-foreground" }, pending.security)),
      windowBlock,
      // THE PANE SAYS WHEN IT LAST READ SOMETHING, IN EVERY STATE, THE DEAD ONES INCLUDED.
      pageReadLine(read) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, pageReadLine(read) + " " + zoneLine()));
  }
  const offers = Array.isArray(view.offers) ? view.offers : [];
  const last = view.last_result;
  const inFlight = updateInFlight(view);
  // THE RUN THAT WAS GOING TO INSTALL THE OFFER, ENDED WITHOUT APPLYING IT AND WITHOUT A PRESS THAT
  // COULD CHANGE IT (NEW-81-B, runEndedNoPress): asked once here, so the block that says it and the
  // two offer blocks it stands in front of cannot disagree about whether it applies. An ending the
  // card can only answer with a press (`staged-not-applied`, `attempt-failed`) is NOT this arm:
  // those offers and their taps stand exactly as they do on main, and the person's press is the one
  // act those endings are missing.
  const endedRun = runEndedNotInstalled(view);
  // The owner's setting as the document states it: absent is off, never the
  // component's idea of a default.
  const restarts = view.release_restart === true;
  const running = typeof view.running === "string" ? view.running : "";
  const switchedOff = Array.isArray(view.switched_off) && view.switched_off.length > 0;
  // THE ATTEMPT A DOCUMENT THIS BUILD COULD NOT READ STILL OWED THE OWNER (run 60, N60-1):
  // drawn from the platform's own answer, on the unreadable arm only, for the reason
  // updateAnswer gives where the same fact is read.
  const platformFailed = view.state === "unreadable" ? platformAttempt(view) : null;
  const nextStep = updateNextStep(view);
  // THE ONE COUNTDOWN THIS PAGE MAY DRAW (NEW-113-B): the document's restart record where it is
  // a restart that can finish the chain it came with, and nothing where the chain did not take.
  const shownRestart = updateRestartThatFinishes(view);
  // ONE clock for both readers (the news and the last line): they ask the same
  // record whether it is news, and two calls to Date.now() across a midnight (or
  // across a slice's own skew) could draw the same update twice.
  const drawnAt = Date.now();
  // The last attempt, in the document's own words (updateLastLine): a failed
  // attempt's sentence, a restart asked for while one is owed, or nothing.
  const lastLine = updateLastLine(view, drawnAt);
  // THE TAP LINE IS A PROMISE ABOUT THE NEXT DOCUMENT, and this page obeys the
  // one rule for it (tapMessageStands): while the document is the one the tap
  // was made against it says what was pressed; once a newer document arrives it
  // is gone — or carries tapFollowUp's own word when the piercloud never
  // answered the press — because the document is the authority on what the
  // piercloud is doing, and the verdict (a failure, an install under way, the
  // new version) is drawn from it.
  const tapLine = tapMessageStands(message, promise, view);

  // THE DECIDER'S STORY IS THE WHOLE UPDATE-STATE ACCOUNT ON THIS PANE (main's ruling
  // 2026-12-21): when pc-install persists it, the card draws headline + sentences verbatim
  // and at most one control from action, and none of the arms below run, so the card cannot
  // contradict the door or itself. The window, the patch lines, the check clock and the
  // read-state lines are not update-state logic and stay.
  const story = haveDoc ? updateStory(view) : null;
  if (haveDoc && story !== null) {
    const storyAnswer = updateAnswer(view);
    const storyAction = storyAnswer !== null ? storyAnswer.action : null;
    return h("div", { className: "flex flex-col gap-4 text-sm" },
      reading
        ? h("p", { className: "text-muted-foreground" }, updatesReadingLine(read))
        : null,
      releaseCheckDrawn(view) === "" ? null
        : h("p", { className: "text-muted-foreground" }, releaseCheckDrawn(view)),
      checkWhyLine(view) === "" ? null
        : h("p", { className: "text-muted-foreground" }, checkWhyLine(view)),
      h(UpdateStoryBlock, { story, action: storyAction, busy, onTap: tap }),
      // ... AND THE ONE THING THE STORY MAY NOT CARRY: a card whose documents name no release says so
      // instead of leaving the reader to find the absence (main, 2026-12-23).
      versionUnreadable(view, read.known)
        ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.versionUnreadable)
        : null,
      // ... AND NO SECOND POSITION UNDER IT (main, 2026-12-23, user walk run 259 on test).
      // The decider's story IS the whole account, and while an install runs it carries its own
      // position ("Step 1 of 78.") and its own step in words. cardPageStepLine drew the
      // executor's operation clock beside it anyway: the withdrawal arm's sentence names no
      // count, so the two guards below (storyNamesAStep, homeCardProgress) both answered nothing
      // and test's page read a bare "step 1 since today at 21:58" -- no version, no "installing",
      // no progress -- under a sentence about a release that was already history. A clock under
      // a story is a claim about a step the story is not showing.
      //
      // SO THE STEP LINE IS DRAWN ONLY WHERE THERE IS NO STORY (below). One page, one position,
      // and the position is the decider's.
      h(PatchLines, { patch: view.patch, inFlight, window }),
      windowBlock,
      tapLine === "" ? null : h("p", { className: "text-muted-foreground" }, tapLine),
      pageReadLine(read) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, pageReadLine(read) + " " + zoneLine()));
  }

  return h("div", { className: "flex flex-col gap-4 text-sm" },
    view.state === "never_checked"
      ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.neverChecked)
      : null,
    view.state === "unreadable"
      ? h("p", { className: "text-muted-foreground" }, unreadableSays(view))
      : null,
    // The one line a read that FAILED leaves: the view above is the last one the
    // piercloud gave, and this says either the class the read named (the agent is
    // not running) or, for a gap this build cannot name, that the card is reading
    // again (defect A: the sentence used to replace the view, and the card then
    // stopped reading).
    reading
      ? h("p", { className: "text-muted-foreground" }, updatesReadingLine(read))
      : null,
    // The news first, then exactly one line naming the release it runs
    // (updateVersionLines): the plain "runs version" line and the up-to-date
    // sentence said the same thing twice (owner report 2026-12-18, on the same
    // page as the update nobody could see).
    // THE RELEASE LINE IS DRAWN FROM THE DOCUMENT THAT NAMES IT, OR FROM THE ONE LAST VOUCHED FOR, AND
    // THE PANE SAYS SO WHEN NEITHER DOES (versionView / versionUnreadable, main 2026-12-23): a paint
    // whose own document lost the field used to drop exactly this line.
    updateVersionLines(versionView(view, read.known), drawnAt).map((line: any) => h("div", { key: line.text, className: "flex flex-col gap-1" },
      h("p", { className: line.at === "" ? "text-muted-foreground" : "font-medium",
        title: line.at === "" ? undefined : line.at }, line.text),
      line.summary === "" ? null : h("p", { className: "text-muted-foreground" }, line.summary))),
    // THE PIERCLOUD'S OWN CHECK, DATED: the sentence that says the updater is still
    // looking, and when it last did (releaseCheckLine). It sits with the release lines
    // because it is about this piercloud's release, where the apt line sits under
    // "Security updates" because it is about the system patches.
    versionUnreadable(view, read.known)
      ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.versionUnreadable)
      : null,
    releaseCheckDrawn(view) === "" ? null
      : h("p", { className: "text-muted-foreground" }, releaseCheckDrawn(view)),
    // ... AND, UNDER IT, WHICH CHECK THAT IS, where it is not a live look (NEW-115-C): one
    // sentence, the second half of the same fact, drawn only where checkWhyLine has one.
    checkWhyLine(view) === "" ? null
      : h("p", { className: "text-muted-foreground" }, checkWhyLine(view)),
    // THE ATTEMPT THAT DID NOT SWITCH ANYTHING, in the document's own two words
    // (updateFailure) and the plain reason under it (updateFailureDetail). The step the
    // converge stopped at is NOT drawn here: it is the platform's own vocabulary, and this
    // card has no disclosure to put it behind (NEW-61, 2026-12-20).
    // THE UPDATE THAT WENT BACK, WHERE THE FAILED ATTEMPT WOULD BE DRAWN (user-walk run
    // 48, NEW-1): the same three facts as the door, and no press at all. It takes the
    // failed block's place because the retry sentence under that block ("approve it again")
    // is the one act the fallback has withdrawn.
    updateFellBack(view) !== null
      ? h("div", { className: "flex flex-col gap-1" },
        h("p", { className: "font-medium" }, updateFellBackLine(view)))
      // AND THE RELEASE THAT WAS TAKEN BACK OVER A FAILED ATTEMPT SAYS SO, IN THE WRITER'S WORDS
      // (run 72, NEW-72-A): one line, no instant, no retry -- the same bytes home and the door print.
      : withdrawalOverFailure(view) !== ""
        ? h("p", { className: "font-medium" }, withdrawalOverFailure(view))
      // AND THE CONSOLE'S OWN WITHDRAWAL ANSWER SAYS SO BEFORE A STALE FAILURE DOES
      // (NEW-132-A/B): the document may still carry 0.3.199 failed or the failed 0.3.198
      // beside a stray 0.3.199 approval, while the platform took 0.3.199 back; one sentence
      // with the release this piercloud keeps, and no press below it.
      : consoleWithdrawnSays(view) !== "" && view.own_machine !== true
        ? h("p", { className: "font-medium" }, consoleWithdrawnSays(view))
      // THE RUN THAT WAS GOING TO INSTALL THIS RELEASE ENDED WITHOUT APPLYING IT (NEW-81-B): the
      // door's own two sentences, then the ending's own instant, then who tries again -- and it
      // is drawn before every arm that says the update is available or starting, because those
      // are what the person read over a run that had already exited. No control: the approval is
      // recorded, and a press would re-record it for a run that refused.
      : endedRun !== null
        ? h("div", { className: "flex flex-col gap-1" },
          h("p", { className: "font-medium" }, UPDATE_COPY.runEndedLead(endedRun.to)),
          h("p", { className: "text-muted-foreground" }, UPDATE_COPY.runEndedRuns(running)),
          runEndedWhen(view) === "" ? null
            : h("p", { className: "text-xs text-muted-foreground" }, runEndedWhen(view)),
          h("p", { className: "text-muted-foreground" }, UPDATE_COPY.runEndedNext))
      : attemptEnded(view) || platformFailed !== null
        ? h("div", { className: "flex flex-col gap-1" },
          h("p", { className: "font-medium" }, attemptEnded(view) ? updateFailure(view) : updatePlatformFailure(view)),
          updateFailureDetail(view) === "" ? null
            : h("p", { className: "text-muted-foreground" }, updateFailureDetail(view)))
        : null,
    h(UpdateProgress, { view }),
    // ... AND THE COUNTDOWN IS DRAWN ONLY WHEN IT IS THE RESTART THAT FINISHES SOMETHING
    // (NEW-113-B): the rest of this page reads the same record through this one variable, so a
    // card whose chain did not take has no countdown, no Restart now and no "Not now" -- and
    // the blocks below are not folded away by a countdown that is not there.
    shownRestart === null ? null : h(RestartCountdown, { restart: shownRestart, busy, onTap: tap }),
    updateRestartPurpose(view) === "" ? null
      : h("p", { className: "text-muted-foreground" }, updateRestartPurpose(view)),
    (view as any).state !== "applying" && updateWaitingNow(view) && shownRestart === null
      ? h("p", { className: "font-medium" }, (updateAnswer(view as any) as any).headline)
      : null,
    // THE MOVE THAT IS RUNNING, WHERE A PERSON COMES TO WATCH IT (NEW-90-A). This page and home
    // are one card's two surfaces, so the sentence is home's own answer line (updateAnswer's
    // moving arm) and not a second account of the same fact. HOME NAMES THE RELEASE IT CAME FROM
    // and this page does not: the release line above already says what runs, and the walk's
    // standing rule is one release named once. Nothing here is a control: the approval is given,
    // and the one act is the page that shows each step -- which is the door, one link away.
    // The slab stands aside for every arm that owns the page: a bar this piercloud is drawing
    // for the same move, an owed restart, and a run that ended without applying.
    endedRun !== null || updateInFlight(view) || sliceInstallRunning(view) || shownRestart !== null
      || movingPlatform === null || releasedWithdrawn(view, movingPlatform.to) ? null : h("div", {
      className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2",
    },
    h("p", { className: "font-medium" }, UPDATE_COPY.updatingTo(movingPlatform.to)),
    h("p", { className: "text-muted-foreground" }, UPDATE_COPY.updatingDetail),
    platformStepLine(movingPlatform) === ""
      ? null
      : h("p", { className: "text-xs text-muted-foreground" }, platformStepLine(movingPlatform)),
    // The approval page is another origin (the identity label), like every other of this file's
    // approval anchors: same rel, same one page.
    h("a", { href: approvalPageURL(), rel: "noreferrer", className: "underline" }, UPDATE_COPY.seeUpdate)),
    // THE OFFER THE SLICE HAS NOT STAGED (user-walk 2026-12-20, run 29, V1): the platform's
    // own answer, drawn exactly where a staged offer's block sits -- its release, the one
    // act it takes, and the page that act lives on. This is the page whose only job is
    // "approve an update, or set the window in which it installs by itself", and it drew
    // "Your piercloud runs version 0.3.170. It is up to date." twice while the door, one
    // click away, held 0.3.175 behind a live approval.
    endedRun !== null || (view as any).state === "applying" || updateWaitingNow(view) || sliceInstallRunning(view)
      || shownRestart !== null || platformOffer(view) === "" || releasedWithdrawn(view, platformOffer(view))
      || (primary !== null && !platformReplacesStaged(view, primary)) ? null : h("div", {
      className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2",
    },
    h("p", { className: "font-medium" },
      running === "" ? UPDATE_COPY.availableNoRunning(platformOffer(view)) : UPDATE_COPY.available(running, platformOffer(view))),
    // WHO SIGNED IT, IN THE SAME WORDS THE STAGED BLOCK USES (user walk run 74, NEW-74-B):
    // the console answered it and the block drew nothing, so a live approval stood over a
    // release without the one line that says whose key it carries. platformSignedLine
    // answers "" for a console that named nobody, and a block that named nobody draws no
    // line rather than a guess.
    platformSignedLine(view) === "" ? null
      : h("p", { className: "text-xs text-muted-foreground" }, platformSignedLine(view)),
    // ... AND THE BODY IS THE ONE SENTENCE TRUE OF WHAT THE BLOCK DRAWS (NEW-58-B): where the
    // press is withheld, "You approve it once, with your passkey" promises a control that is
    // not on the page, so the block says why there is none instead.
    // ... AND WHAT EVERY UPDATE KEEPS IS SAID ON BOTH BLOCKS (run 74): "This update keeps
    // your data." is not a fact about a staged release, it is what an update to this
    // piercloud does, so the block that offers one without staging it says it too.
    h("p", { className: "text-muted-foreground" },
      UPDATE_COPY.body + " " +
      (platformPressWithheld(view) ? pressWithheldSays(view, platformOffer(view)) : UPDATE_COPY.approveBody)),
    // ... AND NOTHING ON A MACHINE OF THE PERSON'S OWN: the console never offers a release
    // to it (pc-tenant #3418), so that page can only refuse. The sentence above already
    // says where an approval lives; the link would name a door that draws nothing.
    // ... AND ONE NAME FOR ONE PRESS (run 57, NEW-57-2): the home card drew "Try again with
    // your passkey" over the attempt that had just failed while this block drew "Approve the
    // update" for the same release in the same minute. approveLabel is that one name.
    (view as any).own_machine === true || platformPressWithheld(view) ? null : h("a", {
      href: approvalPageURL(),
      rel: "noreferrer",
      className: "rounded-md border border-border px-3 py-2 text-sm no-underline self-start",
    }, approveLabel(view))),
    endedRun !== null || primary === null || platformReplacesStaged(view, primary) || (view as any).state === "applying"
      || updateWaitingNow(view) || sliceInstallRunning(view) || releasedWithdrawn(view, primary.version)
      // ... AND NOT WHILE A COUNTDOWN IS ABOUT TO FINISH *THIS* RELEASE -- but a NEWER offer is
      // the newer business and is drawn (user walk run 85, NEW-85-B, tutto: a fresh check, a
      // standing countdown for 0.3.186 and no offer drawn over 0.3.187, which the door named).
      // One rule for the headline and for this block, so the answer and the block under it
      // cannot disagree about whether the offer is being drawn (offerAboveCountdown).
      || (shownRestart !== null && !offerAboveCountdown(view, primary.version))
      ? null : h(UpdateOffer, {
      key: primary.kind + ":" + primary.version,
      offer: primary,
      running,
      windowSet: window !== null && typeof window === "object",
      ownMachine: (view as any).own_machine === true,
      // The window will not install THIS release by itself (heldRelease): a promise the
      // updater's own hold has already answered otherwise.
      held: heldHere !== "" && heldHere === primary.version,
      // THE SENTENCE THAT TAKES THE PROMISE'S PLACE, and the door's own (chainHeldSaid): drawn
      // only where the hold names the release this block is drawing.
      chainHeld: chainHeldHere !== "" && chainHeldHere === primary.version ? chainHeldSaid(view) : "",
      // THE PRESS THIS BLOCK MAY NOT DRAW (NEW-58-B, and NEW-59-A's own second half): the
      // release it names is the one an attempt just failed on, and the platform's answer does
      // not vouch for a retry. The version is the one THIS block names, because a press is
      // about the release printed beside it.
      withheld: platformPressWithheld(view, primary.version),
      withheldSays: pressWithheldSays(view, primary.version),
      // ... AND ITS NAME (main's ruling, 2026-12-21): one word for the press the slice performs --
      // the retry's own name where this press repeats a release that just failed, an approval's
      // where nobody has tried it.
      pressLabel: primary.version === failedRelease(view) ? approveLabel(view) : UPDATE_COPY.bootApprove,
      busy,
      // The owner's own build: the slice's own updater is the door (tapHere), and
      // this is the same request tap the home card's answer makes.
      onApply: (version: any) => { void tap("updates.apply", { version }, UPDATE_COPY.startInstall); },
    }),
    // THE RESTART, AND THE ONE THING THAT TAKES IT NOW (owner report 2026-12-17
    // 14:16Z: an update was installed, a restart was owed, and the card's only
    // controls were the update's own — there was nothing to press).
    // `updates.restart` is the slice's own do_restart, the same path the window's
    // restart takes, and it is the only restart the slice will carry out from a
    // tap ("the gate is restart_owed, and it is the whole bound"). It says
    // "Restart now" because that is what it does, and the sentence under it names
    // the window, so a reader who ignores it knows what waits for them.
    // ... AND NOT WHILE AN INSTALL RUNS: a restart in the middle of a converge is
    // the one tap this card must not offer, so the sentence says it comes after.
    // ... AND NOT BESIDE AN OFFER, AND NEVER OVER A CHAIN THAT DID NOT TAKE: both
    // are updateNextStep's, which names the ONE thing this card asks for.
    nextStep === "restart"
      ? h("div", { className: "flex flex-col gap-2" },
        h("p", { className: "text-muted-foreground" }, "The update is installed. Restart your piercloud to finish it."),
        h("div", { className: "flex flex-wrap gap-2" },
          h("button", {
            type: "button",
            disabled: busy,
            className: "rounded-md border border-border px-3 py-2 text-sm",
            onClick: () => { void tap("updates.restart", { version: running || offers[0]?.version || "0.0.1" }, UPDATE_COPY.restarted); },
          }, busy ? UPDATE_COPY.restarting : UPDATE_COPY.restartNow)),
        h("p", { className: "text-xs text-muted-foreground" },
          restarts ? UPDATE_COPY.restartOwedWindow : UPDATE_COPY.restartOwedNoWindow))
      : null,
    // THE UPDATE THAT IS IN PLACE OVER A CHAIN THAT DID NOT TAKE (lane
    // card-restart-truth, 2026-12-19). No button, because the one act a restart
    // could still have taken -- booting the release's own chain -- is not there: the
    // release is applied, so nothing re-arms it, and the next update carries a new
    // chain. What the chain did is the updater's sentence, drawn verbatim.
    // THE APPROVAL THIS PAGE HAS NO TAP FOR, AND THE LINK TO THE PAGE THAT DOES
    // (lane byoh-canary-h's finding, 2026-12-19; lane canary-ux). Until this block
    // existed the card said nothing at all about a chain waiting for the person -- the
    // one chain state whose act is the passkey on the piercloud's own page -- and the
    // product's own door led to this page, which cannot take it.
    nextStep === "approve-chain"
      ? h("div", { className: "flex flex-col gap-2" },
        h("p", { className: "text-muted-foreground" }, UPDATE_COPY.chainAwaiting),
        typeof (view as any).boot_chain?.detail === "string" && (view as any).boot_chain.detail !== ""
          ? h("p", { className: "text-muted-foreground" }, (view as any).boot_chain.detail)
          : null,
        h("p", { className: "text-xs text-muted-foreground" }, UPDATE_COPY.chainAwaitingNext),
        h("p", null,
          h("a", {
            href: approvalPageURL(),
            rel: "noreferrer",
            className: "inline-block rounded-md border border-border px-3 py-2 text-sm no-underline",
          }, UPDATE_COPY.bootApprove)))
      : null,
    nextStep === "chain"
      ? h("div", { className: "flex flex-col gap-2" },
        // ... AND THE LEAD NAMES THE VERSION WHEN THE CHAIN NAMED IT (NEW-113-B): "The update is
        // in place." under "Updated to 0.3.194001" is a third way of saying it; the release the
        // record is about is the one that runs, and saying so is what lets the next two lines
        // stand: the chain did not take, and nothing is left to press.
        h("p", { className: "text-muted-foreground" }, chainRunsTheCardSays(view)),
        typeof (view as any).boot_chain?.detail === "string" && (view as any).boot_chain.detail !== ""
          ? h("p", { className: "text-muted-foreground" }, (view as any).boot_chain.detail)
          : null,
        h("p", { className: "text-xs text-muted-foreground" }, UPDATE_COPY.chainNothingToDo))
      : null,
    switchedOff ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.switchedOff) : null,
    h(PatchLines, { patch: view.patch, inFlight, window }),
    windowBlock,
    // NO SWITCH UNDER THE WINDOW (owner, 2026-12-18). The window is when, and
    // what happens inside it is not a second question: the piercloud installs
    // the update there and restarts itself to finish it. (That self-restart is the
    // WINDOW's, and the window is the one thing that schedules one; the offer
    // pressed with Update now owes the restart this card's own Restart now performs
    // instead, which is installBody's sentence and not this one -- measured 2026-12-19
    // on the BYOH canary, where the install ended and nothing restarted.) The two
    // sentences that
    // follow the window say exactly that and the one cost a person has to know
    // about it, and neither of them is a checkbox.
    last === null || typeof last !== "object" ? null : supersededFailure(last, inFlight)
      // A FAILED HOP A LATER ATTEMPT SUPERSEDED IS NOT THE CARD'S SUBJECT (owner
      // report 2026-12-17 14:11:47Z: "The update to version 0.3.115001 did not
      // install (12/17/2026, 3:11:47 PM)" sat directly above a run installing that
      // same version, whose converge started at 14:14:13Z), so it is not the headline the
      // card opens with -- but it is not a collapsed fragment either (NEW-63-3 / NEW-58-D):
      // the release and the instant are read on the card, and the record's own sentence is
      // the reason under them, until a later attempt succeeds and the record stops saying
      // "failed".
      ? h("div", { className: "flex flex-col gap-1" },
        h("p", { className: "text-xs text-muted-foreground" },
          UPDATE_COPY.lastFailedSuperseded(last.version, convergeFailureSaid(view))),
        typeof last.detail === "string" && last.detail !== ""
          ? h("p", { className: "text-xs text-muted-foreground" }, last.detail)
          : null)
      : lastLine === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, lastLine),
    tapLine === "" ? null : h("p", { className: "text-muted-foreground" }, tapLine),
    // THE PANE'S OWN FRESHNESS, THE LAST LINE ANY READER HAS TO PASS (NEW-63-4): the slice's check is
    // hourly and a failure leaves it behind; this one is the card's own last answer and it moves with
    // the page's next read.
    pageReadLine(read) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, pageReadLine(read) + " " + zoneLine()),
  );
}

// PatchLines: the security-update facts of the same document (an earlier fix,
// the `apt` and `patch_restart` objects as server.js's updatePatch allows them).
// Every word comes from UPDATE_COPY, and a fact the root tool could not read
// draws nothing rather than a claim.
// The severity counts as one sentence fragment: the buckets that are not zero,
// in Canonical's order, joined the way a sentence joins them.
const UPDATE_SEVERITY_ORDER = ["critical", "high", "medium", "low", "none"];
const UPDATE_SEVERITY_LABEL: Record<string, any> = { critical: "critical", high: "high", medium: "medium", low: "low", none: "unrated" };

function severityParts(counts: any = undefined) {
  if (counts === null || typeof counts !== "object" || Array.isArray(counts)) return "";
  const parts = [];
  for (const word of UPDATE_SEVERITY_ORDER) {
    const value = counts[word];
    if (Number.isInteger(value) && value > 0) parts.push(String(value) + " " + UPDATE_SEVERITY_LABEL[word]);
  }
  if (parts.length === 0) return "";
  return parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}

// patchRebootClaim is the restart a patch owes, in the one form the card can
// stand behind, or "" where it must say nothing:
//   - a kernel-only reboot is the release's (it comes with the next piercloud
//     update), so it is never a restart the reader waits for today;
//   - while an INSTALL runs nothing is claimed: the restart is what an install
//     leaves behind, and the 0.3.115001 card said it was owed while the converge
//     was still running (owner report 2026-12-17 14:14:13Z);
//   - otherwise it names the window the restart happens in, and says plainly
//     when there is none, because the slice's own patch restart is window-gated.
export function patchRebootClaim(patch: any = undefined, inFlight: any = false, window: any = undefined) {
  if (patch === null || typeof patch !== "object" || patch.reboot_required !== true) return "";
  if (patch.reboot_kernel_only === true) return UPDATE_COPY.patchRebootKernel;
  const text = window === null || typeof window !== "object" ? "" : windowText(window);
  const said = inFlight === true ? UPDATE_COPY.patchRebootAfterInstall
    : text === "" ? UPDATE_COPY.patchRebootWindowNoWindow : UPDATE_COPY.patchRebootWindowAt(text);
  // Which update, when the piercloud's updater says so (pc-tenant #8560): "An installed update (libc6) needs a restart."
  const names: string[] = Array.isArray(patch.reboot_packages) ? patch.reboot_packages : [];
  if (names.length === 0) return said;
  const few = names.length > 3 ? names.slice(0, 2).join(", ") + " and " + (names.length - 2) + " more" : names.join(", ");
  return said.replace("An installed update", () => "An installed update (" + few + ")");
}

// patchWaitingLines is the waiting-count sentences, in this file's ONE place
// (2026-12-20, user-walk W4 on pier): the Updates card drew "38 other updates are
// waiting. ..." and the home's one line, thirty seconds earlier, said "Everything is
// up to date." The count's words were already the card's; what was missing is the same
// words on the one surface that contradicted them. Both callers read this function, so
// the pill and the card cannot drift apart again, and the numbers stay the document's
// (the security archive's own count and every upgradable package, never a sum this
// file invents).
export function patchWaitingLines(patch: any = undefined, now: any = undefined) {
  if (patch === null || typeof patch !== "object") return [];
  const lines: string[] = [];
  const security = patch.pending_security;
  // The next run is the security updates' own sentence: it is the pass that installs THEM
  // (see patchWaiting's comment). The other packages are installed by nothing, so they get
  // no window.
  const next = installNextText(patch.install_pass, now);
  // The try that did not finish, named by its own day (see failedTryText).
  const failedText = patch.install_failed === true
    ? failedTryText(patch.install_failed_at, now) : "";
  if (Number.isInteger(security) && security > 0) {
    lines.push(UPDATE_COPY.patchWaiting(security, true, patch.unattended, next, patch.install_pass_off === true, failedText));
  }
  const pending = patch.pending;
  if (Number.isInteger(security) && Number.isInteger(pending) && pending > security) {
    lines.push(UPDATE_COPY.patchWaiting(pending - security, false, patch.unattended));
  }
  return lines;
}

// patchCountsKnown: both of the slice's own package counts arrived as numbers.
//
// THE CONTRACT'S NULL IS "CANNOT TELL", NEVER A ZERO (pc-tenant's patch.go: pending and
// pending_security are null when the slice's apt state could not be read, when the clock that
// stamped it could not be vouched for, or on a machine whose updates arrive as releases). Every
// surface in this build that calls a piercloud up to date asks this first: the card's own line
// says "cannot check" over a document with no counts (patchLines), and from main's ruling
// 2026-12-23 the home's two sentences do too -- one reader decides the counts, and "up to date"
// is a statement about them.
export function patchCountsKnown(patch: any = undefined) {
  return patch !== null && typeof patch === "object"
    && Number.isInteger(patch.pending) && Number.isInteger(patch.pending_security);
}

// installPassText is the daily package pass's clock in words, from the timer the machine
// actually carries (server.js's installPassSchedule). "" when this build could not read the
// timer, and the card then draws patchSecondary's sentence and states no time. The timer's hour
// is UTC and the words are the reader's hour.
export function installPassText(installPass: any = undefined, now: any = Date.now()) {
  if (installPass === null || typeof installPass !== "object") return "";
  const at = typeof installPass.at === "string" ? installPass.at : "";
  if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(at)) return "";
  const here = utcHourHere(at, now);
  const jitter = Number.isInteger(installPass.jitter_minutes) && installPass.jitter_minutes > 0 ? installPass.jitter_minutes : 0;
  if (jitter === 0) return "every day at " + here;
  const wait = jitter === 60 ? "an hour" : jitter === 1 ? "a minute" : jitter + " minutes";
  return "every day at " + here + ", up to " + wait + " later";
}

// failedTryText names the try that did not finish, in the reader's own zone: "This morning's"
// only when it really was today's, and the DAY it happened on once it is not (main's word:
// after several failed mornings the card may not call an old try "this morning's"). "" when
// there is no instant this build can trust, and the caller then says nothing about a failure.
export function failedTryText(at: any = undefined, now: any = undefined, zone: any = undefined) {
  const when = typeof at === "string" && at !== "" ? Date.parse(at) : NaN;
  if (!Number.isFinite(when)) return "";
  const clockNow = Number.isFinite(now) ? Number(now) : Date.now();
  const z = typeof zone === "string" && zone !== "" ? zone : browserZone();
  const dayOf = (ms: any) => {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    } catch {
      return "";
    }
  };
  const day = dayOf(when);
  if (day === "") return "";
  // "This morning's" would be a lie about a try that started at 20:00 (the reader measured the
  // comparison as days, not mornings), so the words say the DAY and the day is named after it.
  if (day === dayOf(clockNow)) return "Today's try didn't finish.";
  try {
    const named = new Intl.DateTimeFormat("en-GB", { timeZone: z, weekday: "long", day: "numeric", month: "long" }).format(new Date(when));
    return "The try on " + named + " didn't finish.";
  } catch {
    return "";
  }
}
// installNextText turns the pass's clock (install_pass: "07:30" and its jitter, read from
// the machine's own timer) into the NEXT run, on the reader's clock: "tomorrow between
// 08:30 and 09:00". "" means this build cannot tell, and the caller then claims no hour.
// The instants are UTC (systemd timers on a slice follow its clock, and a slice's is UTC);
// only the WORDS are in the reader's zone, which is why the two are kept apart.
export function installNextText(installPass: any = undefined, now: any = undefined, zone: any = "") {
  if (installPass === null || typeof installPass !== "object") return "";
  const at = typeof installPass.at === "string" ? /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(installPass.at) : null;
  if (at === null) return "";
  const jitter = Number.isInteger(installPass.jitter_minutes) && installPass.jitter_minutes >= 0 ? installPass.jitter_minutes : 0;
  const clockNow = Number.isFinite(now) ? Number(now) : Date.now();
  const current = new Date(clockNow);
  let from = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate(),
    Number(at[1]), Number(at[2]), 0, 0);
  // The pass runs once a day: today's instant has passed (or is passing) means tomorrow's.
  if (from <= clockNow) from += 24 * 3600 * 1000;
  // A daily pass is never more than a day out; a schedule further away is not the next run.
  if (from - clockNow > 25 * 3600 * 1000) return "";
  const to = from + jitter * 60 * 1000;
  const z = typeof zone === "string" && zone !== "" ? zone : browserZone();
  const dayOf = (ms: any) => {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    } catch {
      return "";
    }
  };
  const clockOf = (ms: any) => {
    try {
      return new Intl.DateTimeFormat("en-GB", { timeZone: z, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
    } catch {
      return "";
    }
  };
  const fromClock = clockOf(from);
  const toClock = clockOf(to);
  const today = dayOf(clockNow);
  const runDay = dayOf(from);
  if (fromClock === "" || toClock === "" || today === "" || runDay === "") return "";
  const dayWord = runDay === today
    ? "today"
    : runDay === dayOf(clockNow + 24 * 3600 * 1000) ? "tomorrow"
      : "on " + new Intl.DateTimeFormat("en-GB", { timeZone: z, weekday: "long", day: "numeric", month: "long" }).format(new Date(from));
  // One instant, not two, when this timer has no jitter.
  if (fromClock === toClock) return dayWord + " at " + fromClock;
  return dayWord + " between " + fromClock + " and " + toClock;
}

// patchLines is the sentences PatchLines draws, as sentences: the words are the
// page's own claim, so they are buildable (and testable) without a renderer.
// Everything a reader sees under "Security updates" comes from here.
export function patchLines(patch: any = undefined, inFlight: any = false, window: any = undefined) {
  if (patch === null || typeof patch !== "object") return [];
  const lines = [];
  const security = patch.pending_security;
  // The last SYSTEM PATCH run (apt's own stamp, never the piercloud's check: see
  // patchLastRun's comment), in the one form this page can stand behind: the instant
  // when it is a date the reader's clock can reconcile (server.js publishes
  // last_success only when the slice's own clock could vouch for it) and "it happened,
  // the time is not known" for everything else -- including a document from a tool that
  // predates last_success_untrusted and carries the wrapped instant anyway, which
  // updateWhen refuses here.
  // THE RUN THIS LINE DATES IS THE INSTALL PASS (main, 2026-12-24): the stamp the pass that
  // may install leaves when it ends, and only for a document that does not carry it (an
  // older tool) the newest of apt's stamps, which is what this line used to date -- the
  // refresh half's --download-only run included, and that pass installs nothing by design.
  const runStamp = typeof patch.install_last === "string" && patch.install_last !== "" ? patch.install_last : patch.last_success;
  const lastRun = runStamp === "" ? "" : updateWhen(runStamp);
  const lastRunUnknown = (runStamp === patch.last_success && patch.last_success_untrusted === true)
    || (runStamp !== "" && lastRun === "");
  // ONE INSTALL, ONE SENTENCE, ONE CLOCK (main's ruling 2026-12-24): the packages' pass is its
  // own line with its own timer (patchPass, drawn beside the run it dates below), so the
  // up-to-date arm may not also say "They install by themselves" over it as if the window's
  // clock were theirs. "" when this build could not read the machine's timer.
  const passText = installPassText(patch.install_pass);
  if (Number.isInteger(security)) {
    // This is the one surface that says whether the security patches install by
    // themselves: the home draws a single line now (day/bb-section), so the sentence
    // that used to sit under the home card lives here, above the facts.
    //
    // The waiting counts are patchWaitingLines' own words (2026-12-20): the home's one
    // line reads the same function, so the two surfaces say one thing about 38 packages.
    const waiting = patchWaitingLines(patch);
    if (security > 0) lines.push(...waiting);
    else {
      // The unknown time is the RUN's line and only that one (NEW-113-A): with a stamp this
      // page cannot vouch for, this says what the patches do and the run's own line at the
      // bottom of the block says that it happened and that its time is gone.
      if (patch.last_success === "" && !lastRunUnknown) lines.push(UPDATE_COPY.patchUpToDate);
      else if (passText === "") lines.push(UPDATE_COPY.patchSecondary);
      // The third shape: a run this page can vouch for and a timer it can read. Saying
      // nothing here left the heading alone over the kernel line (330-A).
      else lines.push(UPDATE_COPY.patchNone);
      lines.push(...waiting);
    }
    const parts = severityParts(patch.severity_counts);
    if (security > 0 && parts !== "") lines.push(UPDATE_COPY.patchSeverity(parts));
    if (security > 0) {
      if (patch.severity_feed !== "fresh") lines.push(UPDATE_COPY.patchSeverityUnread);
      else if (Number.isInteger(patch.severity_unresolved) && patch.severity_unresolved > 0) {
        lines.push(UPDATE_COPY.patchSeverityUnnamed(patch.severity_unresolved));
      }
    }
  } else {
    lines.push(UPDATE_COPY.patchUnknown);
  }
  if (patch.unattended === false) lines.push(UPDATE_COPY.patchUnattendedOff);
  if (patch.kernel_blacklist === "absent" || patch.kernel_blacklist === "other") lines.push(UPDATE_COPY.patchBlacklist);
  const reboot = patchRebootClaim(patch, inFlight, window);
  if (reboot !== "") lines.push(reboot);
  if (patch.kernel_running !== "" && patch.kernel_release !== "") {
    lines.push(patch.kernel_running === patch.kernel_release
      ? UPDATE_COPY.patchKernelSame(patch.kernel_running)
      : UPDATE_COPY.patchKernelDiffers(patch.kernel_running, patch.kernel_release));
  }
  const restart = patch.last_restart;
  if (restart !== null && typeof restart === "object" && restart.at !== "") {
    lines.push(restart.outcome === "failed"
      ? UPDATE_COPY.patchRestartFailed(updateWhen(restart.at))
      : UPDATE_COPY.patchRestart(restart.kind, updateWhen(restart.at)));
  }
  // THE PASS'S OWN CLOCK, BESIDE THE RUN IT DATES (main's ruling 2026-12-24): one sentence,
  // its subject named, and the instant the machine's timer carries -- never the window's
  // 04:00, which belongs to a new version of the piercloud.
  if (passText !== "") lines.push(UPDATE_COPY.patchPass(passText));
  if (lastRunUnknown) lines.push(UPDATE_COPY.patchLastRunUnknown);
  else if (runStamp !== "") lines.push(UPDATE_COPY.patchLastRun(lastRun, patch.install_found_nothing === true));
  return lines;
}

function PatchLines({ patch, inFlight = false, window = undefined }: any = undefined) {
  if (patch === null || typeof patch !== "object") return null;
  const lines = patchLines(patch, inFlight, window);
  return h("div", { className: "flex flex-col gap-1" },
    h("p", { className: "font-medium" }, UPDATE_COPY.patchTitle),
    lines.map((line) => h("p", { key: line, className: "text-muted-foreground" }, line)));
}

// --- the piercloud section (day/bb-section) -------------------------------
//
// The owner's steer of 2026-12-13: the home was four cards tall, and all of it
// belongs in a section of its own. bb's navigation is built from plugin
// navPanels (server/dist/builtin-plugins/skills and .../automations are the two
// the owner named), so ONE navPanel named "Your piercloud" is the section, and
// each surface this plugin owns is a page of it.
//
// V10: "your piercloud", no em dash, no internal word (no path, no unit, no
// service, no plugin id) in any string a tenant reads.
export const PIERCLOUD_COPY: Record<string, any> = {
  title: "Your piercloud",
  // The home's one line when nothing is waiting, WITH THE RELEASE IT RUNS (U9,
  // user-walk 2026-12-20, pier-laptop's own build 0.3.170002): the card read
  // "Everything is up to date." and named nothing, while the two hosted slices read
  // "Updated to 0.3.170." and the card one click away named 0.3.170002. It named
  // nothing on EVERY slice, own builds included: the hosted pair only carried a
  // version in the "Updated to" news, and that line goes away with the next
  // document, so the card's own line is the one place the home page can say what
  // the piercloud runs. The version is the slice's own, exactly as it reports it:
  // an own build's patch suffix (0.3.170002) is part of it, never something to
  // tidy away.
  // A document that names no version keeps the plain sentence: no surface invents
  // one (V9). "Everything" and not "your piercloud is up to date" under a card
  // titled "Your piercloud": one subject per screen, and the title already carries
  // it.
  homeUpToDate: (version: any) => typeof version === "string" && version !== ""
    ? "Everything is up to date. Version " + version + "."
    : "Everything is up to date.",
  // The same answer for a document that names no version AND has packages waiting
  // (see updateAnswer): the release state is the document's own up_to_date, said
  // without a version rather than with one this card does not have.
  // pc-prefix-ok: PIERCLOUD_COPY is this file's own copy-table name.
  homeCurrentRelease: "Your piercloud runs the current release.",
  // The section's rows, in the owner's order (Updates, Certificates and names,
  // Access, Security records, Sites).
  updatesTitle: "Updates",
  updatesDescription: UPDATE_COPY.sectionDescription,
  certificatesTitle: "Certificates and names",
  certificatesDescription: "The names this piercloud serves, and who can get a certificate for them.",
  accessTitle: "Access",
  accessDescription: "Your terminal and admin access to this piercloud.",
  recordsTitle: "Security records",
  recordsDescription: "Requests to your sites that the shared rate limit blocked.",
  sitesTitle: "Sites",
  // W2 (user-walk 2026-12-20, all three slices): this tab promised "what the last
  // check saw of each one" and drew that promise and a button -- no list, no check
  // time -- while the tab beside it lists its own facts. The list is the sites app's
  // read of the receiver's snapshot, and V9's rule is one reader per snapshot in the
  // plugin that owns it: this page cannot draw that list without becoming a second
  // reader of a file its own plugin guards. So the tab promises the way to the list,
  // and the row says where the list is and what it shows. Nothing here claims a site,
  // a state or a check time this page never read.
  sitesDescription: "Your websites, and where to see what the last check saw of each one.",
  sitesHere: "Your sites app lists every site, its address, and what the last check saw of it. This page opens it instead of keeping a second copy.",
  sitesOpen: "Open your sites",
  // U4 (owner report 2026-12-18): after a reinstall took the model key with it,
  // the agent said so in a thread while this page (the one whose advice is "ask
  // your agent") said nothing. The Sites page is where a person goes when their
  // websites look wrong, and it is the page whose only door is the agent, so it
  // is the page that has to name the dead door.
  // The page this sends them to is the Model key section, and it is the name the
  // home banner prints ("Add one in Settings → Pi (durable) → Model key"). It
  // said "Providers" until run 43: no surface in bb has ever been called that,
  // so the one page whose advice is "ask your agent" pointed at a page by a name
  // nobody could find.
  // THE ROWS A PERSON ACTUALLY SEES (user-walk run 52, NEW-3, tutto): the sentence sent them to
  // "Settings, under Model key", and the page it opens renders "Configuration" and, under it,
  // "Model" -- there is no row called Model key anywhere on that page (the slot this plugin
  // registers is named that, and bb's plugin page draws its own labels). The advice now names
  // the two words on the page, and the link's label says what it opens.
  sitesNoKey: "Your piercloud has no model key set, so your agent cannot answer. Set one in Settings, under Pi (durable), Configuration, Model, then ask it to change a site.",
  sitesNoKeyLink: "Open the model settings",
  // AN ADDRESS THIS SECTION HAS NO PAGE FOR (user-walk run 53, NEW-53-3, all three
  // slices). pc-prefix-ok: the product's own panel route lives under /piercloud/.
  // The nav row labelled "Security records" points at the section's "records" row, and
  // "security-records" -- a plausible mistype, and the walk's own first guess -- answered
  // 200 with the Updates pane, heading and all. A stale or mistyped deep link therefore
  // landed a person on a different page with no notice, and a page that never says
  // "there is nothing here" is a page that cannot be corrected. The address is named
  // back, and the panes this piercloud really has are one click away, in the owner's order.
  noPageTitle: "No such page",
  noPageDescription: (path: any) => "There is no page at "
    + (typeof path === "string" && path !== "" ? "/" + path : "that address")
    + " on this piercloud. These are the pages it has:",
  // (the accessible label is updateBadgeLabel's now: a mark that says "An update waits for your
  // piercloud" leaves the person out of it and names no release -- run 57, NEW-57-5.)
  // pc-prefix-ok: PIERCLOUD_COPY is this file's own copy-table name.
  // THE BADGE'S OWN WORD (2026-12-20, the 03:48Z user walk's W4: home pier's sidebar
  // carried a button whose whole visible text was "1" -- the rail's COUNT badge with
  // nothing beside it, its accessible name the only place the fact was said in words).
  // A number says how many, and this plugin's answer is never a how-many: there is an
  // update or there is not. bb's badge takes a word of up to eight characters and draws
  // it in the row's tone, so the mark reads "Update" on the row and in the rail, and the
  // label above keeps the accessible name a screen reader already had.
  badgeText: "Update",
};

// The panel's route and the links into it. bb serves a plugin panel at
// /plugins/<plugin id>/<panel path>/<sub path>, so a row is one href and the
// panel is reachable from anywhere a plain link works (the home card included).
const PIERCLOUD_PLUGIN_ID = "provider-pi-durable";
const PIERCLOUD_PANEL_PATH = "piercloud";

function panelHref(subPath: any = undefined) {
  return "/plugins/" + PIERCLOUD_PLUGIN_ID + "/" + PIERCLOUD_PANEL_PATH + "/" + subPath;
}

function sitesPanelHref() {
  // The sites plugin's own panel: it reads its own rpc (sites.status,
  // sites.rollback), and bb renders a plugin panel from the plugin that
  // registered it, so the Sites panel keeps its own page.
  return "/plugins/sites/sites";
}

/** This plugin's own settings page, where the key is entered: the Sites page
 * names the missing key and links the door that sets it (U4). The id is this
 * artifact's own, so the link cannot point at another plugin's page. */
function providersHref() {
  return "/settings/plugins/provider-pi-durable";
}

// PIERCLOUD_EXTRA_PANELS is the seam a panel registered by ANOTHER plugin joins
// the section through. bb runs each plugin's app artifact in its own rpc scope,
// so a panel whose data belongs to another plugin is registered by that
// plugin's artifact, not imported here. The seam is one line, in the same file,
// appended before definePluginApp runs:
//
//   PIERCLOUD_EXTRA_PANELS.push({
//     id: "access",
//     title: PIERCLOUD_COPY.accessTitle,
//     description: PIERCLOUD_COPY.accessDescription,
//     render: AdminAccessPanel,     // no props
//     homeLine: AdminAccessHomeLine, // optional: renders null unless it needs the tenant
//   });
//
// tenant-teleport-enroll's "Terminal and admin access" panel is the first
// tenant of it, and it belongs here and not on the home.
export const PIERCLOUD_EXTRA_PANELS: any[] = [];

// piercloudPanels is the section's rows in the owner's order. The extras land
// between Certificates and names and Security records, which is where Access
// belongs in that order.
function piercloudPanels() {
  return [
    {
      id: "updates",
      title: PIERCLOUD_COPY.updatesTitle,
      description: PIERCLOUD_COPY.updatesDescription,
      render: UpdatesSection,
    },
    {
      id: "certificates",
      title: PIERCLOUD_COPY.certificatesTitle,
      description: PIERCLOUD_COPY.certificatesDescription,
      render: CertificatesSection,
    },
    ...PIERCLOUD_EXTRA_PANELS,
    {
      id: "records",
      title: PIERCLOUD_COPY.recordsTitle,
      description: PIERCLOUD_COPY.recordsDescription,
      render: SeenCard,
    },
    {
      id: "sites",
      title: PIERCLOUD_COPY.sitesTitle,
      description: PIERCLOUD_COPY.sitesDescription,
      render: SitesRow,
    },
  ];
}

// The Sites row hands off instead of drawing a second copy of the sites panel:
// one reader for that snapshot, in the plugin that owns it (V9: a card that
// renders what a file says must be the file's own reader).
//
// U4 (owner report 2026-12-18): it also names the fact that makes its own
// advice unusable. The panel it opens tells the person to ask their agent, and
// the agent answers nothing without a model key (a reinstall took the key with
// it, and the thread said so while this page did not). The read is this
// plugin's own rpc, model.status, so the page states only what the piercloud
// already knows; a status that cannot be read renders no notice rather than a
// guess (V9: nothing is rounded up).
function SitesRow() {
  const rpc = useRpc();
  const copy = PIERCLOUD_COPY;
  const [keySet, setKeySet] = useState(null);
  useEffect(() => {
    let live = true;
    rpc.call("model.status").then((next: any) => {
      // A piercloud without the relay says nothing about a key here: "no key set" would be a
      // claim over an answer that carries none (relay_off), and this row renders no notice.
      if (live) setKeySet(next?.relay_off === true ? null : next !== null && typeof next === "object" && next.key_set === true);
    }).catch(() => {
      if (live) setKeySet(null);
    });
    return () => { live = false; };
  }, [rpc]);
  return h("div", { className: "flex flex-col gap-2 text-sm" },
    keySet === false
      ? h("div", { className: "flex flex-col gap-1 rounded-md border border-border px-3 py-2" },
        h("p", { className: "font-medium" }, copy.sitesNoKey),
        h("p", null, h("a", { href: providersHref(), className: "underline" }, copy.sitesNoKeyLink)))
      : null,
    h("p", { className: "text-muted-foreground" }, copy.sitesHere),
    h("p", null, h("a", { href: sitesPanelHref(), className: "underline" }, copy.sitesOpen)));
}

// pc-prefix-ok: piercloudPanels and PiercloudSection are this file's existing names.
// panelForSubPath is the row a sub path names, or null where it names none.
//
// NEW-53-3 (user-walk run 53, all three slices): this used to be
// "panels.find(...) || panels[0]", so EVERY address under the section that was not a
// row drew the Updates pane -- heading, description and all -- and answered 200. A
// mistyped or stale deep link ("security-records" for the row called "Security
// records") therefore landed a person on a different page with nothing to say the
// address was wrong, and it could not be corrected because it never said so.
//
// "" and an absent sub path ARE the section's own landing: a link to the section
// itself means its first row, which is the one place the fallback is the truth.
export function panelForSubPath(subPath: any = undefined) {
  const panels = piercloudPanels();
  const wanted = typeof subPath === "string" ? subPath.trim() : "";
  if (wanted === "") return panels[0];
  return panels.find((panel: any) => panel.id === wanted) || null;
}

// quotedSubPath is the address a person asked for, drawn back to them, and "" where
// it is not ONE plain segment this page can quote. It is the router's text, never
// the card's: a path with slashes or a query in it is not a page name, and a page
// does not print a stranger's whole URL as its own heading.
export function quotedSubPath(subPath: any = undefined) {
  const wanted = typeof subPath === "string" ? subPath.trim() : "";
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(wanted) ? wanted : "";
}

// NoSuchPagePane is the page for an address this section has none for: what was
// asked for, and every row it does have, each a plain link with the same href the
// sidebar draws, so this page cannot disagree with the navigation beside it.
function NoSuchPagePane({ subPath }: any = undefined) {
  const copy = PIERCLOUD_COPY;
  const panels = piercloudPanels();
  return h("div", { className: "flex flex-col gap-1" },
    h("h2", { className: "text-base font-medium" }, copy.noPageTitle),
    h("p", { className: "text-sm text-muted-foreground" }, copy.noPageDescription(quotedSubPath(subPath))),
    h("ul", { className: "mt-1 flex flex-col gap-1 text-sm" },
      panels.map((panel: any) => h("li", { key: panel.id },
        h("a", { href: panelHref(panel.id), className: "underline" }, panel.title)))));
}

// The section's page body. bb gives a navPanel the full-bleed body below its own
// title bar and no padding, so this is the scroll region and the column
// everything in the section shares (frontend-core-slots.md, navPanel).
function PiercloudSection({ subPath }: any = undefined) {
  const chosen = panelForSubPath(subPath);
  return h("div", { className: "h-full overflow-auto" },
    h("div", { className: "mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-5" },
      // THE PAGE INSIDE THIS BOUNDARY, the section's own chrome outside it: a pane that throws
      // while it draws takes its own paint with it and never this sidebar's, and what it is
      // replaced by is the last answer it read (PaneLastKnew, one paragraph down).
      h(PaneBoundary, null,
        chosen === null
          ? h(NoSuchPagePane, { subPath })
          : h("div", { className: "flex flex-col gap-1" },
            h("h2", { className: "text-base font-medium" }, chosen.title),
            chosen.description === "" ? null : h("p", { className: "text-sm text-muted-foreground" }, chosen.description)),
        chosen === null ? null : h(chosen.render))));
}

// PaneBoundary is what keeps a failed paint from being a blank page (see updatesLastKnew). It
// is the ONE class component in this file, and it exists because the only React API that
// catches a child's render throw is the class one: componentDidCatch / getDerivedStateFromError
// have no hook, and a try/catch around h(chosen.render) cannot see a throw raised while React
// renders the child it returned.
//
// It catches ONCE and stays caught for that mount: the pane's own tick keeps reading
// underneath, and the next navigation or reload draws the fresh answer. Re-rendering the child
// after a throw is the one thing this must not do -- a component that threw on a document will
// throw on the same document -- so the fallback says what it last knew instead of guessing.
export class PaneBoundary extends Component {
  // React's own two members, said out loud because Component arrives as `any` from the ambient
  // shim (bb provides the module, this repository carries no types for it). DECLARE, never a
  // field: a class field initialises to undefined AFTER super() and would clobber the props and
  // the state React just set (measured here: with `state: any;` this render threw "cannot read
  // properties of undefined (reading 'children')" and the pane painted nothing -- the very
  // defect this boundary exists to end).
  declare state: any;
  declare props: any;

  constructor(props: any) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return h(PaneLastKnew);
    return h("div", { className: "flex flex-col gap-3" }, this.props.children);
  }
}

// PaneLastKnew is the pane a throw leaves behind: WHAT THE PAGE LAST READ, WHEN, and that it is
// still reading. No version is invented and no stage is claimed -- the facts are the last
// answer's own, drawn from the same decider the page draws when it works, and the age is the
// read's own instant (the store's), never the document's.
export function PaneLastKnew() {
  const answer = updatesLastKnew;
  const view = answer !== null && typeof answer === "object" ? answer.view : null;
  const at = answer !== null && typeof answer === "object" ? answer.at : NaN;
  // THE AGE IS THE READ'S OWN INSTANT, and an answer read seconds ago is not one never read
  // (updateAge answers "" under a minute, where the clock beside it is the whole fact -- here
  // there is no clock, so the page says the smallest true thing instead).
  const age = Number.isFinite(at) ? (updateAge(new Date(Number(at)).toISOString()) || UPDATE_COPY.paneJustRead) : "";
  const known = view !== null && typeof view === "object" ? view : {};
  const story = updateStory(known);
  const headline = story !== null ? story.headline : "";
  const running = typeof known.running === "string" && RELEASE_RE.test(known.running) ? known.running : "";
  return h("div", { className: "flex flex-col gap-1", "data-pane-last-knew": "" },
    headline === "" ? null : h("p", { className: "font-medium" }, headline),
    headline === "" && running !== "" ? h("p", { className: "text-muted-foreground" }, UPDATE_COPY.running(running)) : null,
    h("p", { className: "text-muted-foreground" }, UPDATE_COPY.paneNotDrawn),
    h("p", { className: "text-xs text-muted-foreground" }, age === "" ? UPDATE_COPY.paneNeverRead : UPDATE_COPY.paneLastRead(age)));
}

// The panel's own sidebar: the section's rows, in the same order, drawn where
// bb draws Settings' and Skills' section lists. Navigation goes through
// useBbNavigate so bb owns the history, and on a compact screen bb closes the
// drawer after it.
function PiercloudSidebar({ subPath }: any = undefined) {
  // pc-prefix-ok: piercloudPanels and PIERCLOUD_COPY are this file's existing names.
  const navigate = useBbNavigate();
  const panels = piercloudPanels();
  // An address this section has no page for marks NO row as the current one
  // (NEW-53-3): the sidebar used to fall back to the first row, so it pointed at
  // Updates -- a page the person was not on -- while the pane beside it was Updates
  // too, which is how a mistyped address read as a working link to the wrong page.
  const chosen = panelForSubPath(subPath);
  const current = chosen === null ? "" : chosen.id;
  return h("nav", { className: "flex flex-col gap-1 p-2", "aria-label": PIERCLOUD_COPY.title },
    panels.map((panel: any) => h("a", {
      key: panel.id,
      href: panelHref(panel.id),
      "aria-current": panel.id === current ? "page" : undefined,
      className: panel.id === current
        ? "rounded-md bg-surface-raised px-2 py-1.5 text-sm text-foreground"
        : "rounded-md px-2 py-1.5 text-sm text-muted-foreground",
      onClick: (event: any) => {
        event.preventDefault();
        navigate.toPluginPanel(PIERCLOUD_PANEL_PATH, { subPath: panel.id });
      },
    }, panel.title)));
}

// updateFailure: the card's own sentence for an attempt that ended without
// switching anything, in the document's own distinction. "interrupted" is a run
// that was killed between "applying" and its verdict (pc-release-update's
// settle_applying), "failed" is a run that ended and reported. Two words, one
// pledge: nothing changed, what still runs, and the next press retries it.
// convergeRecordedLater: the slice's OWN record of a stopped pass is NEWER than the
// attempt the updater's document last wrote. That is the whole difference between an
// attempt whose verdict the document holds and an attempt the slice tried after it —
// pier's card named 03:00:52Z and "no-approval" while two later passes had failed with
// rc=143 and rc=2 — and it decides two sentences: whether the card may still ask the
// owner to approve (it may not; a later try already ran and stopped), and whether the
// pass's own exit status is the newer fact owed to the reader.
export function convergeRecordedLater(view: any = undefined) {
  const converge = view !== null && view !== undefined && typeof view === "object"
    && view.converge !== null && typeof view.converge === "object" ? view.converge : null;
  if (converge === null || typeof converge.at !== "string" || converge.at === "") return false;
  const at = Date.parse(converge.at);
  if (!Number.isFinite(at)) return false;
  const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  const lastAt = last !== null && typeof last.at === "string" && last.at !== "" ? Date.parse(last.at) : NaN;
  return !Number.isFinite(lastAt) || at > lastAt;
}

// convergeFailureAt is WHEN the attempt the card is showing failed, in the slice's own
// record, or "" where that record is not this move's.
//
// THE FAILURE'S OWN INSTANT FIRST (2026-12-20, lane plugin-stopped; the standing BYOH
// canary). convergeStep dates the stop with converge.failed's own mtime — the moment the
// pass ended, which pc-tenant serves as /pc-update/progress's stopped.at -- and it is drawn
// only where it is THIS move's: at or after the attempt's own instant in the document.
// pc-release-update writes last_result.at as iso(when) in the failed arm, which is when the
// run BEGAN, so it is the floor a stopped record has to clear, and a record at or before it
// belongs to an earlier move (the same order rule convergeRecordedLater applies, one
// strictness looser: a record written the same second as the press is this move's).
// No floor, no claim: an instant this card cannot place is one it does not draw.
export function convergeFailureAt(view: any = undefined) {
  const object = view !== null && view !== undefined && typeof view === "object";
  const converge = object && view.converge !== null && typeof view.converge === "object" ? view.converge : null;
  const at = converge !== null && typeof converge.at === "string" && converge.at !== "" ? Date.parse(converge.at) : NaN;
  if (!Number.isFinite(at)) return "";
  const last = object && view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  const pressed = last !== null && typeof last.at === "string" && last.at !== "" ? Date.parse(last.at) : NaN;
  if (!Number.isFinite(pressed) || at < pressed) return "";
  return typeof converge.at === "string" ? converge.at : "";
}

// failureInstant is the one sentence that dates the failure, and it says WHICH instant it
// is drawing. Two arms, and the second is the whole point of this function:
//   - the slice's own record dates the stop: "It failed at <t>.";
//   - only the start is known (the document's own at on a FAILED attempt, which is the run's
//     own start): "It started at <t>." -- never the same words as the first. Before this the
//     parenthetical on the headline drew that start under "did not finish", so the card
//     dated a failure by the press that began it.
// The interrupted arm is deliberately not here: settle_applying stamps last_result.at at
// the tick that found the run gone, which is neither the start nor a failure's instant, so
// that arm keeps the parenthesis its headline always had.
export function failureInstant(view: any = undefined) {
  const failedAt = convergeFailureAt(view);
  if (failedAt !== "") {
    const said = updateWhen(failedAt);
    return said === "" ? "" : UPDATE_COPY.failedAt(said);
  }
  const last = view !== null && view !== undefined && typeof view === "object"
    && view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  if (last === null || last.outcome !== "failed" || typeof last.at !== "string" || last.at === "") return "";
  const said = updateWhen(last.at);
  return said === "" ? "" : UPDATE_COPY.startedAt(said);
}

// convergeFailureSaid is the ONE instant a sentence about a failure may carry, or "" where the
// slice's own record cannot date it. Main's ruling, 2026-12-21 (user-walk run 71, NEW-71-B):
// the same rule everywhere -- a failure is dated by the instant it FAILED, which the slice
// records as converge.failed's own mtime (convergeFailureAt above, the field pc-tenant serves
// as /pc-update/progress's stopped.at), and never by last_result.at, the instant the run BEGAN.
// An older failure shown as superseded carries ITS OWN record's instant for the same reason;
// where no record can date it there is no parenthesis at all, because the only other moment
// there is is a start, and a start wearing "did not install" is the sentence this whole rule
// exists to end (the headline lost it on 2026-12-20, the foot line on 2026-12-21).
export function convergeFailureSaid(view: any = undefined) {
  const stoppedAt = convergeFailureAt(view);
  return stoppedAt === "" ? "" : updateWhen(stoppedAt);
}

// withdrawalOverFailure is the WRITER'S OWN SENTENCE for a failure whose release the slice has
// since recorded as taken back, or "" for every other failure (user-walk run 72, NEW-72-A,
// 2026-12-21 01:19Z). pc-tenant's updater writes {"withdrawn":{"version","running","said","at"}}
// when it learns the platform withdrew a release, and the door prints said verbatim: over a
// failed attempt on that release the surfaces owe "withdrawn, nothing to do" in those same
// bytes, not "did not install ... approve it again" over a release nobody will ever install.
// It is read from the same block the offer and the press are withheld by, so no surface can
// take the withdrawal back while another holds it.
export function withdrawalOverFailure(view: any = undefined) {
  const last = view !== null && view !== undefined && typeof view === "object"
    && view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  const attempted = last !== null && typeof last.version === "string" ? last.version : "";
  if (!releasedWithdrawn(view, attempted)) return "";
  const block = withdrawnRelease(view);
  return block === null ? "" : block.said;
}

// updateFailureDetail is the muted sentence under a failed attempt's headline: the step
// the converge's own record names when this build could vouch for it, else the root
// tool's sentence, then the one instant that is the failure's own (failureInstant), and —
// where the slice's record is the LATER of the two accounts — the exit status it carries.
// One function, so the home line and the section cannot disagree.
export function updateFailureDetail(view: any = undefined) {
  const last = view !== null && view !== undefined && typeof view === "object"
    && view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  // THE PLAIN SENTENCE AND ONE INSTANT, AND NOTHING ELSE (NEW-61, main's ruling, 2026-12-20).
  // This paragraph used to append the converge's step -- "The update stopped at one step:
  // Assert Pocket ID is up before the unlock client is touched (slice_pocketid)." -- and,
  // where the record was the newer of the two accounts, the pass's exit status ("It exited
  // 2."). An ansible task's name, its role and a converge's rc are this platform's
  // vocabulary for its own play; the console cut the same sentence for the same reason
  // (pc-control 84e0aae9), and the card has no technical-details disclosure to put them
  // behind. The root tool's own one-line sentence is the reason a person can act on, and the
  // failure's own instant is the other fact this paragraph owes.
  //
  // ... AND UNDER THE ONE SENTENCE IT IS NOT DRAWN AT ALL (NEW-75-A). That field is the root
  // tool's tenant-facing sentence for a failed attempt, and it says what the sentence above
  // has just said -- on the walk's card it read "The new version could not be set up on your
  // piercloud, so it was not switched to it." directly under "what it had already set up may be
  // left switched off". One failed update gets one story, so the account is the sentence and
  // this paragraph keeps the fact the sentence cannot carry: the failure's own instant. The
  // interrupted arm keeps its own words, which are about a run that was cut short and not about
  // what the release did.
  const interrupted = last !== null && last.outcome === "interrupted";
  const plain = interrupted && typeof last.detail === "string" ? last.detail : "";
  return [plain, failureInstant(view)].filter((part: any) => part !== "").join(" ");
}

// releaseKey is a release name as four numbers, and sameRelease the question two names answer:
// THE SAME RELEASE, never a text comparison and never one with an operator on it. It is
// pc-tenant's own releaseKey/sameRelease (update_page.html), rule for rule and fold for fold,
// because the two surfaces of one sentence may not read the same two names differently: a
// patch at or above 1000 is a self-built X.Y.(base*1000+local), so 0.3.185000 and 0.3.185 are
// one release and 0.3.162 vs 0.3.162002 are two. Anything that is not a release answers null,
// and null is never equal to anything -- a name this card cannot read earns no claim.
export function releaseKey(value: any = undefined) {
  const parts = String(value === null || value === undefined ? "" : value).split(".");
  if (parts.length !== 3) return null;
  const out: number[] = [];
  for (const part of parts) {
    if (!/^[0-9]+$/.test(part)) return null;
    out.push(parseInt(part, 10));
  }
  const patch = out[2];
  return patch >= 1000 ? [out[0], out[1], Math.floor(patch / 1000), patch % 1000] : [out[0], out[1], patch, 0];
}

export function sameRelease(a: any = undefined, b: any = undefined) {
  const left = releaseKey(a);
  const right = releaseKey(b);
  if (left === null || right === null) return false;
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2] && left[3] === right[3];
}

// failStoryPartial is whether the ONE sentence may say part of the release is already on the
// disk, and it is the SAME TEST pc-tenant's own page makes (its failStory is drawn with
// `part || sameRelease(partialRelease(), shown)`): an OR over two records, ONE of which is
// compared. Either record is enough, because a pass that ran and stopped rewrote units on its
// way to the failure.
//
//   - a pass this document does not account for (convergeRecordedLater, the arm N60-3 added
//     because "Nothing changed" was false over it) needs no comparison at all: its record is
//     newer than the attempt on screen, so it is that move's pass by construction. It is the
//     page's `part`;
//   - the ring's partial=yes (view.partial, which server.ts's convergePartial fills from the
//     slice's own record) earns it ONLY where that record names the release this sentence is
//     about (attempted). It used to be the record's existence alone, and that left one state
//     in which the sentence was simply false: an attempt for 0.3.184 beside a ring whose
//     partial=yes belonged to a LATER 0.3.185 (a converge for it that ran and stopped) said
//     part of 0.3.184 was in place on a disk holding part of 0.3.185 (pc-tenant #3953). It is
//     the page's sameRelease(partialRelease(), shown).
//
// THE TWO RECORDS ARE AN OR AND NOT AN IF/ELSE, on both surfaces: a ring record naming some
// OTHER release may not SUPPRESS the pass arm -- that would be the stricter side of one
// sentence, which is the disagreement NEW-75-A ended, and it is reachable (an attempt this
// document cannot name, beside a converge the slice did record).
//
// THE COMPARISON IS THE PAGE'S, releaseKey and sameRelease below, rule for rule AND FOLD FOR
// FOLD (a patch at or above 1000 is a self-built X.Y.(base*1000+local), so 0.3.185000 and
// 0.3.185 are one release): one name read two ways by two surfaces is the same defect. Both
// halves ship in one release train, and each repo's suite draws the match, the mismatch, the
// fold and the pass record's own arm.
export function failStoryPartial(view: any = undefined, attempted: any = "") {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const partial = typeof view.partial === "string" ? view.partial : "";
  return convergeRecordedLater(view) || (partial !== "" && sameRelease(partial, attempted));
}

export function updateFailure(view: any = undefined) {
  const last = view !== null && view !== undefined && view.last_result !== null
    && typeof view.last_result === "object" ? view.last_result : null;
  const offers = view !== null && view !== undefined && Array.isArray(view.offers) ? view.offers : [];
  const attempted = last !== null && typeof last.version === "string" && last.version !== ""
    ? last.version : offers.length > 0 ? String(offers[0]?.version ?? "") : "";
  const running = view !== null && view !== undefined && typeof view.running === "string" ? view.running : "";
  const when = last !== null && typeof last.at === "string" ? updateWhen(last.at) : "";
  const next = updateNextAfterFailure(view, attempted);
  if (last !== null && last.outcome === "interrupted") {
    return UPDATE_COPY.interrupted(attempted, when, running, next);
  }
  // THE ONE SENTENCE EVERY SURFACE PRINTS (NEW-75-A), and the platform's answer is what says
  // whether it may be printed at all. Its last clause is a conditional promise -- "approving it
  // again retries it" -- and there are two answers from the console under which a press does not
  // retry THIS attempt: the release is no longer on offer (nextNothing, pc-control's "none",
  // which NEW-59-A read as the release taken back) and the platform says a tap cannot change the
  // outcome (nextNoRetry, NEW-58-B). Over either of those the card says the platform's own
  // sentence instead, because "retries it" would be the false half of the same class of promise
  // the walk has been killing. A DIFFERENT release being ready (nextOffer) takes the same road:
  // what a press installs then is that one, not the attempt this line is about.
  //
  // The two answers that leave a press which retries THIS attempt are stillWaiting (the platform
  // is silent about its own, or vouched for one) and nextWaiting (the platform answered about the
  // same release and promised no retry, which the sentence does not claim either: "approving it
  // again retries it" is conditional on approving, and the release is still staged and approvable).
  // Every other answer is the platform saying what a press would do instead, and it is said in
  // the platform's words.
  const pressRetries = next === UPDATE_COPY.stillWaiting || next === UPDATE_COPY.nextWaiting;
  if (!pressRetries) return UPDATE_COPY.failed(attempted, running, next);
  // A PASS THIS DOCUMENT DOES NOT ACCOUNT FOR (N60-3, 2026-12-20): the slice's own converge
  // record is newer than the attempt the document last wrote, so a play ran and stopped and
  // "Nothing changed" would be false over it. This is the arm the card used to answer with
  // that pledge plus "a later try stopped inside your piercloud" -- one sentence saying a
  // pass ran and the sentence before it saying nothing had.
  return UPDATE_COPY.failStory(attempted, failStoryPartial(view, attempted));
}

// updateAnswer is the ONE answer to "is anything waiting for this piercloud",
// in the owner's priority order (owner report 2026-12-13: two surfaces answered
// that question at once, and one of them said "nothing to tap" about the update
// that does need a tap):
//
//   1. an update waiting for the tenant: every offer is the tenant's own
//      passkey tap on the piercloud's own page, so its one action is a link
//      there (ADR 2026-12-17: one approval, offer to running);
//   2. an update installed, a restart owed;
//   3. nothing waiting.
//
// It returns the words and the action and renders nothing, so the home line and
// the section cannot disagree: the section's Updates page draws the ONE card
// primaryOffer() names, and this answers for that same one. An unreadable or
// never-checked document answers null: no surface invents "up to date" from a
// document it could not read.

// platformOffer is the release the PLATFORM offers this piercloud and it does not run
// yet: pc-control's own answer on GET /pc-update/intent?alias=<alias>, read by the plugin's
// server half and attached to this view as view.platform (server.ts's
// updatePlatformOnScreen, which does the version comparison). "" is every other answer --
// no offer, a platform that did not answer, a document whose running release is already
// that release -- and the card then draws what the slice's own record says.
//
// IT IS A SEPARATE FACT FROM view.offers AND THAT IS THE WHOLE POINT (user-walk
// 2026-12-20, run 29, V1): view.offers is what the SLICE staged, i.e. a release a
// converge already has on disk and can install. The platform's offer is what the
// tenant's own approval would bring, and before that press there is nothing on the
// slice that carries it: on home.test and home.tutto the card drew "Updated to
// 0.3.170." and the Updates page "Your piercloud runs version 0.3.170. It is up to
// date." in the same minute as the door's "Version 0.3.175 is available. Approve with
// your passkey" and the console's "Version 0.3.175 is ready for your approval".
//
// The shape is re-checked here rather than trusted: this bundle draws only a release
// name it can read, and an offer that is not one is no offer.
export function platformOffer(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null || platform.state !== "available") return "";
  const to = typeof platform.offer === "string" ? platform.offer : "";
  return /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(to) ? to : "";
}

// platformAnswered is whether the platform said ANYTHING about this piercloud's offer: the
// three states that are about an offer (available, current, updating). "unavailable" is the
// executor that could not be asked, and "unknown" is a read that did not happen -- neither is
// an answer about a release, and the card makes no claim from either.
// platformPresent is "this view carries the console's answer at all", which is a different question
// from platformAnswered's "did that answer name a release". updates.status ALWAYS sets the member --
// updatePlatformOnScreen answers even for a read that failed (state "unknown") -- so a view without
// it never came from this plugin's handler: it is a document-only shape (the card's own fixtures,
// and a caller that draws a document with no console read). Such a view keeps the sentences it
// always had; the gate below is about an answer that was ASKED FOR and did not come back.
export function platformPresent(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  return view.platform !== null && view.platform !== undefined && typeof view.platform === "object";
}

export function platformAnswered(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null) return false;
  const state = typeof platform.state === "string" ? platform.state : "";
  // "none" is the console's own "there is no update to offer this piercloud right now."
  // (NEW-59-A): an ANSWER, and the only one that says an offer the slice still holds is no
  // longer the platform's.
  //
  // "withdrawn" IS THE SAME FACT SAID IN THE CONSOLE'S OWN WORDS (user walk NEW-75-C,
  // 2026-12-21, tutto): pc-control answers {"state":"withdrawn","to":"<release>","detail":
  // "Version <release> was withdrawn, so there is nothing to approve."} about a release it had
  // offered and the host took back. It was outside this reader's set, so the card read it as a
  // read that did not happen and kept offering the release the slice's own record held.
  return state === "available" || state === "current" || state === "updating" || state === "none"
    || state === "withdrawn";
}

// platformSaysNoOffer is the console's own refusal: it has no update to offer this
// piercloud, so a release the slice's staged tree still names is a release the platform took
// back (user walk run 59, NEW-59-A: tutto and test both drew "Update available: 0.3.175 ->
// 0.3.183" with a live Approve nineteen minutes after the withdraw).
// platformWithdrawal is the console's own answer for a release it took back, or null: the
// release it named and the sentence it wrote about it (pc-control's withdrawn arm carries
// both). It is a SECOND SOURCE for the fact withdrawalOverFailure reads off the slice's own
// record, and it is read the same way -- strictly, one shape, and nothing invented: a body
// that says withdrawn and names no release this build can read is not this, it is an unknown
// (server.ts's updateIntentView refuses it before this function ever sees it).
export function platformWithdrawal(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null || platform.state !== "withdrawn") return null;
  const version = RELEASE_RE.test(String(platform.to)) ? String(platform.to) : "";
  if (version === "") return null;
  return { version, said: typeof platform.said === "string" ? platform.said : "" };
}

// platformStory is the CONSOLE'S ONE ACCOUNT of an update that stopped, or null where it composed
// none (pc-control #3204, main's ruling 2026-12-23; the field is server.ts's updateIntentView, read
// there in this build's own bounds).
//
// A WITHDRAWAL ADDS TO THE FAILURE, IT NEVER REPLACES IT (user walk run 226, NEW-226-A). tutto's
// home and card said, minutes after the console withdrew 0.3.221, "Version 0.3.221 was withdrawn,
// so there is nothing to approve. Your piercloud keeps version 0.3.220." — and the failure the same
// surfaces had carried a minute earlier was gone. Once the console withholds a release on its own
// proving slice's failure that is the NORMAL state after every failure, so a surface that draws only
// the withdrawal hides the failure by doing the right thing.
//
// The list is already ordered and already worded: what stopped, the piercloud's own reason verbatim,
// what is kept, that it was taken back, and what is owed. Every arm below prints it and adds
// nothing; the sentences are the console's, and this file composes none of them.
export function platformStory(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  const story = platform !== null && Array.isArray(platform.story) ? platform.story : null;
  if (story === null) return null;
  const said = story.filter((one: any) => typeof one === "string" && one !== "");
  return said.length === 0 ? null : said;
}

// noOfferSays is the one sentence a card draws where the console says it has nothing to offer
// this piercloud. TWO ANSWERS, ONE RULE: "none" is the console's refusal with no release in it
// (NEW-59-A), and "withdrawn" is the same fact about a named release (NEW-75-C) -- and where
// the console wrote the sentence about that release, THIS CARD DRAWS THOSE BYTES rather than
// composing a second account (the rule withdrawalOverFailure and pressWithheldSays already
// follow). Naming the release from the slice's own staged tree here would be the one thing the
// card must never do: the staged release is not always the one taken back, and a sentence that
// said so would take back a release the platform never touched.
// consoleWithdrawnSays is the ONE sentence a card draws for the console's withdrawn answer:
// the console's own sentence (or its fallback naming the release it took back). THE
// CONSOLE'S SENTENCE IS THE WHOLE ANSWER, AND THIS CARD ADDS NOTHING TO IT (user walk run
// 257, NEW-257-B, tenant test, 2026-12-23 15:21Z). The card read:
//
//	Version 0.3.229 was withdrawn. Your piercloud still runs version 0.3.225.
//	Your piercloud keeps version 0.3.225.
//
// -- the console's sentence already naming the release this piercloud runs, and this
// function appending a second clause about the same version in a different verb. One fact
// said twice in one paragraph, on the card a person opens to find out what happened. The
// kept clause is drawn ONCE and by the card's own release line (updateVersionLines), which
// every page that draws this sentence also draws, so this function composes no second
// account of it. A console that wrote no sentence still gets the fallback, which names the
// release it took back and nothing else.
export function consoleWithdrawnSays(view: any = undefined) {
  const withdrawn = platformWithdrawal(view);
  if (withdrawn === null) return "";
  // ... AND WHERE THE CONSOLE WROTE NO SENTENCE, THE RELEASE IT NAMED IS STILL THE SUBJECT:
  // the answer says which release it took back, so the fallback names THAT one, never the
  // release the slice's own record happens to hold (review of #299: staged 0.3.185 under a
  // withdrawal of 0.3.184 read "0.3.185 was taken back").
  const running = view !== null && view !== undefined && typeof view === "object"
    && typeof view.running === "string" && RELEASE_RE.test(view.running) ? view.running : "";
  // A withdrawal of the release this piercloud ALREADY RUNS is not an offer it lost: the
  // same guard the door's withdrawnHere keeps (the version must be above what runs).
  if (running !== "" && releaseNotBelow(running, withdrawn.version)) return "";
  return withdrawn.said !== "" ? withdrawn.said : UPDATE_COPY.offerWithdrawn(withdrawn.version);
}

export function noOfferSays(view: any = undefined, version: any = undefined) {
  const withdrawn = platformWithdrawal(view);
  if (withdrawn !== null) return consoleWithdrawnSays(view);
  return UPDATE_COPY.offerWithdrawn(version);
}

export function platformSaysNoOffer(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null) return false;
  // A RELEASE TAKEN BACK IS NOT AN OFFER, said either way the console says it: "none" is its
  // "there is no update to offer this piercloud right now" (NEW-59-A), and "withdrawn" is the
  // same fact about a named release (NEW-75-C). Everything downstream -- the card's headline,
  // the press withheld, the next step -- already reads this one word, so the two answers take
  // one path and the card cannot treat one of them as news and the other as silence.
  return platform.state === "none" || platform.state === "withdrawn";
}

// platformReplacesStaged is whether the PLATFORM's answer REPLACES the release the slice staged:
// the one rule behind every offer a hosted piercloud's card draws, in one place (user-walk run 67,
// NEW-67-A, tutto, 2026-12-20). The card offered "Update available: 0.3.175 -> 0.3.183"
// with a live Approve while the console's intent said 0.3.184 was the release on offer -- 0.3.183
// was the release whose own attempt had failed at 22:26Z and which the platform had already
// replaced. The staged-offer arm sat BEFORE the platform's, so the slice's leftovers beat the
// host's own answer, and the one thing the person could press was the release that no longer
// existed on their piercloud.
//
// What it does NOT do is overrule the slice where the platform said nothing: "unknown" (a read
// that did not happen) and "unavailable" (the executor could not be asked) are not answers, and
// there the staged release stands -- the same rule NEW-58-B set for the press, from the same
// direction: a platform that did not answer makes no claim. A machine of the person's own keeps
// its own card throughout: the console never offers it a release (pc-tenant #3418).
//
// ... AND THE PLATFORM OFFERING THE VERY RELEASE THE SLICE STAGED REPLACES NOTHING: that block is
// the richer one (it names the signer, and the press the attempt makes a retry), the press is the
// same press, and two blocks about one release read as two offers.
export function platformReplacesStaged(view: any = undefined, primary: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  if (view.own_machine === true) return false;
  if (!platformAnswered(view)) return false;
  const staged = primary !== null && primary !== undefined && typeof primary === "object"
    && typeof primary.version === "string" ? primary.version : "";
  return !(staged !== "" && platformOffer(view) === staged);
}

// platformAttempt is the attempt pc-control recorded for this piercloud, re-checked for shape
// in this bundle (the same rule platformOffer follows: the page draws what it can vouch for).
// It answers only a FAILED attempt; a "done" one is not news this card has ever drawn.
export function platformAttempt(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null) return null;
  const attempt = platform.attempt !== null && typeof platform.attempt === "object" ? platform.attempt : null;
  if (attempt === null || attempt.state !== "failed") return null;
  const to = typeof attempt.to === "string" ? attempt.to : "";
  if (!/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(to)) return null;
  const retry = attempt.retry === true ? true : attempt.retry === false ? false : null;
  const at = typeof attempt.at === "string" && Number.isFinite(Date.parse(attempt.at)) ? attempt.at : "";
  return { state: "failed", to, at, retry };
}

// updateNextAfterFailure is the ONE sentence that says what happens next after an attempt that
// did not finish, and it is the platform's answer wherever the platform gave one (user-walk run
// 60, N60-1, tutto 2026-12-20). The card used to promise "approve it again and your piercloud
// tries once more" from the document alone. That promise is false the moment the release is
// withdrawn -- a host fact, and an offer stands only while nobody has withdrawn the release
// (pc-host's release-keep-follows-an-op) -- and on tutto the platform was already answering
// with the next release (0.3.182) while the card said nothing at all. Four answers, one each:
//   - the platform answers with a DIFFERENT release: that one is what is ready ("Version X is
//     ready for your approval."), which is the console's own sentence about the same two facts;
//   - the same release and the platform says a tap cannot change the outcome: no retry is
//     promised (nextNoRetry) -- this is the withdrawn-build shape on a slice whose offer has
//     not moved on yet;
//   - the same release and the platform does not say: the update still waits, said without
//     promising a retry (nextWaiting);
//   - the platform answers that nothing is offered: no press is invited (nextNothing).
// A machine of the person's own keeps the document's words: the console never offers a release
// to it (pc-tenant #3418), so "nothing available" there is not about the build it staged.
export function updateNextAfterFailure(view: any = undefined, attempted: any = "") {
  if (view === null || view === undefined || typeof view !== "object") return UPDATE_COPY.stillWaiting;
  if (view.own_machine === true) return UPDATE_COPY.stillWaiting;
  if (!platformAnswered(view)) return UPDATE_COPY.stillWaiting;
  const offer = platformOffer(view);
  if (offer === "") return UPDATE_COPY.nextNothing;
  if (offer !== attempted) return UPDATE_COPY.nextOffer(offer);
  const attempt = platformAttempt(view);
  // The platform's retry word is about ITS attempt: one recorded for another release says
  // nothing about the attempt the card is drawing.
  const about = attempt !== null && attempt.to === attempted ? attempt : null;
  if (about !== null && about.retry === false) return UPDATE_COPY.nextNoRetry;
  if (about !== null && about.retry === true) return UPDATE_COPY.stillWaiting;
  // AND WHERE THE PLATFORM DID NOT VOUCH FOR A RETRY the sentence promises none (NEW-58-B): the
  // card draws no press over the release that just failed (platformPressWithheld), so it may
  // not say "approve it again and your piercloud tries once more" over it either. The same
  // sentence covers the platform that recorded the attempt and said nothing and the one that
  // recorded no attempt at all: both leave the release standing and neither promises a retry.
  return UPDATE_COPY.nextWaiting;
}

// updatePlatformFailure is the attempt itself, drawn where the slice's own document could not
// name it: the release the platform recorded, and the next step from the same answer. No
// "Nothing changed" -- that is the document's claim and this arm has no document -- and no
// instant, because the platform dates when its own record moved, not when the converge stopped.
export function updatePlatformFailure(view: any = undefined) {
  const attempt = platformAttempt(view);
  if (attempt === null) return "";
  return UPDATE_COPY.failedFromPlatform(attempt.to) + " " + updateNextAfterFailure(view, attempt.to);
}

// platformUpdating is the MOVE the platform says is running for this piercloud: the intent's
// own two release names, re-checked for shape, or null. It is the same read as
// platformOffer's (server.ts's updatePlatformOnScreen, from the one cached intent read), and
// the same rule: a shape this bundle cannot vouch for makes no claim about any release, so a
// move to something that is not a release is no move.
//
// WHY IT IS ITS OWN ARM AND NOT AN OFFER: an offer waits for a press this card links to; a
// move has already had its press, is way past this card's reach, and its only act is the page
// that shows each step. Drawing one as the other was the choice that left the arm out, and a
// slice mid-update then said "the current release" (run 56's NEW-56-1: home and the pane both
// silent while the console moved 0.3.175 to 0.3.182).
// approveLabel is THE ONE NAME for the one press a pressed-once offer carries: an attempt
// that ended without switching anything is a RETRY ("Try again with your passkey", the words
// pc-tenant's own page uses for the same press) and an offer nobody has tried is an approval.
// It exists because the two surfaces drew the same press two ways in the same minute: home
// said "Try again with your passkey" over run 57's failed 0.3.182 attempt while the card's own
// offer block said "Approve the update" (user-walk run 57, NEW-57-2). A person reading both
// cannot tell whether they approve a different build or repeat the one that failed.
// retryOfOffered is the fact approveLabel draws: the attempt that ended is a retry when the
// release the platform offers NOW is the release that attempt was for. A failed 0.3.179 over a
// standing 0.3.182 is an approval of 0.3.182, never "try again" at the build that was withdrawn
// (user-walk run 60, N60-1: the console draws the same pair, and the slice must not invite the
// press the host has taken back).
export function failedRelease(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  if (last !== null && (last.outcome === "failed" || last.outcome === "interrupted")
    && typeof last.version === "string" && last.version !== "") return last.version;
  const attempt = platformAttempt(view);
  return attempt !== null ? attempt.to : "";
}

export function retryOfOffered(view: any = undefined) {
  const release = failedRelease(view);
  if (release === "") return false;
  // THE PLATFORM'S OWN WORD ABOUT A TAP BEATS THIS CARD'S NAME FOR IT: "a new tap cannot change
  // the outcome" is not a retry, whatever release it is chained to.
  const attempt = platformAttempt(view);
  if (attempt !== null && attempt.retry === false && attempt.to === release) return false;
  // ONE FACT MAKES THE PRESS AN APPROVAL: a platform that answered with ANOTHER release, which
  // is what its door will put in front of the person. Everywhere else the card's own sentence is
  // "approve it again" (the document's stance, or the same release offered), so the word is the
  // retry's -- and where the platform names nothing to approve, platformPressWithheld draws no
  // press for this word to sit on.
  const offered = platformOffer(view);
  if (platformAnswered(view) && offered !== "" && offered !== release) return false;
  return true;
}

// platformPressWithheld is the press this card does not draw: the platform says a tap on the
// release it offers cannot change the outcome (an attempt it recorded for that same release,
// retry:false). Drawing the link anyway is the loop pc-control's own attempt view exists to
// stop -- a page that invites a retry which cannot work (its words: "a tenant left to loop
// through a retry that could not work", owner ruling 2026-12-14).
//
// ... AND A RELEASE THAT JUST FAILED IS NOT AN INVITATION ON ITS OWN (NEW-58-B, user-walk run 58):
// the rule used to be the platform's negative word alone (retry:false), so the answer that
// recorded the failed attempt and said nothing about a retry -- which is what test's and tutto's
// 0.3.183 answers were -- drew the press again under the failure it had just described. The press
// is drawn only where the platform's answer VOUCHES FOR A RETRY (retry:true), and the release it
// is about is the one this card would approve: the platform's offer where it makes one, the
// slice's own staged release at the block that names it (the version argument), or the release
// the attempt named. A platform that did not answer makes no claim either way, so the press the
// card always drew stays -- the absence of a read is not a refusal (updateIntentUnknown's rule).
export function pressTarget(view: any = undefined) {
  const offered = platformOffer(view);
  if (offered !== "") return offered;
  const primary = primaryOffer(view);
  const version = primary !== null && typeof primary.version === "string" ? primary.version : "";
  return RELEASE_RE.test(version) ? version : "";
}

// updateRunEnded is THE RUN THAT WAS GOING TO INSTALL THIS RELEASE, ENDED WITHOUT APPLYING IT
// (user-walk run 81, NEW-81-B, tenant tutto, 2026-12-21 04:32Z). It is pc-tenant's own runEnded()
// (update_page.html), fold for fold, over the record this card reads.
//
// THE MEASUREMENT. tutto's 0.3.186 update ran the STAGED 0.3.183's own updater: it staged and
// verified 0.3.186, was never asked again, and ended "PCREL-NOT-APPLIED 0.3.186 launched
// reason=no-intent" / "PCREL-UPDATE-END rc=3", applying nothing. The document never moved: it
// still read 0.3.183 staged above 0.3.175 running, the console's answer still offered 0.3.186
// with last_attempt.retry true, and this card drew "Update available: 0.3.175 -> 0.3.186 /
// Approve the update" thirty-six minutes after the run had exited. A press would have recorded
// the same approval for the same release and the next run would have said the same thing.
//
// IT ANSWERS FOR ONE MOVE AND NO OTHER, and every arm of that is the door's: the release the
// record applied nothing of (candidate) must be the release this card is showing, an attempt
// this document recorded for that release is a pass that RAN (its ending is the failure arms'),
// nothing may be applying, and a release that has since come up is a success no record undoes.
//
// THE ONE FOLD THIS CARD CANNOT MAKE: the door also drops an ending older than the approval it
// follows (its approved_at, out of /var/lib/pc-update/approvals, a directory this artifact does
// not read). The facts it does read are the ones above, and the record's own instant is drawn
// so a reader sees when it ended -- the card says nothing it could not stand behind, and the
// door's page is the surface with the approvals read.
export function updateRunEnded(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const run = view.run !== null && view.run !== undefined && typeof view.run === "object"
    && !Array.isArray(view.run) ? view.run : null;
  if (run === null || typeof run.result !== "string" || run.result === "" || run.result === "applied") return null;
  // THE RELEASE THIS CARD IS SHOWING. The door's "the approval, else the staged document" is, on
  // this card, pressTarget: the release the platform offers (its own answer names the release the
  // approval is about) and, where the platform made no offer, the release the slice staged.
  const to = pressTarget(view);
  if (to === "" || !RELEASE_RE.test(to)) return null;
  // ONE ENDING, ONE RELEASE: a record about another release is the run before this one, and it is
  // drawn nowhere.
  const candidate = typeof run.candidate === "string" && RELEASE_RE.test(run.candidate) ? run.candidate : "";
  if (candidate !== "" && !sameRelease(candidate, to)) return null;
  // AN ATTEMPT THAT STARTED IS NOT A RUN THAT NEVER APPLIED: the document's last_result for THIS
  // release is a pass that ran, and its ending is the failure arms' (their sentences say what
  // happened and what a press would do). Nothing may be applying either.
  //
  // THE RECORD THIS READS IS THE DOOR'S ONE FIELD OVER: the door asks doc.attempt{version,
  // started_at}, and this card's view does not carry that record -- its attempt arrives as
  // last_result{version, at, outcome}, which the SAME run writes in the same breath (pc-release-
  // update settles attempt{} and last_result{} together). A last_result naming this release with
  // its own instant is therefore a pass that started, whatever its outcome -- the door's rule, with
  // the record this surface has. A document that says it is APPLYING is covered by the same guard
  // (sliceInstallRunning asks updateInFlight, which is exactly that word), so there is no second
  // check here to drift from it.
  if (sliceInstallRunning(view)) return null;
  const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  if (last !== null && typeof last.version === "string" && sameRelease(last.version, to)
    && typeof last.at === "string" && last.at !== "") return null;
  // A RELEASE THAT HAS SINCE COME UP IS A SUCCESS (the door's runsNow/atLeast rule).
  const running = typeof view.running === "string" ? view.running : "";
  if (running !== "" && releaseNotBelow(running, to)) return null;
  return { to, run };
}

// releaseNotBelow is the card's own atLeast(a, b) -- pc-tenant's update_page.html, which is the
// door's comparison and therefore this card's: the four numbers releaseKey folds, compared left
// to right. A name either side cannot read answers false, so it earns no claim.
function releaseNotBelow(value: any = undefined, other: any = undefined) {
  const left = releaseKey(value);
  const right = releaseKey(other);
  if (left === null || right === null) return false;
  for (let index = 0; index < 4; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index];
  }
  return true;
}

// offerAboveCountdown is whether an offer is a NEWER RELEASE than the one a standing restart is
// about to finish (user walk run 85, NEW-85-B, tutto, 2026-12-21 05:59Z): the card had just checked
// ("Checked for a new piercloud version 6:59:28 AM"), drew only "Restarting 0.3.186 / The restart
// has not started yet", and offered nothing -- while the slice's own door said "Version 0.3.187 is
// available" and test's card, four minutes earlier, offered "Update available: 0.3.186 → 0.3.187".
// A countdown is about the release it just installed; it is not a reason for the NEXT one to go
// unmentioned, and the card's own next step already answered "offer" before it answered
// "countdown" (updateNextStep), so the two halves of one card disagreed about what is waiting.
//
// ONE COMPARISON, THE DOOR'S: releaseNotBelow, which is pc-tenant's update_page.html atLeast -- a
// name either side cannot read answers false, so an unreadable release earns no new arm and the
// countdown speaks as it did before.
export function offerAboveCountdown(view: any = undefined, version: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const restart = view.restart;
  if (restart === null || restart === undefined || typeof restart !== "object") return false;
  const mine = RELEASE_RE.test(String(version ?? "")) ? String(version) : "";
  const theirs = typeof restart.version === "string" ? restart.version : "";
  if (mine === "" || theirs === "") return false;
  return releaseNotBelow(mine, theirs) && !releaseNotBelow(theirs, mine);
}

// retryReplaysARefusal is THE RUN'S OWN WORD that a press cannot change this outcome, and it is
// the door's function of the same name, word for word: the third thing the 04:32Z run owed.
//
// ONE REASON, DELIBERATELY. no-intent is the updater's word for "launched for this release,
// applied nothing of its own, wrote no account of itself" -- nothing a press supplies, so a
// second press re-records the same approval and the next run says the same thing. The other
// unapplied reasons are presses that DID matter (staged-not-applied is a run with no approval at
// all, attempt-failed is an attempt a new press retries), and the tap stays for those:
// suppressing it there would take the only act a person has.
export function retryReplaysARefusal(view: any = undefined, version: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const run = view.run !== null && view.run !== undefined && typeof view.run === "object"
    && !Array.isArray(view.run) ? view.run : null;
  if (run === null || typeof run.result !== "string" || run.result === "" || run.result === "applied") return false;
  if (run.reason !== "no-intent") return false;
  const named = RELEASE_RE.test(String(version)) ? String(version) : "";
  const candidate = typeof run.candidate === "string" && RELEASE_RE.test(run.candidate) ? run.candidate : "";
  if (named !== "" && candidate !== "" && !sameRelease(candidate, named)) return false;
  return true;
}

// runEndedNoPress is THE ONE CONSEQUENCE OF THAT ENDING THIS CARD DRAWS, and it is narrower than
// the ending itself: updateRunEnded says a run ended without applying the release, and
// retryReplaysARefusal says a press cannot change what happens next. Only together do they
// mean "there is nothing here to press", and only this pair may stand a surface down.
//
// WHY THE PAIR AND NOT THE ENDING: a run that ended with `staged-not-applied` is a run with NO
// approval at all -- the press is the thing that supplies one -- and `attempt-failed` is an
// attempt a new press retries, so standing their offers aside would take the only act those
// endings have. The door's own panel suppresses everything over any ending, and its "what
// happens next is the next run" is false over those two (pc-tenant #4018, filed from the review
// of this PR): this card does not copy that half.
export function runEndedNoPress(view: any = undefined) {
  const ended = updateRunEnded(view);
  if (ended === null) return null;
  return retryReplaysARefusal(view, ended.to) ? ended : null;
}

// runEndedNoPressOn is runEndedNoPress asked about ONE release: the no-press ending is
// this block's only where the ending is about the release the block names (the door's
// sameRelease filter). A block for another release keeps its press. An absent version
// asks about the ending on screen.
export function runEndedNoPressOn(view: any = undefined, version: any = undefined) {
  const ended = runEndedNoPress(view);
  if (ended === null) return false;
  const named = RELEASE_RE.test(String(version)) ? String(version) : "";
  return named === "" || sameRelease(ended.to, named);
}

// runEndedNotInstalled is THE RUN ENDED WITHOUT INSTALLING THIS RELEASE, WHATEVER A
// PRESS COULD DO ABOUT IT. It exists for the ending the chain gate writes: the ring's
// PCREL-NOT-APPLIED <v> staged reason=chain-not-approved says NOTHING WAS INSTALLED,
// and a card that read the boot_chain awaiting-consent record as "the update is
// installed" told a person a release was in place while their piercloud ran the old
// one (NEW-119-A, pier, user-walk run 119). The door's own retryReplaysARefusal stays
// narrow to no-intent (its contract); this adds the other refusal reason that means
// nothing was installed, so home, the Updates pane, the badge and the sidebar icon
// answer "the update did not start" from the record and never "installed".
export function runEndedNotInstalled(view: any = undefined) {
  const ended = updateRunEnded(view);
  if (ended === null) return null;
  if (retryReplaysARefusal(view, ended.to)) return ended;
  return ended.run.reason === "chain-not-approved" ? ended : null;
}

// runEndedWhen is the ending's own instant in this card's words, and "" where the record carries
// none this build can read: the door puts the same fact in its disclosure row ("The run ended"),
// and this card dates what it draws (NEW-71-B: a failure is dated by the record it comes from,
// never by the run's start).
export function runEndedWhen(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const run = view.run !== null && view.run !== undefined && typeof view.run === "object"
    && !Array.isArray(view.run) ? view.run : null;
  if (run === null || typeof run.ended_at !== "string" || run.ended_at === "") return "";
  const when = updateWhen(run.ended_at);
  return when === "" ? "" : UPDATE_COPY.runEndedWhen(when);
}

export function platformPressWithheld(view: any = undefined, version: any = undefined) {
  // ... AND AN ANSWER THAT NAMES NO OFFER: there is nothing there to approve, and a press drawn
  // under "No update is ready for your approval right now." is the contradiction this lane is for.
  if (platformAnswered(view) && platformOffer(view) === "") return true;
  // ... AND THE PIERCLOUD'S OWN WITHDRAWAL (NEW-68-A): the release is gone on every load, not
  // only while the console answers. A press is about the release printed beside it, so the
  // block's own version is asked first, then the one a press would target.
  if (withdrawnRelease(view) !== null) {
    const named = RELEASE_RE.test(String(version)) ? String(version) : pressTarget(view);
    if (releasedWithdrawn(view, named) || releasedWithdrawn(view, platformOffer(view))) return true;
  }
  // ... AND THE RUN'S OWN WORD, WHICH BEATS THE PLATFORM'S PERMISSION (NEW-81-B): tutto's
  // console answered {"last_attempt":{"to":"0.3.186","retry":true}} -- a tap it vouched for --
  // while the run that had been LAUNCHED for 0.3.186 applied nothing of it and ended
  // reason=no-intent. A press there re-records the same approval for the same release and the
  // next run refuses the same way (retryReplaysARefusal, the door's own function and its one
  // reason); the account's answer cannot overrule the run's.
  // ... AND ONLY WHERE THAT RUN ENDED WITHOUT AN ATTEMPT STARTING (NEW-129-A, user walk run
  // 129, tenant test, 2026-12-21 19:18Z): the slice keeps its last run_end (unapplied
  // reason=no-intent for a release it holds) beside a later failed attempt for the same
  // release. updateRunEnded's own rule -- "an attempt that started is not a run that never
  // applied" -- is what decides whether the ending is the subject; retryReplaysARefusal alone
  // read the stale ending over the failure, withheld the retry the door and the console both
  // offered, and said "Your piercloud's own next run tries it ... nothing here to press."
  if (runEndedNoPressOn(view, version)) return true;
  // AND NOBODY PRESSES INTO A RUN (NEW-69-B): the slice's own record of the converge on the
  // root is the newest fact either file carries, and a press over it starts a second attempt.
  if (sliceInstallRunning(view)) return true;
  if (view === null || view === undefined || typeof view !== "object") return false;
  if (view.own_machine === true) return false;
  const target = RELEASE_RE.test(String(version)) ? String(version) : pressTarget(view);
  const release = failedRelease(view);
  if (target === "" || release === "" || target !== release) return false;
  if (!platformAnswered(view)) return false;
  const attempt = platformAttempt(view);
  return attempt === null || attempt.retry !== true;
}

// pressWithheldSays is the sentence a withheld press draws in its place, and it is the platform's
// own answer wherever the answer has words for it: the console's refusal when it names no offer,
// its "a new tap cannot change the outcome" where it said so, and the plain fact of the failed
// attempt where it said nothing (pushUnsaid). It never names a control the block does not draw.
export function pressWithheldSays(view: any = undefined, version: any = undefined) {
  // THE PIERCLOUD'S OWN SENTENCE FIRST, drawn verbatim: the writer that learned the withdrawal
  // wrote the one account of it, and this card prints that sentence rather than composing a
  // second (NEW-68-A). The door prints the same bytes off the same record.
  const withdrawn = withdrawnRelease(view);
  if (withdrawn !== null) {
    const named = RELEASE_RE.test(String(version)) ? String(version) : pressTarget(view);
    if (named === withdrawn.version || platformOffer(view) === withdrawn.version) return withdrawn.said;
  }
  if (platformSaysNoOffer(view) && view.own_machine !== true) return noOfferSays(view, version);
  const named = String(typeof version === "string" ? version : "");
  // ... AND OVER A RUN THAT ENDED WITHOUT APPLYING IT, the card says who tries again: this
  // piercloud's own next run. It is the door's sentence for the same shape, and it promises no
  // install -- there is nothing here to press, and the run that was launched for the release
  // already refused. The same updateRunEnded guard as platformPressWithheld (NEW-129-A): an
  // attempt that started is the failure arms' subject, never this ending's.
  if (runEndedNoPressOn(view, named)) return UPDATE_COPY.runEndedNext;
  const attempt = platformAttempt(view);
  if (attempt !== null && attempt.retry === false && (named === "" || attempt.to === named)) return UPDATE_COPY.nextNoRetry;
  return UPDATE_COPY.pressUnsaid(named);
}

export function approveLabel(view: any = undefined) {
  return retryOfOffered(view) ? UPDATE_COPY.retryApprove : UPDATE_COPY.bootApprove;
}

// windowFormReadable is whether the pane may OFFER the window's form: it is the same fact the
// headline's own sentence is built from (the view's readability), asked once. A document this
// build could not vouch for is not a licence to schedule anything: the form is drawn off, with
// windowUnreadable's one line, and no surface asks the person to save a schedule over a state
// nobody could read (user-walk run 58, NEW-58-1).
export function windowFormReadable(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  return view.state !== "unreadable";
}

// windowUnreadableLines is what the window's section SAYS where this build cannot vouch for
// the document: the last window it could read, when it has one, and one sentence saying why
// the form is not offered.
//
// THE HEADING IS NEVER LEFT ALONE (user-walk run 256, NEW-256-A). The arm that draws this used
// to be one sentence, which is right; what it threw away was the window the page had READ a
// minute earlier (read.known is exactly that: the last view this build could vouch for). A
// person opening the card during an install can be shown the schedule his piercloud really
// carries without a form over it -- and the form comes back by itself on the next read that
// answers (updateMoving keeps the tick running while a read is failing).
export function windowUnreadableLines(read: any = undefined) {
  const known = read !== null && read !== undefined && typeof read === "object" ? read.known : null;
  const window = known !== null && known !== undefined && typeof known === "object" ? known.window : null;
  // A WINDOW IS ITS SLOTS: an object with none is not a schedule this card can print (windowText
  // would answer the zone alone, which reads as a window of nothing).
  const text = window !== null && typeof window === "object"
    && Array.isArray(window.slots) && window.slots.length > 0 ? windowText(window) : "";
  if (text === "") return [UPDATE_COPY.windowUnreadable];
  return [UPDATE_COPY.windowUnreadableLast, UPDATE_COPY.windowSet(text)];
}

// windowFormDrawn: whether the window's CONTROLS may be drawn at all — not merely disabled.
//
// THE DEFAULTS ARE NOT FACTS (NEW-88-A, user walk run 88, 2026-12-21 06:58-07:00Z, pier's own
// laptop slice): for four minutes the card could not read the slice and drew, beside its own
// "We cannot show your piercloud's updates right now", the window form with THIS COMPONENT's
// defaults in it — Every day, 04:00, 1 h, Europe/Rome — while the console, about the same slice
// in the same minutes, said the window WAS set: "Mon, Tue, Wed, Thu, Fri, Sat, Sun 04:00-05:00
// Europe/Rome", restart by itself on. A disabled select still reads as an answer, and a first
// option is this browser's guess. So where the page cannot read the window there is no form under
// the sentence at all: NEW-58-1 turned these controls off, and off is still on the page.
export function windowFormDrawn(view: any = undefined, haveDoc: any = undefined) {
  return haveDoc === true && windowFormReadable(view);
}

// windowHeldShown is the one predicate behind "the attempt your window made did not finish":
// a release the updater has stopped relaunching is a fact about the RELEASE, and the sentence
// that says it names a WINDOW as the actor. With no window set there is no such actor, and the
// card drew both sentences three lines apart (user-walk run 57, NEW-57-3).
export function windowHeldShown(held: any = undefined, primary: any = undefined, window: any = undefined, view: any = undefined) {
  // ... AND NOT WHILE THE SLICE IS RETRYING IT BY ITSELF (NEW-205-A): the sentence's own
  // subject is the window, and a reader who takes "does not try it again" as "nobody will" was
  // told the opposite of what the record holds (retry {try:1,of:6}, no stopped word). Where a
  // try is live the card says so instead (windowRetrying).
  if (retryLive(view) !== null) return false;
  if (window === null || window === undefined || typeof window !== "object") return false;
  if (primary === null || primary === undefined || typeof primary !== "object") return false;
  return typeof held === "string" && held !== "" && held === primary.version;
}

// retryLive is THE RETRY THE SLICE IS RUNNING, from its own document: retry {try, of} with no
// stopped word means the boot retry gate has not declined, so the piercloud is trying the
// release again by itself (pc-first-boot's retry_gate, six tries; pier's console showed
// "PCCONVERGE-RETRY try=1/6 release=0.3.212004" at 23:47:03Z). A gate that declined writes its
// word (noretry, budget, refused, repeat) and the record then carries it -- that is not a
// retry this card may promise. Anything this build cannot read is no retry at all.
/** The retrying line, from ONE read of retryLive: a second call could answer differently between
 * the test and the two properties, and TypeScript is right to refuse the narrow (typecheck, this
 * branch's own red: TS2531 twice on the same line). */
function retrySaid(live: { try: number; of: number } | null) {
  if (live === null) return null;
  return h("p", { className: "text-muted-foreground" }, UPDATE_COPY.windowRetrying(live.try, live.of));
}

export function retryLive(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const retry = view.retry;
  if (retry === null || retry === undefined || typeof retry !== "object" || Array.isArray(retry)) return null;
  if (typeof retry.stopped === "string" && retry.stopped !== "") return null;
  const of = Number(retry.of);
  const attempt = Number(retry.try);
  if (!Number.isInteger(of) || !Number.isInteger(attempt)) return null;
  if (of <= 0 || attempt <= 0 || attempt > of) return null;
  return { try: attempt, of };
}

// updateBadgeLabel is the accessible name of the sidebar's update mark, in the same words the
// card asks with: the release it is about and what the person has to do. It replaced a static
// "An update waits for your piercloud", which a screen reader heard as "Your piercloud, An
// update waits for your piercloud" -- an update waiting for a machine, no version, and
// nothing that says the person is needed (user-walk run 57, NEW-57-5).
export function updateBadgeLabel(view: any = undefined) {
  const answer = updateAnswer(view);
  if (answer === null || answer.action === null || answer.action.kind === undefined) return "";
  // THE DECIDER'S STORY NAMES THE SIDEBAR ROW VERBATIM (NEW-120-B): no locally
  // composed state word over a story the door draws in other bytes.
  const story = updateStory(view);
  if (story !== null) return story.headline;
  // THE ONE LINK ARM IS THE MOVE UNDER WAY, AND IT NAMES ITS RELEASE (NEW-90-A): "" left the row
  // saying "Your piercloud" over a card whose one sentence was that 0.3.188 was installing.
  if (answer.action.kind === "link") {
    const moving = platformUpdating(view);
    return moving === null ? "" : UPDATE_COPY.badgeUpdating(moving.to);
  }
  const version = typeof answer.action.version === "string" ? answer.action.version : "";
  if (answer.action.kind === "restart") {
    return version === ""
      ? "An update is installed and waits for a restart"
      : "The update to " + version + " is installed and waits for a restart";
  }
  return version === "" ? "An update needs your approval" : "An update to " + version + " needs your approval";
}

const RELEASE_RE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

export function platformUpdating(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const platform = view.platform !== null && typeof view.platform === "object" ? view.platform : null;
  if (platform === null || platform.state !== "updating") return null;
  const to = typeof platform.to === "string" && RELEASE_RE.test(platform.to) ? platform.to : "";
  if (to === "") return null;
  const from = typeof platform.from === "string" && RELEASE_RE.test(platform.from) ? platform.from : "";
  // THE MOVE THE CONSOLE NAMES IS OVER WHERE THIS PIERCLOUD RUNS ITS TARGET (NEW-90-A). The
  // console's record is the platform's, and it can lag a slice by hours: measured on tenant test
  // at 08:4xZ, the intent still said "updating 0.3.187 to 0.3.188 since 07:39:38Z" long after the
  // move had ended. "Updating to X" over a piercloud that RUNS X is the same defect one state
  // over from the offer this file already refuses at that release (updatePlatformOnScreen's
  // comparison), so the slice's own record ends the move here too.
  const running = typeof view.running === "string" ? view.running : "";
  if (running !== "" && running === to) return null;
  // ... AND WHEN IT STARTED, on this state only, and only when it parses: an instant this card
  // cannot place draws no time at all ("The update started ." is not a sentence). approved_at
  // is the same consent instant as since; step_started_at is the executor's current step's own
  // clock and is the ONLY one that dates the step (pc-control #3020).
  const instant = (value: any) => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value)) ? value : "";
  const step = typeof platform.step === "string" && platform.step.length <= 64
    && /^[a-z0-9][a-z0-9._-]*$/.test(platform.step) ? platform.step : "";
  return { from, to, since: instant(platform.since), approved_at: instant(platform.approved_at),
    step, step_started_at: instant(platform.step_started_at) };
}

// THE EXECUTOR'S OWN STEP ORDER FOR THE RELEASE UPDATE (pc-host BootSwitch): the number
// the card prints is the step's position in the op, never a count of the converge's roles.
const UPDATE_STEP_ORDER = [
  "incus.volume.release.ensure",
  "incus.device.release-next.attach",
  "guest.release.started",
  "guest.release.converged",
  "guest.restart.due",
  "bootchain.stage",
  "incus.vm.stop",
  "bootchain.render",
  "incus.vm.start",
  "bootchain.health",
  "incus.boot.offer",
  "tunnel.boot.offer",
  "bootchain.fallback",
];

// THE CARD DRAWS ONE STEP NUMBER (user walk run 158, NEW-158-B, tutto, 2026-12-22
// 14:41-14:43Z; lane card-one-step). The decider's sentence counts the converge's roles
// ("Version 0.3.207 is installing (part 1 of 2, step 9 of 34).", which advanced 8, 9, 10
// over five loads) while platformStepLine counts the executor's operations out of
// UPDATE_STEP_ORDER ("step 4 since today at 15:39", frozen at 4 for the whole converge
// because guest.release.converged is one operation). Both numbers are called "step" and
// they share no counter, so one card printed two: a person refreshing it watched the work
// advance in one line and stand still in the other, and could not tell which number was
// the progress.
//
// SO THE COUNT THE CARD ALREADY DRAWS WINS, AND THE OTHER LINE GOES. Where this view
// carries a count this card can vouch for (homeCardProgress -- the same rule the bar and
// the installing line read), the executor's line is not drawn at all, and the "since"
// goes with it: that clock dates a step the card is not showing, which is exactly the
// claim the door's own story rows stopped making (pc-tenant, run 157). Where there is no
// count, the executor's line is the only position the card has, and it stands, with its
// own clock -- never the consent instant.
export function cardStepLine(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  if (homeCardProgress(view) !== null) return "";
  if (storyNamesAStep(updateStory(view))) return "";
  return platformStepLine(view.platform);
}

// updateMoveLine is the ONE step number a page may draw (pc-tenant's update_move.go, NEW-238-A:
// "one position over the whole update"), in the door's own words.
//
// THE NUMBER A PERSON READS MUST NOT COUNT BACKWARDS (user-walk run 256, NEW-256-B, tenant test,
// 2026-12-23). The converge's own count is a fact about ONE ansible invocation: an update runs
// the play in halves (part 1 of 2, part 2 of 2) and may run it twice, and every one of those
// starts its count at 1 again. Test's own record went "step 19 of 39" at 15:07 to "step 11 of
// 39" at 15:09:49 because part 2 began -- the number went backwards under a person watching,
// and no number is better than one that does that. The slice decides its own position once
// (update_move.go: Step/Of where the total is known, Said in words where it is not, Done/Age
// once it ended) and this file draws THAT answer: "step 50 of 78" over the whole install, or
// the slice's words ("part 2 of 2"), or nothing at all.
//
// "" IS THE ONLY OTHER ANSWER, and it is the one an older slice gets: no move, no number. The
// same field is published to pc-tenant's /settings/updates (server.ts's updateReleaseFacts ->
// "move"), so the two pages a person reads about one install cannot disagree about it.
export function updateMoveLine(move: any = undefined) {
  if (move === null || move === undefined || typeof move !== "object") return "";
  if (Number.isInteger(move.step) && move.step >= 1 && Number.isInteger(move.of) && move.of >= move.step) {
    return UPDATE_COPY.position({ step: move.step, of: move.of });
  }
  // The slice's words, bounded again here: this bundle never prints a phrase it did not vouch
  // for, whatever wrote the record.
  const said = typeof move.said === "string" ? move.said.replace(/\s+/gu, " ").trim() : "";
  return said === "" || said.length > 60 ? "" : said;
}

// cardPageStepLine is the card PAGE's one position (the Updates pane and the story arm above it).
//
// IT EXISTS BECAUSE cardStepLine's OWN RULE IS TRUE ON ONE SURFACE AND FALSE ON THE OTHER. That
// rule answers "" where the view carries a count, on the premise that the count is already drawn
// -- and it is drawn by the home rail's bar, whose line names the half and the count. The card's
// own page draws the bar WITHOUT a position (updateProgressLine answers the position only for
// homeCard), so on the page the rule suppressed the number twice over: the walk read a card that
// named no step at any moment while its record carried one. Here the slice's move is drawn
// first, the executor's own step clock second, and nothing where a count is already on the paint.
export function cardPageStepLine(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  if (storyNamesAStep(updateStory(view))) return "";
  const moved = updateMoveLine(view.move);
  if (moved !== "") return moved;
  if (homeCardProgress(view) !== null) return "";
  return platformStepLine(view.platform);
}

// ... AND THE COUNT THE CARD IS ALREADY SHOWING IS WHATEVER NAMED IT (user walk run 176,
// NEW-176-B, test, 2026-12-22 18:43-18:47Z). The rule above was written over the view's
// progress object, and the card draws its count from TWO places: that object, and the
// decider's own sentence, which spells its count in words ("Version 0.3.209 is installing
// (part 1 of 2, step 10 of 35)."). Where the slice's progress line was one this build
// could not read, the first was null while the card was plainly printing the second, and
// the executor's line came back underneath it: "step 10 of 35" over "step 4 since today
// at 19:42", on the home rail, the card page and /updates, and the lower number stood
// still across a re-read that moved the upper one.
//
// SO A CARD THAT IS PRINTING A STEP COUNT PRINTS NO SECOND ONE, whatever named it. The
// one position and the one clock belong to the count a person is reading.
export function storyNamesAStep(story: any = undefined) {
  if (story === null || story === undefined || !Array.isArray(story.sentences)) return false;
  // THE DECIDER'S OWN SENTENCE CAPITALISES IT ("Step 3 of 78.", pc-tenant's
  // updateStoryPositionSaid), and this guard was case-sensitive: the count the story was
  // plainly printing did not match, so the guard answered "no step" and the executor's clock
  // was drawn under a page that already had a position. One letter of a Go sentence decided
  // whether a card printed one number or two.
  return story.sentences.some((line: any) => typeof line === "string"
    && /(^|[^0-9])step [0-9]{1,4} of [0-9]{1,4}([^0-9]|$)/i.test(line));
}

// platformStepLine is the ONE sentence a move in flight owes about its step clock:
// "step N since <step_started_at>", from the executor's own started_at (pc-control #3020).
// It is "" when the console named no step, no step clock, or a clock this bundle cannot
// place -- never the consent time (approved_at/since) substituted for the step's start.
export function platformStepLine(platform: any = undefined) {
  if (platform === null || typeof platform !== "object") return "";
  const step = typeof platform.step === "string" ? platform.step : "";
  const n = UPDATE_STEP_ORDER.indexOf(step) + 1;
  if (n < 1) return "";
  const at = typeof platform.step_started_at === "string" ? platform.step_started_at : "";
  if (at === "" || at.length > 64 || !Number.isFinite(Date.parse(at))) return "";
  const when = updateWhen(at);
  if (when === "") return "";
  return UPDATE_COPY.updatingStep(String(n), when);
}

// updateFellBack: the record of an update the restart did NOT finish, as this bundle
// will draw it, or null. The server artifact has already validated the record against
// the updater's own shapes; the same rules are repeated here because this bundle never
// trusts a view it did not build (updateBootChainLive and updateChainDidNotTake follow
// the same rule), and one of them is a sentence no read can stand behind: a record that
// names the release that RUNS would say "the update to X did not take, so your piercloud
// runs X" (pc-control #2354, the same defect one surface over).
//
// THE RELEASE THE VIEW REPORTS RUNNING IS ALREADY THE BOOTED ONE (main's ruling 2026-12-21,
// user walk run 99, NEW-99-A): server.ts's updateBooted answers with the fallback record's
// back_to while it stands, so the release this file reads as "running" is the one the machine
// came up on and never the userspace marker. This guard is the second reading of the same rule,
// for a view this bundle did not build: a record naming the release that runs -- and no other
// chain to name -- is a fault, not a move.
export function updateFellBack(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const fell = view.fell_back;
  if (fell === null || fell === undefined || typeof fell !== "object" || Array.isArray(fell)) return null;
  const release = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
  const version = typeof fell.version === "string" && release.test(fell.version) ? fell.version : "";
  if (version === "") return null;
  const backTo = typeof fell.back_to === "string" && release.test(fell.back_to) ? fell.back_to : "";
  const runs = typeof view.running === "string" ? view.running : "";
  // ONE NUMBER IS NEVER BOTH THE MOVE THAT FAILED AND THE ONE THAT BOOTS (pc-control
  // #2354, and the reason the two-version display is gone: owner ruling 2026-12-21 02:16Z,
  // "all that fallback logic to show two different versions is bullshit and should be
  // gone"). A record naming the release that runs is the mixed state -- the userspace
  // applied and the chain did not -- so it is a FAULT (boot_chain.outcome) and never a
  // move this card states; a card that stated it would say "the update to X did not take,
  // so your piercloud runs X".
  if (runs === version) return null;
  return { version, back_to: backTo, at: typeof fell.at === "string" ? fell.at : "" };
}

// updateFellBackLine is the card's sentence for that record, and "" where there is none:
// what did not take, and that nothing was lost with nothing left to press. ONE version is
// named and it is the release that did not take -- never a second one (owner ruling
// 2026-12-21 02:16Z: "The card shows ONE version. booted stays only as a fault detector").
export function updateFellBackLine(view: any = undefined) {
  const fell = updateFellBack(view);
  if (fell === null) return "";
  // THE RELEASE IT CAME BACK TO, AND WHEN (see UPDATE_COPY.fellBackBack). The version is the
  // one this card may print as running: view.running is what the updater's document says the
  // piercloud BOOTED, and back_to is the same fact on a document that carries no running
  // release. An instant this card cannot read draws no date at all (updateWhen's own rule),
  // never "just now": a fallback with no clock in it is the sentence that made 26 hours read
  // as a minute, and one the updater did not stamp is a record this bundle cannot date.
  const running = typeof view.running === "string" && RELEASE_RE.test(view.running)
    ? view.running
    : typeof fell.back_to === "string" && RELEASE_RE.test(fell.back_to) ? fell.back_to : "";
  const head = running === ""
    ? UPDATE_COPY.fellBackHead(fell.version)
    : UPDATE_COPY.fellBackBack(running, updateWhen(fell.at));
  return head + " " + UPDATE_COPY.fellBackPledge;
}

// attemptEnded: the document's last attempt ended without switching anything, WHATEVER this
// build could vouch for around it. It reads the record, never the state word, because the
// two shapes that mark a document unreadable (a state this build does not know, a staged
// release it cannot raise) say nothing about the attempt: tutto's card was one bare
// sentence over a record that named its own failed try (user-walk run 50, 2026-12-20).
export function attemptEnded(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  if (view.state === "failed") return true;
  if (view.state !== "unreadable") return false;
  const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  return last !== null && (last.outcome === "failed" || last.outcome === "interrupted");
}

// updateStory is the DECIDER'S ONE STORY (main's ruling 2026-12-21), validated by the
// same shape rules server.ts enforced: headline and sentences are rendered verbatim,
// action is the one optional control, facts are never read or drawn. Absent or
// malformed is null and the card fails closed (no local update-state story).
export function updateStory(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const raw = view.story;
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.state !== "string" || !/^[a-z0-9_-]{1,64}$/.test(raw.state)) return null;
  if (typeof raw.headline !== "string" || raw.headline === "" || raw.headline.length > 400) return null;
  if (raw.version !== undefined && (typeof raw.version !== "string" || !RELEASE_RE.test(raw.version))) return null;
  if (!Array.isArray(raw.sentences) || raw.sentences.length > 16) return null;
  for (const line of raw.sentences) {
    if (typeof line !== "string" || line.length > 1000) return null;
  }
  let action: any = null;
  if (raw.action !== undefined && raw.action !== null) {
    if (typeof raw.action !== "object" || Array.isArray(raw.action)) return null;
    if (raw.action.kind !== "chain" && raw.action.kind !== "install" && raw.action.kind !== "restart" && raw.action.kind !== "approve") return null;
    if (typeof raw.action.label !== "string" || raw.action.label === "" || raw.action.label.length > 80) return null;
    if (typeof raw.action.version !== "string" || !RELEASE_RE.test(raw.action.version)) return null;
    action = { kind: raw.action.kind, label: raw.action.label, version: raw.action.version };
  }
  return {
    state: raw.state,
    version: typeof raw.version === "string" ? raw.version : "",
    headline: raw.headline,
    sentences: raw.sentences.map((line: string) => readerTimes(line)),
    action,
  };
}

// homeStoryShown: the decider's story when THIS card may draw it, or null where it may not.
//
// THE STORY MAY NOT CALL A PIERCLOUD UP TO DATE OVER PACKAGES IT DID NOT COUNT (main's ruling
// 2026-12-23; user walk runs 231, 232 and 235, tenant test). The decider's story is the
// RELEASE's account, and its up-to-date headline is true of the release; on the home card it is
// the only sentence between the card's title and its one link, so a person reads it as the
// answer about the machine. test's home said "Your piercloud is up to date / Your piercloud runs
// version 0.3.211." in the same minutes its own Updates card read "1 security update is waiting"
// and "39 other updates are waiting", and its console read 0 and 0 from a 72-minute-old
// publication. Three surfaces, three answers, one machine.
//
// WHICH SENTENCE REPLACES IT IS THIS CARD'S OWN ANSWER, never a second copy here: the answer
// names the release and then the counts' words (patchWaitingLines) or "cannot check"
// (patchUnknown), from the same document the card reads. That is the one reader.
//
// A STORY THAT IS NOT THE UP-TO-DATE ONE IS NEVER DROPPED: an install in flight, a failure, a
// retry, a restart and a fallback are each the newer business, and each of them already says
// what it is about.
// pc-prefix-ok: PIERCLOUD_COPY is this file's own copy-table name.
export function homeStoryShown(story: any = null, patch: any = undefined) {
  if (story === null || typeof story !== "object") return null;
  if (story.state !== "up_to_date") return story;
  // No package facts in the document at all: this build has nothing to contradict the claim
  // with, and it does not invent one (the card's own Security updates block keeps its word for
  // a tool that predates the facts).
  if (patch === null || typeof patch !== "object") return story;
  return patchCountsKnown(patch) && patchWaitingLines(patch).length === 0 ? story : null;
}

// storyRunningLine: the release the piercloud runs, said by the card when the story does not.
//
// THE CARD NAMED NO VERSION WHILE AN UPDATE INSTALLED (user walk run 234, NEW-234-B, tenant
// tutto): its home read "Installing 0.3.225 / Started 3 minutes ago. / Your last update took 7
// minutes. / Your piercloud keeps working while it installs; it pauses only to restart." and no
// "runs version" line at all, while the card one click away read "Your piercloud runs version
// 0.3.224. Installing 0.3.225: step 29 of 36." The fact exists in the document (view.running,
// the release the updater says it booted) and nowhere on the page the person opens.
//
// IT IS THE CARD'S SENTENCE, OUTSIDE THE STORY BLOCK: the story's words are the slice's own and
// are drawn verbatim; this is the one fact the story left out, so it is said under the block and
// in the card's own words. A story that already names the version gets nothing, and a document
// that names none gets nothing (V9: no surface invents a version).
export function storyRunningLine(story: any = null, running: any = "") {
  if (story === null || typeof story !== "object") return "";
  const version = typeof running === "string" && RELEASE_RE.test(running) ? running : "";
  if (version === "") return "";
  const sentences = Array.isArray(story.sentences) ? story.sentences : [];
  const said = [typeof story.headline === "string" ? story.headline : "", ...sentences].join(" ");
  if (said.indexOf(version) >= 0) return "";
  return UPDATE_COPY.running(version);
}

// storyCardAction maps the decider's one action onto this card's transport: a chain
// consent, a slice install and a hosted restart's passkey approval (kind "approve",
// NEW-135-A) are the piercloud's own approval page (the card cannot mint the passkey
// assertion and never installs or restarts on its own), and an own-machine restart is
// the slice's restart tap. The label stays verbatim.
function storyCardAction(story: any = undefined) {
  if (story === null || story === undefined || story.action === null) return null;
  // WHICH PRESS IT IS COMES FROM story-action.ts, NOT FROM HERE (2026-12-25): the route a page of
  // bb's reads publishes the same action, and a second split in this file could name a press one
  // surface offers and another cannot take. This adds only the address a window owns.
  const transport = storyActionTransport(story.action.kind);
  if (transport === "page") {
    return { kind: "approve", href: approvalPageURL(), label: story.action.label, version: story.action.version };
  }
  if (transport === "tap") return { kind: "restart", label: story.action.label, version: story.action.version };
  return null;
}

export function updateAnswer(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  // THE DECIDER'S STORY ANSWERS EVERY QUESTION WHEN IT IS PRESENT (main's ruling
  // 2026-12-21): no state arm below runs over it, so the card cannot say a second
  // story beside the one the door draws.
  const story = updateStory(view);
  if (story !== null) {
    return {
      headline: story.headline,
      detail: story.sentences.join(" "),
      sentences: story.sentences,
      action: storyCardAction(story),
    };
  }
  // A DOCUMENT THIS BUILD COULD NOT VOUCH FOR WHOLE STILL ANSWERS WITH WHAT IT READ (user-walk
  // run 50, tutto): the arms below draw the attempt it recorded, the offer it carries and the
  // release it runs; where none of them applies, the sentence names the half that did not
  // read. What it never does is claim "up to date" -- that arm requires the document's own
  // word, and an unreadable view does not have it.
  if (view.state === "never_checked") return null;
  const running = typeof view.running === "string" ? view.running : "";
  const primary = primaryOffer(view);
  // THE RELEASE THIS PIERCLOUD'S OWN RECORD SAYS WAS TAKEN BACK (NEW-68-A): home says the
  // withdrawal in the writer's own sentence and offers nothing. It is drawn here, before every
  // offer arm, because the block the offer would have drawn is exactly the one that must not
  // appear -- and it is the whole answer while the withdrawn release is the only thing on the
  // card that would have asked for a press.
  const withdrawn = withdrawnRelease(view);
  // ... AND THE ATTEMPT THE DOCUMENT HOLDS IS ONE OF THE SUBJECTS IT MAY BE ABOUT (user-walk run
  // 71, NEW-71-B, 2026-12-21). The withdrawal block is present exactly when there is NOTHING to
  // install -- pc-tenant's updater retires the stage in the same write -- so an arm that needed
  // an offer standing to speak would never be said on the one document the block is written for:
  // test's 01:00:02Z document has no offer, keeps the failed 0.3.184 attempt in last_result, and
  // the withdrawal is about that attempt. The release this document last attempted is the third
  // way the block names its subject, beside the platform's offer and the slice's own.
  const attempted = view.last_result !== null && typeof view.last_result === "object"
    && typeof view.last_result.version === "string" ? view.last_result.version : "";
  if (withdrawn !== null
    && (releasedWithdrawn(view, platformOffer(view))
      || (primary !== null && releasedWithdrawn(view, primary.version))
      || releasedWithdrawn(view, attempted))) {
    // ... AND THE CONSOLE'S ONE ACCOUNT WINS WHERE IT COMPOSED ONE (pc-control #3204, main's
    // ruling 2026-12-23): the withdrawal adds its sentences to the failure's instead of standing
    // in their place. First sentence as the headline, the rest as the section under it, in the
    // console's order and in its own words (NEW-226-A: tutto's card replaced the failure with
    // "Version 0.3.221 was withdrawn..." and said nothing about the update that had stopped).
    const story = platformStory(view);
    if (story !== null) {
      return { headline: story[0], detail: story.slice(1).join(" "), action: null };
    }
    return { headline: withdrawn.said, action: null };
  }
  // THE CONSOLE'S OWN WITHDRAWAL ANSWER OUTRANKS A STALE FAILURE OR OFFER (NEW-132-A/B,
  // user-walk run 132, 2026-12-21 20:17Z): the slice's document still carried 0.3.199 failed
  // (or a stray 0.3.199 approval beside the failed 0.3.198) while the platform had taken
  // 0.3.199 back and the console said so. No Try again, no approval, one sentence naming
  // what it keeps; the same rule the door draws.
  const consoleWithdrawn = consoleWithdrawnSays(view);
  if (consoleWithdrawn !== "" && view.own_machine !== true) {
    // THE SAME RULE AS THE ARM ABOVE, for the console's answer about a release this document did
    // not attempt: where the console composed the account, this card prints its sentences.
    const story = platformStory(view);
    if (story !== null) {
      return { headline: story[0], detail: story.slice(1).join(" "), action: null };
    }
    return { headline: consoleWithdrawn, action: null };
  }
  // THE RUN THAT WAS GOING TO INSTALL IT HAS ENDED AND APPLIED NOTHING (NEW-81-B), and home
  // says so before any arm that would offer the update again. It is the same order the door
  // keeps (its run-ended panel is drawn before every arm that says the move is about to start),
  // the same two sentences, and no action at all: the approval is recorded, the next run reads
  // it, and a press here would be a second approval of the same release.
  const endedRun = runEndedNotInstalled(view);
  if (endedRun !== null) {
    return {
      headline: UPDATE_COPY.runEndedLead(endedRun.to),
      // THE PLEDGE, and the ending's own instant in the section below it (the door's disclosure
      // row): home is one sentence with one line under it, and it dates nothing the section's
      // own line carries.
      detail: UPDATE_COPY.runEndedRuns(running),
      action: null,
    };
  }
  // The restart countdown comes first: the update is installed and the
  // piercloud restarts by itself when the instant passes. Its one action is the
  // countdown's own pair, Restart now and Not now.
  // ... AND NOT OVER A NEWER RELEASE (user-walk run 85, NEW-85-B): a countdown is about the
  // release it just installed, and it is not a reason for the NEXT one to go unmentioned. tutto's
  // card, having checked fresh, drew only "Restarting 0.3.186 / The restart has not started yet"
  // while its own door said "Version 0.3.187 is available" and the offer block below stayed
  // hidden -- two halves of one card disagreeing about what was waiting, because this arm (and
  // that block's gate) treated any standing countdown as "nothing else to say". Where the offer
  // is a newer release, the offer arm below answers, exactly as updateNextStep already does.
  // A RESTART THAT CANNOT FINISH ITS CHAIN ASKS NOTHING, AND SAYS WHAT RUNS (user walk run 113,
  // NEW-113-B; pier's own laptop slice, 2026-12-21 14:58Z). The card carried only "Your
  // piercloud restarts tonight at 04:00 AM ... [Restart now]" over a release that was already
  // installed and running and a chain that had been refused one minute after the apply: the
  // one sentence a person needs -- what runs, that its new boot chain was not installed, and
  // that nothing is owed -- was on neither surface of the card. The updater's own sentence is
  // drawn verbatim under it (boot_chain.detail), exactly as this file draws every other chain
  // fact.
  if (updateRestartCannotFinish(view)) {
    return {
      headline: chainRunsTheCardSays(view),
      detail: typeof (view as any).boot_chain?.detail === "string" && (view as any).boot_chain.detail !== ""
        ? (view as any).boot_chain.detail + " " + UPDATE_COPY.chainNothingToDo
        : UPDATE_COPY.chainNothingToDo,
      action: null,
    };
  }
  // ... AND WHERE IT CAN FINISH ONE, THE ANSWER SAYS WHAT THE RESTART IS FOR (NEW-113-B):
  // "Ready to restart 0.3.194001" names a version and no purpose, and a person who has just
  // read that the update is in place cannot tell what the restart is doing.
  const countedRestart = updateRestartThatFinishes(view) !== null;
  if (countedRestart && !(primary !== null && offerAboveCountdown(view, primary.version))) {
    return {
      headline: restartLine((view as any).restart, countdownLeft((view as any).restart)),
      detail: updateRestartPurpose(view),
      action: { kind: "countdown", restart: (view as any).restart },
    };
  }
  // THE UPDATE THAT WENT BACK comes here, and it is the one arm that OUTRANKS a chain
  // waiting for a passkey and an owed restart: both would act on the release the
  // piercloud went back from, and the door draws no press over it either (pc-tenant
  // f122acec). Its facts are the door's -- what did not take, and that nothing was lost --
  // and it has no action at all: what a fallback is owed is the NEXT release, which the
  // offer arm below takes when one arrives (a version is never re-issued, owner ruling
  // 2026-12-20).
  const fellBackLine = updateFellBackLine(view);
  if (fellBackLine !== "" && primary === null && platformOffer(view) === "") {
    return { headline: fellBackLine, action: null };
  }
  // AN UPDATE WHOSE BOOT CHAIN NOBODY APPROVED (pc-tenant #3914, ee8e94771; the updater's
  // word is "chain_unapproved"; owner ruling 2026-12-21 02:13Z: "boot and release are one
  // and they ship together never weird mixes of version"). Until this arm existed the word
  // was outside this build's vocabulary, so the whole document failed closed and the card
  // said nothing about the update it had just installed. ONE line, and the one act is the
  // page whose passkey approves the chain -- the same approve link every other approval on
  // this card draws, and never a restart, which would boot the chain no arm has been made
  // for. It outranks a chain waiting for a passkey below (it is the same fact said in this
  // state's own words), and it never says "up to date" and never prints a second version.
  if (view.state === "chain_unapproved") {
    const waitingVersion = typeof running === "string" && RELEASE_RE.test(running) ? running : "";
    return {
      headline: UPDATE_COPY.chainUnapproved,
      action: { kind: "approve", href: approvalPageURL(), label: UPDATE_COPY.bootApprove, version: waitingVersion },
    };
  }
  // ... AND THE ONE CHAIN STATE WHOSE ACT IS ON ANOTHER PAGE (lane byoh-canary-h's
  // finding, 2026-12-19; lane canary-ux): a release's boot chain waits for the tenant's
  // own passkey on the piercloud's own page, and this card said nothing about it. Its
  // one action is that page -- a link, like every approval -- and never a restart,
  // which would boot the chain no arm has been made for.
  // ... AND NEVER FOR A CHAIN THE PIERCLOUD WENT BACK FROM (pc-tenant progress-state
  // contract, 2026-12-20; user-walk run 49 on pier). The arm below is the approval of a
  // release this piercloud is ON, and the fallback record says it is not: the door draws
  // no press there either (pc-tenant's bootChainOwed answers "" when wentBack()). Without
  // this guard the fell-back arm above yields whenever a platform offer stands, and the
  // card then drew the live approve link for the chain of the release that did not take.
  const waitingChain = fellBackLine === "" ? updateChainAwaitingApproval(view) : null;
  if (waitingChain !== null) {
    return {
      headline: UPDATE_COPY.chainAwaiting,
      detail: typeof waitingChain.detail === "string" ? waitingChain.detail : "",
      action: { kind: "approve", href: approvalPageURL(), label: UPDATE_COPY.bootApprove, version: waitingChain.version },
    };
  }
  // An apply is running (the root tool wrote "applying" and an attempt whose
  // outcome is still "running"): say so, with the converge's own position and
  // the time since THAT attempt began (never the document's generated_at, which
  // a run that only re-wrote the document moves), and offer no action.
  if (view.state === "applying") {
    const stepLine = cardStepLine(view);
    return {
      headline: UPDATE_COPY.installing(primary === null ? "" : primary.version, view.progress,
        typeof view.attempt_started === "string" ? view.attempt_started : ""),
      detail: stepLine,
      action: null,
    };
  }
  // THE ATTEMPT THAT RAN AND DID NOT SWITCH ANYTHING comes before the offer,
  // because a failed apply leaves its release STAGED (that is what makes the
  // next press retry it) and the offer arm below would then answer "Update
  // available: A → B" about the very release that had just failed. That is the
  // card pier measured on 2026-12-18: its converge failed at 23:31Z inside 16
  // seconds and the home card never said so -- before the failure reached the
  // document it drew "applying", and after it the card drew nothing at all,
  // because "failed" was not a state this plugin would read. The headline is
  // UPDATE_COPY.failed (what did not finish, when, that nothing changed and what
  // still runs), the detail is the root tool's own one-line sentence, and the
  // one action is the same approval every offer has.
  // A CONVERGE IS RUNNING RIGHT NOW, so there is nothing to approve and nothing to
  // retry: the slice's own run record says so, and it is drawn before the failure
  // the document still carries from the attempt before it (2026-12-19, measured on
  // home.pier.piercloud.net: the executor's converge at step 16 of 32 while this
  // card said "did not finish ... approve it again" over a LIVE "Approve the update"
  // -- a press that could only start a second attempt on a run already moving).
  const runningNow = view.converge_running !== null && typeof view.converge_running === "object"
    ? view.converge_running : null;
  if (runningNow !== null) {
    const installingVersion = typeof runningNow.version === "string" && runningNow.version !== ""
      ? runningNow.version : primary === null ? "" : primary.version;
    const stepLine = cardStepLine(view);
    return {
      headline: UPDATE_COPY.installing(installingVersion,
        view.progress !== null && typeof view.progress === "object" ? view.progress : null,
        typeof runningNow.started === "string" ? runningNow.started : ""),
      detail: stepLine,
      action: null,
    };
  }
  // A MACHINE OF THE PERSON'S OWN HAS NO APPROVAL TO OFFER, whatever the last attempt did
  // (pc-tenant #3418, and the ADR's own limit: the console never offers a release to such a
  // piercloud, so its page's press is the owner's, on the owner's own page). The retry below
  // keeps the tap when the slice's own updater is the door (tapHere) and draws NO approval
  // link when it is not, because that page cannot approve anything here.
  // THE ATTEMPT, FROM WHICHEVER HALF COULD NAME IT (user-walk run 60, N60-1, tutto, 2026-12-20):
  // the slice's own document first, and where that document is one this build cannot read, the
  // attempt the PLATFORM recorded (platformAttempt) -- a field of the same answer the offer is
  // read from. Only on the unreadable arm: a readable document that says what it is doing is
  // never overruled by an older attempt the platform remembers.
  const platformFailed = view.state === "unreadable" ? platformAttempt(view) : null;
  if (attemptEnded(view) || platformFailed !== null) {
    const last = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
    const attempted = last !== null && typeof last.version === "string" && last.version !== ""
      ? last.version : platformFailed !== null ? platformFailed.to : primary === null ? "" : primary.version;
    // THE STEP THE CONVERGE NAMED comes first when the slice has one (it is the
    // more specific fact, and it is what the tenant can act on); the root tool's
    // own one-line sentence is the fallback, and it is the document's, never this
    // card's.
    const detail = updateFailureDetail(view);
    // A retry of the owner's own build is this page's tap too: the approval link
    // would lead to a console that never offers that release.
    // A slice-side tap needs the slice's own attempt: the platform arm links to the door, which
    // re-reads the document itself, and never asks this page to apply over a record it could
    // not read.
    const retryHere = attemptEnded(view) && primary !== null && primary.version === attempted && tapHere(primary);
    return {
      headline: attemptEnded(view) ? updateFailure(view) : updatePlatformFailure(view),
      detail,
      // The action says what the press IS: a retry of the offered release, or the approval of a
      // release that is not the one that failed (approveLabel, from retryOfOffered).
      action: platformPressWithheld(view, attempted)
        ? null
        : retryHere
          ? passkeyDoor(UPDATE_COPY.retryInstall, attempted)
          : view.own_machine === true
            ? null
            : { kind: "approve", href: approvalPageURL(), label: approveLabel(view), version: attempted },
    };
  }
  // An approved update the root tool holds until the piercloud's start-up work
  // ends: it is approved, so there is nothing to tap; and it is not installing,
  // so the card does not say so.
  if (updateWaitingNow(view)) {
    const version = typeof view.waiting.version === "string" && view.waiting.version !== ""
      ? view.waiting.version : primary === null ? "" : primary.version;
    return { headline: UPDATE_COPY.waiting(version), action: null };
  }
  // Every offer, a boot-image one or a release, has ONE action: the passkey
  // approval on the piercloud's own page (ADR 2026-12-17). The old Update now
  // installed only the in-place half and left the restart for a second tap on
  // another surface.
  // A HOSTED PIERCLOUD'S OFFER IS THE PLATFORM'S, AND A WITHDRAWN ONE IS NOT AN OFFER
  // (user walk run 59, NEW-59-A, 2026-12-20): the console answers "there is no update to offer
  // this piercloud right now", and this card went on naming 0.3.183 from the slice's own
  // staged tree, with a live Approve under it, for nineteen minutes. A machine of the
  // person's own is the exception the rule already has: its releases come from its own card,
  // and the console never offers them at all.
  if (platformSaysNoOffer(view) && view.own_machine !== true) {
    return { headline: noOfferSays(view, primary === null ? "" : primary.version), action: null };
  }
  if (primary !== null && !platformReplacesStaged(view, primary)) {
    // The owner's own build takes its tap here (tapHere): the approval link
    // leads to a page whose console round trip has no offer for it.
    const here = tapHere(primary);
    const headline = primary.kind === "boot-image"
      ? UPDATE_COPY.bootAvailable(running === "" ? "the last one" : running, primary.version)
      : running === "" ? UPDATE_COPY.availableNoRunning(primary.version) : UPDATE_COPY.available(running, primary.version);
    // ON A MACHINE OF THE PERSON'S OWN THERE IS NOTHING TO APPROVE HERE (pc-tenant
    // #3418 writes own_machine into the document; the plugin's follow-up reads it).
    // The tap this card's own request door makes stays -- it is the slice's own
    // updater, not an approval -- and the console's approval page is never linked,
    // because on a BYOH piercloud that page answers own_machine/unavailable.
    // ... AND THE SAME ANSWER FOR AN OWN BUILD'S BOOT-IMAGE MOVE ON A SLICE WHOSE DOCUMENT
    // DOES NOT SAY WHOSE MACHINE IT IS (2026-12-20, the user walk's X1): own_machine is a
    // fact about hardware an older updater does not write, while the signer and the number
    // are in every document. An own chain move has no control anywhere -- not here (tapHere
    // is false) and not on the approval page, which draws an approval only for what the
    // console offers -- so the card says where the approval lives and draws no link.
    if (view.own_machine === true || ownChainMove(primary)) {
      return {
        headline,
        signed: signedLine(primary),
        detail: ownChainMove(primary) ? UPDATE_COPY.ownChainNeedsYourPasskey : UPDATE_COPY.ownMachineNothingToApprove,
        action: here ? passkeyDoor(UPDATE_COPY.install, primary.version) : null,
      };
    }
    return {
      headline,
      signed: signedLine(primary),
      action: here
        ? passkeyDoor(UPDATE_COPY.install, primary.version)
        : { kind: "approve", href: approvalPageURL(), label: UPDATE_COPY.bootApprove, version: primary.version },
    };
  }
  // THE PLATFORM'S OFFER, WHEN THE SLICE HAS NOTHING STAGED (user-walk 2026-12-20, run 29,
  // V1). The one action is the door -- the piercloud's own approval page, which is where
  // the offer is read and where the passkey signs it -- exactly as every staged offer's
  // is. NOTHING is drawn on a machine of the person's own: the console never offers a
  // release to it (pc-tenant #3418), so a link there would open a page that can only
  // refuse.
  const offered = platformOffer(view);
  if (offered !== "") {
    return {
      headline: running === "" ? UPDATE_COPY.availableNoRunning(offered) : UPDATE_COPY.available(running, offered),
      // ... WITH THE SIGNER THE CONSOLE NAMED, on the answer as on the block (run 74,
      // NEW-74-B): the staged arm beside this one has always carried it, and two answers
      // about one release may not differ in the facts they hold.
      signed: platformSignedLine(view),
      detail: UPDATE_COPY.approveBody,
      action: view.own_machine === true
        ? null
        : { kind: "approve", href: approvalPageURL(), label: UPDATE_COPY.bootApprove, version: offered },
    };
  }
  // THE MOVE THAT IS RUNNING (run 56, NEW-56-1), one state over from the offer above and the
  // one state this bundle had no arm for: the platform says an update to a release is under
  // way, so the card says so instead of falling through to the document's "the current
  // release" (the slice's own record has not seen the move start, which is exactly the
  // silence the walk measured). Nothing is asked of the person: the approval is already
  // given, and the one act is the page that shows the steps.
  const moving = platformUpdating(view);
  if (moving !== null) {
    const stepLine = platformStepLine(view.platform);
    return {
      headline: moving.from === "" ? UPDATE_COPY.updatingTo(moving.to) : UPDATE_COPY.updatingFromTo(moving.from, moving.to),
      detail: stepLine === "" ? UPDATE_COPY.updatingDetail : UPDATE_COPY.updatingDetail + " " + stepLine,
      action: { kind: "link", href: approvalPageURL(), label: UPDATE_COPY.seeUpdate },
    };
  }
  // After the restart: the version it brought and its release-notes line.
  if (view.phase === "updated" && view.updated !== null && typeof view.updated === "object") {
    return { headline: UPDATE_COPY.updatedTo(view.updated.version), detail: view.updated.summary || "", action: null };
  }
  if (view.restart_owed === true) {
    return {
      headline: UPDATE_COPY.restartHeadline,
      // "Restart now", the same word the countdown's own button uses: the label
      // says WHEN, and a reader who wants it before their window should not have
      // to read "Restart to finish the update" as a second, softer thing
      // (owner report 2026-12-17).
      action: { kind: "restart", label: UPDATE_COPY.restartNow, version: running === "" ? "0.0.1" : running },
    };
  }
  // ... and it names the release it runs, which is the one fact the hosted
  // cards' "Updated to" news carried only for as long as the record was news.
  //
  // AND IT NEVER SAYS "EVERYTHING" OVER A MACHINE THAT IS WAITING (2026-12-20,
  // user-walk W4, pier): the pill read "Everything is up to date." while this card's
  // own Details, thirty seconds later, named 38 waiting operating system packages. The
  // count is the document's, and so are the words: patchWaitingLines is the function
  // PatchLines draws, so the pill and the card say one thing. The headline falls back to
  // the RELEASE fact -- "up to date" is true of the release and false of the machine --
  // and a document that names no version says the release is current without inventing
  // one (V9).
  // THE ATTEMPT THAT FAILED IS NOT "UP TO DATE" (user-walk run 72, NEW-72-A, 2026-12-21 01:19Z):
  // test's home had cleared its whole failure block to "Updated to 0.3.175." while its own Updates
  // card was byte-identical and still ended "The update to version 0.3.184 did not install (…)".
  // The sentence here is the card's own line, drawn from the same function (updateLastLine), so the
  // two surfaces cannot say one failure two ways -- and an offer, a move in flight, an owed restart
  // and a withdrawn release all speak before it, because each of them is the newer business.
  const lastFailed = view.last_result !== null && typeof view.last_result === "object" ? view.last_result : null;
  if (lastFailed !== null && lastFailed.outcome === "failed" && updateLastLine(view) !== "") {
    const attempted = typeof lastFailed.version === "string" ? lastFailed.version : "";
    return {
      headline: updateLastLine(view),
      action: platformPressWithheld(view, attempted) || view.own_machine === true
        ? null
        : { kind: "approve", href: approvalPageURL(), label: approveLabel(view), version: attempted },
    };
  }
  // THE WAITING PACKAGES ARE THE DETAIL AND THE RELEASE IS THE LINE (user-walk W4 on pier,
  // 2026-12-20): the count is the document's and so are the words (patchWaitingLines), and
  // the release is named once. "Everything is up to date" is not said over a machine with
  // packages waiting -- this line is about the release and says so.
  const waiting = patchWaitingLines(view.patch);
  const releaseLine = running === "" ? PIERCLOUD_COPY.homeCurrentRelease : UPDATE_COPY.currentRelease(running);
  if (waiting.length > 0) {
    return {
      headline: releaseLine,
      detail: waiting.join(" "),
      action: null,
    };
  }
  // ... AND A DOCUMENT WHOSE COUNTS DID NOT ARRIVE IS NOT A MACHINE WITH NOTHING WAITING
  // (main's ruling 2026-12-23, off user walk runs 231/232/235). patch.pending and
  // patch.pending_security are null when the slice cannot tell, and this arm went on to
  // "Everything is up to date. Version X." over it -- an unknown count printed as a zero, the
  // same sentence the console drew and the same one the card never draws (its own line is
  // patchUnknown). A document that carries no patch object at all keeps the sentence it always
  // had: this build has no count to contradict, and inventing "cannot check" for a tool that
  // predates the facts would be a claim of its own.
  // pc-prefix-ok: PIERCLOUD_COPY is this file's own copy-table name.
  if (view.patch !== null && typeof view.patch === "object" && !patchCountsKnown(view.patch)) {
    return { headline: running === "" ? PIERCLOUD_COPY.homeCurrentRelease : UPDATE_COPY.currentRelease(running),
      detail: UPDATE_COPY.patchUnknown, action: null };
  }
  // ... AND NEVER "UP TO DATE" OVER A DOCUMENT THIS BUILD COULD NOT VOUCH FOR: the sentence
  // names the half that did not read and says what the page does about it (it reads again
  // by itself -- never "reload", owner ruling 2026-12-20).
  // ... AND ONLY WHERE THE VIEW CARRIES SOMETHING TO STAND ON: a blank unreadable (a read
  // that failed, nothing read at all) answers nothing, as it always did -- no surface
  // invents an answer from a document it never read. A view that names its release, an
  // attempt, an offer or its boot chain has facts, and the sentence says which half did not
  // read rather than leaving the person with a blank card.
  const carries = running !== "" || (Array.isArray(view.offers) && view.offers.length > 0)
    || (view.last_result !== null && typeof view.last_result === "object")
    || (view.boot_chain !== null && typeof view.boot_chain === "object")
    || platformOffer(view) !== "";
  if (view.state === "unreadable") return carries ? { headline: unreadableSays(view), action: null } : null;
  // ... AND "EVERYTHING IS UP TO DATE" IS A CLAIM ABOUT THE RELEASE AND THE MACHINE, in
  // this card's own words, once nothing above it has anything newer to say (the second
  // version that sentence used to make room for is deleted: owner ruling 2026-12-21
  // 02:16Z, "The card shows ONE version. booted stays only as a fault detector").
  // ... AND "EVERYTHING IS UP TO DATE" OVER A READ THAT DID NOT HAPPEN IS THE SAME FALSE GREEN
  // (lane offer-early, 2026-12-22): the pill is drawn from the document alone when the console
  // answered nothing, so on a hosted piercloud whose bounded read failed it claimed more than any
  // reader had. It names the release it runs instead, and the check line under it says the
  // console did not answer. A document that names no release keeps the sentence it always had
  // (there is no version to claim anything about).
  if (!platformAnswered(view) && platformPresent(view) && view.own_machine !== true && running !== "") {
    return { headline: UPDATE_COPY.running(running), action: null };
  }
  return { headline: PIERCLOUD_COPY.homeUpToDate(running), action: null };
}

// restartWhen names an instant the way a person says it: "tonight at 21:00",
// "tomorrow at 03:00", "Monday at 03:00".
//
// IT SPEAKS THE CARD'S OWN CLOCK (lane card-clock, 2026-12-23). This line is drawn on the
// restart block one block under the Updates card, and it printed its clock with
// `toLocaleTimeString([], ...)` -- "09:00 PM" in a US locale -- beside a card whose every
// other instant is 24-hour ("today at 21:02"), read its stamp with `new Date(text)` so a
// stamp that lost its zone became the reader's local hour (updateInstant, above), and drew
// an instant no clock on this tree can vouch for ("4/3/2217") as a weekday. One parse, one
// clock, one set of day boundaries -- the reader's, the same ones updateNewsWhen uses. What
// STAYS is the forward-looking wording a scheduled restart needs ("tonight", "tomorrow", the
// weekday), because the past-tense helper cannot say a time that has not happened yet.
export function restartWhen(iso: any = undefined, now: any = undefined) {
  const at = updateInstant(iso);
  if (!Number.isFinite(at) || at < WHEN_FIRST_MS || at >= WHEN_LAST_MS) return "";
  const clockNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const when = new Date(at);
  const days = Math.round((dayStart(at) - dayStart(clockNow)) / 86400_000);
  const clock = updateClock(when);
  if (days === 0) return (when.getHours() >= 17 ? "tonight at " : "today at ") + clock;
  if (days === 1) return (when.getHours() < 6 ? "tonight at " : "tomorrow at ") + clock;
  if (days > 1 && days < 7) return when.toLocaleDateString([], { weekday: "long" }) + " at " + clock;
  return "on " + when.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) + " at " + clock;
}

function capital(text: string) {
  return text === "" ? text : text.charAt(0).toUpperCase() + text.slice(1);
}

// countdownLeft is how many seconds are left, counted from THE SLICE'S OWN INSTANT
// (restart.due_at) and the reader's clock — never from a number this card read once.
//
// THE MEASUREMENT (user walk run 87, NEW-87-A, 2026-12-21, test's slice-5363391c78a8): the card
// said "Restart in 41 s" at 06:38:38Z and the slice's own page said "Restart in 40 s" at
// 06:39:56Z, seventy-eight seconds later — a number that lost one second in a minute and a half.
// The console replayed the same approval in between (walk87-door's reading: the slice's due_at
// is byte-identical across a replay), so the instant never moved and the number came from
// somewhere else: this card counted down from the seconds the server read PLUS its own mount
// time, so every re-mount, every poll that rebuilt the component and every surface that drew the
// headline started the countdown from a different zero. Two clocks, one number.
//
// Anchoring it on due_at makes the number a function of two instants that both exist — the
// slice's and the reader's — so a reload, a poll, a re-mount and the card's own headline all show
// the same seconds, and a countdown cannot restart itself. due_at is the record's own field; a
// view whose instant this build cannot read falls back to the server's seconds, which is what
// an older server sends and is still bounded by the record's own overdue flag.
export function countdownLeft(restart: any = undefined, now: any = undefined) {
  const due = restart !== null && restart !== undefined && typeof restart === "object" && typeof restart.due_at === "string"
    ? Date.parse(restart.due_at) : NaN;
  const clockNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  if (Number.isFinite(due)) return Math.max(0, Math.ceil((due - clockNow) / 1000));
  const seconds = restart !== null && restart !== undefined && typeof restart === "object"
    ? Number(restart.remaining_seconds) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
}

// restartLine is the countdown's heading for <left> seconds: the seconds while
// the default minute runs, the instant when the tenant moved it further out,
// "now" at zero, and the plain truth when the instant passed long ago.
export function restartLine(restart: any, left: any) {
  if (restart.overdue === true) return UPDATE_COPY.restartOverdue;
  if (left <= 0) return UPDATE_COPY.restartingNow;
  if ((restart.set_by === "hour" || restart.set_by === "window") && left > 120) return UPDATE_COPY.restartAt(restartWhen(restart.due_at));
  return UPDATE_COPY.restartIn(left);
}

// supersededFailure: an attempt that FAILED and is not the attempt running now.
// The document's last_result is the last attempt that ENDED, and an install in
// flight has not ended, so while one runs that record is by construction
// something a later attempt moved past. It is drawn under Details, never as the
// card's own line: the reader is looking at the run that replaced it.
export function supersededFailure(last: any = undefined, inFlight: any = false) {
  return inFlight === true && last !== null && typeof last === "object"
    && last.outcome === "failed" && typeof last.version === "string" && last.version !== "";
}

// A preparing view can stand for an install only when the root tool's own
// applying state and a complete progress count agree. The pass pair is optional
// (the server's 0/0 sentinel means absent), but half a pair or a count outside
// its bounds is not progress this card can vouch for.
//
// THIS SERVER NEVER PUBLISHES A COUNT UNDER "preparing": server.ts's updateFigures
// decides the phase from the count's own presence (state applying plus a progress
// object means "installing"), so on a document this build writes the promotion in
// UpdateProgress changes nothing. The rule is written over the COUNT and not over
// the phase word so that a server which writes a count before its phase cannot
// make the card print "Preparing" over a position it already knows.
function homeCardProgress(view: any = undefined) {
  if (!updateInFlight(view)) return null;
  const progress = view.progress;
  if (progress === null || typeof progress !== "object") return null;
  const { step, of, pass, passes, part, parts } = progress;
  if (!Number.isInteger(step) || !Number.isInteger(of) || step < 1 || of < 1 || step > of) return null;
  const passAbsent = (pass === undefined || pass === null) && (passes === undefined || passes === null);
  const passPair = Number.isInteger(pass) && Number.isInteger(passes)
    && pass >= 1 && passes >= 1 && pass <= passes;
  if (!passAbsent && !(pass === 0 && passes === 0) && !passPair) return null;
  // THE HALF OF A FULL PASS, SAME RULE (user walk run 102, NEW-102-D): the pair is
  // optional — the server's 0/0 sentinel means the line carries none — and a half
  // outside its own bound is half a pair, which this card cannot vouch for.
  const partAbsent = (part === undefined || part === null) && (parts === undefined || parts === null);
  const partPair = Number.isInteger(part) && Number.isInteger(parts)
    && part >= 1 && parts >= 2 && part <= parts;
  if (!partAbsent && !(part === 0 && parts === 0) && !partPair) return null;
  return progress;
}

// The same figure server.ts's updateFigures draws, recomputed from the count the
// view carries rather than taken from its percent: on a document this build writes
// the two agree, and a document whose percent disagrees with its own count is one
// this card cannot vouch for, so the count wins.
function homeCardPercent(progress: any = undefined) {
  // THE HALF COMES FIRST, BECAUSE IT IS THE ONE THE PIERCLOUD'S OWN BAR COUNTS
  // (pc-tenant's updateParts: done = (part-1)*of + step-1 out of parts*of, user walk
  // run 102). Read by the pass pair, a line saying "part 2 of 2, step 15 of 33" — no
  // retry, one full pass in two invocations — drew the bar at 14 of 33 while the
  // slice's own page drew it at 47 of 66: two figures for one install.
  const parts = Number.isInteger(progress.parts) && progress.parts >= 2 ? progress.parts : 1;
  const part = parts > 1 ? progress.part : 1;
  const passes = Number.isInteger(progress.passes) && progress.passes >= 1 ? progress.passes : 1;
  const pass = passes > 1 ? progress.pass : 1;
  const total = parts > 1 ? progress.of * parts : progress.of * passes;
  const done = parts > 1
    ? (part - 1) * progress.of + progress.step - 1
    : (pass - 1) * progress.of + progress.step - 1;
  return total > 0 ? Math.max(1, Math.min(100, Math.floor(done * 100 / total))) : 1;
}

// UpdateProgress is the progress bar: the phase, the bar and the time left,
// every figure from the server's view of the converge's own count. The home
// card may promote a preparing view when that same view carries a coherent
// applying count; the Updates page keeps its own phase line. Exported so the
// page's words are testable without a renderer, as patchLines is (#145).
// updateProgressLine is the line over the bar: the phase, the release, and — where
// the count is one this card can vouch for — the position, in the words the
// piercloud's own update page uses. It is the line user walk run 102 read as
// "Preparing 0.3.192" while that page read "Installing 0.3.192: part 2 of 2,
// step 15 of 33": the reader had dropped the line the half is on, so there was no
// count to promote and no position to draw. Exported so its words are testable
// without a renderer, as patchLines is (#145).
export function updateProgressLine(view: any = undefined, homeCard: boolean = false) {
  const phase = view === null || view === undefined ? "" : view.phase;
  if (!(phase in UPDATE_COPY.phase)) return "";
  const homeProgress = homeCard ? homeCardProgress(view) : null;
  const shownPhase = homeProgress === null ? phase : "installing";
  const version = view.restart?.version || view.applying || primaryOffer(view)?.version || "";
  const position = homeProgress === null ? "" : UPDATE_COPY.position(homeProgress)
    + (homeProgress.passes > 1 ? ", pass " + String(homeProgress.pass) + " of " + String(homeProgress.passes) : "");
  return UPDATE_COPY.phase[shownPhase] + (version === "" ? "" : " " + version) + (position === "" ? "" : ": " + position);
}

export function UpdateProgress({ view, homeCard = false }: any = undefined) {
  const phase = view === null || view === undefined ? "" : view.phase;
  if (!(phase in UPDATE_COPY.phase)) return null;
  // A RESTART THAT CANNOT FINISH ITS CHAIN DRAWS NO CLOCK (NEW-113-B): the slice's own phase
  // is "ready" for a countdown, and this bar's first line for it is "Ready to restart
  // 0.3.194001" -- the sentence the walk read over a release that was already running and a
  // chain that had been refused. Nothing else on the card is drawn from that phase; the
  // countdown's own line is the chain's (updateRestartThatFinishes).
  if ((phase === "ready" || phase === "restarting") && updateRestartCannotFinish(view)) return null;
  const homeProgress = homeCard ? homeCardProgress(view) : null;
  const shownPhase = homeProgress === null ? phase : "installing";
  const percent = homeProgress !== null
    ? homeCardPercent(homeProgress)
    : Number.isInteger(view.percent) && view.percent > 0 ? view.percent : 1;
  // ... READ THROUGH cardPageStepLine, NOT cardStepLine: the position belongs to the page, and on
  // the home rail this bar's own line already names the half and the count (NEW-256-B).
  const stepLine = homeCard ? "" : cardPageStepLine(view);
  return h("div", { className: "flex flex-col gap-1" },
    h("p", { className: "font-medium" }, updateProgressLine(view, homeCard)),
    shownPhase === "preparing"
      ? h("progress", { className: "w-full", max: 100 })
      : h("progress", { className: "w-full", max: 100, value: percent }),
    shownPhase === "installing" || shownPhase === "preparing"
      ? h("p", { className: "text-xs text-muted-foreground" },
        (phase === "installing" && shownPhase === "installing" && view.eta_seconds > 0 ? UPDATE_COPY.eta(view.eta_seconds) + " " : "") + UPDATE_COPY.keepsWorking)
      : null,
    stepLine === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, stepLine));
}

// RestartCountdown counts down from the seconds the server read, and asks the
// server again through its parent's poll: the instant is the piercloud's, so
// a closed tab stops nothing and every surface shows the same seconds.
function RestartCountdown({ restart, busy, onTap }: any = undefined) {
  const [later, setLater] = useState(false);
  const [, setTick] = useState(0);
  // NO MOUNT ANCHOR ANY MORE (countdownLeft's own note, user walk run 87): the number is the
  // slice's instant minus the reader's clock, so a re-mount, a poll and a second surface cannot
  // start it over, and a tab left open cannot drift from the piercloud's own page.
  useEffect(() => {
    const id = setInterval(() => setTick((tick: number) => tick + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const left = countdownLeft(restart);
  const moved = (restart.set_by === "hour" || restart.set_by === "window") && left > 120;
  return h("div", { className: "flex flex-col gap-2" },
    h("p", { className: "font-medium", "aria-live": "polite" }, restartLine(restart, left)),
    h("p", { className: "text-muted-foreground" }, UPDATE_COPY.unlock[restart.unlock] || UPDATE_COPY.unlock.unknown),
    left === 0 || restart.overdue === true ? null : h("div", { className: "flex flex-wrap gap-2" },
      h("button", {
        type: "button", disabled: busy, className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => { void onTap("updates.restartNow", { version: restart.version }, UPDATE_COPY.restartNowSaid); },
      }, UPDATE_COPY.restartNow),
      moved || later ? null : h("button", {
        type: "button", disabled: busy, className: "rounded-md px-3 py-2 text-sm text-muted-foreground",
        onClick: () => setLater(true),
      }, UPDATE_COPY.notNow),
      later && restart.window_next ? h("button", {
        type: "button", disabled: busy, className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => { setLater(false); void onTap("updates.restartLater", { version: restart.version, later: "window" }, UPDATE_COPY.restartWindowSaid); },
      }, capital(restartWhen(restart.window_next))) : null,
      later ? h("button", {
        type: "button", disabled: busy, className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => { setLater(false); void onTap("updates.restartLater", { version: restart.version, later: "hour" }, UPDATE_COPY.restartHourSaid); },
      }, UPDATE_COPY.remindHour) : null));
}

// updateBarOnHome: the home card draws the bar for an install that runs, and
// keeps its one sentence for an update that waits on start-up work.
function updateBarOnHome(view: any = undefined) {
  if (view === null || view === undefined) return false;
  return view.phase === "installing" || (view.phase === "preparing" && view.state === "applying");
}

// updateInFlight: an install is running NOW, in the root tool's own word. One
// predicate because several places on the card ask it, and the 0.3.115001 card
// answered them differently on 2026-12-17 14:11-14:16Z: it drew a failure of an
// earlier attempt AND a sentence claiming an installed update needed a restart,
// both beside a converge that was at that moment running.
export function updateInFlight(view: any = undefined) {
  return view !== null && view !== undefined && typeof view === "object" && view.state === "applying";
}

// readFailure is the ONLY cause this build names when a read rejects, and it
// names it by CLASS, never by text: the plugin's own client to the agent marks
// every request that could not reach it with "agent-unreachable" (host.ts's
// agentUnreachable, beside AgentTimeout's "agent-timeout"). That class is a fact
// about the piercloud's agent, so the card can say the plain thing; anything else
// is a gap this build cannot name, and naming it would be a guess. The RPC's own
// words are never drawn: an internal sentence on a tenant's card is how
// "pc-agentd connection failed" got there in the first place.
export function readFailure(error: any = undefined) {
  const code = error !== null && typeof error === "object" ? error.code : undefined;
  const name = error !== null && typeof error === "object" ? error.name : undefined;
  return code === "agent-unreachable" || name === "AgentUnreachable" ? "agent" : "reading";
}

// updatesAfterRead IS THE RULE FOR A READ, AND IT IS THE WHOLE OF DEFECT A
// (2026-12-18, measured on home.pier.piercloud.net: the card drew "We cannot show
// your piercloud's updates right now. Reload this page in a minute." while a
// normal install ran, and again after that install failed).
//
// Two things can go wrong on a read and they are NEVER the same sentence:
//   - THE CALL REJECTED (doc is null): this plugin's own server half did not
//     answer. An install runs this piercloud's own converge, and that restarts
//     bb, so the artifact is briefly gone -- a gap in the plumbing that says
//     NOTHING about the piercloud. The last view that was read stands, the card
//     says it is still reading (stillReading), and the tick keeps going.
//   - THE DOCUMENT ANSWERED AND THIS BUILD CANNOT VOUCH FOR IT
//     (state "unreadable"): a document the slice wrote in a shape this build does
//     not know. That IS an answer about the piercloud, so it is drawn as such;
//     `known` keeps the last view this build could read, and the tick keeps going
//     while that one said a run was in flight (updateMoving), because a person
//     must be able to see the run end.
//
// It returns the whole read state, so one function decides what the card draws
// and the components only carry it.
//
// AND A READ THAT FAILS IS A SHORT WINDOW, NOT A STATE (F6, lane canary-ux,
// 2026-12-19, the same BYOH canary, release 0.3.168002): the "still reading" sentence
// stood for as long as the reads kept failing, so a page admitted it was guessing and
// then went on guessing (t+96 s of the install, shot 05-progress-120.png, and the
// same sentence again under the next document). The card retries every APPLY_POLL_MS
// (5 s), so READ_GAP_READINGS reads is about fifteen seconds -- the converge that
// restarts bb, which is the gap this whole rule is for -- and past it the card says
// the wait out loud (updatesReadingLine, UPDATE_COPY.readStalled) with the last view
// that was read still standing above it. The count is SATURATED at the window plus
// one: the state stays small, the sentence settles, and a card that failed a
// thousand reads reads exactly like one that failed four.
export const READ_GAP_READINGS = 3;
export function updatesAfterRead(before: any = undefined, doc: any = undefined, error: any = undefined) {
  const had = before !== null && before !== undefined && typeof before === "object"
    ? before : { view: null, known: null, reading: false, failure: "" };
  if (doc === null || doc === undefined || typeof doc !== "object") {
    // ... AND THE DATE OF THE LAST READ THAT ANSWERED IS KEPT (NEW-63-4): a read that failed has no
    // fresher instant than the one before it, and the pane says which instant it is drawing.
    return { ...had, reading: true, failure: readFailure(error),
      fails: Math.min(READ_GAP_READINGS + 1, (Number.isInteger(had.fails) ? had.fails : 0) + 1) };
  }
  // A RECORD CAUGHT MID-REWRITE IS NOT AN ANSWER ABOUT THE PIERCLOUD (NEW-63-1, user-walk run 63,
  // tutto, 2026-12-20): during the 0.3.183 install five of six loads returned the dead pane ("We
  // cannot show your piercloud's updates right now"), and six seconds later the same URL read
  // clean. An install rewrites this record as it runs, and a read that lands between the truncate
  // and the write parses as nothing -- which is a gap in the plumbing, exactly like a rejected
  // read, and never a claim that the piercloud has nothing to show. The two reasons that are
  // about a read rather than about the file's own content are the rewriting ones (not-json) and
  // an I/O error; "denied", "too-big" and "not-a-file" are settled facts and keep their own
  // sentence. Where this card has a view it read earlier, that view stands and the pane says it is
  // reading again; where it has none, the reason's own sentence is all there is to say.
  const rewritten = doc.state === "unreadable"
    && (doc.unreadable_reason === "not-json" || doc.unreadable_reason === "unreadable");
  if (rewritten && had.known !== null && had.known !== undefined) {
    return { view: had.known, known: had.known, reading: true, failure: "",
      fails: Math.min(READ_GAP_READINGS + 1, (Number.isInteger(had.fails) ? had.fails : 0) + 1),
      read_at: had.read_at };
  }
  return { view: doc, known: doc.state === "unreadable" ? had.known : doc, reading: false, failure: "", fails: 0,
    read_at: Date.now() };
}

// THE PANE MUST NEVER PAINT NOTHING (main, 2026-12-23, user walk run 259, tenant test): at
// 21:5xZ, during the 0.3.234 install, /settings/updates came back as the shell alone -- the
// section's sidebar and 44 characters of text, and not one word of the update -- and it came
// back six minutes later. What a person saw was a blank page over a piercloud that was
// installing, which is worse than any wrong sentence: it says nothing at all.
//
// So this file keeps the last answer it READ, not the last one it managed to paint, and a pane
// that cannot draw itself draws that instead, with its age. The store is written where a read
// lands (updatesRemember) and read only by the boundary's own paint, so a page that throws can
// still say what it knew and when it knew it.
//
// IT IS A MODULE-LEVEL STORE ON PURPOSE: the throws this survives happen INSIDE the section's
// render, which is exactly the point where a component's own state is unreachable.
let updatesLastKnew: any = null;

// updatesRemember keeps the newest answer this page has read, and answers the read it was
// given so a caller can use it inline. Only a document is kept: a failed read has no fresher
// fact than the one before it, and updatesAfterRead has already decided which view stands.
export function updatesRemember(read: any = undefined) {
  const known = read !== null && read !== undefined && typeof read === "object" ? read.known : undefined;
  if (known !== null && known !== undefined && typeof known === "object") {
    updatesLastKnew = { view: known, at: Number.isFinite(read.read_at) ? read.read_at : Date.now() };
  }
  return read;
}

// updatesLastAnswer is what the pane last read, and when. Exported for the boundary's paint and
// for the suite's own readings; nothing else in this file may branch on it.
export function updatesLastAnswer() {
  return updatesLastKnew;
}

// pageReadLine is the pane's OWN freshness, and it exists because the slice's is not the same fact
// (NEW-63-4, user-walk runs 63 and 64, tutto and test, 2026-12-20). Test's card carried "Checked for
// a new piercloud version 11:18:20 PM" and tutto's carried nothing at all; on both, the instant the
// slice writes is its updater's last RUN, hourly, so after a failure at 23:26:22 the card's only date
// was 11:19:15 PM -- seven minutes BEFORE the failure it sat above -- and it could not advance until
// the next run. A person asking "is this pane still reading my piercloud" is asking about the read,
// and the read is this page's own: this line names when it last got an answer, it is drawn in every
// state of the pane (including the ones where the document dates no check at all), and it moves on
// the card's next successful read rather than on the slice's next hour.
export function pageReadLine(read: any = undefined) {
  const at = read !== null && read !== undefined && typeof read === "object" ? read.read_at : undefined;
  if (!Number.isFinite(at)) return "";
  const when = updateWhen(new Date(Number(at)).toISOString());
  return when === "" ? "" : UPDATE_COPY.pageRead(when);
}

// updatesReadingLine is the ONE line a read that failed draws, and it is closed:
// the failure class this build can name first (the agent is not running), then a
// bounded window of "still reading", then the wait said out loud. Nothing here can
// be "still reading" for ever, which is what F6 measured on the canary.
export function updatesReadingLine(read: any = undefined) {
  const state = read !== null && read !== undefined && typeof read === "object" ? read : {};
  if (state.reading !== true) return "";
  if (state.failure === "agent") return UPDATE_COPY.agentNotRunning;
  return readGapOver(state) ? UPDATE_COPY.readStalled : UPDATE_COPY.stillReading;
}

// readGapOver: has this card's reading gone on past its window? The count is
// saturated by updatesAfterRead, so the answer settles and the sentence with it.
function readGapOver(read: any = undefined) {
  const fails = read !== null && read !== undefined && typeof read === "object" && Number.isInteger(read.fails) ? read.fails : 0;
  return fails > READ_GAP_READINGS;
}

// READ_DEADLINE_MS IS THE LONGEST ONE READ MAY STAND UNANSWERED (user-walk 2026-12-20
// T064050Z, finding H3: on home.<slice> the card's line arrived at 4.4-6 s on two slices and
// never in ten on the third). A read that REJECTS is counted (updatesAfterRead) and retried
// (updateMoving); a promise NOBODY ANSWERS is neither -- it leaves the card on
// "Checking for updates…" with no failure counted, no stalled sentence and no tick, which is
// the "absent for ever" half of that finding in the one state that has no view to draw over.
// The window is a refusal to wait on silence, not a speed limit: the read that IS answered
// keeps its own path, and a slow-but-real answer inside ten seconds is drawn as itself.
// Ten, because that is the longest a person was measured waiting, and a deadline shorter than
// a real slow answer would invent a failure out of a piercloud that was working.
export const READ_DEADLINE_MS = 10000;

// READ_TIMEOUT_CODE is the refusal's own word. readFailure maps it to "reading" -- this
// plugin's server half not answering, which is what a converge's bb restart looks like from
// here -- so a timed-out read is the same class as a rejected one and nothing else changes.
export const READ_TIMEOUT_CODE = "read-timeout";

// readWithin runs ONE read and refuses it after deadlineMs. The call's own promise is
// kept (a late refusal cannot become an unhandled rejection) and the timer is cleared
// when the call wins.
//
// what is the read's own name, for the sentence a timed-out read leaves in a log or
// in a card that prints it: the updates card's read was the first (H3), and the
// Certificates card's is bounded by the same rule (Y1, user-walk 2026-12-20) -- a
// page that draws at once must also stop waiting, and the refusal has to say which
// read it was.
export function readWithin(call: any, deadlineMs: any = READ_DEADLINE_MS, what: any = "updates.status") {
  const wait = Number.isInteger(deadlineMs) && deadlineMs > 0 ? deadlineMs : READ_DEADLINE_MS;
  const said = typeof what === "string" && what !== "" ? what : "the read";
  let timer: any = undefined;
  const started = Promise.resolve().then(() => call());
  started.catch(() => {});
  const deadline = new Promise((_resolve: any, reject: any) => {
    timer = setTimeout(() => {
      const error: any = new Error(said + " did not answer in " + wait + " ms");
      error.code = READ_TIMEOUT_CODE;
      reject(error);
    }, wait);
  });
  return Promise.race([started, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

// updateMoving: how long until the next read, 0 for none. A surface polls while
// the update moves (installing, waiting, counting down), faster while the
// countdown runs -- and it is decided on the view being DRAWN and on the last
// view this build could vouch for (`known`), because neither a rejection nor a
// document this build cannot read ends a run the card last saw in flight. The
// only thing that can say how that run ended is the next read, so the tick keeps
// its interval (APPLY_POLL_MS, never a spin) until an answer arrives that this
// build can vouch for.
export function updateMoving(state: any = undefined) {
  const read = state !== null && state !== undefined && typeof state === "object" ? state : {};
  const tick = (drawn: any) => {
    if (drawn === null || drawn === undefined || typeof drawn !== "object") return 0;
    // A CHECK THIS PAGE ASKED FOR IS ONE SECOND FROM ITS ANSWER (main's rule 4, 2026-12-23;
    // server.ts's updateCheckAsk): the card re-reads once a second while the ask is pending, and
    // the ask stops being pending by the slice's own clock -- ten seconds at most, or the moment
    // the updater's run consumes it and writes the answer -- so this pace cannot outlive the
    // sentence it is waiting for.
    if (drawn.checking === true) return 1000;
    if (updateStory(drawn) !== null) return UPDATE_DOOR_POLL_MS;
    if (drawn.restart !== null && drawn.restart !== undefined) return 2000;
    if (drawn.state === "applying" || updateWaitingNow(drawn)) return APPLY_POLL_MS;
    // AN OFFER IS THE ONE SETTLED FACT THE SLICE CAN TAKE AWAY WHILE THE PAGE IS OPEN
    // (user walk 2026-12-20, run 18, finding S1). Pier's own laptop slice was handed
    // 0.3.172003 at 07:01:25Z and its home card drew "Update available: 0.3.170002 →
    // 0.3.172003" at 07:58Z; the medium was detached and the updater's next run withheld
    // the stage (pc-release-update's medium_gone) -- the same document this card reads
    // said up_to_date with no staged block by 08:02Z, and a page left open went on
    // offering a release nothing could install, for as long as it was open. Every other
    // settled state is the piercloud's own to change (a new release is staged, a restart
    // is owed) and says so the moment the page is opened; an offer is the ONE of them the
    // SLICE can withdraw from under a page that is already drawing it, so it is the one
    // that keeps a clock. The pace is the sidebar door's (UPDATE_DOOR_POLL_MS): two
    // surfaces reading one document ask the same question at one minute.
    // A PLATFORM OFFER KEEPS ITS OWN CLOCK FOR THE SAME REASON (run 29, V1): the console's
    // answer is the host's and moves when the host does -- a cut lands, a generation moves,
    // an offer is withdrawn -- and a card drawing one that the host no longer makes is the
    // same lie a withdrawn stage was (S1). One pace for one question.
    //
    // ... AND A WITHDRAWAL IS THE SAME FACT THE OTHER WAY ROUND (user walk 231, 2026-12-23, tutto;
    // main 08:06Z). The console published 0.3.224 at 08:03:54Z while a page was open on the
    // withdrawal of 0.3.223, and the card named 0.3.224 nowhere: a settled withdrawal had no clock
    // of its own at all (the twelve-minute poll the walk before it measured was the stuck "checking"
    // word, not a rule), so the answer that lifts a withdrawal reached a person only if they reloaded
    // by hand. The platform is what takes a release back and what publishes the next one, so a drawer
    // of its withdrawal reads at the offer's own pace -- and the page-open ask keeps its own minute
    // beside it (server.ts's updateCheckAsk), so the slice's document freshens with it.
    if (platformWithdrawal(drawn) !== null) return UPDATE_DOOR_POLL_MS;
    return primaryOffer(drawn) !== null || platformOffer(drawn) !== "" ? UPDATE_DOOR_POLL_MS : 0;
  };
  // A read that FAILED is retried at that same interval even when nothing has
  // been read yet: "Checking for updates…" with no tick behind it is a card
  // waiting for a reload only a person can do, which is the other half of defect A.
  const retrying = read.reading === true ? APPLY_POLL_MS : 0;
  return Math.max(tick(read.view), tick(read.known), retrying);
}

// UPDATE_PENDING_MS IS HOW LONG A PAGE MAY SAY IT IS CHECKING (user-walk run 51, NW51-2,
// 2026-12-20 18:18Z): the first open of the Updates page drew "Checking for updates…" with the
// rest of the pane gone, was still doing it at 3.44 s, and only became something else a
// hundred seconds later. The read itself keeps READ_DEADLINE_MS (a slow but real answer is
// still drawn as itself); this is the sentence's own bound, and four seconds is longer than
// every measured answer on a healthy section and shorter than a person's patience for a blank
// page.
export const UPDATE_PENDING_MS = 4000;

// updatesLead is the one line the card draws when it has NO view to draw: the
// agent's own absence when that is the class the last read named, and the
// loading line otherwise. Without it a card whose first read rejected while the
// agent was down sat on "Checking for updates…" for ever.
//
// waitedMs is how long the surface has been waiting for its first answer (the section passes
// useWaitedForDoc's clock); a caller that has no clock passes nothing and reads as before.
export function updatesLead(state: any = undefined, waitedMs: any = 0) {
  const read = state !== null && state !== undefined && typeof state === "object" ? state : {};
  if (read.reading === true && read.failure === "agent") return UPDATE_COPY.agentNotRunning;
  // A card with nothing read yet says "Checking for updates…" while the first reads
  // are still coming (that is not the same claim as "still reading", which stands
  // OVER a view), and says the wait once they have been failing for the whole
  // window: a spinner under no sentence at all turns for ever, which is F6 again in
  // the one state that has no view to draw the other line over.
  if (readGapOver(read)) return UPDATE_COPY.readStalled;
  // ... AND A CHECK THAT HAS NOT ANSWERED IS NOT A CHECK UNDER WAY (the same run): past the
  // window this line says the plain truth instead of prompting for the piercloud's own check.
  if (typeof waitedMs === "number" && Number.isFinite(waitedMs) && waitedMs >= UPDATE_PENDING_MS) {
    return UPDATE_COPY.notAnswered;
  }
  return UPDATE_COPY.loading;
}

// homeStateLine is the home card's OWN line for a view that answers with a read state rather
// than a state of the piercloud -- and it is the card's first line in EVERY state (user-walk run
// 52, NEW-1). It answers only what the read state knows; every fact about the piercloud is
// updateAnswer's, and the card draws this line INSTEAD of the answer when it is not empty, so no
// sentence is ever printed twice.
export function homeStateLine(read: any = undefined, view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return updatesLead(read);
  if (view.state === "never_checked") return UPDATE_COPY.neverChecked;
  if (view.state === "unreadable") return unreadableSays(view);
  return "";
}

// updatesPendingLines is the three lines a page draws while it has NO document: the update
// block's own wait, and the two blocks that need nothing from the document said in their own
// words. One place decides them, so the page that is waiting and the reader that checks it
// cannot drift (user-walk run 51, NW51-2).
export function updatesPendingLines(read: any = undefined, waitedMs: any = 0) {
  return {
    update: updatesLead(read, waitedMs),
    security: UPDATE_COPY.patchReading,
    window: UPDATE_COPY.windowReading,
  };
}


// updateWaitingNow: the root tool says an approved update waits for the
// piercloud's start-up work (its "waiting" field, the one shape it writes).
export function updateWaitingNow(view: any = undefined) {
  return view !== null && view !== undefined && typeof view === "object"
    && view.waiting !== null && typeof view.waiting === "object" && view.waiting.on === "boot-converge";
}

// primaryOffer is the ONE offer a surface draws for the ONE release it is about,
// in updateAnswer()'s order: a release that carries new boot files is a boot
// switch, and the passkey approval on the piercloud's own page is its only
// action, so its converge-only half is not a second card (owner report
// 2026-12-13: the same version appeared twice, "Update available … Update now"
// beside "waiting for your approval … Approve the update").
export function primaryOffer(view: any = undefined) {
  const offers = view !== null && view !== undefined && Array.isArray(view.offers) ? view.offers : [];
  return offers.find((offer: any) => offer.kind === "boot-image")
    || offers.find((offer: any) => offer.kind === "release")
    || null;
}

// updateNextStep is THE ONE THING THE CARD ASKS FOR, in the order it asks it.
// One card, one next step (owner report 2026-12-19 18:47Z, the standing BYOH
// canary): the Updates card drew "Update available: 0.3.166002 → 0.3.167002
// [Update now]" and, under it, "The update is installed. Restart your piercloud to
// finish it. [Restart now]" -- two asks, and the restart was the one that could not
// finish anything worth while, because the chain it would have booted is the chain
// the slice already starts from. The offer outranks it: applying an offer converges
// again and owes its own restart.
//
// The order, and each line's own reason:
//   offer      what would install something is always the next step;
//   countdown  a restart already scheduled (PCREL-RESTART-DUE) restarts the slice
//              and draws its own clock, so nothing is stood beside it;
//   (nothing)  an install running, or a card with nothing to ask;
//   chain      a boot chain that faulted or was refused, or an arm whose boot says
//              it did not start: the update is in place and the chain it came to
//              replace is the one that keeps starting, so there is no control at
//              all and the card says which chain this piercloud starts (the
//              updater's own boot_chain.detail, verbatim);
//   (nothing)  an armed chain whose boot's verdict is not this boot's -- no verdict
//              yet is the window right after a restart -- so nothing is asked: see
//              updateChainArmNotThisBoot;
//   restart    a restart is owed and it is the next step.
// updateChainAwaitingApproval: the release is applied and its boot chain is waiting
// for the tenant's own passkey. It is the one chain state whose act is on ANOTHER page,
// and the card must say so rather than leave the door to a page that cannot take it.
export function updateChainAwaitingApproval(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return null;
  if (chain.outcome !== "awaiting-consent") return null;
  if (typeof chain.version !== "string" || chain.version === "") return null;
  return chain;
}

// chainHeldRelease is the release the slice's own updater is HOLDING for its boot chain, or "".
//
// A release that brings new boot files is not installed until its chain is approved: this
// piercloud's updater checks the chain BEFORE the approval is spent and before anything is
// written (pc-release-update's chain_gate, its record staged_chain_waiting), and it checks it on
// EVERY door to an apply -- the window, the door's press, home's "Update now", the console's
// approval record. The door says so itself (update_page.html's chainWaitsFor: it is the one
// press that installs both halves, and "Install it" alone is never drawn for it).
//
// Measured on pier's own laptop slice, 2026-12-21: 0.3.192001 staged with its chain awaiting
// consent, a window saved, and the card promising "If you do not approve it, it installs by
// itself in your window" over a release the window cannot install. The fact is the record's:
// the chain's own outcome word and the release it is about, and it is drawn only where it names
// the release ON SCREEN (heldRelease's rule one surface over). The comparison against what runs
// is the door's too: a chain record that names the release which runs is not a release waiting
// to be installed -- it is the mixed state, and its sentence is the updater's own.
export function chainHeldRelease(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return "";
  if (chain.outcome !== "awaiting-consent") return "";
  const version = typeof chain.version === "string" && RELEASE_RE.test(chain.version) ? chain.version : "";
  if (version === "") return "";
  const runs = typeof view.running === "string" && RELEASE_RE.test(view.running) ? view.running : "";
  if (runs !== "" && runs === version) return "";
  return version;
}

// chainHeldSaid is WHAT THE DOOR SAYS over that release, for the card to draw in the place of a
// promise it cannot keep: the updater's own sentence (boot_chain.detail, written where the fact
// is recorded and drawn verbatim by both surfaces) and, where a document carries none, the
// door's own fallback words. One sentence, and no claim that anything installs by itself.
export function chainHeldSaid(view: any = undefined) {
  const version = chainHeldRelease(view);
  if (version === "") return "";
  const detail = (view as any).boot_chain !== null && typeof (view as any).boot_chain === "object"
    && typeof (view as any).boot_chain.detail === "string" ? (view as any).boot_chain.detail : "";
  return detail !== "" ? detail : UPDATE_COPY.chainGateSaid(version);
}

// withdrawnRelease is THE SLICE'S OWN WITHDRAWAL, and releasedWithdrawn answers whether a
// version is the one it names (server.ts's updateWithdrawn reads the block: version, the
// release this piercloud keeps, the instant it learned, and the one sentence to print).
//
// It is the record, not a rule of this bundle's: pc-release-update writes it into the same
// document every other fact on this card comes from, so the card, the home line and
// pc-tenant's own door say the withdrawal in one sentence and cannot say it in three.
export function withdrawnRelease(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const block = view.withdrawn;
  if (block === null || block === undefined || typeof block !== "object" || Array.isArray(block)) return null;
  const version = typeof block.version === "string" ? block.version : "";
  const said = typeof block.said === "string" ? block.said : "";
  if (!RELEASE_RE.test(version) || said === "") return null;
  return { version, said, running: typeof block.running === "string" ? block.running : "", at: typeof block.at === "string" ? block.at : "" };
}

// releasedWithdrawn: is THIS release the one the slice recorded as withdrawn? A version this
// card cannot read is never one, and an absent block withdraws nothing -- which is exactly the
// card that shipped before the field existed.
export function releasedWithdrawn(view: any = undefined, version: any = undefined) {
  const block = withdrawnRelease(view);
  const named = RELEASE_RE.test(String(version)) ? String(version) : "";
  return block !== null && named !== "" && block.version === named;
}

export function updateNextStep(view: any = undefined): "offer" | "approve-chain" | "countdown" | "restart" | "chain" | "" {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const story = updateStory(view);
  if (story !== null) {
    if (story.action === null) return "";
    if (story.action.kind === "chain" || story.action.kind === "approve") return "approve-chain";
    return story.action.kind === "install" ? "offer" : "restart";
  }
  // ... AND A WITHDRAWN RELEASE ASKS FOR NOTHING (NEW-59-A): the console says it has no update
  // to offer, so the release the slice still stages is not this card's next step and no press
  // rides on it.
  if (platformSaysNoOffer(view) && view.own_machine !== true) return "";
  // ... AND A RELEASE THIS PIERCLOUD'S OWN RECORD SAYS WAS TAKEN BACK IS NOT A STEP EITHER
  // (NEW-68-A): the slice is the record, so the rule holds on every load, in the hour before
  // its next run, and on a card whose console read failed.
  if (releasedWithdrawn(view, platformOffer(view))) return "";
  // A RUN IS IN PROGRESS, and it is the slice's own record that says so -- not only the
  // document's "applying" (NEW-69-B, 2026-12-21). On test the retry nobody pressed started at
  // 00:21:41Z while the pane still drew "Update available: 0.3.175 -> 0.3.184 / [Approve the
  // update]": the document had not been rewritten, and the converge's own marker was the only
  // file on the slice that knew. A press spent on a run already in flight is a passkey
  // ceremony for nothing, so the card asks for nothing while it is true.
  if (sliceInstallRunning(view)) return "";
  // ... AND A RUN THAT ENDED WITHOUT APPLYING IT ASKS FOR NOTHING WHERE NO PRESS CAN HELP (NEW-81-B,
  // runEndedNoPress): the approval is recorded, a press would re-record it for a run that already
  // refused, and what that run is owed is the next run -- which nothing on this page can start.
  // For every OTHER unapplied reason the offer below stays: staged-not-applied needs the press that
  // supplies the missing approval, and attempt-failed is an attempt a press retries.
  if (runEndedNotInstalled(view) !== null) return "";
  if (primaryOffer(view) !== null) return "offer";
  if (platformOffer(view) !== "") return "offer";
  // AN UPDATE THAT WENT BACK ASKS FOR NOTHING ON THIS PAGE: no passkey for the chain that
  // did not come up, no restart (both would act on the release the piercloud went back
  // from) and no retry (the door draws no press over it either, pc-tenant f122acec).
  // What a fallback is owed is the NEXT release, and that arrives as an offer above.
  if (updateFellBack(view) !== null) return "";
  // A CHAIN WAITING FOR THE PERSON COMES BEFORE THE RESTART IT LEADS TO: the restart
  // offered here would boot the chain the arm has not been made for yet.
  if (updateChainAwaitingApproval(view) !== null) return "approve-chain";
  // ... AND A COUNTDOWN FOR A CHAIN THAT DID NOT TAKE IS NOT A RESTART THAT FINISHES
  // ANYTHING (user walk run 113, NEW-113-B, pier 2026-12-21 14:58Z): the release is applied
  // and running, its chain was refused, and the card still offered "Ready to restart
  // 0.3.194001 / Restart now" under "Updated to 0.3.194001". updateRestartThatFinishes is
  // the only reader of the restart record, so the bar, this order and home's answer agree.
  const countdown = updateRestartThatFinishes(view) !== null;
  if (countdown) return "countdown";
  if (updateInFlight(view)) return "";
  // A CHAIN THAT DID NOT TAKE OUTRANKS AN OWED RESTART, whatever the document's
  // restart_owed says: an updater that predates the arm writes restart_owed and no
  // boot_chain, but one that wrote a faulted chain and a restart together is the
  // shape this rule exists for, and the restart cannot finish it.
  if (updateChainDidNotTake(view)) return "chain";
  // AN ARM THIS BOOT CANNOT ANSWER FOR ASKS FOR NOTHING: no chain line (the chain
  // has not been tried and may well be fine) and no restart (the restart it would
  // take is the one the arm already took). This is the canary's other half: the
  // arm's own sentence -- "It is tried the next time your piercloud restarts" -- is
  // true only while no boot has happened yet, and the document that says which boot
  // it is talking about is written minutes into that boot. Where the card cannot
  // tell, it says nothing rather than offering the restart that boots what it
  // already runs.
  if (view.restart_owed === true) return updateChainArmNotThisBoot(view) ? "" : "restart";
  return "";
}

// THE BOOT'S OWN VERDICT, AND THE ONE RULE EVERY READER OF IT OBEYS (lane
// card-chain-live, 2026-12-19; the standing BYOH canary slice-45925eed85f5,
// release 0.3.167002, 18:46Z): boot_chain says what the ARM did, and the boot's
// answer rides under it as boot_chain.live. That verdict may be drawn ONLY when it
// is about THIS boot -- live.boot_id must be the id this machine booted with, which
// the server reads from /proc/sys/kernel/random/boot_id and hands over on the view
// -- because the document is written by a tick that runs some minutes after a boot,
// so for that while, and for ever after a document from another boot, the verdict
// under the chain is somebody else's. A verdict from another boot is not this
// boot's, and neither is no verdict at all: both answer null here, and every reader
// below asks this one function rather than the field.
//
// The three words are src/server.ts's UPDATE_CHAIN_LIVE (the updater's own set),
// repeated here because this bundle never trusts a view it did not build; a word
// outside them is no verdict, and a boot id that is not a non-empty string could
// only ever match another empty one, so it is no verdict either.
const UPDATE_CHAIN_LIVE = ["armed-this-boot", "running", "did-not-start"];

export function updateBootChainLive(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return null;
  const live = chain.live;
  if (live === null || live === undefined || typeof live !== "object" || Array.isArray(live)) return null;
  if (!UPDATE_CHAIN_LIVE.includes(live.state)) return null;
  if (typeof live.boot_id !== "string" || live.boot_id === "") return null;
  const boot = typeof view.boot_id === "string" ? view.boot_id : "";
  if (boot === "" || live.boot_id !== boot) return null;
  return live;
}

// updateChainDidNotTake: the release's own boot chain was TRIED and did not
// happen. The two outcomes are pc-release-update's BOOT_CHAIN_NO_RESTART, and this
// build names them by the same rule the tool applies, so the card and the document
// answer one question one way. A chain waiting for the tenant's approval is NOT
// one of them: that approval is the person's next act, and the arm it leads to is
// the restart's.
//
// ... AND A BOOT THAT CAME UP ON THE OLD CHAIN IS THE SAME VERDICT, said by the
// boot instead of by the install: the arm recorded outcome "armed" and its live
// verdict for THIS boot is "did-not-start", which is the canary's 18:46Z -- the
// update in place, PCBOOT-CHAIN still 0.3.161, and a restart that boots the chain
// the slice already starts from. fault and refused keep working exactly as they
// did and need no verdict: an updater that predates the boot's own answer still
// says a chain did not take, and this card still says so about it.
export function updateChainDidNotTake(view: any = undefined) {
  const chain = view !== null && view !== undefined && typeof view === "object" ? view.boot_chain : undefined;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return false;
  if (chain.outcome === "fault" || chain.outcome === "refused") return true;
  const live = updateBootChainLive(view);
  return live !== null && live.state === "did-not-start";
}

// chainRunsTheCardSays is the lead of the "a chain did not take" block: the release the chain's
// own record names, where that is the release this card says runs, and chainInPlace where the
// two cannot be compared. One sentence either way, and never a guess.
function chainRunsTheCardSays(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return UPDATE_COPY.chainInPlace;
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return UPDATE_COPY.chainInPlace;
  const version = typeof chain.version === "string" && RELEASE_RE.test(chain.version) ? chain.version : "";
  const runs = typeof view.running === "string" && RELEASE_RE.test(view.running) ? view.running : "";
  return version !== "" && runs !== "" && version === runs ? UPDATE_COPY.chainRuns(version) : UPDATE_COPY.chainInPlace;
}

// updateRestartCannotFinish: THE RESTART THIS DOCUMENT COUNTS DOWN CANNOT FINISH ITS
// BOOT CHAIN (user walk run 113, NEW-113-B; pier's own laptop slice, 2026-12-21 14:58Z).
//
// Measured: pier went 0.3.192001 -> 0.3.194001, the converge applied the userspace, and the
// chain install was REFUSED one line later -- PCREL-BOOT-INSTALL release=0.3.194001
// outcome=refused reason=anchor -- so the document carries boot_chain {version 0.3.194001,
// outcome "refused"} AND a countdown for that same release (PCREL-RESTART-DUE, the window).
// The card drew "Updated to 0.3.194001 today at 14:57, from 0.3.192001." over "Ready to
// restart 0.3.194001 / Restart now", and the door said "runs version 0.3.194001" over the
// same prompt: one release, installed, running, and waiting to restart to itself.
//
// The fact is pc-release-update's own (BOOT_CHAIN_NO_RESTART, and the door's own sentence
// for it): a release whose chain was tried and did not take is APPLIED, so nothing re-arms
// that chain -- the next update carries a new one -- and the restart its countdown stands
// for finishes nothing the person can hold. So it is not offered as one, on any surface.
//
// ONLY THE SAME RELEASE: a countdown for a release whose chain installed cleanly, or a chain
// record about an OLDER release this slice has since moved past, is exactly what it was.
export function updateRestartCannotFinish(view: any = undefined) {
  if (!updateChainDidNotTake(view)) return false;
  const chain = view.boot_chain;
  const chainVersion = typeof chain.version === "string" && RELEASE_RE.test(chain.version) ? chain.version : "";
  if (chainVersion === "") return false;
  const countdown = view.restart !== null && view.restart !== undefined && typeof view.restart === "object"
    && typeof view.restart.version === "string" && RELEASE_RE.test(view.restart.version)
    ? view.restart.version : "";
  const named = countdown !== "" ? countdown
    : typeof view.running === "string" && RELEASE_RE.test(view.running) ? view.running : "";
  return named !== "" && named === chainVersion;
}

// updateRestartThatFinishes is the countdown the card may draw: the document's own restart
// record where it is a restart that can do what it says, and null where the chain it came
// with did not take (updateRestartCannotFinish). ONE reader, so the bar, the countdown and
// home's answer cannot disagree about whether there is a restart to offer.
export function updateRestartThatFinishes(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return null;
  const restart = view.restart;
  if (restart === null || restart === undefined || typeof restart !== "object" || Array.isArray(restart)) return null;
  if (updateRestartCannotFinish(view)) return null;
  return restart;
}

// updateRestartPurpose is WHAT THE RESTART DOES, or "" where the card may not say: a chain the
// updater INSTALLED (outcome "armed") for the release this restart is about is started by that
// restart, and that is the one sentence a countdown owes a reader who has just been told the
// update is in place. A chain that did not take answers "" here -- the card offers no restart
// over it at all (updateRestartThatFinishes) and says the chain's own sentence instead.
export function updateRestartPurpose(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return "";
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return "";
  if (chain.outcome !== "armed") return "";
  const version = typeof chain.version === "string" && RELEASE_RE.test(chain.version) ? chain.version : "";
  if (version === "") return "";
  const restart = view.restart !== null && view.restart !== undefined && typeof view.restart === "object"
    && typeof view.restart.version === "string" ? view.restart.version : "";
  const named = restart !== "" ? restart : typeof view.running === "string" ? view.running : "";
  return named === version ? UPDATE_COPY.restartChainPurpose(version) : "";
}

// updateChainArmNotThisBoot: an ARMED chain whose boot's verdict is not this
// boot's -- including an arm with no verdict at all, which is the few minutes
// after every restart. Only an arm has a boot to answer for (pc-release-update
// writes live under "armed" and nowhere else), so nothing else is in this rule: a
// document with no chain, and one whose chain is awaiting consent, are exactly
// what they were.
function updateChainArmNotThisBoot(view: any = undefined) {
  if (view === null || view === undefined || typeof view !== "object") return false;
  const chain = view.boot_chain;
  if (chain === null || chain === undefined || typeof chain !== "object" || Array.isArray(chain)) return false;
  if (chain.outcome !== "armed") return false;
  return updateBootChainLive(view) === null;
}

// UpdateStoryBlock renders the decider's ONE story VERBATIM (main's ruling 2026-12-21):
// the headline, each sentence in its own paragraph in the order the decider gave them,
// and at most one control from the story's action. No state logic, no facts, no second
// sentence. Only its times are rewritten, into the reader's clock (readerTimes, in updateStory).
function UpdateStoryBlock({ story, action, busy, onTap }: any = undefined) {
  return h("div", { className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2" },
    h("p", { className: "font-medium" }, story.headline),
    story.sentences.map((line: string, index: number) =>
      h("p", { key: "story-sentence-" + String(index), className: "text-muted-foreground" }, line)),
    action === null || action === undefined ? null : h(UpdateAction, { action, busy, onTap }));
}

// UpdateAction is the answer's one action. A boot-image move, and every platform
// release, stays the tenant's passkey tap on the piercloud's own page (owner
// ruling 2026-12-12), so those are a link and never a button on this page. The
// owner's own build is the one offer whose door is here (tapHere).
function UpdateAction({ action, busy, onTap }: any = undefined) {
  if (action.kind === "apply") {
    return h("p", null,
      h("button", {
        type: "button",
        disabled: busy,
        className: "rounded-md border border-border px-3 py-2 text-sm",
        onClick: () => { void onTap("updates.apply", { version: action.version }, UPDATE_COPY.startInstall); },
      }, busy ? UPDATE_COPY.startInstall : action.label));
  }
  // "approve" and "link" are the same rendering and two meanings: the first opens the page
  // whose passkey signs a release, the second opens the page that SHOWS a move already
  // approved. Both are another origin and neither is a button on this card.
  if (action.kind === "approve" || action.kind === "link") {
    return h("p", null,
      h("a", {
        href: action.href,
        rel: "noreferrer",
        className: "inline-block rounded-md border border-border px-3 py-2 text-sm no-underline",
      }, action.label));
  }
  // The only button left is the restart an installed update owes; an update
  // itself is never a button here (ADR 2026-12-17).
  return h("p", null,
    h("button", {
      type: "button",
      disabled: busy,
      className: "rounded-md border border-border px-3 py-2 text-sm",
      onClick: () => { void onTap("updates.restart", { version: action.version }, UPDATE_COPY.restarted); },
    }, busy ? UPDATE_COPY.restarting : action.label));
}

// tapMessageStands: what a tap says about the piercloud is a promise about the
// NEXT document, so it stops being drawn the moment one arrives. The document
// is the authority on what the piercloud is doing, and a sentence it no longer
// agrees with is a card that lies by holding on: pier's converge failed at
// 23:31Z on 2026-12-18 and its card still read "Your piercloud is installing
// the update" minutes later, over a run that had stopped (pier-0125). The two
// taps that speak about the piercloud's state are the ones this governs; the
// others (a saved window, a setting) are a fact about the tap itself and stay.
const STATE_CLAIMING_TAPS = ["updates.apply", "updates.restart"];
export function tapMessageStands(message: any = "", promise: any = null, view: any = undefined) {
  if (typeof message !== "string" || message === "") return "";
  if (promise === null || typeof promise !== "object") return message;
  if (!STATE_CLAIMING_TAPS.includes(promise.method)) return message;
  const stamp = view !== null && typeof view === "object" && typeof view.generated_at === "string" ? view.generated_at : "";
  // No stamp to compare (an unreadable document, a root tool that wrote none) is
  // not evidence that the tap's promise still holds: the promise is about a
  // document, and a document that cannot answer it does not.
  if (stamp !== "" && stamp === promise.stamp) return message;
  // THE PROMISE IS SPENT. Whether that leaves the card silent is now a QUESTION
  // ABOUT THE TAP, not about the sentence: a tap the piercloud has carried out is
  // drawn from the document (its own "restarting", its own "Updated to"), and a
  // tap it has NOT carried out is the one case the owner must be told about,
  // because the card draws that button again and nothing else would say so.
  return tapFollowUp(promise, view);
}

// tapFollowUp: the line a state-claiming tap earns once its own promise is spent
// and the document does not show the piercloud doing what the tap asked for. An
// unanswered tap is pier's 2026-12-18 17:02:59Z: the request was written into the
// spool while the run that answers it was already active, so nothing restarted,
// and the card repeated the same "Restart now" a second later with no word about
// the press. It is the tap's own door in the copy: press again.
export function tapFollowUp(promise: any = null, view: any = undefined) {
  if (promise === null || typeof promise !== "object") return "";
  const doc = view !== null && typeof view === "object" ? view : null;
  const last = doc !== null && doc.last_result !== null && typeof doc.last_result === "object" ? doc.last_result : null;
  if (promise.method === "updates.restart") {
    // Answered: the tool recorded the restart (do_restart writes last_result
    // before systemctl reboot), or the piercloud no longer owes one at all.
    if (last !== null && last.action === "restart") return "";
    if (doc !== null && doc.restart_owed !== true) return "";
    return UPDATE_COPY.restartNotStarted;
  }
  if (promise.method === "updates.apply") {
    const version = promise.input !== null && typeof promise.input === "object" && typeof promise.input.version === "string"
      ? promise.input.version : "";
    // Answered: the document no longer offers that version (it is staged, it is
    // applying, or the piercloud is on it), or it records the apply.
    if (last !== null && last.action === "apply" && (version === "" || last.version === version)) return "";
    const offers = doc !== null && Array.isArray(doc.offers) ? doc.offers : [];
    if (version === "" || !offers.some((offer: any) => offer !== null && typeof offer === "object" && offer.version === version)) return "";
    return UPDATE_COPY.applyNotStarted;
  }
  return "";
}

// The home's one card: is anything waiting, its one action, and the link into
// the section. Every other card this plugin used to draw on the home is a page
// of "Your piercloud" now (owner steer 2026-12-13).
function PiercloudHome() {
  const rpc = useRpc();
  // The same read state as the section's card, and the same rule
  // (updatesAfterRead): a rejected read keeps the line the piercloud last gave
  // standing instead of drawing nothing over an install that is running.
  const [read, setRead] = useState({ view: null, known: null, reading: false });
  const view = read.view;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // The document the message was set against, so a promise about the piercloud
  // can be dropped the moment a newer document arrives (tapMessageStands).
  const [promise, setPromise] = useState(null);

  const apply = useCallback((doc: any) => {
    setRead((before: any) => updatesRemember(updatesAfterRead(before, doc)));
  }, []);

  // The home card's own read, with the same bound the section's card has (H3, readWithin):
  // "Checking for updates…" is a sentence for a read that is coming, never for one that was
  // never answered.
  // AND THE LOAD A PAGE OPENS WITH ASKS THE CONSOLE ITSELF (376-A, user walk run 376): a card
  // drawn from the answer another page's load left in memory showed the withdrawal of 0.3.248
  // over the console's own offer of 0.3.249, on the surface the person had just opened to ask.
  // The open read says so (server.ts's updateIntentRead); the tick below does not, so a card that
  // stays on screen asks the console no faster than it did.
  const refresh = useCallback(async (open = false) => {
    let doc: any = null;
    let error: any = undefined;
    try {
      doc = await readWithin(() => rpc.call("updates.status", open === true ? { open: true } : {}));
    } catch (rejection: any) {
      doc = null;
      error = rejection;
    }
    setRead((before: any) => updatesRemember(updatesAfterRead(before, doc, error)));
  }, [rpc]);

  useEffect(() => { void refresh(true); }, [refresh]);
  const moving = updateMoving(read);
  useEffect(() => {
    if (moving === 0) return undefined;
    const id = setInterval(() => { void refresh(); }, moving);
    return () => clearInterval(id);
  }, [moving, refresh]);

  const tap = useCallback(async (method: any, input: any, done: any) => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    // A press is not the previous press's promise: the sentence the catch below
    // sets (a refusal) is a verdict of its own and must survive, and the frame
    // it would be measured against belongs to a tap that is over.
    setPromise(null);
    try {
      const before = await settledStamp(rpc);
      await rpc.call(method, input);
      setMessage(done);
      setPromise({ method, stamp: before, input });
      await refresh();
      // The tap only writes a spool file; the root tool answers it a moment
      // later, so the first read above still shows the old document (a saved
      // window read "no maintenance window set" until a reload). Re-read until
      // the document is a newer run's, bounded.
      for (let attempt = 0; attempt < TAP_SETTLE_TRIES; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, TAP_SETTLE_MS));
        const next = await settledStamp(rpc, apply);
        if (next !== before) break;
      }
    } catch (error: any) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [busy, refresh, rpc]);

  const said = tapMessageStands(message, promise, view);
  const answer = updateAnswer(view);
  // THE DECIDER'S STORY IS THE WHOLE UPDATE-STATE ACCOUNT WHEN PRESENT (main's ruling
  // 2026-12-21): headline and sentences verbatim, at most one action, no local state arm.
  // ... UNLESS IT CALLS THE MACHINE UP TO DATE OVER PACKAGES IT DID NOT COUNT (main's ruling
  // 2026-12-23): homeStoryShown answers null there and this card draws its own answer -- the
  // release it runs, then the counts' words -- which is the same reader the Updates card uses.
  const story = homeStoryShown(updateStory(view), view !== null && typeof view === "object" ? view.patch : undefined);
  // ... AND THE RELEASE IT RUNS IS ON THIS PAGE WHATEVER STORY IT DRAWS (user walk run 234,
  // NEW-234-B): the installing story names the version arriving and never the one running, and
  // that fact lives in the document. It is drawn under the block, in this card's own words,
  // only where the story left it out.
  const storyRunning = storyRunningLine(story, view !== null && typeof view === "object" ? view.running : "");
  const homeLines = PIERCLOUD_EXTRA_PANELS
    .filter((panel) => typeof panel.homeLine === "function")
    .map((panel) => h(panel.homeLine, { key: panel.id }));
  // THE CARD'S ONE STATE LINE, AND IT IS ALWAYS DRAWN (user-walk run 52, NEW-1, test and tutto,
  // 2026-12-20 18:38Z): both hosted cards read "Your piercloud" then "Open your piercloud" with
  // NOTHING between them, while pier's full card said "Everything is up to date." -- so the
  // finish of an update was invisible on the two slices that had just finished one, and the
  // card's one click led to a page that could not answer either.
  //
  // WHAT 0.2.10 DREW NOTHING FOR, AND WHAT THIS BUILD SAID TWICE: the slices the walk measured
  // were serving plugin 0.2.10 (GET /api/v1/plugins: the manifest row and the tree agree), whose
  // home card has no read-state line at all -- so the live body (an "unreadable" status with
  // nothing carried) drew its title and its one link and nothing between them, while the page
  // one click away drew the sentence. From 0.2.30 the card has that line; what it did not have is
  // the rule that the line is drawn INSTEAD of the answer: a document naming its release said the
  // unreadable sentence twice, once from the line above and once from the answer.
  const stateLine = story === null ? homeStateLine(read, view) : "";
  // THE CARD THAT IS STILL READING HAS NOT SETTLED (user-walk run 99, NEW-99-B, pier, 2026-12-21
  // 10:38:5xZ and 10:39:4xZ): two loads of one home page, forty seconds apart, both "settled" by
  // the walk's own detector (aria-busy 0, text stable twice) -- the first read "Your piercloud /
  // Open your piercloud" with NO line at all, the second "Everything is up to date.". The hold
  // line is homeStateLine's (one table, UPDATE_COPY.loading: a sentence about the read that is
  // coming, naming no release and no state of the piercloud); what the paint was missing is the
  // half NEW-57-4 gave the Updates page and NEW-72-B the settings page: a paint whose line says a
  // read is still out must not report itself settled while it does. Until the status document has
  // been read, the card is aria-busy, and the hold is announced as work under way (role=status) --
  // the same register as CONNECT_COPY.checking beside it.
  const readOut = view === null || view === undefined;
  // AN ANSWER THIS PAGE IS NOT READING LIVE IS SAID SO, AND CARRIES NO PRESS (lane home-stale,
  // user-walk run 278, NEW-278-A, tutto 22:37Z). updatesAfterRead keeps the last answer the
  // piercloud gave when a read rejects or lands mid-rewrite, and that rule stands: a card that
  // drew nothing over an install would say less than a card that says the last true thing. What
  // that answer may not do is hand a person a control that ACTS on it -- 278-A's home drew
  // "Version 0.3.235 is ready for your approval" with a live "Approve the update" for an offer
  // the console had already retired, and not one word about the answer being an old one -- and
  // it may not go silent about it either. So where the answer standing is not this page's live
  // read: the pane's own reading sentence, the instant that answer was read (pageReadLine, the
  // read's own instant, never the document's), and NO action on any arm below -- the story's,
  // the countdown's and the local answer's alike. What a person then does is what the sentence
  // says: the card is reading again.
  const kept = view !== null && view !== undefined && read.reading === true;
  const keptReadLine = kept ? pageReadLine(read) : "";
  const keptAction = kept ? null : answer !== null ? answer.action : null;
  const countdown = story === null && keptAction !== null && keptAction.kind === "countdown";
  // The answer's own line goes where nothing above it already says the same thing, and never
  // under a bar or a countdown, which carry their own words.
  const headline = story === null && answer !== null && !countdown && !updateBarOnHome(view) && stateLine === ""
    ? answer.headline : "";
  const detail = story === null && answer !== null && typeof answer.detail === "string" ? answer.detail : "";
  const shell: any = { className: "flex flex-col gap-2 text-sm" };
  if (readOut) shell["aria-busy"] = "true";
  const timed = /\b\d{2}:\d{2}\b/u.test([keptReadLine, releaseCheckDrawn(view), detail,
    ...(story === null ? [] : story.sentences)].join(" "));
  return h("div", shell,
    stateLine === "" ? null : h("p", {
      className: "text-sm text-muted-foreground",
      role: readOut ? "status" : undefined,
    }, stateLine),
    // ... AND THE KEPT ANSWER IS ANNOUNCED AS ONE, in the pane's own two sentences
    // (updatesReadingLine, pageReadLine): that the card is reading again, and when the answer
    // above it was read. Drawn BEFORE the story so the person reads the caution first.
    kept ? h("p", { className: "text-sm text-muted-foreground", role: "status" }, updatesReadingLine(read)) : null,
    kept && keptReadLine !== "" ? h("p", { className: "text-xs text-muted-foreground" }, keptReadLine) : null,
    story === null ? null : h(UpdateStoryBlock, {
      story, action: keptAction, busy, onTap: tap,
    }),
    storyRunning === "" ? null : h("p", { className: "text-muted-foreground" }, storyRunning),
    story !== null && cardStepLine(view) !== "" ? h("p", { className: "text-xs text-muted-foreground" }, cardStepLine(view)) : null,
    // ... AND WHEN THE ANSWER ABOVE WAS CHECKED, ON THIS CARD TOO (lane home-stale, user-walk run
    // 278, NEW-278-A, tutto 22:37Z). The offer a person approves is not read here: it is the
    // slice's own snapshot of the console's answer (pc-tenant's update_console_offer, written by
    // the updater's check when it runs -- 21:55, 22:17, 22:37 on tutto that evening), and the
    // decider words it. Home drew "Version 0.3.235 is ready for your approval" and a live
    // "Approve the update" with NO instant anywhere on the page while the card and the Updates
    // page, a click away, both dated the same check -- so the one surface that names the offer
    // was the one surface that could not say how old it was. The two lines here are the pane's
    // own (releaseCheckDrawn, checkWhyLine), drawn from the view's checked_at -- the console's
    // answer when it answered, the slice's own check when it did not -- so the offer's age is on
    // the page wherever the offer is.
    releaseCheckDrawn(view) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, releaseCheckDrawn(view)),
    checkWhyLine(view) === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, checkWhyLine(view)),
    headline === "" ? null : h("p", { className: "font-medium" }, headline),
    detail === "" ? null : h("p", { className: "text-muted-foreground" }, detail),
    story === null && updateBarOnHome(view) ? h(UpdateProgress, { view, homeCard: true }) : null,
    story !== null ? null : countdown && keptAction !== null
      ? h(RestartCountdown, { restart: (keptAction as any).restart, busy, onTap: tap })
      : keptAction === null ? null : h(UpdateAction, { action: keptAction, busy, onTap: tap }),
    timed ? h("p", { className: "text-xs text-muted-foreground" }, zoneLine()) : null,
    homeLines.length === 0 ? null : homeLines,
    // THE CARD DRAWS NO LINK OF ITS OWN (main's ruling 2026-12-23, on the measurement of the
    // walk's own picture). It read "Open your piercloud" and opened
    // /plugins/provider-pi-durable/piercloud/updates -- a page of the piercloud the person is
    // already in, and a page bb's own "Your piercloud" section already lists one click away. A
    // label that promises "your piercloud" and delivers a sub-page of it is a door with the
    // wrong name on it; where an apply was running the same label pointed at the approval page
    // on another origin, which is a third thing again. The card says where the piercloud
    // stands, offers the one act that is really owed (approve, start, watch, restart), and the
    // section's own rows are the way in.
    said === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, said));
}

// THE DOOR IN BB'S SIDEBAR FOOTER (owner, 2026-12-18, twice: "only show when
// the update is there"). bb draws a download icon below the thread list; a slice
// points that one icon at this piercloud's Updates page (pc-tenant's slice_bb
// "sidebar" table replaces bb's own update badge, which a slice also switched
// off, cad0p/pc-tenant #2215). The chunk can see bb's updates and cannot see
// THIS piercloud's, and the first cut of that patch therefore drew the icon
// always: the owner saw an update door on a piercloud with nothing to get, and
// tapping it opened a page that said "Everything is up to date".
//
// This plugin is the only thing that knows, and the badge hook below is where it
// knows it: bb calls it in the sidebar, for the registered panel, next to the
// icon. So the fact is published on the page as one flag and one event, and the
// patched icon is drawn from it. The directions are the part that matters:
// absent or false means no icon, a document that could not be read publishes
// false, and only an update that is really OFFERED (primaryOffer) publishes
// true. A restart that is owed, an install that is running, a failure and an
// "Updated to" are all not an offer: there is nothing there for a person to get.
export const UPDATE_DOOR_FLAG = "__pcPiercloudUpdateOffered";
export const UPDATE_DOOR_EVENT = "pc-piercloud-update-offered";

/** updateDoorOffered is the one question the sidebar icon stands for: does this
 * piercloud have an update the person can get? */
export function updateDoorOffered(view: any = undefined) {
  // THE DECIDER'S STORY ANSWERS THE DOOR TOO: chain and install are updates the
  // person can get; no action (or a restart, which is not a new release) is none.
  const story = updateStory(view);
  if (story !== null) return story.action !== null && (story.action.kind === "chain" || story.action.kind === "install");
  // ... AND THE PLATFORM'S OFFER IS AN OFFER THE PERSON CAN GET (run 29, V1): it is taken
  // by their passkey on the piercloud's own page, which is a press this card's link
  // reaches. A badge that stood dark over it was the same contradiction the card's line
  // carried, one surface over.
  //
  // ... AND THE ONE THE PLATFORM REPLACED IS NOT (user-walk run 67, NEW-67-A, todo's other
  // half): the icon stands for "there is an update you can get", and it read the slice's staged
  // release, so on tutto it lit over 0.3.183 for as long as the slice kept those bytes -- while
  // this card, thirty pixels away, offered 0.3.184. An offer the person can act on is the one
  // platformReplacesStaged's rule leaves standing, asked once, for both surfaces.
  // ... AND NOTHING IS OFFERED WHERE THE RUN THAT WOULD INSTALL IT ENDED FOR WANT OF AN INTENT
  // (NEW-81-B): the icon stands for "there is an update you can get", and over that ending the card
  // draws no press on any surface, so a lit icon would be the same contradiction one surface over.
  // The mark's own sentence is already empty there (updateBadgeLabel reads the same answer). It
  // stays lit for the endings a press CAN answer, whose offers the card still draws.
  if (runEndedNotInstalled(view) !== null) return false;
  const staged = primaryOffer(view);
  return (staged !== null && !platformReplacesStaged(view, staged))
    || platformOffer(view) !== "";
}

/** publishUpdateDoor writes the answer where the patched sidebar chunk reads it
 * and wakes it. Outside a browser (the server artifact's own tests) it does
 * nothing, so nothing here depends on a page existing. */
export function publishUpdateDoor(offered: any = undefined) {
  if (typeof window !== "object" || window === null || typeof window.dispatchEvent !== "function") return;
  (window as any)[UPDATE_DOOR_FLAG] = offered === true;
  window.dispatchEvent(new Event(UPDATE_DOOR_EVENT));
}

// The badge hook's clock. An update can be offered while the page is open (the
// slice stages one) and can be taken while it is open (the countdown ends), so a
// door that only tells the truth at load time is the lie this whole change is
// about. A minute is the card's own pace on the Updates page.
// ... AND IT IS THE CARD'S PACE TOO (2026-12-20, run 18, S1): updateMoving keeps
// reading while an offer stands, at this same minute, because the card and the badge
// ask one question of one document.
export const UPDATE_DOOR_POLL_MS = 60000;

/** unreadableSays is the card's sentence for a record this page could not read: the
 * reason's own words where the server named one, and the standing sentence where
 * it did not (an older server artifact, or a shape this build does not know). */
export function unreadableSays(view: any = undefined) {
  const reason = view !== null && view !== undefined && typeof view.unreadable_reason === "string"
    ? view.unreadable_reason : "";
  const said = Object.prototype.hasOwnProperty.call(UPDATE_COPY.unreadableReasons, reason)
    ? UPDATE_COPY.unreadableReasons[reason] : "";
  return said === "" ? UPDATE_COPY.unreadable : said;
}

// useWaitingBadge is the section's badge: a dot on "Your piercloud" in bb's
// navigation while an update waits for the tenant. bb calls it once in this
// plugin's scope for the registered panel, and a hook that throws draws no
// badge, so an unreadable document never becomes a claim. It is also the reader
// behind the sidebar door (UPDATE_DOOR_FLAG above): one read, two surfaces, and
// they cannot disagree about whether an update is there.
function useWaitingBadge() {
  const rpc = useRpc();
  // THE MARK IS THE ANSWER (run 57, NEW-57-5): the label a screen reader hears is computed from
  // the same answer the card draws, so it names the release and the act. Keeping the view
  // beside the flag is the only way that label cannot be a constant registered once.
  const [mark, setMark] = useState(null);
  useEffect(() => {
    let live = true;
    const read = () => {
      rpc.call("updates.status").then((view: any) => {
        if (!live) return;
        const answer = updateAnswer(view);
        // A MOVE THAT IS RUNNING IS NOT AN APPROVAL WAITING (run 56, NEW-56-1): the link arm
        // the updating state draws would otherwise light the sidebar's update mark for
        // something nobody can press.
        const wanted = answer !== null && answer.action !== null && answer.action.kind !== "link";
        // A WORD, NOT A COUNT (see PIERCLOUD_COPY.badgeText): one update waits or none does,
        // so "1" was a number nobody could have read as anything. bb refuses both keys at once.
        setMark(wanted ? { text: PIERCLOUD_COPY.badgeText, tone: "warning", label: updateBadgeLabel(view) } : null);
        publishUpdateDoor(updateDoorOffered(view));
      }).catch(() => {
        if (!live) return;
        setMark(null);
        publishUpdateDoor(false);
      });
    };
    read();
    const clock = setInterval(read, UPDATE_DOOR_POLL_MS);
    return () => { live = false; clearInterval(clock); publishUpdateDoor(false); };
  }, [rpc]);
  return mark;
}

// --- Terminal and admin access  ----------------
//
// The owner's way to turn on their piercloud's own Teleport sign-in and come
// back to it. Not a bb rpc: the reads and the one write go same-origin to
// /pc-admin-access/, which the slice OIDC gate forwards to slice_teleport's
// pc-teleport-door with the signed-in Pocket ID username, so the slice checks
// WHO is asking (the owner only; anyone else gets 404 and this panel draws
// nothing). The tap creates the owner's Teleport user inside the slice and
// answers the invitation to its passkey page on teleport.<alias>; this panel
// renders that invitation as a link the person taps, and keeps polling so it
// turns into "You're in" by itself when the passkey lands.
export const ACCESS_COPY: Record<string, any> = {
  title: "Terminal and admin access",
  description: "A terminal on your piercloud and its admin tools, with a passkey of their own.",
  loading: "Reading your admin access…",
  offHeadline: "Get a terminal on your piercloud.",
  offBody: "This creates your admin sign-in. You then make its passkey on its own page.",
  turnOn: "Turn on admin access",
  starting: "Getting the passkey page ready…",
  pendingHeadline: "Make your passkey.",
  pendingBody: "Open the passkey page, then give the passkey a short name: 30 characters or less. This page updates by itself when it is done.",
  openAgain: "Open the passkey page",
  // The home line is the only one of these a person reads with no panel around it,
  // so it cannot lean on the section's own title for the word "admin": on the home
  // page "your admin passkey" names nothing a tenant has ever seen (measured on
  // the first live slice, 2026-12-14 - the line sat under "Everything is up to date", which is
  // also why it reads as a fault rather than an offer). It says what it is about,
  // a terminal and admin tools on this piercloud, and it says which state it is.
  homeLine: "Terminal and admin access: not set up yet.",
  inHeadline: "You're in.",
  inBody: (count: any, last: any) => (count === 1 ? "1 passkey signs in" : String(count) + " passkeys sign in") +
    " to your admin access" + (last === "" ? "." : "; last used " + last + "."),
  terminal: "Open the terminal",
  admin: "Open admin",
  tshLabel: "From your own terminal:",
  tshHeadlessLabel: "Or approve each command with this passkey in the browser:",
  copy: "Copy",
  copied: "Copied",
  addDevice: "Add a passkey",
  // The tap that ADDS a passkey, which is the one a person who already has a
  // passkey on this account needs (a second device for the same admin account).
  // It is the first enrolment's road - a POST to the slice door and then the
  // page it answers - not the account page: that page wants a re-auth with an
  // existing passkey, and the person asking does not hold it. The tap takes the
  // person to that page: the tab is opened by the tap itself, so there is no
  // sentence here about the passkeys already on the account (owner report
  // 2026-12-17 - the one that stood under the tap, "The passkey that already
  // signed in is still there.", said nothing a person could act on). What stays
  // is the door's own failure, the one its answer calls the one it must not
  // hide: a mint whose devices did not come back.
  addLost: "Your other passkeys could not be put back. Make this one now, then add the others again from your admin page.",
  replace: "Lost your passkey? Replace it",
  replaceWarn: "This removes every passkey that signs in to your admin access and opens the page to make a new one.",
  replaceGo: "Replace my passkey",
  cancel: "Cancel",
  doorDown: "Admin access is not running on your piercloud right now. It starts again by itself.",
  // A door the person switched off does not come back by itself, and nothing here starts it.
  doorOff: "Admin access is switched off on your piercloud. It stays off until you ask the agent to switch it on.",
  // The door's own data is gone, so its guard keeps it down until the owner accepts a new
  // start. The press is that acceptance (pc-teleport-door, state "reset"), and the first start
  // makes new certificates, which is the wait.
  resetHeadline: "Your admin access was reset.",
  resetBody: "Its data is gone from your piercloud, so your earlier passkeys no longer sign in. Set it up again to make a new one. This can take a minute or two.",
  resetGo: "Set it up again",
  // One press at a time: the page that pressed, another one, and a second press all read this.
  settingUp: "Terminal and admin access is being set up. This can take a minute or two, and there is nothing to press meanwhile.",
  resetFailed: (why: string) => "That did not work. Your piercloud says: " + why,
  homeReset: "Terminal and admin access was reset. Your earlier passkeys no longer sign in.",
  unreadable: "We cannot show your admin access right now. Reload this page in a minute.",
  failed: "That did not work. Try again in a minute.",
  // The door admits one call per five seconds, so a double tap is answered 429
  // and a tap after that is a real call. Saying "a minute" to a five-second cap
  // is the wrong advice, and it is the one a person reads twice .
  slowDown: "That was a moment too soon. Tap again in a few seconds.",
};

const ACCESS_BASE = "/pc-admin-access/";

async function accessRead() {
  const res = await fetch(ACCESS_BASE + "status", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-PC-Admin-Access": "1" },
  });
  if (res.status === 404) return { state: "hidden" };
  if (!res.ok) return { state: "unavailable" };
  const doc = await res.json();
  return doc !== null && typeof doc === "object" && typeof doc.state === "string" ? doc : { state: "unreadable" };
}

async function accessEnroll(mode: any = undefined) {
  const res = await fetch(ACCESS_BASE + "enroll", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-PC-Admin-Access": "1" },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) {
    const busy: any = new Error(String(res.status));
    busy.status = res.status;
    const said = await res.json().catch(() => null);
    busy.why = said !== null && typeof said === "object" && typeof said.why === "string" ? said.why : "";
    throw busy;
  }
  return res.json();
}

function CopyLine({ text }: any = undefined) {
  const [done, setDone] = useState(false);
  return h("div", { className: "flex items-center gap-2" },
    h("code", { className: "min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-border px-2 py-1 text-xs" }, text),
    h("button", {
      type: "button",
      className: "shrink-0 rounded-md border border-border px-2 py-1 text-xs",
      onClick: () => {
        void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {});
      },
    }, done ? ACCESS_COPY.copied : ACCESS_COPY.copy));
}

const ACCESS_BUTTON = "self-start rounded-md border border-border px-3 py-2 text-sm no-underline";
const ACCESS_PRIMARY = "self-start rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground no-underline";

// passkeyTab is the tab a tap opens for the slice's Teleport passkey page.
// The door mints the invitation inside the tap's own call - the URL does not
// exist until the POST comes back - and a tab opened after an await is a tab
// the browser blocks, so the tab is opened here, in the click, and this handle
// sends it to the invitation once the answer names it. A browser that refuses
// the tab says so, and the caller falls back to a link the person taps: no tap
// ever ends with a page this code only claims to have opened.
function passkeyTab(starting: string) {
  let tab: any = null;
  try {
    tab = window.open("about:blank", "_blank");
  } catch {
    tab = null;
  }
  if (tab === null || tab === undefined) {
    return { opened: false, go: (_url: string) => {}, close: () => {} };
  }
  // The wait is the couple of seconds tctl takes; an empty tab holding the
  // same words as the button is the honest thing to leave in it. A document
  // that will not accept the words still navigates, so nothing here is refused.
  try {
    tab.document.title = starting;
    tab.document.body.textContent = starting;
  } catch { /* the tab navigates anyway */ }
  try {
    tab.opener = null;
  } catch { /* already severed by the browser */ }
  return {
    opened: true,
    // replace(), so the blank page is not a step back from the passkey page.
    go: (url: string) => {
      try {
        tab.location.replace(url);
      } catch {
        tab.location.href = url;
      }
    },
    close: () => {
      try {
        tab.close();
      } catch { /* the tab is the person's now */ }
    },
  };
}

// One hook for both surfaces (the Access panel and the home's needs-action
// line), so the state, the poll and the tap are one implementation.
function useAdminAccess() {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // The invitation the slice just minted, and whether the tab could not be
  // opened. The tap sends a tab to the invitation itself (passkeyTab), so the
  // link is drawn in the one case that leaves a person without that tab: then
  // it is a real link they tap, and nothing here claims a page this code did
  // not open. The pending state draws it either way - there it is the way BACK
  // to a page whose tab the person already closed.
  const [invite, setInvite] = useState("");
  const [blocked, setBlocked] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setView(await accessRead());
    } catch {
      setView({ state: "unavailable" });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Self-advancing: poll fast while a passkey is being made in the other tab,
  // slowly otherwise, and at once when this tab regains focus.
  const state = view === null ? "loading" : view.state;
  useEffect(() => {
    const every = state === "pending" || state === "starting" ? 2500 : 30000;
    const id = setInterval(() => { void refresh(); }, every);
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(id); window.removeEventListener("focus", onFocus); };
  }, [state, refresh]);

  // The tap mints the invitation and is the tap that opens the page it names:
  // the tab is opened before the first await (passkeyTab says why), and the
  // door's answer - the slice Teleport's own passkey registration page - is what
  // it is sent to. Nothing is left for the person to read about the passkeys the
  // mint kept; the one thing said is the door's own restore failure.
  const start = useCallback(async (mode: any) => {
    const tab = passkeyTab(ACCESS_COPY.starting);
    setBusy(true);
    setMessage("");
    setInvite("");
    setBlocked(false);
    try {
      const answer = await accessEnroll(mode);
      if (typeof answer.invite === "string" && answer.invite.startsWith("https://")) {
        // The tab went to the page, or the person gets a link to it instead.
        setInvite(answer.invite);
        if (tab.opened) tab.go(answer.invite);
        else setBlocked(true);
        // "add" puts back the passkeys its mint took away, and the door answers
        // restore_failed when that did not land: those devices are gone until
        // they are enrolled again, which is the one outcome this tap must not
        // swallow. It is said under the buttons, in the panel still open here.
        if (mode === "add" && answer.restore_failed === true) setMessage(ACCESS_COPY.addLost);
      } else {
        // No invitation: the door answered a state ("enrolled", usually) or
        // something this panel does not know. There is no page to open, so the
        // tab it opened goes away rather than sitting blank.
        tab.close();
        if (typeof answer.state !== "string") {
          // No invitation and no state to draw: the answer is not one this panel
          // knows, and the refresh below cannot tell the person anything better.
          setMessage(ACCESS_COPY.failed);
        }
      }
      await refresh();
    } catch (err: any) {
      tab.close();
      setMessage(err !== null && typeof err === "object" && err.status === 429
        ? ACCESS_COPY.slowDown
        : err !== null && typeof err === "object" && typeof err.why === "string" && err.why !== ""
          ? ACCESS_COPY.resetFailed(err.why) : ACCESS_COPY.failed);
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  return { view, state, busy, message, invite, blocked, start };
}

// The one control of the pending state, on both surfaces: the invitation, once
// the slice has minted it, is a link the person taps. Until then it is the tap
// that mints one, wearing the same words, so there is never a claim about a
// page this code opened.
function AccessOpen(props: any = undefined) {
  const { busy, invite, start, label } = props;
  if (invite !== "") {
    return h("a", {
      href: invite, target: "_blank", rel: "noreferrer", className: ACCESS_PRIMARY,
    }, ACCESS_COPY.openAgain);
  }
  return h("button", {
    type: "button", disabled: busy, className: ACCESS_PRIMARY,
    onClick: () => { void start("first"); },
  }, busy ? ACCESS_COPY.starting : label || ACCESS_COPY.openAgain);
}

// The home's needs-action line: draws only while a passkey is waiting to be
// made or the access was reset (the alert for that sends the person here), and
// carries the same control as the panel's pending state (the link once the
// invitation exists, the tap that mints it until then).
export function AdminAccessHomeLine() {
  const { view, state, busy, message, invite, start } = useAdminAccess();
  const reset = state === "reset" && view.held !== true;
  if (state === "starting" || (reset && busy)) return h("p", { className: "text-sm" }, ACCESS_COPY.settingUp);
  if (state !== "pending" && !reset) return null;
  return h("div", { className: "flex flex-col gap-2 text-sm" },
    h("div", { className: "flex flex-wrap items-center gap-2" },
      h("p", { className: "flex-1" }, reset ? ACCESS_COPY.homeReset : ACCESS_COPY.homeLine),
      h(AccessOpen, { busy, invite, start, label: reset ? ACCESS_COPY.resetGo : "" })),
    message === "" ? null : h("p", { className: "text-muted-foreground" }, message));
}

export function AdminAccessPanel() {
  const { view, state, busy, message, invite, blocked, start } = useAdminAccess();
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { if (state !== "enrolled") setConfirmReset(false); }, [state]);

  if (state === "hidden" || state === "unavailable") return null;
  const body = [];
  const muted = (text: any, key: any) => h("p", { key, className: "text-muted-foreground" }, text);

  if (state === "loading") {
    body.push(muted(ACCESS_COPY.loading, "loading"));
  } else if ((state === "door_down" || state === "reset") && view.held === true) {
    body.push(muted(ACCESS_COPY.doorOff, "held"));
  } else if (state === "door_down") {
    body.push(muted(ACCESS_COPY.doorDown, "down"));
  } else if (state === "starting" || (state === "reset" && busy)) {
    body.push(muted(ACCESS_COPY.settingUp, "starting"));
  } else if (state === "reset") {
    body.push(h("p", { key: "h", className: "font-medium" }, ACCESS_COPY.resetHeadline));
    body.push(muted(ACCESS_COPY.resetBody, "b"));
    body.push(h(AccessOpen, { key: "open", busy, invite, start, label: ACCESS_COPY.resetGo }));
  } else if (state === "unreadable") {
    body.push(muted(ACCESS_COPY.unreadable, "unreadable"));
  } else if (state === "off") {
    body.push(h("p", { key: "h", className: "font-medium" }, ACCESS_COPY.offHeadline));
    body.push(muted(ACCESS_COPY.offBody, "b"));
    body.push(h("button", {
      key: "go", type: "button", disabled: busy, className: ACCESS_PRIMARY,
      onClick: () => { void start("first"); },
    }, busy ? ACCESS_COPY.starting : ACCESS_COPY.turnOn));
  } else if (state === "pending") {
    body.push(h("p", { key: "h", className: "font-medium" }, ACCESS_COPY.pendingHeadline));
    body.push(muted(ACCESS_COPY.pendingBody, "b"));
    body.push(h(AccessOpen, { key: "open", busy, invite, start }));
  } else if (state === "enrolled") {
    const devices = Array.isArray(view.devices) ? view.devices : [];
    body.push(h("p", { key: "h", className: "font-medium" }, ACCESS_COPY.inHeadline));
    body.push(muted(ACCESS_COPY.inBody(devices.length, when(view.last_login)), "b"));
    body.push(h("div", { key: "links", className: "flex flex-wrap gap-2" },
      h("a", { href: view.terminal, target: "_blank", rel: "noreferrer", className: ACCESS_PRIMARY }, ACCESS_COPY.terminal),
      h("a", { href: view.web, target: "_blank", rel: "noreferrer", className: ACCESS_BUTTON }, ACCESS_COPY.admin),
    ));
    body.push(muted(ACCESS_COPY.tshLabel, "tl"));
    body.push(h(CopyLine, { key: "tsh", text: view.tsh }));
    if (typeof view.tsh_headless === "string" && view.tsh_headless !== "") {
      body.push(muted(ACCESS_COPY.tshHeadlessLabel, "thl"));
      body.push(h(CopyLine, { key: "tshh", text: view.tsh_headless }));
    }
    body.push(h("div", { key: "more", className: "flex flex-wrap gap-2" },
      h("button", {
        type: "button", disabled: busy, className: ACCESS_BUTTON,
        onClick: () => { void start("add"); },
      }, busy ? ACCESS_COPY.starting : ACCESS_COPY.addDevice),
      confirmReset ? null : h("button", {
        type: "button", disabled: busy, className: ACCESS_BUTTON,
        onClick: () => { setConfirmReset(true); },
      }, ACCESS_COPY.replace),
    ));
    // The tap opens the page in its own tab, so this draws nothing in the case
    // it is about. It draws the invitation only when the browser refused that
    // tab: then the page is real and the person still needs a way to it.
    if (invite !== "" && blocked) {
      body.push(h("a", { key: "add", href: invite, target: "_blank", rel: "noreferrer", className: ACCESS_PRIMARY },
        ACCESS_COPY.openAgain));
    }
    if (confirmReset) {
      body.push(h("div", { key: "confirm", className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2" },
        h("p", null, ACCESS_COPY.replaceWarn),
        h("div", { className: "flex flex-wrap gap-2" },
          h("button", { type: "button", disabled: busy, className: ACCESS_PRIMARY, onClick: () => { void start("reset"); } },
            busy ? ACCESS_COPY.starting : ACCESS_COPY.replaceGo),
          h("button", { type: "button", disabled: busy, className: ACCESS_BUTTON, onClick: () => { setConfirmReset(false); } },
            ACCESS_COPY.cancel)),
      ));
    }
  }
  if (message !== "") body.push(muted(message, "msg"));
  return h("div", { className: "flex flex-col gap-3 text-sm" }, body);
}

// --- the machines your agents may use (lane machine-kind, 2026-12-23) ----------
//
// WHY THIS PAGE IS A CALLER AND HOLDS NOTHING. A machine of the owner's joins the
// tenant's own Teleport, and the ONE process that may add one, remove one or say what
// one is, is the door (slice_teleport's pc-teleport-door): it admits the Pocket ID
// identity that equals the enrolled alias and a same-origin request, and it passes a
// uuid and one of two words to a verb that owns every literal. pc-agentd has no op
// that could — the catalog NAMES a machine, it never mints, approves or describes one
// — so this page keeps that boundary by being two HTTP calls and no state of its own.
//
// WHAT DECIDES HOW LONG AN ACCESS LASTS is the person, once, in the add step: "my
// computer" (the access lives only while this page is open, and at the time limit) or
// "a server" (closing the page changes nothing). Nothing the machine says about itself
// answers it — a machine's labels are its own claim — and no agent may: the slice
// stores the kind, on the owner's own press.
//
// AND NOTHING IS PRESSABLE BEFORE THE RULES THAT JUDGE A COMMAND ON THAT MACHINE ARE
// INSTALLED (pi-steering's component, decision 2026-12-23): the panel draws its words
// and no button at all, which is what "ships closed" means on a slice without them.
export const MACHINES_COPY: Record<string, any> = {
  loading: "Reading your machines…",
  unreadable: "We cannot show your machines right now. Reload this page in a minute.",
  doorDown: "Your piercloud's access door is not running right now. It starts again by itself.",
  failed: "That did not work. Try again in a minute.",
  slowDown: "That was a moment too soon. Tap again in a few seconds.",
  closedHeadline: "Machines wait for the rules",
  closedBody: "The rules that judge what an agent runs on your own computer are not installed on this piercloud yet, so nothing here can be pressed. This page works the day they are.",
  empty: "No machine of yours is here yet.",
  // A MACHINE JOINED BEFORE THE SLICE COULD NAME IT (owner's order, 2026-12-23, pc-tenant
  // #5720). The sentence is the owner's own, word for word, and it is the whole of what a
  // person reads about the dead end: the refusal the verb answers with names a root verb
  // ("pc-teleport-node join mints it"), and that is not a thing this page says. Everything
  // this row offers is a press of THIS card's own road: the join that mints its line, and
  // the door's revoke.
  againSentence: "Connect this machine again to use it",
  again: "Connect again",
  remove: "Remove",
  addHeadline: "Add a machine",
  chooseHeadline: "Is it your computer, or a server?",
  computer: "My computer",
  computerWhy: "Agents can use it only while this page is open, and until the time limit you set runs out.",
  server: "A server",
  serverWhy: "Closing this page changes nothing. It ends at the time limit, or when you press Stop.",
  add: "Add this machine",
  adding: "Getting the line ready…",
  lineHeadline: "Run this on that machine. It works once, for ten minutes.",
  lineBody: "Nothing is reachable until the machine appears below.",
  kindComputer: "your computer",
  kindServer: "a server",
  // A MACHINE THE PIERCLOUD STORES NO NAME FOR (the plugin's #613, pier 2026-12-24: the
  // page read "81e21fa0-3eaf-43e5-87ec-b9cbc78816f1: your computer", and nobody knows
  // their computer by that). The row's own line, so it starts a sentence.
  unnamedComputer: "Your computer",
  unnamedServer: "Your server",
  changeToComputer: "Change it to my computer",
  changeToServer: "Change it to a server",
  changeComputerWarn: "A computer's access ends when this page closes, and two minutes after. Change it?",
  changeServerWarn: "A server keeps its access after this page closes, until the time limit or a Stop. Change it?",
  change: "Change it",
  cancel: "Cancel",
};

/** What a machine is, in the words a row uses. Anything this build does not know is a
 * computer: the stricter of the two, which is the answer every reader of the record
 * gives — a word no build wrote must never widen an access. */
export function machineKindWord(kind: any) {
  return kind === "server" ? MACHINES_COPY.kindServer : MACHINES_COPY.kindComputer;
}

/** The consequence, in one line. The add step's choice carries it and so does the row,
 * so a person never has to remember which one they picked. */
export function machineKindWhy(kind: any) {
  return kind === "server" ? MACHINES_COPY.serverWhy : MACHINES_COPY.computerWhy;
}

/** The name the piercloud stored for a machine, or "". The verb prints "-" where it was
 * told nothing, so that is no name too; whitespace is nobody's name either. */
export function machineStoredName(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  const name = typeof doc.name === "string" ? doc.name.trim() : "";
  return name === "-" ? "" : name;
}

/** The address the door prints for a machine, without its port, or "" (it prints "-"
 * where it knows nothing). Two unnamed machines are still told apart by it. */
export function machineAddr(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  const addr = typeof doc.addr === "string" ? doc.addr.trim() : "";
  if (addr === "" || addr === "-") return "";
  return addr.split(":")[0].trim();
}

/** What this page calls a machine in a sentence: the name the piercloud stored, and
 * otherwise what it is. NEVER the id the cluster made (the plugin's #613): an id is not a
 * name a person knows their own computer by. */
export function machineShownName(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  const stored = machineStoredName(row);
  if (stored !== "") return stored;
  return machineKindWord(doc.machine);
}

/** A machine's row as one line: the name it registered and what it is. The name is what
 * the machine says about itself, so it is display only.
 *
 * A ROW WITH NO NAME IS CALLED WHAT IT IS, NEVER BY ITS ID (the plugin's #613): "Your
 * computer", or "Your server", and the address it registered in brackets when the door
 * has one, so two unnamed rows are still told apart in words (Remove acts on one of them). */
export function machineRowLine(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  const stored = machineStoredName(row);
  // A colon, not a dash: the copy rule (V10) bans an em dash in a string literal, and this
  // line is the one this page draws most.
  if (stored !== "") return stored + ": " + machineKindWord(doc.machine);
  const which = doc.machine === "server" ? MACHINES_COPY.unnamedServer : MACHINES_COPY.unnamedComputer;
  const addr = machineAddr(row);
  return addr === "" ? which : which + " (" + addr + ")";
}

/** Whether this page may draw a button at all: the door's own answer about the
 * pi-steering component, and nothing else. A door that could not be read, or a slice
 * whose component is absent, is a page of words. */
export function machinesPressable(state: any = undefined) {
  return state !== null && typeof state === "object" && state.steering === "present";
}

/** What ONE machine says about being usable: "yes", "no", or "" when it says nothing.
 *
 * THE FIELD IS THE SLICE'S, NOT THIS PAGE'S (pc-tenant #5720). A node joined before the
 * label a window names it with existed is still a node the cluster lists, and only the
 * cluster knows which ones those are: the card cannot tell from a uuid, and a machine's
 * own labels are what the machine says about itself. So the row carries one more field,
 * and anything that is not an exact yes is a no — a word this build does not know must
 * never keep a press the slice would refuse. */
export function machineUsable(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  if (doc.usable === true) return "yes";
  if (doc.usable === false) return "no";
  if (typeof doc.usable !== "string") return "";
  const word = doc.usable.trim().toLowerCase();
  if (word === "") return "";
  return word === "yes" ? "yes" : "no";
}

/** Whether a person may press this row on the way to a window: only an exact yes.
 *
 * AN ABSENT FIELD IS NOT A YES. The slice that answers it judges the row by the window
 * verb's own rule, so a door that says nothing is a door older than that answer, and the
 * safest reading of "this page cannot tell what that machine is" is the one that does not
 * promise a press: the row is drawn as the owner's sentence says and the two presses it
 * carries (connect again, remove) both work whatever the answer was. */
export function machineRowPressable(row: any = undefined) {
  return machineUsable(row) === "yes";
}

/** What names the same machine on two rows: the hostname it registered and the host id
 * the cluster gave it. Only what a row actually carries — the verb prints "-" where it
 * knows nothing — so an empty value names nothing and matches nothing. */
export function machineIdentity(row: any = undefined) {
  const doc = row !== null && typeof row === "object" ? row : {};
  const keys = [];
  const name = typeof doc.name === "string" ? doc.name.trim() : "";
  if (name !== "" && name !== "-") keys.push("name:" + name);
  const hostId = typeof doc.host_id === "string" ? doc.host_id.trim() : "";
  if (hostId !== "" && hostId !== "-") keys.push("host_id:" + hostId);
  return keys;
}

/** The rows this page draws. A row that cannot be used whose machine now ALSO appears on
 * a row that can is the old entry of a machine that has been connected again, and the
 * owner's order is that it goes by itself: the card re-reads the list after a join
 * (useMachines' press refreshes), and this is the reading that drops it. No route the
 * door does not have is invented for it — the door's API is join / machine / revoke /
 * window / enroll, and nothing else.
 *
 * NOTHING IS DROPPED ON A NAME ALONE: the pair must be one unusable row and one usable
 * one. A machine that is merely unusable is still a row, so Remove is still reachable. */
export function machinesDrawn(rows: any = undefined) {
  const list = Array.isArray(rows) ? rows : [];
  const named = new Set();
  for (const row of list) {
    if (machineUsable(row) !== "yes") continue;
    for (const key of machineIdentity(row)) named.add(key);
  }
  if (named.size === 0) return list;
  return list.filter((row: any) => machineUsable(row) === "yes"
    || !machineIdentity(row).some((key: any) => named.has(key)));
}

// --- the window on a machine (lane machine-kind, 2026-12-23) -------------------
//
// WHY THE PAGE HOLDS A WINDOW AT ALL, AND WHAT IT MAY NEVER DO. An access on a person's
// own computer lives only while the page that opened it is open: the door opens the grant
// with the window's own limit, the page says it is still there every 20 s, and one grace
// after the last beat the access is over. The lease is the page's, never a verb's: a beat
// cannot open a window, cannot move its end, and cannot exist without one.
//
// AND THE BEAT COMES FROM THE TAB THAT OPENED IT, and names the access it opened: a
// second tab of the same page must not be able to keep an access alive that its own
// person did not open, and neither may any other page of this app. The marker is the
// tab's own word, it is written on the press that opened the window, and it is cleared
// when a beat learns the window is gone.
//
// A SERVER IS NOT HELD BY ANY PAGE: nothing is marked for one, no beat is sent, and the
// card says so. Its access ends at its own clock or at a Stop.
//
// THIS PAGE NEVER EXTENDS A WINDOW: the only two presses it makes are the door's open (a
// limit the person chose) and Stop. The end the window's own grant carries is beyond both.
export const WINDOW_COPY: Record<string, any> = {
  stop: "Stop now",
  stopping: "Stopping…",
  openFor: "Let agents use it for",
  oneHour: "1 hour",
  eightHours: "8 hours",
  opening: "Opening…",
  oneWindow: "One window at a time. Stop the one that is open to use another machine.",
  minutes: (count: any) => (count === 1 ? "1 minute left" : String(count) + " minutes left"),
  under: "less than a minute left",
  noEnd: "until its limit",
  holdsComputer: "It also ends when this page closes.",
  holdsElsewhere: "It also ends when the page that opened it closes.",
  ended: "The access this page opened has ended.",
  holdsServer: "Closing this page changes nothing.",
  unknownMachine: "one of your machines",
};

/** How long the window has left, in whole minutes, from its own end. null when the end
 * this build can read is not one: a page that cannot read the clock says nothing rather
 * than a number it made up. */
export function windowMinutesLeft(doc: any = undefined, nowMs: number = Date.now()) {
  const doc2 = doc !== null && typeof doc === "object" ? doc : {};
  const at = typeof doc2.expires === "string" ? Date.parse(doc2.expires) : NaN;
  if (!Number.isFinite(at)) return null;
  const left = at - nowMs;
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return 0;
  return Math.max(1, Math.floor(left / 60000));
}

/** Whether this window is held by the page: only a computer's is. Anything this build
 * cannot read is NOT held (a server's rule), because the card must never promise an
 * ending the slice does not make. */
export function windowHeldByPage(doc: any = undefined) {
  return doc !== null && typeof doc === "object" && doc.kind === "computer";
}

/** The one line a person reads about the open window: what it is on, how long is left,
 * and what else ends it. "" when no window is open. */
export function windowHeadline(doc: any = undefined, name: any = undefined, nowMs: number = Date.now()) {
  const d = doc !== null && typeof doc === "object" ? doc : {};
  if (d.state !== "open") return "";
  const what = typeof name === "string" && name !== "" ? name : WINDOW_COPY.unknownMachine;
  const left = windowMinutesLeft(d, nowMs);
  const when = left === null ? WINDOW_COPY.noEnd : left < 1 ? WINDOW_COPY.under : WINDOW_COPY.minutes(left);
  return "Agents can use " + what + ": " + when + ".";
}

/** The sentence under it: what else ends this window, in the kind's own words. */
export function windowHoldLine(doc: any = undefined) {
  const d = doc !== null && typeof doc === "object" ? doc : {};
  if (!windowHeldByPage(d)) return WINDOW_COPY.holdsServer;
  return holderHolds(d) ? WINDOW_COPY.holdsComputer : WINDOW_COPY.holdsElsewhere;
}

/** The row's name for the machine the window names: the uuid the window carries is the
 * one the rows are keyed by. "" when this page has no such row (a machine removed while
 * its window is open, or a window opened from another tab before a reload). */
export function windowMachineName(doc: any = undefined, rows: any = undefined) {
  const d = doc !== null && typeof doc === "object" ? doc : {};
  const list = Array.isArray(rows) ? rows : [];
  const match = list.find((row: any) => row !== null && typeof row === "object" && row.node === d.node);
  // The same words the row uses: an unnamed machine is "your computer" here too, and a
  // stored "-" is no name (the plugin's #613: this sentence read "Agents can use -: ...").
  return match === undefined ? "" : machineShownName(match);
}

/** The tab's own marker: WHICH access this tab opened, as "<the machine's uuid> <its end>", or "".
 * Both come from the door's own answer to the press, and together they name one opening: the
 * same computer opened again is another one (pc-tenant #7996).
 *
 * IT LIVES IN THE PAGE'S MEMORY, and in sessionStorage only while the tab has no page: a browser
 * copies sessionStorage into a duplicated tab, so a marker left there would let the copy hold the
 * access too. The page puts it down as it goes (pagehide) and the next page of the same tab, a
 * reload, takes it up. A tab the browser killed put nothing down: its access ends one grace later. */
export const WINDOW_HOLDER_KEY = "pc.window.holder";
export const windowHeld: any = { mark: "", ended: false, ready: false };

function holderStore(mark: any) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (mark !== "") sessionStorage.setItem(WINDOW_HOLDER_KEY, mark);
    else sessionStorage.removeItem(WINDOW_HOLDER_KEY);
  } catch {
    // no storage: a reload then holds nothing, and the access ends one grace later, which is
    // the stricter answer.
  }
}

/** Takes up what this tab's page before this one put down, and leaves nothing behind to copy. */
function holderTake() {
  windowHeld.ended = false;
  try {
    const mark = typeof sessionStorage === "undefined" ? "" : sessionStorage.getItem(WINDOW_HOLDER_KEY) || "";
    // A marker of a build before this one names a machine and no end: it names no access.
    windowHeld.mark = /^\S+ \S+$/.test(mark) ? mark : "";
  } catch {
    windowHeld.mark = "";
  }
  holderStore("");
}

function holderReady() {
  if (windowHeld.ready) return;
  windowHeld.ready = true;
  holderTake();
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  window.addEventListener("pagehide", () => { holderStore(windowHeld.mark); });
  // Back from the browser's page cache: another page of this tab may have opened or stopped an
  // access meanwhile, so what that page put down counts and not this page's old memory.
  window.addEventListener("pageshow", (event: any) => { if (event.persisted) holderTake(); });
}

/** Every open's answer comes here. Only an access to a computer is held by a page. */
export function holderMark(answer: any) {
  holderReady();
  const d = answer !== null && typeof answer === "object" ? answer : {};
  const named = d.kind === "computer" && typeof d.node === "string" && d.node !== "" && typeof d.expires === "string" && d.expires !== "";
  windowHeld.mark = named ? d.node + " " + d.expires : "";
  windowHeld.ended = false;
}

export function holderNode() {
  holderReady();
  return windowHeld.mark;
}

export function holderClear() {
  holderReady();
  windowHeld.mark = "";
  windowHeld.ended = false;
}

/** Whether the open window is the one THIS tab opened. The end is compared as a moment: the
 * door's two answers may write the same one differently. */
export function holderHolds(doc: any = undefined) {
  const d = doc !== null && typeof doc === "object" ? doc : {};
  const [node, expires] = holderNode().split(" ");
  return node !== "" && node === d.node && Date.parse(expires) === Date.parse(d.expires);
}

/** What a tab whose access ended says, quietly, until it opens another. "" otherwise. */
export function windowEndedLine() {
  return windowHeld.ended ? WINDOW_COPY.ended : "";
}

/** The press that opens an access. "names" tells the door that this page's beats name what they
 * hold; a page from before that is asked to reload, not given an access it cannot keep. */
export function windowOpen(node: any, ttl: any) {
  return { mode: "open", node, ttl, names: true };
}

/** The window's own press, for the two things a beat and a Stop say. It is the same
 * same-origin road as the machines page's posts: the door admits the owner's session and
 * this header, and answers its own sentence on a refusal. */
async function windowPress(body: any) {
  const res = await fetch(ACCESS_BASE + "window", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-PC-Admin-Access": "1" },
    body: JSON.stringify(body),
  });
  let doc: any = null;
  try {
    doc = await res.json();
  } catch {
    doc = null;
  }
  if (!res.ok) {
    // The same shape the machines' own press throws: the verb's sentence, carried by the
    // door, and the code it refused with, so a caller can tell a refusal a person can act
    // on from a lost network.
    const error: any = new Error(String(res.status));
    error.status = res.status;
    error.why = doc !== null && typeof doc === "object" && typeof doc.why === "string" ? doc.why : "";
    throw error;
  }
  return doc !== null && typeof doc === "object" ? doc : {};
}

/** How often the tab that opened a window says it is still there. The slice's grace is two
 * minutes, so this is six beats of slack for one lost one. */
export const WINDOW_BEAT_MS = 20000;

/** THE TAB THAT OPENED THE WINDOW SAYS IT IS STILL THERE (lane machine-kind). An app
 * overlay is mounted once per window and outlives every route, which is what a beat is:
 * the person can go to a chat, and the access their own press opened stays alive because
 * the tab is still open. It draws nothing at all.
 *
 * WHAT ENDS IT: a beat the slice refuses because the access it names is over (409). Nothing else is
 * that answer: not a lost network, not a door that is restarting (a 200 with its own word),
 * not a person who is not the owner. The next beat tries again, and the grace covers the gap. */
export async function windowBeat() {
  const mark = holderNode();
  if (mark === "") return;
  const [node, expires] = mark.split(" ");
  try {
    await windowPress({ mode: "beat", node, expires });
  } catch (error: any) {
    // The slice says this access is over, whatever else is open now. A press made while the beat
    // was under way has its own marker, and keeps it.
    if (error !== null && typeof error === "object" && error.status === 409 && windowHeld.mark === mark) {
      windowHeld.mark = "";
      windowHeld.ended = true;
    }
  }
}

export function WindowHolder() {
  useEffect(() => {
    void windowBeat();
    const id = setInterval(() => { void windowBeat(); }, WINDOW_BEAT_MS);
    return () => clearInterval(id);
  }, []);
  return null;
}


async function machinesRead() {
  const res = await fetch(ACCESS_BASE + "node", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-PC-Admin-Access": "1" },
  });
  if (res.status === 404) return { state: "hidden" };
  if (!res.ok) return { state: "unavailable" };
  let doc: any = null;
  try {
    doc = await res.json();
  } catch {
    doc = null;
  }
  if (doc === null || typeof doc !== "object") return { state: "unreadable" };
  const rows = Array.isArray(doc.machines)
    ? doc.machines.filter((row: any) => row !== null && typeof row === "object" && typeof row.node === "string" && row.node !== "")
    : [];
  return { state: typeof doc.state === "string" ? doc.state : "unreadable", machines: rows };
}

async function machinesGate() {
  // The window's own answer, read for the one field this page needs before a button:
  // whether the rules that judge a command on a machine are installed here.
  const res = await fetch(ACCESS_BASE + "window", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-PC-Admin-Access": "1" },
  });
  if (!res.ok) return { steering: "" };
  try {
    const doc = await res.json();
    return doc !== null && typeof doc === "object" ? doc : { steering: "" };
  } catch {
    return { steering: "" };
  }
}

async function machinesPost(body: any) {
  const res = await fetch(ACCESS_BASE + "node", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-PC-Admin-Access": "1" },
    body: JSON.stringify(body),
  });
  let doc: any = null;
  try {
    doc = await res.json();
  } catch {
    doc = null;
  }
  if (!res.ok) {
    const error: any = new Error(String(res.status));
    error.status = res.status;
    // The verb's own sentence, when the door carried one: every refusal it makes is
    // one a person can act on, and a generic failure would hide what it said.
    error.why = doc !== null && typeof doc === "object" && typeof doc.why === "string" ? doc.why : "";
    throw error;
  }
  return doc !== null && typeof doc === "object" ? doc : {};
}

/** The page's state: the machines the cluster knows, the door's gate answer, and the
 * one press in flight. One read on mount, one every half minute, and one when the tab
 * comes back into focus — the same rule the access card follows, for the same reason:
 * a machine joins in another window, and a page must be able to say when it did. */
function useMachines() {
  const [view, setView] = useState(null);
  const [gate, setGate] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = useCallback(async () => {
    try {
      const [nodes, door] = await Promise.all([machinesRead(), machinesGate()]);
      setView(nodes);
      setGate(door);
    } catch {
      setView({ state: "unavailable" });
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const id = setInterval(() => { void refresh(); }, 30000);
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  // ONE PRESS, TWO DOORS' OPS: the machines page writes the cluster's nodes (op "node")
  // and the window's card opens, stops and (elsewhere) beats one (op "window"). They are
  // two resources of the same door and must never be sent to each other: a window's open
  // sent to /node answers "mode" and nothing opens, which is exactly how the first build of
  // this page's "1 hour" button did nothing at all (found in the sandbox, 2026-12-23).
  const press = useCallback(async (op: any, body: any, done: any) => {
    if (busy) return null;
    setBusy(true);
    setMessage("");
    try {
      const answer = op === "window" ? await windowPress(body) : await machinesPost(body);
      await refresh();
      // A DOOR THAT IS NOT RUNNING ANSWERS ITS OWN WORD AND A 200 (the slice restarts it
      // by itself), so a press has to read it: without this, "Add this machine" while the
      // door was down put the page back to the state before the press and said nothing at
      // all, which reads as a button that does not work.
      if (answer !== null && typeof answer === "object" && answer.state === "door_down") {
        setMessage(MACHINES_COPY.doorDown);
        return null;
      }
      return done === undefined ? answer : done(answer);
    } catch (error: any) {
      setMessage(error !== null && typeof error === "object" && typeof error.why === "string" && error.why !== ""
        ? error.why
        : error !== null && typeof error === "object" && error.status === 429
          ? MACHINES_COPY.slowDown
          : MACHINES_COPY.failed);
      return null;
    } finally {
      setBusy(false);
    }
  }, [busy, refresh]);
  return { view, gate, busy, message, press, refresh };
}

export function MachinesPanel() {
  const { view, gate, busy, message, press } = useMachines();
  const [kind, setKind] = useState("computer");
  const [line, setLine] = useState("");
  // The row whose change is being confirmed, by the uuid a machine is named by. One
  // press opens it and one closes it: nothing is changed by a tap that could mean two.
  const [changing, setChanging] = useState("");
  const state = view === null ? "loading" : view.state;
  if (state === "hidden") return null;
  const body = [];
  const muted = (text: any, key: any) => h("p", { key, className: "text-muted-foreground" }, text);
  const pressable = machinesPressable(gate);
  // THE WINDOW, if one is open: the door's own answer, which the same read that says
  // whether a button may be drawn also carries. One window at a time, so one card and one
  // Stop, and no row offers to open a second.
  const windowDoc = gate !== null && typeof gate === "object" && gate.state === "open" ? gate : null;
  if (state === "loading") {
    body.push(muted(MACHINES_COPY.loading, "loading"));
  } else if (state === "unavailable" || state === "unreadable") {
    body.push(muted(MACHINES_COPY.unreadable, "unreadable"));
  } else {
    const rows = Array.isArray(view.machines) ? view.machines : [];
    if (!pressable) {
      body.push(h("p", { key: "closed-h", className: "font-medium" }, MACHINES_COPY.closedHeadline));
      body.push(muted(MACHINES_COPY.closedBody, "closed-b"));
    }
    if (rows.length === 0) {
      body.push(muted(MACHINES_COPY.empty, "empty"));
    }
    if (windowEndedLine() !== "") body.push(muted(windowEndedLine(), "window-ended"));
    // The open window comes before the rows: it is the access an agent is using now, and
    // the one thing on this page a person may end from here.
    if (pressable && windowDoc !== null) {
      body.push(h("div", { key: "window", className: "flex flex-col gap-1 rounded-md border border-border px-3 py-2" },
        h("p", { className: "font-medium" }, windowHeadline(windowDoc, windowMachineName(windowDoc, rows))),
        muted(windowHoldLine(windowDoc), "window-hold"),
        muted(WINDOW_COPY.oneWindow, "window-one"),
        h("div", { className: "flex flex-wrap gap-2" },
          h("button", {
            type: "button", disabled: busy, className: ACCESS_BUTTON,
            onClick: () => {
              // A Stop ends the access now, so this tab stops claiming it: the marker goes
              // with the window it was written for.
              void press("window", { mode: "stop" }, () => { holderClear(); });
            },
          }, busy ? WINDOW_COPY.stopping : WINDOW_COPY.stop))));
    }
    for (const row of machinesDrawn(rows)) {
      const next = row.machine === "server" ? "computer" : "server";
      // A ROW THE SLICE CANNOT NAME YET (owner's order, 2026-12-23, pc-tenant #5720). It
      // was joined before the label a window names it with existed, so the window's press
      // would end in a refusal that names a root verb — the owner met exactly that dead
      // end. So the row is grey, it says what to do in the owner's own sentence, and the
      // only two presses it carries WORK: this card's own join (the add flow's mint, for
      // this machine's own kind) and the door's revoke. A row that says nothing at all is
      // one of these too: only an exact yes may be pressed towards a window.
      const usable = machineRowPressable(row);
      body.push(h("div", {
        key: "row-" + row.node,
        className: usable
          ? "flex flex-col gap-1 rounded-md border border-border px-3 py-2"
          : "flex flex-col gap-1 rounded-md border border-dashed border-border px-3 py-2 text-muted-foreground",
      },
        h("p", { className: "font-medium" }, machineRowLine(row)),
        muted(machineKindWhy(row.machine), "why-" + row.node),
        usable ? null : muted(MACHINES_COPY.againSentence, "again-" + row.node),
        pressable === false
          ? null
          : !usable
            // THE CARD'S OWN ADD-AWAY-FROM-THE-DEAD-END: the same join post the add step
            // presses, started for what this machine says it is, and its line is drawn by
            // the same CopyLine below. Nothing here names a command: the line the card
            // mints is the one thing a person copies, and Remove takes the stale entry
            // away now if they would rather not re-join.
            ? h("div", { className: "flex flex-wrap gap-2" },
              h("button", {
                type: "button", disabled: busy, className: ACCESS_BUTTON,
                onClick: () => {
                  void press("node", { mode: "join", machine: row.machine === "server" ? "server" : "computer" },
                    (answer: any) => { setLine(typeof answer.line === "string" ? answer.line : ""); });
                },
              }, MACHINES_COPY.again),
              h("button", {
                type: "button", disabled: busy, className: ACCESS_BUTTON,
                onClick: () => {
                  void press("node", { mode: "revoke", node: row.node });
                },
              }, MACHINES_COPY.remove))
            : changing === row.node
            // The change is confirmed where it is read: what it does to the access, and
            // the two presses that end it.
            ? h("div", { className: "flex flex-col gap-1" },
              muted(next === "server" ? MACHINES_COPY.changeServerWarn : MACHINES_COPY.changeComputerWarn, "warn-" + row.node),
              h("div", { className: "flex flex-wrap gap-2" },
                h("button", {
                  type: "button", disabled: busy, className: ACCESS_PRIMARY,
                  onClick: () => {
                    // The confirm closes on the press that LANDED: a refusal's own
                    // sentence (the verb's, or the door's) stays beside the question it
                    // answers, where the person reads it and can press again.
                    void press("node", { mode: "machine", node: row.node, machine: next })
                      .then((answer: any) => { if (answer !== null) setChanging(""); });
                  },
                }, MACHINES_COPY.change),
                h("button", {
                  type: "button", disabled: busy, className: ACCESS_BUTTON,
                  onClick: () => { setChanging(""); },
                }, MACHINES_COPY.cancel)))
            : h("div", { className: "flex flex-wrap gap-2" },
              h("button", {
                type: "button", disabled: busy, className: ACCESS_BUTTON,
                onClick: () => { setChanging(row.node); },
              }, row.machine === "server" ? MACHINES_COPY.changeToComputer : MACHINES_COPY.changeToServer)),
        // THE WINDOW'S OWN PRESS, on the row it is about: two limits the slice offers
        // (one hour and its eight-hour ceiling) and nothing else, because the length is
        // the person's choice and never this page's. No row offers one while a window is
        // open: the verb refuses a second, so a button here would be a press that cannot
        // work. A computer's window is marked for THIS tab (the beat's marker); a
        // server's is not, because no page holds a server's access. A row the slice cannot
        // name yet offers none: a window on it ends in a refusal (that is the dead end this
        // row was given its own sentence for), so the press is not drawn at all.
        pressable && usable && windowDoc === null
          ? h("div", { className: "flex flex-wrap items-center gap-2" },
            muted(WINDOW_COPY.openFor, "open-for-" + row.node),
            h("button", {
              type: "button", disabled: busy, className: ACCESS_PRIMARY,
              onClick: () => {
                void press("window", windowOpen(row.node, "1h"), holderMark);
              },
            }, WINDOW_COPY.oneHour),
            h("button", {
              type: "button", disabled: busy, className: ACCESS_BUTTON,
              onClick: () => {
                void press("window", windowOpen(row.node, "8h"), holderMark);
              },
            }, WINDOW_COPY.eightHours))
          : null));
    }
    if (pressable) {
      body.push(h("div", { key: "add", className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2" },
        h("p", { className: "font-medium" }, MACHINES_COPY.addHeadline),
        h("p", null, MACHINES_COPY.chooseHeadline),
        h("label", { className: "flex items-start gap-2" },
          h("input", { type: "radio", name: "machine-kind", value: "computer", checked: kind === "computer",
            disabled: busy, onChange: () => setKind("computer"), className: "mt-1" }),
          h("span", null,
            h("span", { className: "font-medium" }, MACHINES_COPY.computer),
            h("span", { className: "block text-xs text-muted-foreground" }, MACHINES_COPY.computerWhy))),
        h("label", { className: "flex items-start gap-2" },
          h("input", { type: "radio", name: "machine-kind", value: "server", checked: kind === "server",
            disabled: busy, onChange: () => setKind("server"), className: "mt-1" }),
          h("span", null,
            h("span", { className: "font-medium" }, MACHINES_COPY.server),
            h("span", { className: "block text-xs text-muted-foreground" }, MACHINES_COPY.serverWhy))),
        h("button", {
          type: "button", disabled: busy, className: ACCESS_PRIMARY,
          onClick: () => {
            void press("node", { mode: "join", machine: kind }, (answer: any) => {
              setLine(typeof answer.line === "string" ? answer.line : "");
            });
          },
        }, busy ? MACHINES_COPY.adding : MACHINES_COPY.add)));
      if (line !== "") {
        body.push(h("div", { key: "line", className: "flex flex-col gap-2 rounded-md border border-border px-3 py-2" },
          h("p", { className: "font-medium" }, MACHINES_COPY.lineHeadline),
          muted(MACHINES_COPY.lineBody, "line-body"),
          h(CopyLine, { text: line })));
      }
    }
  }
  if (message !== "") body.push(muted(message, "msg"));
  return h("div", { className: "flex flex-col gap-3 text-sm" }, body);
}

// tenant-teleport-enroll's panel joins the section through the seam above
// (the access lane, #1427): the Access row sits where the owner's order puts
// it, between Certificates and names and Security records, and its home line
// draws nothing unless a passkey invite is actually pending. Neither one
// registers a slot of its own: the section is the only surface, and the home
// shows the line only while something needs the tenant.
PIERCLOUD_EXTRA_PANELS.push({
  id: "access",
  title: PIERCLOUD_COPY.accessTitle,
  description: PIERCLOUD_COPY.accessDescription,
  render: AdminAccessPanel,
  homeLine: AdminAccessHomeLine,
});

// The machines of the owner's that agents may use (lane machine-kind, 2026-12-23): its
// own row, right after Access, and its own address, so Pi Roam can open it by name the
// way it opens Accounts. pc-prefix-ok: PIERCLOUD_EXTRA_PANELS and PIERCLOUD_COPY are
// this file's existing names.
PIERCLOUD_EXTRA_PANELS.push({
  id: "machines",
  title: "Machines",
  description: "Your own computers and servers that agents may work on, and how long they may.",
  render: MachinesPanel,
});

// --- pi's three choices for the branch a fork leaves (#17) ----------------
//
// pi /tree takes a conversation back to an earlier point and asks what to do
// with the branch it leaves: nothing (no summary), pi's default branch summary,
// or a summary with your own focus. Here the same choice rides bb's OWN Fork
// into new thread (on an answer) and Edit message (on a message you sent): the
// bridge forks first, then the server artifact raises this card in the thread
// (rendererId "branch-choice"), and bb puts it in place of the composer until
// it is answered. The answer is what the person clicks; submit() hands it to
// the waiting call, and nothing the agent writes can reach it. "Not now" is No
// summary: the fork the person already has stands.
function BranchChoiceCard({ interaction, submit, cancel }: any = undefined) {
  const payload = (interaction && interaction.payload) || {};
  const text = (key: string, fallback: string) => (typeof payload[key] === "string" && payload[key] !== "" ? payload[key] : fallback);
  const [mode, setMode] = useState("default");
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = mode !== "custom" || focus.trim() !== "";
  const go = () => {
    if (busy || !ready) return;
    setBusy(true);
    submit(mode === "custom" ? { mode, instructions: focus.trim() } : { mode });
  };
  const option = (value: string, label: string, hint: string) =>
    h("label", { key: value, className: "flex items-start gap-2" },
      h("input", { type: "radio", name: "branch-choice", value, checked: mode === value, disabled: busy, onChange: () => setMode(value), className: "mt-1" }),
      h("span", null, h("span", { className: "font-medium" }, label), h("span", { className: "block text-xs text-muted-foreground" }, hint)),
    );
  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", { className: "font-medium" }, text("heading", "Keep a summary of the part left behind?")),
    h("p", { className: "text-muted-foreground" }, text("body", "What came after this point is left behind; it is kept, not deleted.")),
    h("fieldset", { className: "flex flex-col gap-2" },
      option("none", text("none", "No summary"), text("noneHint", "")),
      option("default", text("default", "Summarize"), text("defaultHint", "")),
      option("custom", text("custom", "Summarize with custom focus"), text("customHint", "")),
      mode === "custom"
        ? h("textarea", { value: focus, rows: 3, maxLength: 4096, disabled: busy, placeholder: text("focus", "What should the summary focus on?"), onChange: (e: any) => setFocus(e.target.value), className: "rounded-md border border-border bg-transparent p-2" })
        : null,
    ),
    h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", { type: "button", disabled: busy || !ready, onClick: go, className: "rounded-md border border-border px-3 py-2 text-sm" }, text("go", "Continue")),
      h("button", { type: "button", disabled: busy, onClick: () => { if (!busy) cancel(); }, className: "rounded-md px-3 py-2 text-sm text-muted-foreground" }, "Not now"),
    ),
  );
}

// --- the name chip (owner decision 2026-12-21: "A home, B thread, A setup") ---
//
// One small pill in the top right corner of the pages where a person arrives rather
// than works — the home and every settings page — showing the account behind the
// passkey that opened this browser: the initial, the name, and the slice. Behind it:
// who is signed in, Console (the slice's own tenant's console page,
// opening in a new tab), Switch account and Sign out. Threads keep their corner: a chip
// there costs the title the room it needs on a phone (the decision's own note), and a
// person in a conversation already knows who they are.
//
// IT IS AN APP OVERLAY, bb's one app-wide React owner for floating plugin UI
// (frontend-core-slots.md, experimental_appOverlay): bb draws no chrome for it, so the
// corner, the size and the visibility are this component's, which is why the
// placement below measures the page it is on instead of assuming a header. And it
// draws NOTHING on a page it is not for: an overlay is mounted once per window and
// outlives every route change, so showsChip is the one gate.
//
// NOTHING IS DRAWN WITHOUT AN ANSWER. The read is this plugin's own route
// (GET /api/v1/plugins/<id>/http/whoami, src/whoami.ts): the gate's identity header,
// the console's name off the slice's enrolled record. A slice with no session, a bb
// that refuses the read, an older pin — every one of those draws no chip at all, never
// an empty one and never a guess.
export const NAME_CHIP_COPY: Record<string, any> = {
  signedInAs: "Signed in as",
  // THE WAY OUT IS NOT A MENU ITEM AMONG THE PERSON'S OWN (owner ruling 2026-12-22
  // 15:59Z and 16:01Z, now V18): it is named for what it does, its address is
  // printed under it, it has its own shape, and it is the last row below a divider.
  // "Console" said nothing about leaving.
  manage: "Manage your piercloud",
  switchAccount: "Switch account",
  signOut: "Sign out",
};

/** A path the chip belongs on: the home, and every settings page below it. The plugin
 * panel (/plugins/<id>/...) is where a person works on the piercloud, and a thread is
 * where they work with the agent: neither draws the chip (the owner's decision named
 * exactly these three surfaces, and B was "no chip" for the thread). */
export function showsChip(pathname: any) {
  const path = typeof pathname === "string" && pathname !== "" ? pathname : "/";
  if (path === "/") return true;
  return path === "/settings" || path.startsWith("/settings/");
}

/** The chip's label: the account's name where the slice carries one, the alias where
 * it does not. Never both, and never a name composed here — whoami.ts already decided
 * which of the two this session has. */
export function chipName(answer: any = undefined) {
  const source = answer !== null && typeof answer === "object" ? answer : {};
  const named = typeof source.name === "string" ? source.name.trim() : "";
  if (named !== "") return named;
  return typeof source.alias === "string" ? source.alias.trim() : "";
}

/** The avatar's one letter: the name's first, and a question mark rather than a blank
 * where there is nothing to draw (the chip is not drawn then, so this is the shape's
 * floor, not a state a person sees). */
export function chipInitial(answer: any = undefined) {
  const label = chipName(answer);
  return label === "" ? "?" : label.slice(0, 1).toUpperCase();
}

/** The line under "Signed in as": the handle the gate knows, and the slice it is a
 * handle on. Both come off the answer; nothing here composes an address. */
export function chipHandle(answer: any = undefined) {
  const source = answer !== null && typeof answer === "object" ? answer : {};
  const alias = typeof source.alias === "string" ? source.alias : "";
  const slice = typeof source.slice === "string" ? source.slice : "";
  if (alias === "") return "";
  return slice === "" || slice === alias ? "@" + alias : "@" + alias + " \u00b7 " + slice;
}

/** chipConsoleUrl is the console's page for the signed-in person's piercloud, or ""
 * when the slice did not give one. whoami.ts answers it only for the slice's own
 * tenant and only when the slice knows the console's origin, so a member, an
 * unreadable record and a slice with no console address all draw no row. A value
 * that is not an http(s) address is not a link this page puts in an anchor. */
export function chipConsoleUrl(answer: any = undefined) {
  const source = answer !== null && typeof answer === "object" ? answer : {};
  const raw = typeof source.console === "string" ? source.console.trim() : "";
  if (raw === "") return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.hostname === "") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

/** chipConsoleHost is the address the way-out row prints under its label: the host a
 * person leaves for, so "you are going somewhere else" is on the page and not only in
 * the address bar. "" when the answer carries no usable address, which is when the row
 * is not drawn at all. */
export function chipConsoleHost(answer: any = undefined) {
  const raw = chipConsoleUrl(answer);
  if (raw === "") return "";
  try {
    return new URL(raw).host;
  } catch {
    return "";
  }
}

function whoamiEndpoint(pluginId: any) {
  return "/api/v1/plugins/" + String(pluginId) + "/http/whoami";
}

// The chip's own stylesheet. It is INJECTED rather than imported because this plugin
// ships no app.css and bb's Tailwind build carries only the classes bb's own sources
// name — a utility this file invented would be a class with no rule behind it. The
// palette is bb's: the variables below are the ones its theme sets, so the chip follows
// a tenant's theme instead of pinning colours of its own.
const NAME_CHIP_CSS = [
  "#pc-whoami{position:fixed;z-index:40;font-family:inherit;-webkit-font-smoothing:antialiased}",
  "#pc-whoami *{box-sizing:border-box}",
  "#pc-whoami .pcw-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px 0 4px;",
  "border-radius:999px;border:1px solid var(--border);background:var(--background);color:var(--foreground);",
  "font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;max-width:100%}",
  "#pc-whoami .pcw-btn:hover{background:var(--accent)}",
  "#pc-whoami .pcw-btn:focus-visible{outline:2px solid var(--ring);outline-offset:1px}",
  "#pc-whoami[data-open='1'] .pcw-btn{background:var(--accent);border-color:var(--ring)}",
  "#pc-whoami .pcw-av{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;",
  "border-radius:999px;background:var(--muted);color:var(--foreground);font-size:10px;font-weight:600}",
  "#pc-whoami .pcw-nm{font-weight:500;max-width:150px;overflow:hidden;text-overflow:ellipsis}",
  // THE SEPARATOR IS A BOX, NOT A CHARACTER (main, 2026-12-23, on the walk's own picture of the
  // light theme): it was the glyph U+00B7, and a middle dot's height belongs to the font that
  // draws it -- under the chip's 12px stack it landed on the baseline and read as a stray mark
  // low between the person's name and their piercloud's. A 3px round box is placed by the row's
  // own align-items, so it is centred between the two words in every font, size and theme.
  "#pc-whoami .pcw-sep{width:3px;height:3px;border-radius:50%;background:var(--muted-foreground);"
  + "opacity:.7;flex:none}",
  "#pc-whoami .pcw-sl{color:var(--muted-foreground);max-width:88px;overflow:hidden;text-overflow:ellipsis}",
  "#pc-whoami .pcw-chev{transition:transform .12s ease;opacity:.7;flex:none}",
  "#pc-whoami[data-open='1'] .pcw-chev{transform:rotate(180deg)}",
  // A tight corner (a phone with page actions beside it) keeps the slice and the
  // avatar and drops the name: the chip is a who, and the alias is still a who.
  "#pc-whoami[data-tight='1'] .pcw-nm,#pc-whoami[data-tight='1'] .pcw-sep{display:none}",
  // A PHONE KEEPS THE NAME AND DROPS THE SLICE. The corner is 390 px wide and the pages
  // that carry a title need theirs (AppPageHeader truncates it, and at 390 the chip and a
  // two-word title are the whole row). The name IS the chip; the slice is the context
  // behind the menu, which still prints it. One rule, no measuring, so the corner cannot
  // oscillate between two widths.
  "@media (max-width:520px){#pc-whoami .pcw-nm{max-width:96px}"
  + "#pc-whoami .pcw-sl,#pc-whoami .pcw-sep{display:none}}",
  "#pc-whoami .pcw-menu{position:absolute;top:34px;right:0;width:236px;padding:4px;border-radius:10px;",
  "border:1px solid var(--border);background:var(--popover);color:var(--popover-foreground);",
  "box-shadow:0 12px 32px rgba(0,0,0,.45),0 2px 6px rgba(0,0,0,.3);display:none}",
  "#pc-whoami[data-open='1'] .pcw-menu{display:block}",
  "#pc-whoami .pcw-who{display:flex;flex-direction:column;gap:2px;padding:8px 8px 7px}",
  "#pc-whoami .pcw-lab{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground)}",
  "#pc-whoami .pcw-who .pcw-n{font-size:13px;font-weight:600;overflow-wrap:anywhere}",
  "#pc-whoami .pcw-who .pcw-u{font-size:11px;color:var(--muted-foreground);overflow-wrap:anywhere}",
  "#pc-whoami .pcw-rule{height:1px;background:var(--border);margin:3px 4px}",
  "#pc-whoami .pcw-it{display:flex;align-items:center;gap:8px;width:100%;padding:7px 8px;border-radius:6px;",
  "background:none;border:0;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer;text-decoration:none}",
  "#pc-whoami .pcw-it:hover{background:var(--accent)}",
  "#pc-whoami .pcw-it:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}",
  // The way out's own shape: two lines (what it does, then the address it leaves
  // for), so it cannot be mistaken for one of the person's own rows at a glance.
  "#pc-whoami .pcw-out{display:flex;align-items:flex-start;gap:8px;width:100%;padding:8px;border-radius:6px;",
  "text-decoration:none;color:inherit}",
  "#pc-whoami .pcw-out:hover{background:var(--accent)}",
  "#pc-whoami .pcw-out:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}",
  "#pc-whoami .pcw-out .pcw-outlab{display:flex;align-items:center;gap:8px;font-size:12px}",
  "#pc-whoami .pcw-out .pcw-outurl{display:block;margin-top:2px;font-size:11px;color:var(--muted-foreground);overflow-wrap:anywhere}",
  // IN THE SLICE'S SEAT the chip is an item of bb's own row: the row places it, so the corner's
  // fixed position is off — and the menu needs a box of its own to open under, which the fixed
  // chip used to be. Nothing else about the chip changes.
  "#pc-whoami[data-seat='row']{position:relative;z-index:auto;right:auto;top:auto}",
].join("");

const NAME_CHIP_ID = "pc-whoami";
const NAME_CHIP_STYLE_ID = "pc-whoami-css";

/** The item the piercloud's bb draws for this chip (slice_bb's bb-apps-button: one empty
 * span, immediately right of its own Apps button, on every page the button is on). The
 * attribute IS the contract; there is no other coupling between the two halves. */
const SEAT_ATTR = "data-pc-whoami-seat";

/** The chevron and the menu icons, drawn here because this plugin ships no icon
 * set and bb's own components are not a plugin's to import. */
function chipIcon(path: any, size: any, className: any, stroke: any = 2) {
  return h(
    "svg",
    {
      className,
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": stroke,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("path", { d: path }),
  );
}

const CHEVRON_PATH = "M6 9l6 6 6-6";
const SWAP_PATH = "M8 3L4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4";
const OUT_PATH = "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9";
const EXTERNAL_PATH = "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3";

/** leaveThisBrowser ends the two sessions a person's sign-in consists of, in the only
 * order that works, and lands them where a signed-out person belongs.
 *
 *   1. the GATE'S OWN sign-out clears its cookie (_pc_home) — a server fact, so it is
 *      asked with a request of its own before anything navigates away. redirect:
 *      "manual" keeps the answer from being followed: the 302 the gate sends goes to a
 *      page the browser is no longer signed in for, and following it here would hand
 *      the flow to a redirect chain this function does not control.
 *   2. POCKET ID HOLDS A SESSION OF ITS OWN, and without ending it the next request is
 *      signed back in silently: the gate is configured with --skip-oidc-discovery (no
 *      end-session endpoint of its own) and the IdP answers its authorize leg from the
 *      session it already has. So the person is sent to the IdP's own end-session
 *      endpoint — the one its discovery document publishes —
 *      which is what makes "signed out" mean signed out, and what leaves the next
 *      person at the passkey prompt to pick their own account.
 *
 * A slice whose address names no IdP (a LAN name, a BYOH box's own address) gets the
 * gate's half only: the answer carries idp "", and the chip says nothing it cannot do.
 */
export async function leaveThisBrowser(answer: any = undefined, fetchImpl: any = undefined, navigate: any = undefined) {
  const source = answer !== null && typeof answer === "object" ? answer : {};
  const ask = typeof fetchImpl === "function" ? fetchImpl : (typeof fetch === "function" ? fetch : null);
  if (ask !== null) {
    try {
      await ask("/oauth2/sign_out", { redirect: "manual", credentials: "same-origin", cache: "no-store" });
    } catch {
      // A sign-out the network refused is not a reason to stay: the navigation below is
      // the half that ends the IdP session, and a page that kept a person signed in
      // because one request failed would be a worse answer than the one it has.
    }
  }
  const idp = typeof source.idp === "string" && source.idp !== "" ? source.idp : "";
  const go = idp === "" ? "/" : idp + "/api/oidc/end-session";
  const move = typeof navigate === "function" ? navigate : (value: any) => window.location.assign(value);
  move(go);
  return go;
}

/** placeChip puts the chip in the corner the PAGE keeps free, and stops the page's own
 * title before it. Both numbers are measured, not assumed: bb's home has no header at
 * all (its top right is the right-panel toggle) and a settings header puts whatever
 * page actions it has in the same corner. The rule is pc-chip-shots' (lane chip-shots,
 * 2026-12-21, whose mocks were measured on the live pages): sit immediately left of the
 * leftmost control the page already keeps in that corner, and give the title the room
 * that is left — at 390 px the mock had to clamp it, and so does a real build.
 *
 * data-tight is the phone's answer when the room left is too small to be a title: the
 * name goes and the avatar and the slice stay, rather than a chip that eats the page. */
export function placeChip(chip: any, win: any = undefined) {
  const view = win !== null && typeof win === "object" ? win : (typeof window === "object" ? window : null);
  if (chip === null || typeof chip !== "object" || view === null) return null;
  const vw = Number(view.innerWidth) || 0;
  const vh = Number(view.innerHeight) || 0;
  if (vw <= 0) return null;
  const root = view.document;
  if (root === null || typeof root !== "object") return null;
  // A chip the open drawer hid is measured again before it is placed: display:none
  // leaves no box to measure.
  if (chip.style !== undefined) chip.style.display = "";
  // THE RIGHT SIDE PANEL. bb keeps its right panel in an <aside data-surface-tone=
  // "sidebar"> inside main; opening it sets aria-hidden="false" (and drops inert),
  // closing sets both back and parks it off screen. An open panel is a box at the
  // right edge of the page, and the chip is never drawn over it: its tab bar is the
  // first thing at the panel's top, and at 950 px the panel's left edge sat under the
  // chip while its own tab pill was read as the corner anchor. A closed panel parked
  // off screen is ignored.
  let panel: any = null;
  const panelNodes = typeof root.querySelectorAll === "function"
    ? root.querySelectorAll("aside[data-surface-tone=\"sidebar\"]")
    : [];
  for (const element of panelNodes) {
    if (element === null || typeof element !== "object") continue;
    if (typeof element.getAttribute !== "function" || typeof element.getBoundingClientRect !== "function") continue;
    if (element.getAttribute("aria-hidden") === "true") continue;
    if (typeof element.hasAttribute === "function" && element.hasAttribute("inert")) continue;
    const box = element.getBoundingClientRect();
    if (box === null || box.width < 1 || box.height < 1) continue;
    if (box.left >= vw || box.right <= 0) continue;
    panel = box;
    break;
  }
  const mainElement = typeof root.querySelector === "function" ? root.querySelector("main") : null;
  const mainBox = mainElement !== null && typeof mainElement === "object"
    && typeof mainElement.getBoundingClientRect === "function"
    ? mainElement.getBoundingClientRect()
    : null;
  if (panel !== null) {
    const chipBox = typeof chip.getBoundingClientRect === "function" ? chip.getBoundingClientRect() : null;
    const chipWidth = chipBox !== null ? Number(chipBox.width) || 0 : 0;
    const floor = mainBox !== null ? Math.max(16, Number(mainBox.left) + 8) : 16;
    const room = panel.left - 6 - floor;
    // A drawer over the whole page (its left edge at the viewport edge) leaves no
    // corner beside it; a panel that leaves the page's own area too narrow for the
    // chip does not get the chip pushed over the page's other side either: in both
    // cases the chip is not drawn while the panel is open.
    if (panel.left <= 0 || room < chipWidth) {
      chip.style.display = "none";
      chip.setAttribute("data-tight", "0");
      return { right: 0, top: 0, tight: false, hidden: true, title: null, restore: "" };
    }
  }
  // The anchor: the page's own top-right control, the same scan the mocks used, bounded
  // to the top band so a control down the page is never an anchor.
  let anchor: any = null;
  const controls = root.querySelectorAll ? root.querySelectorAll("button, a[role=button], [role=button], a") : [];
  for (const element of controls) {
    const box = element.getBoundingClientRect ? element.getBoundingClientRect() : null;
    if (box === null || box.width < 8 || box.height < 8) continue;
    if (box.top > 70 || box.bottom < 0) continue;
    if (box.left < vw * 0.45) continue;
    const main = typeof element.closest === "function" ? element.closest("main") : null;
    if (main === null) continue;
    if (anchor === null || box.left < anchor.left) anchor = box;
  }
  let right = anchor === null ? 16 : Math.max(16, Math.round(vw - anchor.left + 6));
  const top = anchor === null ? 10 : Math.max(4, Math.round(anchor.top + (anchor.height - 28) / 2));
  // The open panel's left edge is a bound of its own (rounded up, so rounding never
  // spends the gap): the chip's right edge stays 6 px clear of the panel, never on its
  // tab bar, even when the panel's own tab pill was the leftmost control in main.
  if (panel !== null) right = Math.max(right, Math.ceil(vw - panel.left + 6));
  chip.style.right = right + "px";
  chip.style.top = top + "px";
  chip.style.display = "";
  // The title's room. bb's own settings header is AppPageHeader's content row, whose
  // first child holds the title; nothing else on these pages is a corner title, so a
  // page without one (the home) is left alone.
  const host = root.querySelector ? root.querySelector("[data-testid=\"app-page-header-content-row\"]") : null;
  const title = host !== null && host.firstElementChild ? host.firstElementChild : null;
  const before = title !== null ? title.style.maxWidth : "";
  let tight = "0";
  if (title !== null) {
    const titleBox = title.getBoundingClientRect();
    const chipBox = chip.getBoundingClientRect();
    const room = Math.floor(chipBox.left - titleBox.left - 12);
    // The floor a title needs to be a title (a breadcrumb's first word). Below it the
    // name goes and the avatar and the slice stay: the chip is a who, and the alias is
    // still a who, while a title squeezed to nothing is a page that cannot be read.
    if (room < 120) {
      tight = "1";
    } else if (room < titleBox.width) {
      title.style.maxWidth = room + "px";
    }
  }
  chip.setAttribute("data-tight", tight);
  return { right, top, tight: tight === "1", title: title, restore: before, hidden: false };
}

/** watchChipCorner keeps the chip's corner current while the page changes shape under
 * it. A window resize is one cause. bb's right side panel is the other: bb opens,
 * closes and resizes it inside the document — mounting the <aside>, toggling its
 * aria-hidden and inert, moving its width — and none of that fires a window resize.
 * So the corner also watches the document's panel attributes, the panel's comings and
 * goings, and the boxes that decide its room (the body, main and any mounted panel),
 * and coalesces every report into one measurement on the next frame. The caller gets
 * back one function that stops all of it. */
export function watchChipCorner(settle: any, win: any = undefined) {
  const view = win !== null && typeof win === "object" ? win : (typeof window === "object" ? window : null);
  const quiet = () => {};
  if (view === null || typeof settle !== "function") return quiet;
  const doc = view.document !== null && typeof view.document === "object" ? view.document : null;
  let frame: any = null;
  const startFrame = typeof view.requestAnimationFrame === "function"
    ? (fn: any) => view.requestAnimationFrame(fn)
    : (fn: any) => setTimeout(fn, 16);
  const stopFrame = typeof view.cancelAnimationFrame === "function"
    ? (id: any) => view.cancelAnimationFrame(id)
    : (id: any) => clearTimeout(id);
  // The boxes that decide the corner's room: the window body and main, the open right
  // panel and its wrapper. bb's panel opens and closes with a 220 ms flex transition on
  // its wrapper, so the panel's left edge moves frame by frame without any attribute
  // change; observing the wrapper's box follows the transition to its end. New boxes
  // (a panel mounted after this watcher started) are taken on at every measurement.
  const Resize = view.ResizeObserver || (typeof ResizeObserver === "function" ? ResizeObserver : null);
  let resizeObserver: any = null;
  if (doc !== null && typeof Resize === "function") {
    try {
      resizeObserver = new Resize(() => schedule());
    } catch {
      resizeObserver = null;
    }
  }
  const watched: any[] = [];
  const watchBox = (element: any) => {
    if (resizeObserver === null || element === null || typeof element !== "object") return;
    if (watched.indexOf(element) !== -1) return;
    watched.push(element);
    try {
      resizeObserver.observe(element);
    } catch {
      // Not an element this browser will size-observe; the other boxes still count.
    }
  };
  const watchBoxes = () => {
    if (resizeObserver === null || doc === null) return;
    watchBox(doc.body);
    if (doc.documentElement !== doc.body) watchBox(doc.documentElement);
    const main = typeof doc.querySelector === "function" ? doc.querySelector("main") : null;
    watchBox(main);
    if (typeof doc.querySelectorAll === "function") {
      for (const panel of doc.querySelectorAll("aside[data-surface-tone=\"sidebar\"]")) {
        watchBox(panel);
        watchBox(panel.parentElement);
      }
    }
  };
  watchBoxes();
  const schedule = () => {
    if (frame !== null) return;
    frame = startFrame(() => {
      frame = null;
      watchBoxes();
      settle();
    });
  };
  if (typeof view.addEventListener === "function") view.addEventListener("resize", schedule);
  const stops: any[] = [];
  if (typeof view.removeEventListener === "function") {
    stops.push(() => view.removeEventListener("resize", schedule));
  }
  // The panel's attributes and arrival. Text and unrelated classes are ignored: a
  // chat streaming text into its bubble must not measure the corner on every token.
  const Mutation = view.MutationObserver || (typeof MutationObserver === "function" ? MutationObserver : null);
  if (doc !== null && doc.body !== null && typeof doc.body === "object" && typeof Mutation === "function") {
    const panelNode = (node: any) => {
      if (node === null || typeof node !== "object" || node.nodeType !== 1) return false;
      if (String(node.tagName || "").toUpperCase() === "ASIDE") return true;
      return typeof node.querySelector === "function" && node.querySelector("aside") !== null;
    };
    const panelTarget = (target: any) => {
      if (target === null || typeof target !== "object") return false;
      const tag = String(target.tagName || "").toUpperCase();
      if (tag === "ASIDE" || tag === "MAIN") return true;
      if (target === doc.body || target === doc.documentElement) return true;
      return typeof target.closest === "function" && target.closest("aside") !== null;
    };
    try {
      const observer = new Mutation((records: any) => {
        for (const record of records || []) {
          if (record === null || typeof record !== "object") continue;
          if (record.type === "attributes" && panelTarget(record.target)) return schedule();
          if (record.type === "childList") {
            const added = record.addedNodes ? Array.from(record.addedNodes) : [];
            const removed = record.removedNodes ? Array.from(record.removedNodes) : [];
            if (added.concat(removed).some(panelNode)) return schedule();
          }
        }
      });
      observer.observe(doc.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-hidden", "inert", "style", "class"],
        childList: true,
      });
      stops.push(() => observer.disconnect());
    } catch {
      // A document this browser will not observe is a corner that only follows window
      // resizes: the chip still draws, just not on a panel toggle.
    }
  }
  if (resizeObserver !== null) stops.push(() => resizeObserver.disconnect());
  return () => {
    while (stops.length > 0) {
      const stop = stops.pop();
      try {
        stop();
      } catch {
        // A stop that throws is already stopped.
      }
    }
    if (frame !== null) {
      stopFrame(frame);
      frame = null;
    }
  };
}

/** The chip itself. bb mounts an app overlay ONCE per window and keeps it across
 * every route, so the route gates the render rather than the mount (showsChip), and
 * the placement effect runs on the routes the chip is on, measuring the page it has
 * been drawn over. */
export function NameChip(props: any = undefined) {
  const pluginId = experimental_usePluginId();
  const [answer, setAnswer] = useState(null);
  const [open, setOpen] = useState(false);
  // Navigation subscription, and the route read from the address: bb's context names
  // the project, the thread and a plugin panel, never a pathname, but it is derived
  // from useLocation — so this component re-renders on every route change and the
  // address it reads is the one that was just entered.
  useBbContext();
  const here = showsChip(typeof window === "object" && window.location !== undefined
    ? String(window.location.pathname || "/")
    : "/");
  // THE READ. Once per mount, same origin, behind bb's session: the route answers the
  // gate's identity and the console's name, and anything else — no session, a bb
  // without the surface, a slice whose record carries no name — answers null and the
  // chip is not drawn.
  useEffect(() => {
    if (typeof fetch !== "function") return undefined;
    let live = true;
    fetch(whoamiEndpoint(pluginId), { credentials: "same-origin", cache: "no-store" })
      .then((response: any) => (response && response.ok ? response.json() : null))
      .then((payload: any) => {
        if (!live) return;
        setAnswer(payload !== null && typeof payload === "object" ? payload : null);
      })
      .catch(() => {
        if (live) setAnswer(null);
      });
    return () => {
      live = false;
    };
  }, [pluginId]);
  // THE SEAT THE SLICE HANDS OUT (lane apps-drawer-3, 2026-12-23). The piercloud's bb is
  // patched to draw ONE empty item immediately right of its own Apps button, marked
  // data-pc-whoami-seat. When that item is in the page the chip is drawn INSIDE it, in
  // flow: [Apps][name], laid out by the page, covered by nothing and covering nothing.
  // When it is not there — an older bb, another host, a page the patch does not reach —
  // the chip does exactly what it did before (its own fixed corner, placeChip below), so
  // either half may land first and nothing has to be released in step.
  const [seat, setSeat] = useState(null);
  useEffect(() => {
    if (!here) return undefined;
    if (typeof document !== "object" || document === null) return undefined;
    const look = () => {
      const found = document.querySelector("[" + SEAT_ATTR + "]");
      setSeat((held: any) => (held === found ? held : found));
    };
    look();
    if (typeof MutationObserver !== "function") return undefined;
    const watcher = new MutationObserver(look);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => watcher.disconnect();
  }, [here]);
  // THE CORNER. The stylesheet goes in once, the chip is measured into the corner the
  // page keeps free, and the page's title is given the room that is left. On the way out
  // the title gets its own style back: this component never leaves the page a
  // measurement of a chip that is not there.
  useEffect(() => {
    if (!here || answer === null) return undefined;
    if (typeof document !== "object" || document === null) return undefined;
    if (document.getElementById(NAME_CHIP_STYLE_ID) === null) {
      const style = document.createElement("style");
      style.id = NAME_CHIP_STYLE_ID;
      style.textContent = NAME_CHIP_CSS;
      document.head.appendChild(style);
    }
    const chip = document.getElementById(NAME_CHIP_ID);
    if (chip === null) return undefined;
    if (seat !== null) {
      // IN FLOW, IN THE SEAT: the page places it, so every measurement below is off — and
      // the styles a previous floating frame wrote come off with it (an inline right/top
      // on a relative element MOVES it, it does not position it).
      chip.style.right = "";
      chip.style.top = "";
      chip.style.display = "";
      chip.setAttribute("data-seat", "row");
      return () => {
        chip.removeAttribute("data-seat");
      };
    }
    chip.removeAttribute("data-seat");
    let placed: any = null;
    const settle = () => {
      if (placed !== null && placed.title !== null && placed.title.style !== undefined) {
        placed.title.style.maxWidth = placed.restore;
      }
      placed = placeChip(chip, window);
    };
    settle();
    const stopWatching = watchChipCorner(settle, window);
    return () => {
      if (typeof stopWatching === "function") stopWatching();
      if (placed !== null && placed.hidden === true && chip.style !== undefined) {
        chip.style.display = "";
      }
      if (placed !== null && placed.title !== null && placed.title.style !== undefined) {
        placed.title.style.maxWidth = placed.restore;
      }
    };
  }, [here, answer, seat]);
  // A menu that stays open over a click somewhere else is a menu a person has to
  // escape from, so the outside click and the Escape key both close it.
  useEffect(() => {
    if (!open) return undefined;
    if (typeof document !== "object" || document === null) return undefined;
    const away = (event: any) => {
      const chip = document.getElementById(NAME_CHIP_ID);
      if (chip !== null && event && event.target && chip.contains(event.target)) return;
      setOpen(false);
    };
    const key = (event: any) => {
      if (event && event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  if (!here || answer === null) return null;
  const alias = typeof answer.alias === "string" ? answer.alias : "";
  if (alias === "") return null;
  // THE PILL READS "name · slice" (the decision's own screenshot: "Anya · test"), and
  // the slice is only worth drawing beside a NAME: a slice's own tenant has the same
  // alias twice ("test · test"), so the chip says the alias once when that is all there
  // is, and never repeats itself.
  const label = chipName(answer);
  const named = typeof answer.name === "string" && answer.name.trim() !== "";
  const slice = named && typeof answer.slice === "string" && answer.slice !== "" ? answer.slice : "";
  const handle = chipHandle(answer);
  const consolePage = chipConsoleUrl(answer);
  const leave = () => {
    void leaveThisBrowser(answer);
  };
  const chip = h(
    "div",
    { id: NAME_CHIP_ID, "data-open": open ? "1" : "0", "data-tight": "0" },
    h(
      "button",
      {
        type: "button",
        className: "pcw-btn",
        "aria-haspopup": "menu",
        "aria-expanded": open ? "true" : "false",
        "aria-label": NAME_CHIP_COPY.signedInAs + " " + label,
        onClick: () => setOpen(!open),
      },
      h("span", { className: "pcw-av" }, chipInitial(answer)),
      label !== "" ? h("span", { className: "pcw-nm" }, label) : null,
      slice !== ""
        ? h("span", { className: "pcw-sep", "aria-hidden": "true" })
        : null,
      slice !== "" ? h("span", { className: "pcw-sl" }, slice) : null,
      chipIcon(CHEVRON_PATH, 12, "pcw-chev", 2.2),
    ),
    h(
      "div",
      { className: "pcw-menu", role: "menu" },
      h(
        "div",
        { className: "pcw-who" },
        h("span", { className: "pcw-lab" }, NAME_CHIP_COPY.signedInAs),
        h("span", { className: "pcw-n" }, label),
        handle !== "" ? h("span", { className: "pcw-u" }, handle) : null,
      ),
      h("div", { className: "pcw-rule" }),
      h(
        "button",
        { type: "button", className: "pcw-it", role: "menuitem", onClick: leave },
        chipIcon(SWAP_PATH, 14, "pcw-ic", 2),
        NAME_CHIP_COPY.switchAccount,
      ),
      h(
        "button",
        { type: "button", className: "pcw-it", role: "menuitem", onClick: leave },
        chipIcon(OUT_PATH, 14, "pcw-ic", 2),
        NAME_CHIP_COPY.signOut,
      ),
      // THE WAY OUT, LAST, BELOW ITS OWN DIVIDER, IN ITS OWN SHAPE. The console is
      // not one of this piercloud's things, so it is not a row among them: it is
      // what a person does when the piercloud cannot answer for itself. It says
      // what it does ("Manage your piercloud"), prints the address it leaves for,
      // and opens a new tab so this window keeps the piercloud (V18).
      consolePage !== ""
        ? h("div", { className: "pcw-rule" })
        : null,
      consolePage !== ""
        ? h(
            "a",
            {
              className: "pcw-out",
              role: "menuitem",
              href: consolePage,
              target: "_blank",
              rel: "noopener",
              onClick: () => setOpen(false),
            },
            h("span", { className: "pcw-ic" }, chipIcon(EXTERNAL_PATH, 14, "pcw-ic", 2)),
            h(
              "span",
              {},
              h(
                "span",
                { className: "pcw-outlab" },
                NAME_CHIP_COPY.manage,
                chipIcon(EXTERNAL_PATH, 11, "pcw-far", 2),
              ),
              h("span", { className: "pcw-outurl" }, chipConsoleHost(answer)),
            ),
          )
        : null,
    ),
  );
  // THE SEAT IS THE SLICE'S, THE CHIP IS THIS PLUGIN'S: a portal renders it inside that
  // empty item in bb's own row, so it stays this component's React (its menu, its open
  // state, its cleanup) while the page's own layout places it. No seat, no portal: the
  // fixed corner is still the answer everywhere else.
  return seat !== null ? createPortal(chip, seat) : chip;
}

// The rewind card (src/rewind.ts is the words and the two readers; this is the
// drawing). bb draws the row's HEADER itself — the label, the glyph and the sentence
// that names the anchor and how much it collapsed — and a timeline renderer is the
// body under it. That split is bb's own: "the row header (label, glyph, tint,
// headline) stays host-rendered".
//
// WHY THERE IS A BODY. Pi Roam's card is a title and the summary the agent continues
// from ("…into the summary below"). A row that promises a summary and shows nothing
// under it would be the same defect this card is here to close, so the body is that
// summary — the model's own continuation, which reaches this app in the item's payload
// — and, only when the call's own words did not survive the frame cap (or the rewind
// was refused), the answer the tool gave, which pc-tenant composed verbatim.
//
// bb's row already collapses and expands, so there is no "Show more" of this plugin's:
// the row's own disclosure is the control Pi Roam's card spells out as a button.
// THE SAME CARD ABOVE THE COMPOSER. bb folds a finished turn's work into one
// "Worked for 54ms" row (measured: a rewind's row is one of them), so a card that lives
// only in the transcript is a card nobody reads until they expand that row. The thread's
// own state carries the same payload, and this draws it above the composer — the place
// bb's own Plan-mode card sits — collapsed, saying where the agent's context now starts.
// Same sentence, same summary, same renderer as the timeline row: not a second drawing.
function RewindBanner() {
  const composer = useComposer();
  const scope = composer && composer.scope ? composer.scope : null;
  const [open, setOpen] = useState(false);
  if (scope === null || scope.kind !== "thread") return null;
  const state = experimental_useThreadExtensionState(scope.threadId, REWIND_NAME);
  const data = state !== null && typeof state === "object" ? state : null;
  if (data === null || typeof data.anchor !== "string" || data.anchor === "") return null;
  const collapsed = typeof data.collapsed === "number" ? data.collapsed : 0;
  const body = rewindBody(data);
  // THE RING IS THE KEYBOARD'S. bb's own card focuses its toggle on a pointer press too,
  // which leaves a heavy white ring on something the person just read; this header takes
  // focus-visible only, so a mouse or a tap leaves no trace and Tab still shows it.
  return h("div", { className: "mx-3 mb-2 overflow-hidden rounded-md border border-border" },
    h("button", {
      type: "button",
      "aria-expanded": open,
      onClick: () => setOpen(!open),
      className: "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    },
      // Only the sentence: a label here read "Rewound  Rewound to pre-work", the word
      // twice (owner, 2026-12-23). The transcript row keeps bb's own label; this header
      // is the sentence and nothing else.
      h("span", { className: "min-w-0 truncate" }, rewindTitle(data.anchor, collapsed)),
    ),
    open && body !== null ? h("div", { className: "border-t border-border px-3 py-1" }, body) : null,
  );
}

// THE AGENT'S QUESTION TO PIERCLOUD, above the composer and not in its place: it can wait for days, and the person goes on
// talking to their agent meanwhile. The whole text is here, because the whole text is what a press sends. bb keeps the
// thread's state and hands it to every page, so an answer given on one screen takes the card away on the others.
function QuestionBanner() {
  const composer = useComposer();
  const scope = composer && composer.scope ? composer.scope : null;
  return scope === null || scope.kind !== "thread" ? null : h(QuestionCard, { key: scope.threadId, threadId: scope.threadId });
}

// WHAT CAME OF THE PRESS, above the composer. bb's pendingInteraction replaces the composer only WHILE an
// interaction is pending (frontend-core-slots.md), so the card is gone the instant the person presses — and an install
// takes as long as npm takes. This is where they read it: "Installing …", then the same sentence the agent is given,
// which is the truth about what happened (installed, refused, or pi ran and did not finish). The lines come from the
// host artifact's thread state (src/package-card.ts's PackageLine), so a second install replaces its own line and not
// the other one; bb forgets them with the thread.
function PackageLineBanner() {
  const composer = useComposer();
  const scope = composer && composer.scope ? composer.scope : null;
  return scope === null || scope.kind !== "thread" ? null : h(PackageLines, { key: scope.threadId, threadId: scope.threadId });
}

function PackageLines({ threadId }: any) {
  const state = experimental_useThreadExtensionState(threadId, PACKAGE_NAME);
  const rows: any[] = Array.isArray(state?.lines) ? state.lines : [];
  const lines = rows.map(packageLineFrom).filter((line: any) => line !== null);
  if (lines.length === 0) return null;
  return h("div", { className: "mx-3 mb-2 flex flex-col gap-2" }, ...lines.map((line: any) => h("div", {
    key: line.requestId,
    "data-pc-package-line": line.requestId,
    "data-pc-package-stage": line.stage,
    role: "status",
    className: "rounded-md border border-border bg-card px-3 py-2 text-sm " + (line.stage === "installing" ? "text-muted-foreground" : "text-foreground"),
  }, line.sentence)));
}

function QuestionCard({ threadId }: any) {
  const rpc: any = useRpc();
  const state = experimental_useThreadExtensionState(threadId, QUESTION_NAME);
  const [pressed, setPressed] = useState("");
  const [said, setSaid]: any = useState(null);
  const waiting = openQuestions(state, Date.now());
  const question = waiting[0];
  const id = question?.requestId ?? "";
  useEffect(() => { setPressed(""); setSaid(null); }, [id]);
  if (question === undefined) return null;
  const busy = pressed !== "";
  const press = (decision: "yes" | "no") => {
    if (busy) return;
    setPressed(decision);
    setSaid(null);
    const { conversation, requestId, fingerprint } = question;
    rpc.call("question.answer", { conversation, requestId, fingerprint, decision }).then(
      // A taken answer keeps its word on the button until the agent takes the card away.
      (answer: any) => { if (answer?.state !== "taken") { setPressed(""); setSaid(answer?.state === "closed" ? "closed" : "away"); } },
      () => { setPressed(""); setSaid("away"); },
    );
  };
  const button = "rounded-md px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ";
  return h("section", {
    "aria-label": QUESTION_COPY.title,
    "data-pc-question": id,
    className: "mx-3 mb-2 flex flex-col gap-3 rounded-md border border-border bg-card p-3 text-sm",
  },
    h("p", { className: "font-medium" }, QUESTION_COPY.title),
    h("div", { tabIndex: 0, className: "flex max-h-64 flex-col gap-2 overflow-y-auto rounded-md border border-border bg-background p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" },
      h("p", { className: "break-words font-medium" }, question.subject),
      h("p", { className: "whitespace-pre-wrap break-words" }, question.message),
    ),
    h("p", { className: "text-xs text-muted-foreground" }, QUESTION_COPY.facts(question)),
    said === null ? null : h("p", { role: "status" }, said === "closed" ? QUESTION_COPY.closed : QUESTION_COPY.away),
    said === "closed" ? null : h("div", { className: "flex flex-col gap-2 sm:flex-row" },
      h("button", { type: "button", disabled: busy, onClick: () => press("yes"), className: button + "bg-primary font-medium text-primary-foreground" },
        pressed === "yes" ? QUESTION_COPY.sending : QUESTION_COPY.send),
      h("button", { type: "button", disabled: busy, onClick: () => press("no"), className: button + "border border-border text-foreground" },
        pressed === "no" ? QUESTION_COPY.declining : QUESTION_COPY.decline),
    ),
    waiting.length > 1 ? h("p", { className: "text-xs text-muted-foreground" }, QUESTION_COPY.more(waiting.length - 1)) : null,
  );
}

// rewindBody is the card's text, drawn by both surfaces: the summary the agent
// continues from, or — when the call's own words did not survive the frame cap — the
// answer the tool gave, which pc-tenant composed. null when there is nothing to say.
function rewindBody(data: any) {
  const summary = typeof data.summary === "string" ? data.summary : "";
  const answer = typeof data.answer === "string" ? data.answer : "";
  const body = summary !== "" ? summary : answer;
  if (body === "") return null;
  // bb's own renderer: "same typography, spacing and code styling as timeline messages".
  // The summary is markdown (## Goal, ### Done, lists) because the tool asks the model to
  // write it that way, and a person reads it far more often than a timeline message.
  return h(Markdown, { content: body, className: "text-sm" });
}

function RewindCard({ payload, presentation }: any = undefined) {
  const data = payload || {};
  const summary = typeof data.summary === "string" ? data.summary : "";
  const answer = typeof data.answer === "string" ? data.answer : "";
  const title = presentation && typeof presentation.title === "string" ? presentation.title : "";
  // The row already says the answer when the answer IS the headline (a refused rewind),
  // so it is not printed twice.
  const body = summary !== "" ? summary : answer !== "" && answer !== title ? answer : "";
  if (body === "") return null;
  // Markdown, not pre-wrapped text: the summary carries headings and lists, and this is
  // the same renderer the banner uses (one card, two places).
  return h("div", { className: "px-1 pb-1" }, h(Markdown, { content: body, className: "text-sm" }));
}

export default definePluginApp((app: any) => {
  // The section: one destination in bb's own navigation (New thread, Search
  // threads, Plugins, and every plugin's navPanel), the rows in its sidebar, and
  // a badge while an update waits.
  app.slots.navPanel({
    id: "piercloud",
    title: PIERCLOUD_COPY.title,
    icon: "Cloud",
    path: PIERCLOUD_PANEL_PATH,
    component: PiercloudSection,
    experimental_sidebar: PiercloudSidebar,
    experimental_useBadge: useWaitingBadge,
  });
  // The home's one line. The three cards that used to be here (Certificates,
  // the rate-limit records, Updates) are pages of the section now.
  app.slots.homepageSection({ id: "piercloud", title: PIERCLOUD_COPY.title, component: PiercloudHome });
  app.slots.settingsSection({
    id: "model-key",
    // The name is the home banner's ("Add one in Settings → Pi (durable) → Model
    // key"), so the row a person is sent to is the row they find, and it is the
    // term every other surface already prints: the Sites page's no-key notice,
    // the failed-turn sentence, the banner's own button.
    title: "Model key",
    // NO DESCRIPTION: the card draws its own line (MODEL_KEY_LINE) because with the switch file there
    // the one declared here promised a pasted key and a sign-in this page has no form for.
    component: ConnectAISettings,
  });
  // THE ACCOUNTS, BY NAME (lane roam-signin, 2026-12-23). One page for both apps: this
  // one, on bb's origin, which is the origin the agent's zone cannot serve. Pi Roam
  // opens /settings/plugins/<this plugin>?from=roam&return=<the Pi Roam page> and
  // draws no accounts UI of its own, so there is not a second copy of this screen and
  // nothing of it can be covered by a page the agent wrote. The words are bb's own
  // (ACCOUNTS_COPY). A piercloud whose plugin predates this section keeps the
  // accounts inside "Model key", which is where they were.
  app.slots.settingsSection({
    id: "accounts",
    title: ACCOUNTS_COPY.title,
    // NO DESCRIPTION: the section draws its own line (ACCOUNTS_LINE / ACCOUNTS_OFF_LINE), for the same
    // reason: "add an account with a sign-in or a key" is false once the keys live in Secrets.
    component: AccountsSection,
  });
  // The same component as the first section of bb's setup guide. bb mounts a
  // plugin's setupGuideSection only where the guide asks for it; the slice's
  // onboarding patch asks for this plugin's in the Agent step
  // (pc-tenant ansible/roles/slice_bb/files/bb-onboarding).
  if (typeof app.slots.internal_DO_NOT_USE_setupGuideSection === "function") {
    app.slots.internal_DO_NOT_USE_setupGuideSection({ id: "connect-ai", component: ConnectAIGuide });
  }
  // The two rendererIds the server artifact raises: the approval card, and
  // pi's three choices after bb's own fork icon or Edit message (#17). There
  // is no message action and no panel of this plugin's for either: the person
  // uses bb's own icons.
  app.slots.pendingInteraction({ id: "plugin-approval", component: ApprovalCard });
  app.slots.pendingInteraction({ id: "branch-choice", component: BranchChoiceCard });
  // The pi package card (t875): its id is the server artifact's
  // PI_PACKAGE_RENDERER, and bb draws it only where the two agree.
  app.slots.pendingInteraction({ id: "pi-package-approval", component: PiPackageCard });
  // The model route card (lane classifier-models): its id is the server
  // artifact's MODEL_ROUTE_RENDERER. The person's own rows are edited in the
  // Model settings section, which renders the same summary this card does.
  app.slots.pendingInteraction({ id: "model-route", component: ModelRouteCard });
  // The rewind card. The kind is the one the server artifact declares in
  // `bb.providers.register({ extensionKinds })` and the host artifact emits an item
  // of (src/rewind.ts, REWIND_KIND): one string, three artifacts, which is what bb
  // matches a renderer to an item by. A bb without this slot's name draws the item's
  // declarative base instead, so an older bb never has a blank row.
  if (typeof app.slots.experimental_timelineRenderer === "function") {
    app.slots.experimental_timelineRenderer({ kind: REWIND_KIND, component: RewindCard });
  }
  // And the same card where a folded turn cannot hide it: the context row above the
  // composer (RewindBanner). A bb without a composer slot draws only the row.
  if (app.composer && typeof app.composer.customize === "function") {
    app.composer.customize({
      id: "rewind",
      scopes: ["thread"],
      // What waits for the person stands next to the message box.
      banners: [
        { id: "rewind", chrome: "bare", component: RewindBanner },
        { id: "question", chrome: "bare", component: QuestionBanner },
        { id: "pi-package", chrome: "bare", component: PackageLineBanner },
      ],
    });
  }
  // THE OTHER APPS' QUESTIONS, ABOVE THE MESSAGE BOX (2026-12-25). It is the second customization and not a fourth
  // banner of the rewind one, because that one is scoped to a thread and a question from Pi Roam arrives on Home too.
  // The two kinds are NAMED: "new-thread" is Home's composer and "thread" is a chat's, and bb's third kind — the
  // composer an inline edit of a QUEUED message gets, which stands beside the thread's own — is left out on purpose,
  // because a card in both would be two cards, two looks at the queue and two presses on one question. The card used to
  // be a fixed box in the window's corner and lay ON the box on a phone (other-apps.ts's header). A bb without the
  // composer slot draws only the corner box (the app overlay below), so nothing here invents a place.
  if (app.composer && typeof app.composer.customize === "function") {
    app.composer.customize({
      id: "other-apps-questions",
      scopes: ["new-thread", "thread"],
      banners: [{ id: "other-apps-questions", chrome: "bare", component: OtherAppsQuestionsBanner }],
    });
  }
  // THE APPS BUTTON (owner, 2026-12-23, decision C: "only bb's official sidebar-footer
  // button ... no patch of bb's code for the Apps button at all"). bb has the surface this
  // needs: app.experimental_sidebarFooter.register draws the button in bb's own footer row,
  // between its Mobile entry and its Report a bug, and opens a panel ABOVE that row - so the
  // button, its place, its icon size and its popover are bb's, and only the list of apps is
  // src/apps.ts. It is not a slot under app.slots: bb's facade carries it beside slots, and
  // it is experimental, so a bb without it draws no Apps button and nothing here invents one.
  registerAppsFooter(app);
  // The name chip (owner decision 2026-12-21: "A home, B thread, A setup"). An
  // app overlay is the one slot that is mounted once per window and outlives every
  // route, which is exactly what a corner chip is: it draws itself on the home and
  // the settings pages and nowhere else (showsChip), so the thread keeps its corner
  // and the plugin panel its own chrome. A bb without the surface draws nothing, the
  // same way a bb without the setup guide draws no guide section.
  if (typeof app.slots.experimental_appOverlay === "function") {
    app.slots.experimental_appOverlay({ id: "whoami", component: NameChip });
    app.slots.experimental_appOverlay({ id: "accounts-zone", component: ZoneReporter });
    app.slots.experimental_appOverlay({ id: "other-apps-questions", component: OtherAppsQuestions });
    // The tab that opened a window on a computer says it is still there (lane machine-kind,
    // 2026-12-23): mounted once per window and outliving every route, which is exactly what
    // a beat is. It draws nothing, and it beats only where THIS tab wrote the marker.
    app.slots.experimental_appOverlay({ id: "window-holder", component: WindowHolder });
  }
});
