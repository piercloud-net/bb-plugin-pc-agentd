// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
import { statSync } from "node:fs";

// THE SWITCH (pc-tenant's slice_agent_model_relay_off): while this file is there the
// piercloud runs WITHOUT the model relay, the secret gate keeps the keys and the
// accounts, and nothing in this plugin may call the relay's socket. Every relay call
// goes through server.ts's adminRequest, so that one guard is what makes "no call" structural;
// the reads a page draws (model.status, provider.list) answer the gate's facts
// instead, and the card says where a key is set now.
export function relayOff(): boolean {
  try {
    statSync(process.env.PC_MODEL_RELAY_OFF_FILE || "/etc/pc/model-relay-off");
    return true;
  } catch {
    return false;
  }
}
