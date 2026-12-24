// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// whoami — WHO this browser is signed in as, on this piercloud, as ONE answer.
//
// The name chip (owner decision 2026-12-21, "A home, B thread, A setup") draws one
// fact: the account behind the passkey that opened this page. Two surfaces already
// name that account and they disagreed — the slice's Pocket ID reads "Pier" while
// the console reads "Pier Carlo Cadoppi (test)" — so the source is chosen here, once,
// and the pages that draw it read this module rather than composing their own.
//
// THE NAME IS THE CONSOLE'S, CARRIED TO THE SLICE AT ENROLLMENT. pc-control joins the
// two names the person typed at sign-up into the account's display name
// (pc-control internal/web/owner_name.go, registry.ClaimAlias's bound) and seals the
// parts into the enrollment payload (version 4, registry.NamePartsRelease). The slice
// adopts that payload as its own record — /etc/pc/tenant.json, written by
// pc-install's enrollment (agent/internal/enroll/enroll.go, TenantRecordNamed) — and
// the converge writes the same two fields onto the slice's Pocket ID user
// (ansible/roles/slice_pocketid). So the account's own name is ON the slice already,
// in a file every process on it may read (0444), and this module is the slice's one
// reader of it: given and family joined by one space, exactly the string the console
// prints beside the same alias.
//
// WHY NOT POCKET ID'S displayName. It is a different fact, deliberately: the owner
// ruled it is the FIRST name (2026-12-09 22:06Z, "the display name should be the
// first name") and that a name the person chose is theirs and is never overwritten
// (2026-12-14, ansible/roles/slice_pocketid). It is the label My Account and the
// passkey chooser show, not the account's name — "Pier" beside "Pier Carlo Cadoppi"
// is two names for two things, not one name written twice. It is also unreachable
// from here: the slice's Pocket ID API key is root:root 0400 and the socket is
// pocket-id:caddy 0660, neither of which pc-bb (bb's own uid) is in.
//
// THE ALIAS IS THE GATE'S, NEVER THE PAGE'S. home.<alias> proxies to the pinned
// oauth2-proxy on its Unix socket and that process IS the authentication: on every
// request it forwards, it assigns X-Forwarded-Preferred-Username (and the email claim
// slot, which carries the same preferred_username — the IdP stores no address) from
// the session it just verified (ansible/roles/slice_gates). This module reads those
// headers and no body field, query parameter, cookie or localStorage value, the same
// rule pc-attribution states (ansible/roles/slice_bb/files/pc-attribution). A request
// that carries none of them is answered 401 and the chip draws nothing: absence
// degrades to silence, never to a guessed name.
//
// AND THE NAME IS ONLY THE SLICE'S OWN TENANT'S. The record holds the alias of the
// person the SLICE belongs to. On the shared space a member signs in as somebody
// else, so a header alias that does not equal the record's alias is answered with the
// alias and no name — the owner's name is not this page's to print over another
// person's session.
import { readFileSync } from "node:fs";

/** The only headers an alias is ever read from, in order of preference. The same
 * list, for the same reason, as pc-attribution's (attribution.js ALIAS_HEADERS):
 * one rule about which header is the identity, not two that can drift. */
export const ALIAS_HEADERS = ["x-forwarded-preferred-username", "x-forwarded-email", "x-forwarded-user"];

/** A slice alias is a Pocket ID username: one lowercase-ish token, no spaces, at
 * most 64 bytes. Anything else is refused, not repaired. */
export const ALIAS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The record's own rule for the slice's alias (slice_gates, slice_bb, slice_pocketid
 * all assert it): a plain DNS label. */
export const SLICE_LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** home.<slice>.<domain> — the only shape whose IdP this page can name. A slice
 * reached any other way (a LAN name, a BYOH box's own address) gets no IdP origin and
 * the chip's actions say what they can do instead of guessing an address. */
const HOME_HOST_PATTERN = /^home\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::[0-9]{1,5})?$/i;

/** A name part the record carries: the console's own bound is 60 runes for the whole
 * display name, so one part is at most that. Longer than that is not a name this
 * platform wrote, and it is dropped rather than truncated. */
const NAME_PART_MAX = 60;

/** A part of the name is free text the person typed, so it is bounded and stripped of
 * control and direction marks before it is ever returned. */
const NAME_PART_BAD = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** The default path of the enrolled record, the same literal pc-install, the invite
 * tools and every role in the converge use (/etc/pc/tenant.json). */
export const TENANT_RECORD_PATH = "/etc/pc/tenant.json";

