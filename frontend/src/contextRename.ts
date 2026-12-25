/** Context of "Name (Context)": the last bracketed part without nested brackets ("" if there is none). Same rule as the backend. */
export function cardContextOf(name: string): string {
  const match = name.match(/\(([^()]*)\)\s*$/);
  return (match?.[1] ?? "").trim();
}

/** A typed context: spaces collapsed, one pair of wrapping brackets accepted ("(Zelda)" -> "Zelda"). */
export function cleanContextInput(text: string): string {
  const collapsed = text.trim().replace(/\s+/g, " ");
  return collapsed.startsWith("(") && collapsed.endsWith(")") ? collapsed.slice(1, -1).trim() : collapsed;
}

/** "Link (Zelda)" + "TLoZ" -> "Link (TLoZ)". */
export function withContext(name: string, context: string): string {
  const match = name.match(/\(([^()]*)\)\s*$/);
  const base = (match ? name.slice(0, match.index) : name).trimEnd();
  return base ? `${base} (${context})` : `(${context})`;
}

/** Why a typed context cannot be used, or "" when it is fine. */
export function contextInputProblem(text: string): string {
  const cleaned = cleanContextInput(text);
  if (!cleaned) return "The context name cannot be blank.";
  if (/[()]/.test(cleaned)) return "The context name cannot contain brackets.";
  return "";
}

/** The [old name, new name] pairs a context rename gives, for the cards in `names` (board and TODO). */
export function contextRenames(names: string[], oldContext: string, newContext: string): [string, string][] {
  const next = cleanContextInput(newContext);
  return names
    .filter((name) => name && cardContextOf(name) === oldContext)
    .map((name): [string, string] => [name, withContext(name, next)])
    .filter(([from, to]) => from !== to);
}
