// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// The shape bb 0.49.0 validates a provider's model/list answer against,
// hand-mirrored because this suite runs on a bare node with no dependencies:
//   packages/domain/src/provider-types.ts:17-21  modelReasoningEffortSchema
//   packages/domain/src/provider-types.ts:34-45  availableModelSchema
//   packages/domain/src/thread-provider-state.ts:28-31
//                                                threadProviderModelCatalogStateSchema
// bb validates the answer when the catalog loads, and a payload it refuses
// leaves the plugin reporting status running with no model a tenant can pick
// (the r3 HIGH 2: supportedReasoningEfforts was ["none"], a string array, and
// bb answered "Invalid input: expected object, received string"). The fold
// that added this file proved the same payload against the real bb-app
// 0.49.0: `bb provider models pi-durable --json` lists the model.
//
// Only the load-bearing fields are checked: bb's zod objects strip unknown
// keys, so an extra field is not an error here either.
//
// bb's DEFAULT reasoning level (D6, A14). bb's create-thread path falls back to
// DEFAULT_REASONING_LEVEL when the project has no remembered default
// (server/dist/start-server.js:73304; the constant is set to "medium" at
// :73495), and validateProviderReasoningLevel (:73878) refuses a level the
// provider does not declare:
//   400 "Provider <id> does not support <level> reasoning level. Supported
//   reasoning levels: <declared>."
// A fresh project can never have a remembered default -- bb writes it only after
// a successful create (:73501, :73575) -- and the composer cannot make the level
// explicit (its only option is the declared one, already selected), so the
// provider's declared set MUST contain bb's default or every fresh slice's first
// chat is a 400. The declared set is also validated against bb's allowed levels
// (PLUGIN_PROVIDER_REASONING_LEVEL_VALUES, :66386-66395) and must be a non-empty
// list (:64822-64828).
//
// Read from the pinned bundle, not guessed: the bb-app 0.49.0 tarball the role's
// lockfile pins ships server/dist/start-server.js with sha256
// 2122137d608903bd907d4353ee95e24d878fcb24ee1f853b489fb584280db413. Point
// PC_BB_START_SERVER at that file and the models case re-reads the constant from
// it instead of trusting this line.
import { readFileSync } from "node:fs";

export const BB_DEFAULT_REASONING_LEVEL = "medium";

export function bundleDefaultReasoningLevel(path: any = undefined) {
  const match = /DEFAULT_REASONING_LEVEL\s*=\s*"([a-z]+)"/.exec(readFileSync(path, "utf8"));
  return match ? match[1] : null;
}

export function validateReasoningLevels(levels: any, defaultLevel = BB_DEFAULT_REASONING_LEVEL) {
  const problems = [];
  if (!Array.isArray(levels) || levels.length === 0) {
    problems.push("$: expected a non-empty array of reasoning levels");
    return problems;
  }
  if (!levels.includes(defaultLevel)) {
    problems.push("$: bb's default level " + defaultLevel + " is not declared (declared: " + levels.join(", ") + ")");
  }
  return problems;
}

function typeOf(value: any = undefined) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function nonEmptyString(value: any = undefined) {
  return typeof value === "string" && value.length > 0;
}

function effortProblems(effort: any = undefined, path: any = undefined) {
  const problems = [];
  if (typeOf(effort) !== "object") {
    problems.push(path + ": expected an object {reasoningEffort, description}, got " + typeOf(effort));
    return problems;
  }
  if (!nonEmptyString(effort.reasoningEffort)) problems.push(path + ".reasoningEffort: expected a non-empty string");
  if (typeof effort.description !== "string") problems.push(path + ".description: required string");
  if (effort.label !== undefined && !nonEmptyString(effort.label)) problems.push(path + ".label: expected a non-empty string");
  return problems;
}

function modelProblems(model: any = undefined, path: any = undefined) {
  const problems = [];
  if (typeOf(model) !== "object") {
    problems.push(path + ": expected an object, got " + typeOf(model));
    return problems;
  }
  for (const field of ["id", "model", "displayName", "description"]) {
    if (typeof model[field] !== "string") problems.push(path + "." + field + ": required string");
  }
  if (!nonEmptyString(model.defaultReasoningEffort)) problems.push(path + ".defaultReasoningEffort: expected a non-empty string");
  if (typeof model.isDefault !== "boolean") problems.push(path + ".isDefault: required boolean");
  if (model.reasoningDiscovery !== undefined && !["unknown", "known"].includes(model.reasoningDiscovery)) {
    problems.push(path + ".reasoningDiscovery: expected 'unknown' or 'known'");
  }
  if (!Array.isArray(model.supportedReasoningEfforts)) {
    problems.push(path + ".supportedReasoningEfforts: expected an array");
  } else {
    model.supportedReasoningEfforts.forEach((effort: any, index: any) => {
      problems.push(...effortProblems(effort, path + ".supportedReasoningEfforts[" + index + "]"));
    });
  }
  if (model.supportedServiceTiers !== undefined && !Array.isArray(model.supportedServiceTiers)) {
    problems.push(path + ".supportedServiceTiers: expected an array");
  }
  return problems;
}

// validateModelCatalog returns the problems bb's schemas would report; an
// empty list means bb accepts the answer.
export function validateModelCatalog(payload: any = undefined) {
  if (typeOf(payload) !== "object") return ["$: expected an object, got " + typeOf(payload)];
  const problems = [];
  for (const field of ["models", "selectedOnlyModels"]) {
    if (!Array.isArray(payload[field])) {
      problems.push("$." + field + ": expected an array, got " + typeOf(payload[field]));
      continue;
    }
    if (payload[field].length > 1000) problems.push("$." + field + ": more than 1000 entries");
    payload[field].forEach((model, index) => problems.push(...modelProblems(model, "$." + field + "[" + index + "]")));
  }
  return problems;
}
