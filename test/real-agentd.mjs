// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Pier Carlo Cadoppi
// The real-binary contract test for bb-plugin-provider-pi-durable — a SKIPPED STUB, not
// a driver.
//
// What this file is: an env tripwire. Unset, it prints one SKIP line and exits
// 0; set, it exits 2 so a CI step that believes it is running a real-binary
// test cannot be silently green. It drives nothing.
//
// Why it is a stub: the pc-agent/1 daemon is not part of this repository, so a
// checkout here has no socket to drive. Everything this row proves today runs
// against test/fakes.mjs, the scripted stand-in; the driver lands when a daemon
// binary is available to point it at.
//
// The later step is to replace this file with a driver of the same bridge cases
// the suite runs — thread/start, turn/start, duplicate requestId, interrupt —
// against the daemon's own socket:
//
//   PC_AGENTD_REAL=/run/pc-agent/agent.sock node test/real-agentd.mjs
if (process.env.PC_AGENTD_REAL === undefined) {
  console.log("SKIP real-agentd: a skipped stub — no pc-agentd binary is available on this checkout, so there is no socket to drive yet");
  process.exit(0);
}
console.error("FAIL real-agentd: this is a stub, not a driver; the real-binary contract test is owed once a pc-agentd binary is available");
process.exit(2);
