// The questions agents ask in the piercloud's other apps (Pi Roam), as a small card in bb's corner: an answer here is the
// answer there. bb's own questions are its own cards in their chats (questions.ts) and never come through here.
import { createElement as h, useCallback, useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";

const LOOK_EVERY_MS = 5000;
const NOTE_FOR_MS = 4000;
const APP_NAMES: Record<string, string> = { roam: "Pi Roam" };

export function OtherAppsQuestions() {
  const rpc = useRpc();
  const [questions, setQuestions] = useState([] as any[]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  // Put away in this page only: the card lies over the message box, and a question can wait for a day.
  const [later, setLater] = useState([] as string[]);
  // One object for the card's life: a look that comes back while an answer is under way must not redraw it.
  const [press] = useState(() => ({ busy: false }));

  const look = useCallback(async () => {
    if (typeof document === "object" && document.visibilityState === "hidden") return true;
    try {
      const answer: any = await rpc.call("questions.list");
      if (!press.busy) setQuestions(answer.questions ?? []);
      return answer.supported !== false;
    } catch {
      return true; // the next look asks again; a card that is up stays, and its answer is checked by the queue
    }
  }, [rpc, press]);

  useEffect(() => {
    let live = true;
    let timer: any;
    const again = async () => {
      const go = await look();
      if (live && go) timer = setTimeout(again, LOOK_EVERY_MS);
    };
    void again();
    return () => { live = false; clearTimeout(timer); };
  }, [look]);

  useEffect(() => {
    if (note === "") return undefined;
    const timer = setTimeout(() => setNote(""), NOTE_FOR_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const answer = async (question: any, decision: "yes" | "no") => {
    if (press.busy) return;
    press.busy = true;
    setBusy(question.record);
    try {
      const after: any = await rpc.call("questions.answer", { record: question.record, fingerprint: question.fingerprint, decision });
      setQuestions((all: any[]) => all.filter((other: any) => other.record !== question.record));
      setNote(after.taken === true
        ? (decision === "yes" ? "Answered. The agent goes on." : "Declined. Nothing is done.")
        : "This question was already answered or closed somewhere else.");
    } catch {
      setNote("Your answer did not arrive. Try again in a moment.");
    } finally {
      press.busy = false;
      setBusy("");
    }
  };

  const putAway = (question: any) => {
    setLater((all: string[]) => [...all, question.record]);
    setNote("It still waits in " + (APP_NAMES[question.app] ?? "the other app") + "'s Inbox.");
  };

  const shown = questions.filter((question: any) => !later.includes(question.record));
  if (shown.length === 0 && note === "") return null;
  const button = "rounded-md border border-border px-3 py-2 text-sm";
  // One card at a time: with a second one below it, its buttons were off a phone's screen.
  const question = shown[0];
  const more = shown.length - 1;
  return h("div", { role: "region", "aria-label": "Questions from your other apps" },
    question === undefined ? null : h("div", {
      key: question.record,
      style: { position: "fixed", right: 16, bottom: 16, zIndex: 40, width: "min(24rem, calc(100vw - 32px))", maxHeight: "70vh" },
      className: "flex flex-col gap-3 rounded-lg border border-border bg-background p-4 text-sm shadow-lg",
    },
      h("p", { className: "text-xs text-muted-foreground" }, "An agent in " + (APP_NAMES[question.app] ?? "another app") + " asks"
        + (more === 0 ? "" : ". " + more + (more === 1 ? " more question waits" : " more questions wait") + " after this one.")),
      h("p", { className: "break-words font-medium" }, question.subject),
      // The text scrolls, the buttons stay in sight. Where more text follows, the last line fades.
      h("div", { style: { minHeight: 0, overflowY: "auto", paddingBottom: 20, maskImage: "linear-gradient(to bottom, black calc(100% - 20px), transparent)" }, className: "flex flex-col gap-3" },
        // A text somebody wrote, whole and with its own line breaks (a question to piercloud). An older daemon sends none.
        typeof question.body !== "string" || question.body === "" ? null
          : h("p", { className: "break-words", style: { whiteSpace: "pre-wrap" } }, question.body),
        question.lines.map((line: string, index: number) => h("p", { key: index, className: "break-words text-muted-foreground" }, line))),
      h("div", { className: "flex flex-row gap-2" },
        h("button", { type: "button", disabled: busy !== "", className: button, onClick: () => void answer(question, "yes") }, question.yes),
        h("button", { type: "button", disabled: busy !== "", className: button, onClick: () => void answer(question, "no") }, "Decline"),
        h("button", { type: "button", disabled: busy !== "", className: "px-3 py-2 text-sm text-muted-foreground", onClick: () => putAway(question) }, "Later"),
      ),
    ),
    // At the top, and a press goes through it: the message box and its button are at the bottom.
    note === "" ? null : h("p", {
      role: "status",
      style: { position: "fixed", right: 16, top: 56, zIndex: 40, maxWidth: "calc(100vw - 32px)", pointerEvents: "none" },
      className: "rounded-lg border border-border bg-background p-3 text-sm shadow-lg",
    }, note),
  );
}
