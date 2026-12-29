// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// Sign-ins (Claude, ChatGPT, GitHub Copilot) kept by the secret gate, instead of the model relay.
//
// The gate asks the provider and the secrets broker keeps the tokens (pc-tenant gate/internal/signin/door.go). No answer
// to this side carries one. A finished sign-in is OFF until the person says yes with their passkey, on the broker's page.
//
// PC_SIGNINS_SOCKET names the door. Unset, sign-ins are the relay's while there is one, and the gate's own door's without
// it (relayoff.ts): nobody else can make one there.
// Pi Roam's Accounts screen does the same (pc-tenant slice_piroam/files/plugins/pc-accounts/gate.ts).
import { request } from "node:http";
import { connect } from "node:net";
import { relayOff } from "./relayoff.ts";

/** Where every gate has its door (pc-tenant slice_egress_gate, pc-egress-net). */
const GATE_DOOR = "/run/pc-egress-gate/signins.sock";
/** The gate's door now, "" where sign-ins are the relay's. */
export const doorSocket = () => process.env.PC_SIGNINS_SOCKET || (relayOff() ? GATE_DOOR : "");
const brokerSocket = () => process.env.PC_SECRETS_ADMIN_SOCKET || "/run/pc-secrets/admin.sock";
const MAX_ANSWER = 64 * 1024;
const READ_MS = 5000;
const BROKER_MS = 20000;
/** The gate asks the provider while this waits: two requests of 30 s at most, and the broker's write. */
export const EXCHANGE_MS = 75000;
/** The longest account the gate takes (start.go, maxAccount). */
export const MAX_ACCOUNT = 40;

const SILENT = "Your piercloud did not answer about its sign-ins. Try again in a moment.";
const TAKEN = "There is already an account with this name.";

/** One stored sign-in (start.go, Kept): its account, whose it is, its name in Secrets, whether the person said yes to
 * it, and whether the provider ended it. */
export type Kept = { provider: string; id: string; person: string; secret: string; on: boolean; ended: boolean };

export function onGate(): boolean {
  return doorSocket() !== "";
}

function sentence(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 400) : "";
}

/** One request to the gate's door. A refusal is the gate's own sentence, and `unknown` is a sign-in it doesn't hold.
 * `socketPath`: the door a sign-in was started at, so its code goes there also when the switch file has gone since. */
export function door(method: string, path: string, body: unknown = undefined, timeout = READ_MS, socketPath = doorSocket()): Promise<any> {
  // Node takes an empty path as localhost's port 80, and a sign-in code must never go there.
  if (socketPath === "") return Promise.reject(new Error(SILENT));
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), "utf8");
    const silent = () => reject(new Error(SILENT));
    const req = request({
      socketPath, path, method, timeout,
      headers: payload === null ? {} : { "Content-Type": "application/json", "Content-Length": String(payload.length) },
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_ANSWER) { req.destroy(); return; }
        chunks.push(chunk);
      });
      res.on("close", silent);
      res.on("end", () => {
        let doc: any = null;
        try { doc = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* silent, below */ }
        if (doc === null || typeof doc !== "object") silent();
        else if (res.statusCode === 200) resolve(doc);
        else reject(Object.assign(new Error(sentence(doc.error) || SILENT), { unknown: res.statusCode === 404 }));
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", silent);
    req.end(payload ?? undefined);
  });
}

/** Every stored sign-in. A row this build can't read is no answer: half a list would hide an account. */
export async function kept(socketPath = doorSocket()): Promise<Kept[]> {
  const answer = await door("GET", "/v1/signins", undefined, READ_MS, socketPath);
  if (!Array.isArray(answer.signins)) throw new Error(SILENT);
  return answer.signins.map((one: any) => {
    const strings = [one?.provider, one?.id, one?.secret].every((value) => typeof value === "string" && value !== "");
    if (!strings || typeof one.on !== "boolean" || typeof one.ended !== "boolean") throw new Error(SILENT);
    return { provider: one.provider, id: one.id, secret: one.secret, on: one.on, ended: one.ended, person: sentence(one.account) };
  });
}

