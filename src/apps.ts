// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// apps.ts — this piercloud's apps, one press away from bb's OWN sidebar-footer row.
//
// THE BUTTON IS bb's, THE LIST IS OURS (owner, 2026-12-23, decision C: "only bb's official
// sidebar-footer button ... no patch of bb's code for the Apps button at all"). bb gives a plugin
// exactly one footer surface, app.experimental_sidebarFooter.register({id,label,icon,kind,...}),
// and it is NOT a slot under app.slots: bb's own app facade is {slots:{...},
// experimental_sidebarFooter: new <collector>(...), composer:{...}, experimental_icons:{...}}.
// Two kinds are accepted and the key set is closed — fO=new Set(["id","label","icon","kind",
// "onActivate"]) for an action, ("...","component") for a disclosure — so there is no order, no
// priority and no width to ask for: bb draws the row as [...settings, mobile, ...pluginItems,
// report-bug] in registration order, and only what does not fit goes into its own "...".
//
// WHY "disclosure" AND NOT "action". bb draws every footer entry as ONE wrapper,
// button[data-sidebar="menu-button"], and a disclosure's trigger is a second button nested inside
// it. Measured in the pinned bb at 390, 1280 and 1450 with the sidebar OPEN: the nested trigger
// receives the press at every width, bb opens its own panel ABOVE the row (a SECTION with
// max-h-[50svh], so it scrolls instead of spilling off a phone) and our list renders inside it —
// 8 rows in the sandbox, light and dark, Escape closes it because that is bb's popover, not ours.
// An action would have bought us nothing here and cost us bb's own panel.
//
// THE RECORD IS NOT OURS AND NOT INVENTED. The list is the same record the slice already keeps for
// its apps: slice_bb's pc-apps plugin serves it at GET /api/v1/plugins/pc-apps/http/apps from the
// fact file the converge writes. Nothing here reads a fact file, guesses an address or keeps a
// second copy of the app names: a row that is not an https address is not a row.
//
// EVERY TILE OPENS A NEW TAB (#5664): the app a person is in stays where it is.
import { createElement as h, useEffect, useState } from "react";

/** The route the slice's own apps record is served on (slice_bb, plugin pc-apps). */
export const APPS_ENDPOINT = "/api/v1/plugins/pc-apps/http/apps";

/** How long to wait before asking again: a converge writes the fact file within its own run. */
export const RETRY_MS = [250, 500, 1000, 2000, 4000, 8000];

/** What the panel says when it has no rows yet. Never a blank panel. */
export const APPS_SAY: Record<string, string> = {
  loading: "Loading your apps",
  unavailable: "Your apps could not be loaded",
};

/** The platform console is the one row that leaves the piercloud; it is never one of the apps. */
const MANAGE_HOST = "console.piercloud.net";

const STYLE_ID = "pc-apps-css";

/** bb's OWN MENU ITEM, character for character: the class string bb draws every row of its own
 * "..." menu with (measured off [role=menuitem] in the pinned bb, 1450). bb's compiled stylesheet is
 * global, so a plugin that uses these classes looks like the menu standing next to it - and light
 * and dark are bb's own theme names (focus:bg-state-hover, text-foreground), not a palette here. */
export const BB_MENU_ITEM = "relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-[0.3125rem] text-xs outline-none focus:bg-state-hover focus:text-foreground";

/** Our own few rules, and only what bb's classes cannot say: the container is a column that grows
 * with its rows (bb's own disclosure panel is the one that scrolls - max-h-[50svh] overflow-auto -
 * so a long list scrolls inside it instead of running off the window), and the manage row's host
 * sits at the end of its line. Nothing here sets a height. */
const CSS = [
  ".pcw-apps{display:flex;flex-direction:column;min-width:216px;padding:2px}",
  ".pcw-apps .pcw-apps-row{width:100%;text-align:left;text-decoration:none;color:inherit;background:none;border:0;cursor:pointer;font-family:inherit}",
  ".pcw-apps .pcw-apps-lab{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".pcw-apps .pcw-apps-say{padding:8px;color:var(--muted-foreground);font-size:12px}",
].join("");

