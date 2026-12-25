export type ContextSortKey = "amount" | "percentage" | "alphabetical";
/** "high" is the default direction of every sort: most cards, highest percentage, A to Z (green arrow up). "low" is the reverse (red arrow down). */
export type ContextSortDirection = "high" | "low";

export const CONTEXT_SORT_LABELS: Record<ContextSortKey, string> = {
  amount: "Amount of cards",
  percentage: "Percentage",
  alphabetical: "Alphabetically",
};

export type ContextSortItem = { name: string; total: number; onBoard: number };

/** Share of the group's cards that is on the board, rounded to a whole percent like the one shown on the group row. */
export function boardPercent(item: { total: number; onBoard: number }): number {
  return item.total ? Math.round((item.onBoard / item.total) * 100) : 0;
}

export function compareContexts(a: ContextSortItem, b: ContextSortItem, key: ContextSortKey, direction: ContextSortDirection): number {
  let primary = 0;
  if (key === "amount") primary = b.total - a.total; // most cards first
  else if (key === "percentage") primary = (b.total ? b.onBoard / b.total : 0) - (a.total ? a.onBoard / a.total : 0); // highest share first
  else primary = a.name.localeCompare(b.name); // A to Z
  if (direction === "low") primary = -primary;
  return primary || a.name.localeCompare(b.name);
}
