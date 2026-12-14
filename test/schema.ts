// SPDX-License-Identifier: MIT
// Copyright 2026 Pier Carlo Cadoppi
// A minimal JSON Schema validator for protocol/pc-agent-1.json: exactly the
// keywords that file uses, nothing else. No dependency, so the contract test
// runs on a bare node.
//
// validate(schema, value) returns a list of problems; an empty list means the
// value satisfies the schema.

function typeOf(value: any = undefined) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value: any = undefined, wanted: any = undefined) {
  const actual = typeOf(value);
  if (wanted === "number") return actual === "number" || actual === "integer";
  if (wanted === "integer") return actual === "integer";
  return actual === wanted;
}

export function validate(schema: any, value: any, path = "$") {
  const problems: any = [];
  if (typeof schema !== "object" || schema === null) return problems;
  if ("const" in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    problems.push(path + ": expected the constant " + JSON.stringify(schema.const) + ", got " + JSON.stringify(value));
    return problems;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((entry: any) => JSON.stringify(entry) === JSON.stringify(value))) {
    problems.push(path + ": " + JSON.stringify(value) + " is not one of " + JSON.stringify(schema.enum));
    return problems;
  }
  if (typeof schema.type === "string" && !matchesType(value, schema.type)) {
    problems.push(path + ": expected " + schema.type + ", got " + typeOf(value));
    return problems;
  }
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      problems.push(path + ": shorter than " + schema.minLength);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      problems.push(path + ": longer than " + schema.maxLength);
    }
  }
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) {
    problems.push(path + ": below the minimum " + schema.minimum);
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((entry, index) => problems.push(...validate(schema.items, entry, path + "[" + index + "]")));
  }
  if (typeOf(value) === "object") {
    const properties = schema.properties ?? {};
    for (const required of schema.required ?? []) {
      if (!(required in value)) problems.push(path + ": missing required " + required);
    }
    for (const [key, entry] of Object.entries(value) as [string, any][]) {
      if (properties[key] !== undefined) {
        problems.push(...validate(properties[key], entry, path + "." + key));
        continue;
      }
      if (schema.additionalProperties === false) {
        problems.push(path + ": unknown field " + JSON.stringify(key));
      }
    }
  }
  if (Array.isArray(schema.oneOf)) {
    const results = schema.oneOf.map((branch: any) => validate(branch, value, path));
    const passing = results.filter((problems: any) => problems.length === 0).length;
    if (passing !== 1) {
      problems.push(path + ": matches " + passing + " oneOf branches, expected exactly 1 (" + results.map((p: any) => p[0] ?? "ok").join(" | ") + ")");
    }
  }
  return problems;
}
