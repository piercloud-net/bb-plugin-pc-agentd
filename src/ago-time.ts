/**
 * A TIME ON THE PAGE: how long ago it was, and a tap for the moment in UTC and back (the rule is ago.ts). A real
 * button, so a finger, the keyboard and a screen reader all reach it. The host gives it its look and its finger's room
 * through `className`. The tap is the time's own: a row that opens on a tap doesn't open. No JSX, so that bb's plugins
 * written without it, and node, load this same file.
 */
import { createElement, useCallback, useState, useSyncExternalStore, type MouseEvent } from "react";
import { agoStep, agoWords, momentOf, onTick, utcStamp } from "./ago.ts";

export interface Ago {
  /** What is drawn: "5 min ago", or "2026-12-25 02:10Z" after a tap. */
  readonly label: string;
  readonly spoken: string;
  /** What a tap will do. */
  readonly action: string;
  readonly dateTime: string;
  readonly toggle: () => void;
}

const noTick = () => () => {};

/** The time of `at`, kept moving by the page's one clock; undefined when there is no moment in it. */
export function useAgo(at: string | number | null | undefined): Ago | undefined {
  const [absolute, setAbsolute] = useState(false);
  const moment = momentOf(at);
  const now = () => (moment === undefined ? "" : agoStep(moment, Date.now()));
  const step = useSyncExternalStore(moment === undefined ? noTick : onTick, now, now);
  const toggle = useCallback(() => setAbsolute((shown) => !shown), []);
  if (moment === undefined) return undefined;
  const words = agoWords(step, moment);
  const utc = utcStamp(moment);
  return {
    label: absolute ? utc : words.short,
    spoken: absolute ? utc : words.spoken,
    action: absolute ? "Show how long ago" : "Show the time in UTC",
    dateTime: new Date(moment).toISOString(),
    toggle,
  };
}

const alone = (when: string) => when;

/** The time as it is pressed. `say` puts it in its words: (when) => "Archived " + when. */
export function AgoClock({
  clock,
  say = alone,
  className,
}: {
  readonly clock: Ago | undefined;
  readonly say?: ((when: string) => string) | undefined;
  readonly className?: string | undefined;
}) {
  if (clock === undefined) return null;
  const time = createElement("time", { dateTime: clock.dateTime, "aria-hidden": "true" }, say(clock.label));
  return createElement(
    "button",
    {
      type: "button",
      "data-ago": "",
      className,
      title: clock.action,
      "aria-label": `${say(clock.spoken).replace(/\.$/, "")}. ${clock.action}`,
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        clock.toggle();
      },
    },
    time,
  );
}

export function AgoTime({
  at,
  say,
  className,
}: {
  readonly at: string | number | null | undefined;
  readonly say?: ((when: string) => string) | undefined;
  readonly className?: string | undefined;
}) {
  return AgoClock({ clock: useAgo(at), say, className });
}
