// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// A PAST MOMENT INSIDE A SENTENCE: how long ago it was, and a tap for the same moment in UTC (the rule is ago.ts, the
// press ago-time.ts; both are pc-tenant's plugins/pc-updates/shared/lib files, byte for byte).
//
// The cards write sentences, not elements, so agoSaid ends its words with a mark nobody sees: the moment, in zero-width
// characters. h is React's createElement, and draws words that carry a mark as the press.
import { Fragment, createElement } from "react";
import { AgoTime } from "./ago-time.ts";
import { agoOf, agoStep } from "./ago.ts";

const DIGITS = ["\u200b", "\u200c", "\u200d", "\u2062"];
const END = "\u2060";
const MARK = /[\u200b\u200c\u200d\u2062]+\u2060/gu;
const SAID = /(?:just now|\d+ min ago|\d+[hd] ago|\d{4}-\d{2}-\d{2})([\u200b\u200c\u200d\u2062]+)\u2060/gu;
/** It looks like the words around it, with a finger's room above and below. */
const TIME = "relative cursor-pointer text-left after:absolute after:-inset-x-1 after:-inset-y-3 after:content-['']";
/** A press inside these would take their own, and a title can't be tapped: the words stay, without the mark. */
const NO_PRESS = new Set(["a", "button", "summary", "label", "option", "title"]);

/** "5 min ago" with its moment (milliseconds) in the mark. A day past the month keeps its "on", outside the press: a bare
 * "version 2026-11-21" would read as a version. */
export function agoSaid(at: number, now: number = Date.now()): string {
  if (agoOf(at, now) === "") return "";
  const digits = [...Math.floor(at).toString(4)].map((digit) => DIGITS[Number(digit)]).join("");
  return (agoStep(at, now) === "day" ? "on " : "") + agoOf(at, now) + digits + END;
}

/** The sentence without its marks, for whatever isn't drawn as text on the page. */
export function unmarked(text: string): string {
  return text.includes(END) ? text.replace(MARK, "") : text;
}

// The words are the press's child too: AgoTime draws its own, and the suite reads a card's sentence off its tree.
function drawn(text: string): any {
  const parts: any[] = [];
  let from = 0;
  for (const hit of text.matchAll(SAID)) {
    const at = Number.parseInt([...(hit[1] ?? "")].map((digit) => DIGITS.indexOf(digit)).join(""), 4);
    parts.push(text.slice(from, hit.index), createElement(AgoTime, { at, className: TIME }, hit[0]));
    from = hit.index + hit[0].length;
  }
  parts.push(text.slice(from));
  return createElement(Fragment, null, ...parts);
}

export function h(type: any, props: any = null, ...children: any[]): any {
  let own = props;
  for (const [name, value] of Object.entries(props ?? {})) {
    if (typeof value !== "string" || !value.includes(END)) continue;
    // A key made of a sentence keeps the moment and drops the words: they change by the minute, and a new key would
    // undo the tap.
    own = { ...own, [name]: name === "key" ? value.replace(SAID, "$1") : unmarked(value) };
  }
  return createElement(type, own, ...children.map((child) => {
    if (typeof child !== "string" || !child.includes(END)) return child;
    return NO_PRESS.has(type) ? unmarked(child) : drawn(child);
  }));
}
