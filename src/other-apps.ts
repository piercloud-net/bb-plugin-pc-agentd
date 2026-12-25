// The questions agents ask in the piercloud's other apps (Pi Roam), as a small card above bb's message box: an answer here
// is the answer there. bb's own questions are its own cards in their chats (questions.ts) and never come through here.
//
// THE PRESS IS THE OWNER'S, and it goes through this plugin's own route, not an op (server.ts's answerQuestion,
// question-answer.ts): bb's home gate admits every member of the piercloud, and an op is handed its input alone, so an
// op could not tell the owner from a member. The route reads the gate's identity off the request. The card asks who is
// looking first (the same whoami answer the name chip reads) and draws one plain sentence instead of the buttons for
// anybody else, so a member is not offered a press that would be refused.
//
// WHERE THE CARD IS DRAWN (2026-12-25). It used to be one fixed box in the window's bottom-right corner, on every page,
// and on a phone-shaped window it lay ON the message box: measured on a slice at 390 px, the topmost element at the box's
// own point was this card, a tap landed on the card, the box stayed empty, and a person could not type a word until they
// answered a question that can wait. A COMPOSER BANNER is bb's own place for what waits for the person (sites' approval
// card and this plugin's own rewind card are drawn there): it stacks ABOVE the message box, so the person can read the
// card, answer it, and type without answering it. The corner box stays for the pages that have no composer at all
// (Settings, the panels), where there is no message box to cover and a question that is waiting must not become
// invisible.
//
// THE TWO COMPOSER KINDS ARE NAMED, not left open (app.ts): bb also mounts a composer for an inline edit of a QUEUED
// message, beside the thread's own, and a card in both of them would be two cards, two looks at the queue and two
// presses on one question.
import { createElement as h, useCallback, useEffect, useState } from "react";
import { experimental_usePluginId, useRpc } from "@get-bb/plugin-sdk/app";
import { OWNER_ONLY } from "./question.ts";
import { whoSaysOwner } from "./who-says-owner.ts";

const LOOK_EVERY_MS = 5000;
const NOTE_FOR_MS = 4000;
const APP_NAMES: Record<string, string> = { roam: "Pi Roam" };

/** WHAT THE CARD HOLDS THAT OUTLIVES ONE MOUNT. bb keys a banner's mount by composer scope, so a "Later" pressed on Home
 *  would come back the moment a thread opens if the component held it: the put-away questions and the one sentence a
 *  press left are this page's, and both halves of the card read them from here. `composerCards` is how the corner box
 *  knows a composer is drawing the card on this page: bb mounts the app overlay once per window and a banner wherever a
 *  composer stands, and the two named composer kinds are never both mounted (app.ts). */
let composerCards = 0;
const putAwayRecords = new Set<string>();
let sentence = "";
let sentenceTimer: any = null;
const cardListeners = new Set<() => void>();
function cardChanged() {
  for (const say of cardListeners) say();
}

/** The put-away questions and the last sentence, said again to every mount that is up. */
function say(text: string) {
  sentence = text;
  cardChanged();
  if (sentenceTimer !== null) clearTimeout(sentenceTimer);
  sentenceTimer = setTimeout(() => {
    sentence = "";
    sentenceTimer = null;
    cardChanged();
  }, NOTE_FOR_MS);
  sentenceTimer?.unref?.();
}

/** The shared state, as one render's reading of it: a change in either half redraws both. */
function useCardStore() {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const say = () => setVersion((was: number) => was + 1);
    cardListeners.add(say);
    // What changed between this render and this effect is read again, never trusted from the render.
    say();
    return () => { cardListeners.delete(say); };
  }, []);
  return { composerCards, putAway: putAwayRecords, sentence };
}

/** One route of this plugin's own, by the address bb serves a plugin's http handlers on (whoami's own shape). */
function pluginRoute(pluginId: any, route: string) {
  return "/api/v1/plugins/" + String(pluginId) + "/http" + route;
}

/** The questions, who is looking, and the two presses: one state machine for both halves of the card, so the banner and
 *  the corner box can never disagree about what is being asked. `active`: only the half that is the card's home on this
 *  page polls the queue. */