function ensureStyles() {
  if (typeof document === "undefined" || document.head === null) return;
  if (document.getElementById(STYLE_ID) !== null) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

/** hostOf is the address's own host, or "" for anything that is not an http(s) URL. */
export function hostOf(href: any) {
  try {
    return new URL(String(href)).host;
  } catch (error) {
    return "";
  }
}

export type AppsRow = {
  key: string;
  label: string;
  name: string;
  href?: string;
  host?: string;
  kind: "link" | "press";
  footer: boolean;
};

/** readRecord turns the slice's apps record into the rows a person presses. A row without a label
 * or without an https address is dropped, and the console is never listed among the apps. */
export function readRecord(value: any): AppsRow[] {
  const record = value !== null && typeof value === "object" ? value : {};
  const rows: AppsRow[] = [];
  for (const app of Array.isArray(record.apps) ? record.apps : []) {
    const label = String((app && app.label) || "").trim();
    const href = String((app && app.href) || "").trim();
    if (label === "" || !/^https:\/\/[^\s]+$/.test(href) || hostOf(href) === MANAGE_HOST) continue;
    rows.push({ key: String((app && app.id) || label), label, name: String((app && app.name) || label), href, host: hostOf(href), kind: "link", footer: false });
  }
  for (const field of ["all", "manage"]) {
    const row = record[field];
    if (row === null || typeof row !== "object") continue;
    const href = String(row.href || "").trim();
    const label = String(row.label || "").trim();
    if (label === "" || !/^https:\/\/[^\s]+$/.test(href)) continue;
    rows.push({ key: field, label, name: label, href, host: hostOf(href), kind: "link", footer: field === "manage" });
  }
  const lock = record.lock;
  if (lock !== null && typeof lock === "object" && String(lock.label || "").trim() !== "") {
    const label = String(lock.label).trim();
    rows.push({ key: "lock", label, name: label, kind: "press", footer: false });
  }
  return rows;
}

/** The list bb opens above its own footer row. */
export function AppsPanel() {
  ensureStyles();
  const [state, setState] = useState("loading");
  const [rows, setRows] = useState([] as AppsRow[]);

  useEffect(() => {
    let stopped = false;
    let timer: any = null;
    let attempt = 0;
    const ask = () => {
      if (stopped) return;
      fetch(APPS_ENDPOINT, { credentials: "same-origin" })
        .then((answer) => {
          if (!answer.ok) throw new Error("GET /apps answered " + answer.status);
          return answer.json();
        })
        .then((value) => {
          if (stopped) return;
          setRows(readRecord(value));
          setState("ready");
        })
        .catch(() => {
          if (stopped) return;
          // Nothing is hidden: the trigger is bb's and already drawn, and the panel says which
          // state this is.
          setState(attempt === 0 ? "loading" : "unavailable");
          const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
          attempt += 1;
          if (timer) clearTimeout(timer);
          timer = setTimeout(ask, wait);
        });
    };
    ask();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (rows.length === 0) {
    return h("div", { className: "pcw-apps" }, h("div", { className: "pcw-apps-say", role: "status" },
      state === "unavailable" ? APPS_SAY.unavailable : APPS_SAY.loading));
  }
  return h("div", { className: "pcw-apps" }, rows.map((row: AppsRow) => {
    if (row.kind === "press") {
      return h("button", {
        key: row.key,
        type: "button",
        className: "pcw-apps-row " + BB_MENU_ITEM,
        // The card that owns the press answers it (bb's pc-featured draws the confirm); a menu row
        // does not switch shape inside itself.
        onClick: () => { window.dispatchEvent(new CustomEvent("pc-apps:lock", { detail: { key: row.key } })); },
      }, h("span", { className: "pcw-apps-lab" }, row.label));
    }
    return h("a", {
      key: row.key,
      className: "pcw-apps-row " + BB_MENU_ITEM,
      href: row.href,
      target: "_blank",
      rel: "noopener noreferrer",
      "aria-label": row.name,
      title: row.name,
    },
      // The way out carries its address as the row's own tooltip, never as grey text beside
      // the label: at 1280 the two truncated each other (measured), and a row that reads
      // "Manage your piercl…" is a row a person has to guess at.
      h("span", { className: "pcw-apps-lab" }, row.label));
  }));
}

/** registerAppsFooter gives bb its footer entry. It is guarded by typeof because the slot is
 * experimental: a bb that does not carry it draws no Apps button, which is bb's answer to give. */
export function registerAppsFooter(app: any) {
  if (app === null || typeof app !== "object") return "no-app";
  const footer = app.experimental_sidebarFooter;
  if (footer === null || typeof footer !== "object" || typeof footer.register !== "function") {
    return "no-experimental_sidebarFooter";
  }
  footer.register({ id: "apps", label: "Apps", icon: "GridView", kind: "disclosure", component: AppsPanel });
  return "registered";
}
