// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The person's model accounts, from the SECRET GATE, on a piercloud that runs
// without the model relay (/etc/pc/model-relay-off).
//
// The relay's own status (/v1/status over its admin socket) was the one place that
// said which AI accounts this piercloud keeps: one entry per credential, the row it
// belongs to, its number and nickname, whether it is a key or a sign-in, whose the
// sign-in is, and whether a chat may use it now. The secret gate keeps the same
// facts (pc-secrets' "model-accounts" over ITS admin socket, /run/pc-secrets/admin.sock),
// which is where pc-agentd's half and Pi Roam's Accounts screen read them.
//
// So this module does one thing: it asks that socket and puts the answer in the
// shape src/accounts.ts already draws (providers, keys, accounts). ONE list draws
// both pierclouds, and the page learns no second vocabulary. No value and no
// stand-in is in any answer this module reads: a secret's NAME, its kind, its
// number, its nickname and a yes/no.
import { connect } from "node:net";

const brokerSocket = () => process.env.PC_SECRETS_ADMIN_SOCKET || "/run/pc-secrets/admin.sock";
const MAX_ANSWER = 64 * 1024;
/** The broker unseals a store to answer; a page may wait this long and no longer. */
const BROKER_MS = 20000;

const SILENT = "Your piercloud did not answer about its AI accounts. Try again in a moment.";

/** One account the gate keeps: an id ("mistral-2"), the number and nickname a person
 * reads, the secret's NAME in Secrets, what it is, whose a sign-in is, whether a
 * model call may use it NOW, and whether the provider ended the sign-in. */
export type GateAccount = {
  id: string;
  number: number;
  nickname: string;
  secret: string;
  kind: "key" | "signin";
  person: string;
  on: boolean;
  ended: boolean;
};
export type GateRow = { id: string; name: string; signin: boolean; accounts: GateAccount[] };
export type GateAccounts = { rev: string; default: string; providers: GateRow[] };

/** One request to the secrets broker: one JSON line each way. A refusal is the
 * broker's own sentence, and an answer this build cannot read is no answer. */
function broker(ask: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(brokerSocket());
    let text = "";
    let settled = false;
    const finish = (one: any, why: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (why === undefined) resolve(one);
      else reject(why);
    };
    const timer = setTimeout(() => finish(null, new Error(SILENT)), BROKER_MS);
    socket.on("close", () => finish(null, new Error(SILENT)));
    socket.on("error", () => finish(null, new Error(SILENT)));
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(JSON.stringify(ask) + "\n"));
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > MAX_ANSWER) { finish(null, new Error(SILENT)); return; }
      const end = text.indexOf("\n");
      if (end === -1) return;
      let answer: any = null;
      try { answer = JSON.parse(text.slice(0, end)); } catch { answer = null; }
      if (answer?.ok === true) finish(answer, undefined);
      else finish(null, new Error(typeof answer?.message === "string" && answer.message !== "" ? answer.message : SILENT));
    });
  });
}

function sentence(value: unknown, cap: number): string {
  if (typeof value !== "string" || value.length > cap) return "";
  // A label with a control or bidi character in it cannot rearrange the line it is
  // printed in (the relay's own label rule, kept here).
  if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) return "";
  return value;
}

function account(one: any, row: string): GateAccount {
  const id = sentence(one?.id, 64);
  const secret = sentence(one?.secret, 64);
  const kind = one?.kind === "signin" ? "signin" : "key";
  if (id === "" || secret === "" || typeof one?.on !== "boolean" || typeof one?.ended !== "boolean") {
    throw new Error(SILENT);
  }
  // The id names its own row: a list that disagrees with itself is no list.
  if (id !== row && !id.startsWith(row + "-")) throw new Error(SILENT);
  return {
    id, secret, kind,
    number: Number.isInteger(one?.number) && one.number > 0 ? one.number : 1,
    nickname: typeof one?.nickname === "string" ? sentence(one.nickname, 64) : "",
    person: sentence(one?.person, 200),
    on: one.on,
    ended: one.ended,
  };
}

/** Every account the gate keeps, in the person's order. A row this build cannot
 * read is NO answer: half a list would hide an account. */
export async function accounts(): Promise<GateAccounts> {
  const answer = await broker({ op: "model-accounts" });
  if (!Array.isArray(answer.providers)) throw new Error(SILENT);
  const providers: GateRow[] = answer.providers.map((row: any) => {
    const id = sentence(row?.id, 64);
    if (id === "" || !Array.isArray(row?.accounts)) throw new Error(SILENT);
    return {
      id,
      name: sentence(row?.name, 80) || id,
      signin: row?.signin === true,
      accounts: row.accounts.map((one: any) => account(one, id)),
    };
  });
  return {
    rev: sentence(answer.rev, 64),
    default: sentence(answer.default, 64),
    providers: providers.filter((row) => row.accounts.length > 0),
  };
}

/** The broker's own delete: the account's secret leaves this piercloud, which is what
 * a person's Remove means (accounts.ts removeWords says the same in their words). */
export async function drop(secret: string): Promise<void> {
  await broker({ op: "delete", name: secret });
}

/** The gate's accounts in the shape the relay's status has, so accountRows draws them
 * unchanged: the rows, one key per account, and each row's order. The wallet word a
 * sign-in used to carry ("plan") is NOT here: the gate does not say it, and a page
 * must not invent one. */
export function statusOf(list: GateAccounts): any {
  const providers = list.providers.map((row) => ({
    id: row.id,
    label: row.name,
    // A sign-in row is the relay's "subscription": the key form never offers one.
    auth: row.signin ? "subscription" : "",
    login: row.signin,
  }));
  const keys = list.providers.flatMap((row) => row.accounts.map((one) => ({
    provider: one.id,
    slot: row.id,
    nickname: one.nickname,
    number: one.number,
    // The accounts.ts kind: a sign-in is a "subscription", a pasted key is a "key".
    auth: one.kind === "signin" ? "subscription" : "key",
    budget: "",
    account: one.person,
    servable: one.on && !one.ended,
    // Stored and not on yet: the person's passkey is what turns it on. One the
    // provider ended is a sign-in to make again, not a passkey to press.
    confirm: !one.on && !one.ended,
    state: one.on ? "in use" : "",
  })));
  const rows = list.providers.map((row) => ({ provider: row.id, order: row.accounts.map((one) => one.id) }));
  return { providers, keys, accounts: rows };
}
