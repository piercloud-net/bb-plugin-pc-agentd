// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// THE PRESS ON ANOTHER APP'S QUESTION, and who may make it: the owner of this piercloud and nobody else.
//
// WHY A ROUTE AND NOT AN OP. An answer spends the owner's own authority where the other app's card would (the page a
// publish puts live, the code a package install runs as them, one use of a stored secret), and bb's home gate admits
// every member of the piercloud. An op is handed its input alone (server.ts's bb.rpc.register), so it cannot tell the
// owner from a member; an HTTP handler IS handed the request, and the gate writes the signed-in person onto it as
// X-Forwarded-Preferred-Username (and strips any such header a client sent, ansible/roles/slice_gates). So the press
// comes in here, the identity is read from the request and held to the alias this piercloud's own record keeps
// (/etc/pc/tenant.json, the same rule whoami.ts applies to decide that a session IS the slice's tenant), and a session
// that is not the owner's is refused before the queue is asked anything.
//
// AND THE RECORD NAMES THAT ACCOUNT. The question is settled by pc-agentd, which for years could only say "app:bb"
// (issue #6745): the press had no name to pass. The account read here travels with the press, so the settled record
// says WHO, and the doors that spend a yes (pc-acts' answered_by, the Sites door's proof) can hold it to the owner.
// A daemon too old to carry the field refuses the whole frame rather than ignoring it, so the press is only sent with
// the account to a daemon that advertises 'question-who' in its hello; to an older one it goes as it always has, the
// record saying app:bb, and that door refuses it as a name-less yes instead of reading it as somebody's.
import { OWNER_ONLY } from "./question.ts";
import { aliasFromHeaders, ALIAS_PATTERN, readTenantRecord } from "./whoami.ts";

/** Where a page of bb's posts an answer: the plugin's own HTTP namespace, the way whoami is read
 * (GET /api/v1/plugins/<id>/http/whoami), and never an op. */
export const QUESTIONS_ANSWER_ROUTE = "/questions/answer";

/** What the route says, as JSON, and never a byte of the daemon's own frame. */
function json(body: any, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Whether this session is the piercloud's own owner: the gate's name for the signed-in person, equal to the alias
 * the slice's own record carries. A missing header, an unreadable record and a member's alias are all "no", never a
 * guessed yes; a record whose alias is not a handle is a record this build cannot read, which is also "no". */
export function isOwnerSession(alias: string, record: { readonly alias?: unknown } | null): boolean {
  if (typeof alias !== "string" || !ALIAS_PATTERN.test(alias) || record === null || typeof record !== "object") return false;
  return typeof record.alias === "string" && record.alias !== "" && record.alias === alias;
}

/** One answer's shape, exactly, as the op carried it while it had one (server.ts's questionAnswerInput): the
 *  route reads a body, so the rule that reads it lives there and is handed in here — one rule, one copy. */
export type AnswerInput = { readonly record: string; readonly fingerprint: string; readonly decision: "yes" | "no" };
export type AnswerShape = (value: unknown) => AnswerInput | null;

/** The route: POST {record, fingerprint, decision} from a page of bb's, answered {taken} — or 403 with the one
 * sentence, for a session that is not this piercloud's owner. `answer` is the queue's own word on the press, the
 * account included, and it is only reached from here. */
export function registerQuestionsAnswerRoute(
  bb: any = undefined,
  answer: (input: AnswerInput, who: string) => Promise<any>,
  options: any = undefined,
) {
  const http = bb !== null && typeof bb === "object" ? bb.http : null;
  if (http === null || typeof http !== "object" || typeof http.route !== "function") return false;
  const settings = options !== null && typeof options === "object" ? options : {};
  // THE SAME THREE PLACES WHOAMI READS IT FROM (whoami.ts registerWhoamiRoute): the caller's setting, then
  // PC_TENANT_RECORD, then the slice's own /etc/pc/tenant.json. Without the middle one a slice whose record sits
  // anywhere else — a sandbox, a test, a second product on one image — refuses EVERY session, the owner's included,
  // and the two surfaces of this plugin would disagree about which file says who the owner is.
  const recordPath = typeof settings.recordPath === "string" && settings.recordPath !== ""
    ? settings.recordPath
    : (typeof process.env.PC_TENANT_RECORD === "string" && process.env.PC_TENANT_RECORD !== "")
      ? process.env.PC_TENANT_RECORD
      : undefined;
  const shape: AnswerShape = typeof settings.shape === "function" ? settings.shape : () => null;
  http.route(
    "POST",
    QUESTIONS_ANSWER_ROUTE,
    async (context: any) => {
      const header = (name: any) => (typeof context?.req?.header === "function" ? context.req.header(name) ?? null : null);
      const alias = aliasFromHeaders(header);
      // THE SESSION FIRST, THE BODY SECOND: a request with no gate identity is answered before anything it carries is
      // read, so a member learns nothing from the shape of a refusal.
      if (!isOwnerSession(alias, readTenantRecord(recordPath))) return json({ taken: false, ownerOnly: true, text: OWNER_ONLY }, 403);
      let body: any = null;
      try {
        body = typeof context?.req?.json === "function" ? await context.req.json() : null;
      } catch {
        body = null;
      }
      // EXACTLY THE THREE FIELDS, each of the shape the queue's op took: a body this build cannot read is refused
      // whole and never half-applied.
      const input = shape(body);
      if (input === null) return json({ taken: false, refused: "input" }, 400);
      return json(await answer(input, alias), 200);
    },
    // bb's own default, as whoami's: behind bb's session, never a public write.
    { auth: "local" },
  );
  return true;
}