function useQuestions(active: boolean) {
  const rpc = useRpc();
  const pluginId = experimental_usePluginId();
  const store = useCardStore();
  const [questions, setQuestions] = useState([] as any[]);
  // null until the answer is in: no button is drawn before the card knows whose press it is.
  const [owner, setOwner] = useState(null as boolean | null);
  const [busy, setBusy] = useState("");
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

  // ONE OBJECT for the card's life, holding the answer as well as the state does: the look loop reads it so asking
  // again does not have to re-run an effect (and restart its timer) the way a state in a dependency list would.
  const [whose] = useState(() => ({ owner: null as boolean | null }));

  // WHO IS LOOKING, from the answer the name chip already reads: the gate's alias for this session, and the alias
  // this piercloud's own record keeps. Equal means the owner; NO ANSWER means no press is offered, and is asked again.
  const askWho = useCallback(async () => {
    if (typeof fetch !== "function") return;
    try {
      // A WHOAMI THAT HANGS MUST NOT HOLD THE LIST: this read is awaited in the look loop, and a gate that never
      // answers would stop the cards themselves from refreshing. The timeout leaves owner null, and the next look asks again.
      const response: any = await fetch(pluginRoute(pluginId, "/whoami"), {
        credentials: "same-origin",
        cache: "no-store",
        signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(4000) : undefined,
      });
      // A READ THAT FAILED IS NOT A "NO": a 502, a dropped connection, or a body this build cannot read leaves owner
      // null — the buttons disabled and no sentence — because telling the owner "Only the owner of this piercloud can
      // answer this." because one request failed is the same fault as taking his card away. Only a body that names an
      // alias decides anything, and only a REFUSED PRESS (below) says a session is somebody else's.
      if (response === undefined || response === null || response.ok !== true) return;
      // TRUE, FALSE, OR NO ANSWER AT ALL — whoami.ts's whoSaysOwner, the same reading the name chip makes: a body
      // this build cannot read is null, and null leaves the buttons disabled and asks again on the next look.
      const mine = whoSaysOwner(await response.json());
      if (mine === null) return;
      whose.owner = mine;
      setOwner(mine);
    } catch {
      // stays null, and the next look asks again
    }
  }, [pluginId]);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    let timer: any;
    const again = async () => {
      const go = await look();
      // ASKED AGAIN WHILE THERE IS NO ANSWER: the first read can fail on its own (a restarting gate, one 502), and a
      // card whose buttons stay disabled until the page is reloaded is the owner locked out by a passing fault.
      if (live && whose.owner === null) await askWho();
      if (live && go) timer = setTimeout(again, LOOK_EVERY_MS);
    };
    void again();
    return () => { live = false; clearTimeout(timer); };
  }, [active, look, askWho]);

  const answer = async (question: any, decision: "yes" | "no") => {
    if (press.busy) return;
    press.busy = true;
    setBusy(question.record);
    try {
      const response: any = await fetch(pluginRoute(pluginId, "/questions/answer"), {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ record: question.record, fingerprint: question.fingerprint, decision }),
      });
      // 403 is the owner's own sentence, from the route (question-answer.ts): a member's press never reaches the queue.
      if (response !== undefined && response.status === 403) {
        whose.owner = false;
        setOwner(false);
        say(OWNER_ONLY);
        return;
      }
      const after: any = response !== undefined && response.ok ? await response.json() : null;
      // ONLY A YES OR A NO FROM THE QUEUE TAKES THE CARD AWAY. A press that came back 400 (a body this build cannot
      // read), 500 or with no body at all leaves the card where it is and says so on the card itself: an answer that
      // never reached the queue is not "already answered somewhere else", which was what a reader of an error saw.
      const ended = response !== undefined && response.ok && after !== null;
      if (ended) setQuestions((all: any[]) => all.filter((other: any) => other.record !== question.record));
      say(after?.taken === true
        ? (decision === "yes" ? "Answered. The agent goes on." : "Declined. Nothing is done.")
        : after?.refused === "input" ? "Your answer did not arrive. Try again in a moment."
          : ended ? "This question was already answered or closed somewhere else."
            : "Your answer did not arrive. Try again in a moment.");
    } catch {
      say("Your answer did not arrive. Try again in a moment.");
    } finally {
      press.busy = false;
      setBusy("");
    }
  };

  const putAway = (question: any) => {
    putAwayRecords.add(question.record);
    say("It still waits in " + (APP_NAMES[question.app] ?? "the other app") + "'s Inbox.");
  };

  const shown = questions.filter((question: any) => !store.putAway.has(question.record));
  // One card at a time: with a second one below it, its buttons were off a phone's screen. The card says how many wait.
  return { question: shown[0], more: shown.length - 1, owner, busy, sentence: store.sentence, answer, putAway };
}

