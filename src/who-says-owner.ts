// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// WHO SAYS A WHOAMI ANSWER IS THE OWNER'S — and nothing else: no file, no socket, no environment. This module exists
// apart from whoami.ts for one reason, and it is a build fact: bb builds this plugin's PAGE with esbuild for the
// browser, in one bundle (dist/app.js), and a page module that imports whoami.ts pulls in its node:fs import and the
// build stops — every page and card of the plugin lost, the owner's included. So the rule a page needs lives here,
// where there is nothing to pull in, and whoami.ts (the server half: the record read, the routes) imports it too.
//
// A rule with three answers, because "not the owner" and "nobody said" are different facts: a page that cannot read
// the answer must offer no press and say nothing, never the owner's sentence.

/** A slice alias is a Pocket ID username: one lowercase-ish token, no spaces, at
 * most 64 bytes. Anything else is refused, not repaired. */
export const ALIAS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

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
