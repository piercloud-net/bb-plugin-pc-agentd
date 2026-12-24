// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// THE INSTALL DOOR, FROM THE HOST ARTIFACT (node:net).
//
// pc-acts is one root service of the slice (pc-tenant ansible/roles/slice_piroam/files/pc-acts) that admits the app
// servers of this piercloud and nobody else: it reads from npm what a yes would install, and after the yes it
// installs exactly those bytes through the one path every approved package takes. It reads the answered record in
// the approval queue ITSELF, as root, so nothing here names a person and nothing here can make itself a yes.
//
// THE SAME DOOR SERVES BOTH APPS' PACKAGE CARDS. Pi Roam's card asks these two ops (pc-tenant
// plugins/pc-approvals/packages.ts); this is the second caller, not a second door.
//
// WHY ONLY THE HOST ARTIFACT MAY CALL IT. The socket's group is pc-acts-door, which pc-bb is in and pc-agent is not,
// and the door's own list names pc-bb with "package-check,package-install" and nothing else. So this file is
// imported by host.ts alone.
//
// A REFUSAL IS AN ANSWER, NEVER A THROW: no socket at all (an older piercloud), one that refuses this user, one
// that does not answer, and one that says no all come back as an object with `ok: false` and a code, which is the
// sentence the card and the agent read.
import { connect } from "node:net";

/** The frame cap pc-acts itself holds (MAX_FRAME): a client that writes more is refused there. */
const MAX_FRAME = 4096;

/** One look is bounded by the registry's own 30 s and an install by the helper's 600 s, with a margin on either
 *  side: a door that never answers is a refusal, not a thread waiting all afternoon. Pi Roam's card uses the same
 *  two numbers. */
export const CHECK_MS = 90_000;
export const INSTALL_MS = 1_400_000;

/** The socket this process dials: /run/pc-acts/sock on a slice; PC_ACTS_SOCKET is the sandbox's seam (the same
 *  variable Pi Roam's card reads). */
export function actsPath(env: NodeJS.ProcessEnv = process.env): string {
  const named = env.PC_ACTS_SOCKET;
  return named === undefined || named === "" ? "/run/pc-acts/sock" : named;
}

/** One frame, one answer: the door's own JSON object, or a refusal this half composes. */
export function askActs(
  frame: Readonly<Record<string, unknown>>,
  path = actsPath(),
  { timeoutMs = CHECK_MS, maxFrame = MAX_FRAME }: { readonly timeoutMs?: number; readonly maxFrame?: number } = {},
): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    let socket: any;
    let buffer = "";
    let done = false;
    const finish = (answer: Record<string, any>) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(answer);
    };
    try {
      socket = connect(path);
    } catch {
      resolve({ ok: false, code: "no_door" });
      return;
    }
    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => finish({ ok: false, code: "door_down", detail: "no answer in time" }));
    socket.on("error", (error: { code?: string }) => {
      // THE ERRNO IS THE ANSWER (Pi Roam's door learned the same on a real slice, 2026-12-23): a socket that
      // refuses this user is a service that IS there and answered the kernel's own refusal, which is a different
      // fact from one that is not there at all, and a person can act on both differently.
      const errno = String(error?.code ?? "");
      if (errno === "EACCES" || errno === "EPERM") {
        finish({ ok: false, code: "door_refused", detail: errno });
        return;
      }
      if (errno === "ENOENT" || errno === "ECONNREFUSED") {
        finish({ ok: false, code: "no_door", detail: errno });
        return;
      }
      finish({ ok: false, code: "door_down", detail: errno === "" ? "no answer" : errno });
    });
    socket.on("data", (chunk: any) => {
      buffer += String(chunk);
      if (buffer.length > maxFrame) return finish({ ok: false, code: "door_down", detail: "answered more than a frame" });
      const line = buffer.indexOf("\n");
      if (line === -1) return;
      try {
        const parsed = JSON.parse(buffer.slice(0, line));
        finish(typeof parsed === "object" && parsed !== null ? parsed : { ok: false, code: "door_down", detail: "not an answer" });
      } catch {
        finish({ ok: false, code: "door_down", detail: "answered something that is not JSON" });
      }
    });
    socket.on("close", () => finish({ ok: false, code: "door_down", detail: "closed without an answer" }));
    socket.on("connect", () => socket.write(JSON.stringify(frame) + "\n"));
  });
}

/** Exactly what a yes would install, or why it can't: asked BEFORE the card, so a person is never shown a question
 *  whose yes nothing could carry out. */
export function checkPackage(source: string, path = actsPath()): Promise<Record<string, any>> {
  return askActs({ op: "package-check", source }, path, { timeoutMs: CHECK_MS });
}

/** After the yes. The record names what to install; pc-acts read it from the queue itself, and a second call for
 *  the same record installs nothing twice. */
export function installPackage(record: string, path = actsPath()): Promise<Record<string, any>> {
  return askActs({ op: "package-install", record }, path, { timeoutMs: INSTALL_MS });
}