/** The card itself, in the one shape both halves draw: the words, the scrolling text and the three presses. `floating`:
 *  the corner box for a page with no composer; a banner is already in the composer's own stack above the message box,
 *  so it needs no position and takes a bound of its own, because a long question must never push the box off a phone. */
function QuestionCard({ question, more, owner, busy, answer, putAway, floating }: any) {
  const button = "rounded-md border border-border px-3 py-2 text-sm";
  return h("div", {
    key: question.record,
    "data-other-apps-question": question.record,
    style: floating
      ? { position: "fixed", right: 16, bottom: 16, zIndex: 40, width: "min(24rem, calc(100vw - 32px))", maxHeight: "70vh" }
      : { maxHeight: "min(38vh, 20rem)" },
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
      // ONE PLAIN SENTENCE INSTEAD OF THE BUTTONS, for the session that is not this piercloud's owner: the same words
      // the other app's cards draw in place of a press nobody but the owner may make. "Later" is not a press, so it stays.
      owner === false
        ? h("p", { className: "break-words self-center text-muted-foreground" }, OWNER_ONLY)
        : h("button", { type: "button", disabled: busy !== "" || owner === null, className: button, onClick: () => void answer(question, "yes") }, question.yes),
      owner === false ? null
        : h("button", { type: "button", disabled: busy !== "" || owner === null, className: button, onClick: () => void answer(question, "no") }, "Decline"),
      h("button", { type: "button", disabled: busy !== "", className: "px-3 py-2 text-sm text-muted-foreground", onClick: () => putAway(question) }, "Later"),
    ),
  );
}

/** The one sentence a press left behind. At the top, and a press goes through it: the message box and its button are at
 *  the bottom, on a thread and on Home alike. */
function NoteLine({ sentence }: any) {
  return sentence === "" ? null : h("p", {
    role: "status",
    "data-other-apps-note": "yes",
    style: { position: "fixed", right: 16, top: 56, zIndex: 40, maxWidth: "calc(100vw - 32px)", pointerEvents: "none" },
    className: "rounded-lg border border-border bg-background p-3 text-sm shadow-lg",
  }, sentence);
}

/** The card as a composer banner: what bb draws above the message box, on Home (bb's "new-thread" composer) and in a
 *  thread, so the person reads the question, answers it, and types without answering it. */
export function OtherAppsQuestionsBanner() {
  useEffect(() => {
    composerCards += 1;
    cardChanged();
    return () => { composerCards -= 1; cardChanged(); };
  }, []);
  const view = useQuestions(true);
  if (view.question === undefined && view.sentence === "") return null;
  return h("div", { role: "region", "aria-label": "Questions from your other apps", "data-other-apps-card": "composer", className: "flex flex-col gap-2" },
    view.question === undefined ? null : h(QuestionCard, { ...view, floating: false }),
    h(NoteLine, { sentence: view.sentence }),
  );
}

/** The card as the app's own overlay: the corner box, for the pages that have no composer to stand above (Settings, a
 *  panel). It draws nothing at all while a composer banner is the card's home on this page. */
export function OtherAppsQuestions() {
  const cards = useCardStore().composerCards;
  const view = useQuestions(cards === 0);
  if (cards > 0) return null;
  if (view.question === undefined && view.sentence === "") return null;
  return h("div", { role: "region", "aria-label": "Questions from your other apps", "data-other-apps-card": "corner" },
    view.question === undefined ? null : h(QuestionCard, { ...view, floating: true }),
    h(NoteLine, { sentence: view.sentence }),
  );
}
