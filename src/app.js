// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Pier Carlo Cadoppi
// bb-plugin-provider-pi-durable — the bb app SOURCE; bb 0.49.0 bundles
// it into dist/app.js itself at install and at load.
//
// The tenant's key entry: a settings section with the provider select, set /
// delete / status only. The key is typed into a password field, posted once
// through the plugin's backend rpc (which PUTs it to the relay's admin
// socket), and dropped from this component's state; nothing here reads a key
// back, echoes it or stores it. bb's own backend runs as pc-bb, the member of
// pc-model-admin that the relay's admin socket admits.
import { createElement as h, useCallback, useEffect, useState } from "react";
import { definePluginApp, useRpc } from "@get-bb/plugin-sdk/app";

function labelFor(status, id) {
  const row = (status?.providers ?? []).find((entry) => entry.id === id);
  return row && row.label !== "" ? row.label : id;
}

function describe(status) {
  if (!status) return "Loading the relay status…";
  const parts = [status.key_set ? "a key is set" : "no key is set"];
  if (status.kv_version > 0) parts.push("version " + status.kv_version);
  if (!status.store_ok) parts.push("the secret store is not reachable");
  if (status.last_upstream_status > 0) parts.push("last upstream status " + status.last_upstream_status);
  return labelFor(status, status.provider) + ": " + parts.join(", ") + ".";
}

function describeRow(rows, provider) {
  const row = rows.find((entry) => entry.id === provider);
  if (!row) return "";
  return "Model " + row.default_model + ", thinking " + row.thinking_level
    + ". Your key will be sent to " + row.host + ".";
}

function KeyForm() {
  const rpc = useRpc();
  const [status, setStatus] = useState(null);
  const [rows, setRows] = useState([]);
  const [picked, setPicked] = useState(null);
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, listed] = await Promise.all([rpc.call("model.status"), rpc.call("provider.list")]);
      setStatus(nextStatus);
      setRows(listed.providers ?? []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [rpc]);

  useEffect(() => { void refresh(); }, [refresh]);

  const options = status?.providers ?? [];
  // The preselection is the active provider, else the first offered row; a
  // pick the tenant already made always wins over a refresh.
  const provider = picked ?? (status?.provider || options[0]?.id || "");

  const submit = async (event) => {
    event.preventDefault();
    if (busy || key.length === 0 || provider === "") return;
    setBusy(true);
    setMessage("");
    try {
      const answer = await rpc.call("model.set", { provider, key });
      setKey("");
      setMessage("Stored as version " + answer.kv_version + ".");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await rpc.call("model.delete");
      setMessage("Key deleted.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", { className: "text-muted-foreground" }, describe(status)),
    h("form", { onSubmit: submit, className: "flex flex-col gap-2" },
      h("select", {
        name: "provider",
        value: provider,
        disabled: busy || options.length === 0,
        onChange: (event) => setPicked(event.target.value),
        className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
      }, options.map((option) => h("option", { key: option.id, value: option.id }, option.label + " (" + option.id + ")"))),
      h("p", { className: "text-xs text-muted-foreground" }, describeRow(rows, provider)),
      h("div", { className: "flex flex-col gap-2 sm:flex-row" },
        h("input", {
          type: "password",
          value: key,
          autoComplete: "off",
          spellCheck: false,
          placeholder: "Model provider key",
          disabled: busy,
          onChange: (event) => setKey(event.target.value),
          className: "w-full rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground",
        }),
        h("button", { type: "submit", disabled: busy || key.length === 0 || provider === "", className: "rounded-md border border-border px-3 py-2 text-sm" }, busy ? "Saving…" : "Save"),
        h("button", { type: "button", disabled: busy, onClick: remove, className: "rounded-md border border-border px-3 py-2 text-sm" }, "Delete key"),
      ),
    ),
    message === "" ? null : h("p", { className: "text-xs text-muted-foreground" }, message),
    h("p", { className: "text-xs text-muted-foreground" },
      "The key goes to your piercloud's model relay with the provider you pick, and is never shown again."),
  );
}