/** aliasFromHeaders answers the gate's identity, or "": the first header whose value
 * IS a handle wins, and a value that is not a handle is skipped rather than repaired. */
export function aliasFromHeaders(get: any) {
  for (const name of ALIAS_HEADERS) {
    const value = get(name);
    if (typeof value === "string" && ALIAS_PATTERN.test(value)) return value;
  }
  return "";
}

/** parseTenantRecord reads the record's own fields and nothing else: the alias is the
 * slice's (a DNS label, the rule every role asserts) and the two name parts are the
 * console's. A document that is not this one — absent, not JSON, no alias, an alias
 * that is not a label — is null, never a repaired guess. The address the record may
 * carry (payload version 5) is deliberately not read: nothing here needs it, and a
 * chip is not a place an address may leak onto. */
export function parseTenantRecord(raw: any) {
  if (typeof raw !== "string" || raw === "") return null;
  let doc: any = null;
  try {
    doc = JSON.parse(raw);
  } catch {
    return null;
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return null;
  const alias = typeof doc.alias === "string" ? doc.alias : "";
  if (!SLICE_LABEL_PATTERN.test(alias)) return null;
  const part = (value: any) =>
    typeof value === "string" && value.trim() !== "" && value.trim().length <= NAME_PART_MAX
    && !NAME_PART_BAD.test(value)
      ? value.trim()
      : "";
  return { alias, given: part(doc.given_name), family: part(doc.family_name) };
}

/** readTenantRecord is parseTenantRecord over the file, and a file this process cannot
 * read is an answer the caller already has a state for — the chip draws the alias and
 * no name — never a throw out of a page read. */
export function readTenantRecord(path: any = undefined) {
  const file = typeof path === "string" && path !== "" ? path : TENANT_RECORD_PATH;
  try {
    return parseTenantRecord(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** displayName is the console's own string: the two parts it joined with one space
 * (pc-control's sign-up screen; owner_name.go documents the same join on the way in).
 * A record with no parts has no name here either — the alias is the chip's label then,
 * never a name invented out of one field. */
export function displayName(given: any = undefined, family: any = undefined) {
  const parts = [given, family].filter((part: any) => typeof part === "string" && part !== "");
  return parts.join(" ");
}

/** sliceHost is the address the browser actually used: the Host bb was asked on, and,
 * behind anything that terminates the name itself, the first X-Forwarded-Host it
 * forwards (Caddy's reverse_proxy and the gate both write that header). bb refuses a
 * Host it was not configured for, so a proxied deployment is exactly the case where the
 * original name is in the forwarded header and nowhere else. */
export function sliceHost(host: any = undefined, forwarded: any = undefined) {
  const first = (value: any) => (typeof value === "string" ? value.split(",")[0].trim() : "");
  const direct = first(host);
  if (HOME_HOST_PATTERN.test(direct)) return direct;
  return first(forwarded);
}

/** idpOrigin is the pocket-ID origin this slice answers on, read from the address the
 * browser actually used: home.<slice>.<domain> -> https://id.<slice>.<domain>. The one
 * naming rule the platform publishes (docs/image.md's home./id./unlock./teleport.<alias>
 * families), applied to the Host header the gate forwarded, and nothing else. A host
 * that is not the home's is "" — no address is guessed for a slice reached another way. */
export function idpOrigin(host: any = undefined) {
  if (typeof host !== "string") return "";
  const match = HOME_HOST_PATTERN.exec(host.trim());
  if (match === null) return "";
  return "https://id." + match[1] + "." + match[2];
}

/** The console's own page for the signed-in person's piercloud: pc-control's
 * GET /your-pc ("Come back here to manage your piercloud"), the one landing page
 * for a finished tenant (pc-control internal/web/your_pc.go). */
export const CONSOLE_MANAGE_PATH = "/your-pc";

/** consoleManageUrl is the console page that manages the person's piercloud, read
 * off the one console address the slice already carries: the origin of the
 * update-intent endpoint (server.ts's PC_UPDATE_INTENT_URL, default
 * https://console.piercloud.net/pc-update/intent). A value this build cannot read
 * as an http(s) address is no address (""), never a guess and never a second
 * hard-coded console origin. */
export function consoleManageUrl(intentUrl: any = undefined) {
  const raw = typeof intentUrl === "string" ? intentUrl.trim() : "";
  if (raw === "") return "";
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
  if (parsed.hostname === "") return "";
  return parsed.origin + CONSOLE_MANAGE_PATH;
}

/** whoamiAnswer is the ONE answer both surfaces of this plugin read: the person the
 * gate says is signed in, the name the console gave the slice's own tenant, the slice
 * this page belongs to, the IdP origin its actions need ("" where the address
 * cannot name one), and the console page that manages this person's piercloud (""
 * where the slice has no address, cannot read its record, or the session is not
 * the slice's own tenant). */
export function whoamiAnswer(input: any = undefined) {
  const source = input !== null && typeof input === "object" ? input : {};
  const alias = typeof source.headerAlias === "string" && ALIAS_PATTERN.test(source.headerAlias)
    ? source.headerAlias
    : "";
  const record = source.record !== null && typeof source.record === "object" ? source.record : null;
  const slice = record !== null && typeof record.alias === "string" ? record.alias : "";
  // The name is the slice's own tenant's, and only while the session IS that person.
  const name = record !== null && alias !== "" && alias === slice
    ? displayName(record.given, record.family)
    : "";
  // THE CONSOLE ROW IS THE SLICE'S OWN TENANT'S. /your-pc is the signed-in
  // person's own piercloud on the console; a member of somebody else's slice
  // (the gate's alias is not the record's) is not sent to a page for a piercloud
  // that is not theirs, and a slice whose record could not be read (slice "") cannot
  // tell who manages it, so neither gets the row. The address itself is the console
  // origin the slice already carries, never a second copy.
  const consolePage = alias !== "" && alias === slice ? consoleManageUrl(source.consoleIntentUrl) : "";
  return { alias, name, slice, idp: idpOrigin(source.host), console: consolePage };
}

/** whoSaysOwner is the one reading of a whoami answer by a page: does THIS session belong to the slice's own
 * tenant? It is the same rule whoamiAnswer applies to the name, kept in one place so a card that decides whether to
 * draw a button and the chip that decides whether to print a name cannot drift apart.
 *
 * THREE ANSWERS, and the third is the point: true and false only from TWO STRINGS THAT MATCH (an alias the gate would
 * accept, equal to the record's), and null for ANYTHING ELSE — a body this build cannot read, an empty alias, a field
 * that is not a string. A page that read null as false told the owner "Only the owner of this piercloud can answer
 * this." because one request came back 502, which is the same fault as taking his card away. */
export function whoSaysOwner(payload: any = undefined): boolean | null {
  if (payload === null || typeof payload !== "object") return null;
  const alias = payload.alias;
  const slice = payload.slice;
  if (typeof alias !== "string" || typeof slice !== "string") return null;
  if (alias === "" || !ALIAS_PATTERN.test(alias) || slice === "") return null;
  return alias === slice;
}

/** WHOAMI_ROUTE is where a page of bb's asks, on the plugin's own HTTP namespace
 * (GET /api/v1/plugins/<id>/http/whoami). It is a route and not an RPC because the
 * identity is a REQUEST fact: only an HTTP handler is handed the headers the gate
 * wrote, and an rpc handler is handed none. */
export const WHOAMI_ROUTE = "/whoami";

/** registerWhoamiRoute offers that route on a bb that has the surface, and answers
 * false on one that does not — the same shape, for the same reason, as
 * registerUpdateReleaseRoute: a pin that ships this before a bb carrying it keeps the
 * page it had. */
export function registerWhoamiRoute(bb: any = undefined, options: any = undefined) {
  const http = bb !== null && typeof bb === "object" ? bb.http : null;
  if (http === null || typeof http !== "object" || typeof http.route !== "function") return false;
  const settings = options !== null && typeof options === "object" ? options : {};
  const recordPath = typeof settings.recordPath === "string" && settings.recordPath !== ""
    ? settings.recordPath
    : (typeof process.env.PC_TENANT_RECORD === "string" && process.env.PC_TENANT_RECORD !== "")
      ? process.env.PC_TENANT_RECORD
      : TENANT_RECORD_PATH;
  http.route(
    "GET",
    WHOAMI_ROUTE,
    async (context: any) => {
      const header = (name: any) => (typeof context?.req?.header === "function" ? context.req.header(name) ?? null : null);
      const answer = whoamiAnswer({
        headerAlias: aliasFromHeaders(header),
        record: readTenantRecord(recordPath),
        host: sliceHost(header("host"), header("x-forwarded-host")),
        consoleIntentUrl: settings.consoleIntentUrl,
      });
      // 401 for a request the gate never wrote an identity onto: there is no session to
      // describe, and the page draws no chip rather than an empty one.
      return new Response(JSON.stringify(answer), {
        status: answer.alias === "" ? 401 : 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    },
    // bb's own default: the tenant's answer, behind bb's session, never a public read.
    { auth: "local" },
  );
  return true;
}
