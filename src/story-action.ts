// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// THE ONE PRESS A STOPPED UPDATE CARRIES, AND WHERE IT IS TAKEN.
//
// The decider (pc-tenant's pc-install) writes at most one action into the story of an update
// that stopped, and this plugin has exactly TWO transports for it:
//
//   "page"  a LINK to the piercloud's own update page, id.<alias>/pc-update/, where the passkey
//           ceremony is (ADR 2026-12-17: no press for an install is ever taken in bb);
//   "restart"  a LINK to that same page, for the restart an installed update owes on the person's
//           OWN machine: the page takes it from the signed-in owner, with no ceremony.
//
// The Updates page, the home card and the route a page of bb's reads (server.ts's
// updateReleaseFacts, which pc-tenant's Settings > Updates draws) must agree about which action
// exists and where it is taken, so the split lives here and in no reader. A story that carries no
// action has none, and a kind neither list names is no press at all: this file widens to nothing.
export const STORY_PAGE_KINDS = ["chain", "install", "approve"] as const;
export const STORY_RESTART_KINDS = ["restart"] as const;

/**
 * storyActionTransport is where a story's action is taken: "page" (a link to another origin, the
 * piercloud's own ceremony), "restart" (the same page, no ceremony), or "" where the kind is nothing this
 * build can carry. It answers about the TRANSPORT only: the app still adds the address a window
 * owns (approvalPageURL), because this file is also bundled into the server artifact, which has
 * no window and must not carry an origin.
 */
export function storyActionTransport(kind: any): "page" | "restart" | "" {
  if (typeof kind !== "string") return "";
  if ((STORY_PAGE_KINDS as readonly string[]).includes(kind)) return "page";
  if ((STORY_RESTART_KINDS as readonly string[]).includes(kind)) return "restart";
  return "";
}