// The plugin approval card (W3, the private tracker #352). bb replaces the thread's
// composer with this component only while a pending interaction names this
// slot's id, and the id must equal the server artifact's rendererId
// (frontend-core-slots.md: "id must equal the backend request's rendererId").
// The answer is the button the owner clicks: submit() returns it to the waiting
// backend call, and nothing the agent writes can reach it.
function ApprovalCard({ interaction, submit, cancel }) {
  const payload = (interaction && interaction.payload) || {};
  const [busy, setBusy] = useState(false);
  const answer = (decision) => {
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


// The rate-limit card: the tenant's own blocked requests,
// read from the snapshot pc-seen.service writes. Read-only: no control here
// changes anything, and every string is the owner-approved set of 2026-11-06
// (the approved card copy, shape C), never a sentence this file invents.
//
// CARD_COPY is that set and nothing more. The timestamp line used to carry the
// window as " · <n> days"; no approved line has that suffix, so it was dropped
// whole rather than reworded. The disclosure is the
// owner-approved monitoring line (the approved monitoring disclosure published
// approved 2026-11-05, "ok") and is printed from THIS constant: the snapshot's
// bytes are never the sentence on the screen.
export const CARD_COPY = {
  heading: "Rate-limit records for your sites",
  empty: "No blocked requests in the last 30 days.",
  sampled: "This list may not be complete.",
  unavailable: "These records are unavailable right now.",
  asOf: (asOf) => "Updated every few minutes; as of " + asOf,
  row: (day, site, count) => day + " · " + site + " · " + String(count) + " requests limited",
  disclosure: "Requests to /waitlist and /e on every piercloud.site address, your sites included, share one rate limit at Cloudflare. When it blocks a request, we see when it happened, which address it was for, and the visitor's connection details, such as their IP address. You see the same records for your own sites in your piercloud.",
};

// groupRows is shape C: one row per UTC day and site, newest first, each
// opening to the per-request rows behind it.
export function groupRows(rows) {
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
  for (const group of out) {
    group.rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    group.count = group.rows.length;
  }
  out.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.site < b.site ? -1 : a.site > b.site ? 1 : 0));
  return out;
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
export function cardModel(view) {
  if (view === null || view === undefined) return null;
  const model = { lines: [], groups: [], asOf: "", disclosure: CARD_COPY.disclosure };
  if (view.state === "never_fetched" || view.state === "unavailable") {
    model.lines.push(CARD_COPY.unavailable);
    return model;
  }
  if (view.state === "empty") model.lines.push(CARD_COPY.empty);
  if (view.state === "rows") model.groups = groupRows(view.rows);
  if (view.sampled === true || view.truncated === true || view.stale === true) model.lines.push(CARD_COPY.sampled);
  if (typeof view.as_of === "string" && view.as_of !== "" && Number.isInteger(view.window_days)) {
    model.asOf = CARD_COPY.asOf(view.as_of);
  }
  return model;
}

function SeenCard() {
  const rpc = useRpc();
  const [view, setView] = useState(null);
  useEffect(() => {
    let live = true;
    rpc.call("seen.status").then((next) => {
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
      model.groups.map((group) => h("li", { key: group.key },
        h("details", null,
          h("summary", { className: "cursor-pointer" }, CARD_COPY.row(group.day, group.site, group.count)),
          h("ul", { className: "mt-1 flex flex-col gap-1 text-xs text-muted-foreground" },
            group.rows.map((row) => h("li", { key: row.at + " " + row.path + " " + row.ip },
              row.at + " · " + row.path + " · " + row.ip))))))),
    model.lines.map((line) => h("p", { key: line, className: "text-muted-foreground" }, line)),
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
const FINDING_SENTENCE = {
  "foreign-cert": "A certificate for one of your names was issued and your piercloud did not ask for it.",
  "caa-drift": "Another account is still allowed to get certificates for one of your names.",
  "ct-blind": "Your certificate watch could not see: no source proved a fresh read.",
  "ledger-gap": "A certificate your piercloud holds is missing from its own record of what it asked for.",
  "registry-unread": "The list of public names your piercloud serves could not be read, so the watch keeps the names it last knew.",
};
const CAA_SENTENCE = {
  ok: "only your piercloud's account may issue here",
  drift: "another account is still authorized here",
  unread: "not checked yet",
};
const SOURCE_SENTENCE = { ok: "fresh", delayed: "delayed", blind: "no fresh read" };

function when(value) {
  if (typeof value !== "string" || value === "") return "";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return "";
  return new Date(parsed).toLocaleString();
}

function CertificatesSection() {
  const rpc = useRpc();
  const [view, setView] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setMessage("");
    try {
      setView(await rpc.call("certificates.status", {}));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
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
  const proven = status !== null && fresh && status.caa_complete === true && findings.length === 0 &&
    status.ledger.readable === true &&
    caa.length > 0 && caa.every((node) => node.verdict === "ok") &&
    sources.length > 0 && sources.every((source) => source.state === "ok");
  const headline = proven && status.ntfy.topic_set === true
    ? "Only your piercloud can get a certificate for these names, and you are told about every certificate anyone obtains for them."
    : proven
      ? "Only your piercloud can get a certificate for these names as far as the last check saw, but no alerts topic exists yet, so a new one would show on this card without reaching your phone."
      : "Your piercloud watches who gets certificates for these names; the lines below say what the last check could and could not prove.";

  return h("div", { className: "flex flex-col gap-3 text-sm" },
    h("p", null, headline),
    h("p", { className: "text-muted-foreground" },
      "Add an anchor, a tiny server only you own, and it unlocks itself and alerts you if anything looks wrong."),
    h("p", { className: "text-muted-foreground" },
      "Once the anchor's dead-man alert exists (owed, not armed yet), you are told even if your piercloud is cut off. Until measured boot lands, whoever runs the host can read this piercloud's memory; that floor is disclosed, not hidden."),
    status === null
      ? h("p", { className: "text-muted-foreground" }, "The witness has not run on this piercloud yet.")
      : h("div", { className: "flex flex-col gap-3" },
        names.length > 0
          ? h("p", { className: "text-muted-foreground" }, "Names: " + names.join(", "))
          : null,
        findings.length === 0
          ? h("p", null,
            proven
              ? "No certificate for these names came from anywhere but your piercloud, and the CAA records allow only its account."
              : "No certificate for these names outside your piercloud was seen, but the last check could not prove every record; what it could not read is listed below.")
          : h("ul", { className: "flex flex-col gap-2" },
            findings.map((finding) => h("li", { key: finding.class + ":" + finding.key, className: "rounded-md border border-border px-3 py-2" },
              h("p", { className: "font-medium" }, FINDING_SENTENCE[finding.class] || FINDING_SENTENCE["ledger-gap"]),
              finding.detail !== "" ? h("p", { className: "text-muted-foreground" }, finding.detail) : null,
              h("p", { className: "text-muted-foreground" },
                (finding.first_seen !== "" ? "First seen " + when(finding.first_seen) : "") +
                (finding.names.length > 0 ? " · " + finding.names.join(", ") : "")),
            )),
          ),
        caa.length > 0
          ? h("ul", { className: "flex flex-col gap-1" },
            caa.map((node) => h("li", { key: "caa-" + node.name, className: "text-muted-foreground" },
              "CAA at " + (node.name === "wildcard" ? "the wildcard node" : node.name === "base" ? "the name itself" : node.name) + ": " +
              (CAA_SENTENCE[node.verdict] || CAA_SENTENCE.unread) +
              (node.detail !== "" ? " (" + node.detail + ")" : ""))))
          : null,
        sources.length > 0
          ? h("p", { className: "text-muted-foreground" },
            "Watching: " + sources.map((source) => source.id + " " + (SOURCE_SENTENCE[source.state] || SOURCE_SENTENCE.blind)).join(", ") + ".")
          : null,
        h("p", { className: "text-muted-foreground" },
          status.ledger.readable
            ? status.ledger.entries + " certificate" + (status.ledger.entries === 1 ? "" : "s") +
              " requested by this piercloud" + (status.ledger.last_at !== "" ? ", last recorded " + when(status.ledger.last_at) : "") + "."
            : "The record of certificates this piercloud requested cannot be read: " + (status.ledger.detail || "no detail") + "."),
        subscribe !== null
          ? h("p", null, h("a", { href: subscribe.url, className: "underline", rel: "noreferrer", target: "_blank" },
            "Subscribe your phone to alerts"), " (your own alerts topic; the link's public name is owed in this release, so it does not resolve yet.)")
          : h("p", { className: "text-muted-foreground" },
            status.ntfy.topic_set
              ? "Your alerts topic is set, but its subscribe link is not readable yet."
              : (status.ntfy.detail || "No alerts topic has been derived on this piercloud yet.")),
        subscribe !== null && status.ntfy.detail !== ""
          ? h("p", { className: "text-muted-foreground" }, status.ntfy.detail)
          : null,
        h("p", { className: "text-muted-foreground" },
          "Checked " + (status.generated_at !== "" ? when(status.generated_at) : "at an unknown time") +
          (fresh ? "" : ". This check is outside the watch's freshness window, so what is above may be out of date") +
          ". Anyone with these names can see the records above."),
      ),
    problems.length > 0 ? h("p", { className: "text-muted-foreground" }, problems.join(" ")) : null,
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

export default definePluginApp((app) => {
  // The Certificates card: the home section the witness's status feeds.
  app.slots.homepageSection({
    id: "certificates",
    title: "Certificates for your names",
    component: CertificatesSection,
  });
  app.slots.settingsSection({
    id: "model-key",
    title: "Model key",
    description: "Set or delete the key the slice's model relay uses, and pick the provider it is bound to. The key is never read back.",
    component: KeyForm,
  });
  // The one rendererId the server artifact raises: the approval card.
  app.slots.pendingInteraction({ id: "plugin-approval", component: ApprovalCard });
  // V14 (the private tracker #158): the tenant's own rate-limit records, a read-only
  // card on the home. The plugin id is an implementation detail the card does
  // not show; the title is the owner-approved heading.
  app.slots.homepageSection({ id: "seen-card", title: CARD_COPY.heading, component: SeenCard });
});
