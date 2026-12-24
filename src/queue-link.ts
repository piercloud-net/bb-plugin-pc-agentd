// The connection to pc-agentd that asks its queue of questions. A card that is up asks every second and an open page every
// five, and each new connection costs the daemon a read of every chat it holds: so this one stays open while it is asked.
import { connect } from "node:net";

const ANSWER_MS = 5000;
const IDLE_MS = 30_000;
const MAX_FRAME = 1024 * 1024;

type Link = { over: boolean; ready: Promise<boolean>; ask: (frame: any) => Promise<any> };

function openLink(path: string): Link {
  const socket = connect(path);
  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: any }>();
  let buffer = Buffer.alloc(0);
  let next = 1;
  let idle: any;
  const end = (why: string) => {
    link.over = true;
    clearTimeout(idle);
    socket.destroy();
    for (const one of waiting.values()) {
      clearTimeout(one.timer);
      one.reject(new Error(why));
    }
    waiting.clear();
  };
  const link: Link = {
    over: false,
    ready: Promise.resolve(false),
    ask: (frame) => new Promise((resolve, reject) => {
      if (link.over) return reject(new Error("pc-agentd is away"));
      clearTimeout(idle);
      const id = next++;
      // A late answer would be read as the next one's, so a silent daemon ends the connection.
      waiting.set(id, { resolve, reject, timer: setTimeout(() => end("pc-agentd did not answer"), ANSWER_MS) });
      const body = Buffer.from(JSON.stringify({ v: "pc-agent/1", id, ...frame }), "utf8");
      const head = Buffer.alloc(4);
      head.writeUInt32BE(body.length, 0);
      socket.write(Buffer.concat([head, body]));
    }),
  };
  socket.on("error", () => end("pc-agentd is away"));
  socket.on("close", () => end("pc-agentd closed the connection"));
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const size = buffer.readUInt32BE(0);
      if (size > MAX_FRAME) return end("pc-agentd sent a frame that is too big");
      if (buffer.length < 4 + size) return;
      let frame: any = null;
      try { frame = JSON.parse(buffer.subarray(4, 4 + size).toString("utf8")); } catch { /* answered by nobody below */ }
      buffer = buffer.subarray(4 + size);
      const one = waiting.get(frame?.id);
      if (one === undefined) continue; // the daemon also tells every client about new chats
      waiting.delete(frame.id);
      clearTimeout(one.timer);
      if (frame.ok === true) one.resolve(frame.result);
      else if (["unknown-op", "not-found", "bad-frame"].includes(frame.error?.code)) one.resolve(null);
      else one.reject(new Error("pc-agentd refused: " + String(frame.error?.code ?? "unknown")));
      if (waiting.size === 0) {
        clearTimeout(idle);
        idle = setTimeout(() => end("idle"), IDLE_MS);
        idle.unref?.();
      }
    }
  });
  link.ready = link.ask({ op: "hello" }).then((hello) => {
    if (hello?.proto !== 1) throw new Error("pc-agentd speaks another version");
    return Array.isArray(hello.features) && hello.features.includes("question");
  });
  link.ready.catch(() => undefined);
  return link;
}

/** Asks the daemon at `path`. null: it has no queue, or no chat by that name. It throws when the daemon is away or refuses. */
export function queueCaller(path: string): (op: string, params: any) => Promise<any> {
  let link: Link | null = null;
  return async (op, params) => {
    if (link === null || link.over) link = openLink(path);
    const mine = link;
    return (await mine.ready) ? mine.ask({ ...params, op }) : null;
  };
}
