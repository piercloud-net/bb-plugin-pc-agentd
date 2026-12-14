// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The real-binary contract test for provider-pi-durable — a SKIPPED STUB, not
// a driver.
//
// What this file is: an env tripwire. Unset, it prints one SKIP line and exits
// 0; set, it exits 2 so a CI step that believes it is running a real-binary
// test cannot be silently green. It drives nothing.
//
// Why it is a stub: the pc-agent/1 daemon is the daemon's artifact (slice_agent /
// pc-agentd) and is not merged, so there is no socket to drive. Everything
// this row proves today runs against test/fakes.ts, the scripted stand-in.
//
// The later step (the adapter lane, after the daemon merges) is to replace this file with a
// driver of the same bridge cases the suite runs — thread/start, turn/start,
// duplicate requestId, interrupt — against the daemon's own socket:
//
//   PC_AGENTD_REAL=/run/pc-agent/agent.sock node test/real-agentd.ts
if (process.env.PC_AGENTD_REAL === undefined) {
  console.log("SKIP real-agentd: a skipped stub — the real pc-agentd binary is the daemon's merged artifact, so there is no socket to drive yet");
  process.exit(0);
}
console.error("FAIL real-agentd: this is a stub, not a driver; the real-binary contract test is owed once the daemon's pc-agentd merges (the adapter lane later step)");
process.exit(2);
