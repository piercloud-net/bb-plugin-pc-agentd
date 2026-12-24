// --- a provider row, in the owner's words (lane classifier-models, 2026-12-18)
//
// One row means a handful of facts to a person, and the sentences below are THE
// place they are spelled: the agent's card (ModelRouteCard, below) and the Models
// form's editor both render them, from the same view object (server.ts's
// providerRowView), so the tenant reads exactly the same words whether an agent
// asked or they did. Nothing here can carry a key: the view has no field for one.
//
// The egress line is first and it is the point of the card: approving a row adds
// a destination this piercloud sends the person's key to.
export function providerSummaryLines(view: any = undefined) {
  if (view === null || typeof view !== "object") return [];
  const host = typeof view.host === "string" ? view.host : "";
  const upstream = typeof view.upstream === "string" ? view.upstream : "";
  const scheme = typeof view.scheme === "string" ? view.scheme : "";
  const path = typeof view.path === "string" ? view.path : "";
  const lines = [];
  // Verbatim, and the reason the card exists. An edit that keeps the destination
  // is not new egress, and says so.
  lines.push(view.starts_sending === false
    ? "Your piercloud already sends requests to " + host
    : "Your piercloud will start sending requests to " + host);
  lines.push("Upstream: " + (scheme === "" ? upstream : scheme + "://" + host + path));
  if (scheme !== "" && scheme !== "https") {
    lines.push("This row is local to your piercloud, so it may speak plain " + scheme + ".");
  }
  if (typeof view.api === "string" && view.api !== "") lines.push("Wire kind: " + view.api);
  lines.push(view.role === "classifier"
    ? "Role: Classifier: a row that only answers classification. Keying it does not change the chat model your conversations run on."
    : "Role: Chat: the row your conversations run on.");
  const header = typeof view.auth_header === "string" ? view.auth_header : "";
  const prefix = typeof view.auth_prefix === "string" ? view.auth_prefix : "";
  lines.push("Key header: " + (header === ""
    ? "none: this row takes no key"
    : header + (prefix === "" ? ", with no prefix" : ", with the prefix " + JSON.stringify(prefix))));
  const models = Array.isArray(view.models) ? view.models.filter((id: any) => typeof id === "string") : [];
  if (models.length > 0) lines.push("Models: " + models.join(", "));
  const headers = Array.isArray(view.headers) ? view.headers : [];
  if (headers.length > 0) {
    lines.push("Extra headers: " + headers
      .filter((entry: any) => entry !== null && typeof entry === "object")
      .map((entry: any) => String(entry.name) + ": " + String(entry.value))
      .join(", "));
  }
  lines.push("Key name: " + String(view.key_name ?? "") + (view.holds_key === true ? " (a key is held)" : " (no key is set)"));
  if (view.clears_key === true) {
    lines.push("Your saved key for this provider will be removed, because it would now go somewhere else");
  }
  if (view.account_required === true) {
    lines.push("You will enter its account id with the key");
  }
  return lines;
}