/** One request to the secrets broker: one JSON line each way. */
function broker(ask: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(brokerSocket());
    let text = "";
    const silent = () => { socket.destroy(); reject(new Error(SILENT)); };
    const timer = setTimeout(silent, BROKER_MS);
    socket.on("close", () => { clearTimeout(timer); silent(); });
    socket.on("error", silent);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(JSON.stringify(ask) + "\n"));
    socket.on("data", (chunk) => {
      text += chunk;
      if (text.length > MAX_ANSWER) { silent(); return; }
      const end = text.indexOf("\n");
      if (end === -1) return;
      let answer: any = null;
      try { answer = JSON.parse(text.slice(0, end)); } catch { /* silent, below */ }
      if (answer?.ok === true) resolve(answer);
      else reject(new Error(sentence(answer?.message) || SILENT));
      socket.destroy();
    });
  });
}

/** The page where the person says yes to one sign-in; "" when it is on already. */
export async function askYes(secret: string): Promise<string> {
  const answer = await broker({ op: "allow", name: secret, mode: "standing" });
  if (answer.state !== "asks") return "";
  if (typeof answer.page === "string" && /^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(answer.page)) return answer.page;
  throw new Error("Your piercloud did not say where to confirm this. Try again.");
}

export async function drop(secret: string): Promise<void> {
  await broker({ op: "delete", name: secret });
}

/** The number in an account id: "anthropic" is 1, "anthropic-3-work" is 3. */
function numberOf(id: string, provider: string): number {
  return Number(/^-([1-9][0-9]*)/.exec(id.slice(provider.length))?.[1] ?? 1);
}

export function nicknameOf(one: Kept): string {
  return one.id.slice(one.provider.length).replace(/^-[0-9]+-?/, "");
}

/** The id a new account gets, by the relay's own rule (store.go, SetAccount): the first free number, unless the name
 * brings its own ("9-dev2"), then the name. */
export function newAccount(provider: string, nickname: string, taken: ReadonlySet<string>): string {
  const own = /^([1-9][0-9]*)(?:-(.+))?$/.exec(nickname);
  const name = own === null ? nickname : own[2] ?? "";
  const numbers = new Set([...taken]
    .filter((id) => id === provider || (id.startsWith(provider) && /^-[0-9]/.test(id.slice(provider.length))))
    .map((id) => numberOf(id, provider)));
  let number = own === null ? 1 : Number(own[1]);
  while (own === null && numbers.has(number)) number += 1;
  const id = name === "" ? (number === 1 ? provider : provider + "-" + number) : provider + "-" + number + "-" + name;
  if (taken.has(id)) throw new Error(TAKEN);
  return id;
}

/** The relay's status with the gate's sign-ins in it, so one list draws both (accounts.ts, accountRows). One the relay
 * has too is the gate's: that is the one a chat uses. */
export function withKept(status: any, list: readonly Kept[]): any {
  const held: any[] = Array.isArray(status?.keys) ? status.keys : [];
  const accounts: any[] | undefined = Array.isArray(status?.accounts) ? status.accounts : undefined;
  const rows = new Set((accounts ?? []).map((entry) => entry?.provider));
  const mine = list.map((one) => ({
    provider: one.id, slot: one.provider, nickname: nicknameOf(one), number: numberOf(one.id, one.provider),
    auth: "subscription", budget: "plan", account: one.person,
    servable: one.on && !one.ended, confirm: !one.on && !one.ended,
  }));
  return {
    ...status,
    keys: [...held.filter((entry) => !list.some((one) => one.id === entry?.provider)), ...mine],
    ...(accounts === undefined ? {} : {
      accounts: [...accounts, ...[...new Set(list.map((one) => one.provider))].filter((id) => !rows.has(id)).map((provider) => ({ provider }))],
    }),
  };
}

/** The relay's status, where "no key is set" would be wrong because a sign-in on the gate answers. `waiting`: one is
 * stored and still needs the person's passkey. */
export async function withSignIn(status: any): Promise<any> {
  if (!onGate() || status === null || typeof status !== "object" || status.key_set === true) return status;
  const list = (await kept().catch(() => [])).filter((entry) => !entry.ended);
  const one = list.find((entry) => entry.on);
  return one === undefined ? { ...status, waiting: list.length > 0 }
    : { ...status, key_set: true, provider: one.provider, auth: "subscription", account: one.person, reason: "", last_upstream_status: 0 };
}
