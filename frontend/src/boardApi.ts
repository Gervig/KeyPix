import { useEffect, useRef, useState } from "react";

export type BoardData = { grid: string[][]; todos: string[]; revision: number };

export const API = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
export const inFlightRequests = new Map<string, Promise<unknown>>();

export async function fetchJson<T>(key: string, input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const request = fetch(input, init).then(async (response) => {
    if (!response.ok) {
      let detail = `Request failed with status ${response.status}`;
      try {
        const body = await response.json();
        detail = typeof body.detail === "string" ? body.detail : body.detail?.message || detail;
      } catch {}
      throw new Error(detail);
    }
    return response.json() as Promise<T>;
  });
  inFlightRequests.set(key, request);
  request.finally(() => {
    if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
  }).catch(() => undefined);
  return request;
}

export function getBoard(): Promise<BoardData> {
  return fetchJson<BoardData>("board:get", `${API}/api/v1/board`);
}

export function saveLayout(grid: string[][], todos: string[], baseRevision: number): Promise<BoardData> {
  return fetchJson<BoardData>(`board:layout:${baseRevision}:${JSON.stringify([grid, todos])}`, `${API}/api/v1/board/layout`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grid, todos, base_revision: baseRevision }),
  });
}

export function addTodo(name: string): Promise<BoardData> {
  return fetchJson<BoardData>(`board:todo:add:${name.toLowerCase()}`, `${API}/api/v1/board/todos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function deleteTodo(name: string): Promise<BoardData> {
  return fetchJson<BoardData>(`board:todo:delete:${name.toLowerCase()}`, `${API}/api/v1/board/todos?name=${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

/** Removes one pair of brackets that wraps the whole text, e.g. "(Zelda)" -> "Zelda" but "Game (2019)" stays as it is. */
function unwrapBrackets(text: string): string {
  let result = text.trim();
  while (result.startsWith("(") && result.endsWith(")")) {
    let depth = 0;
    let wrapsAll = true;
    for (let index = 0; index < result.length; index += 1) {
      if (result[index] === "(") depth += 1;
      else if (result[index] === ")") depth -= 1;
      if (depth === 0 && index < result.length - 1) { wrapsAll = false; break; }
    }
    if (!wrapsAll) break;
    result = result.slice(1, -1).trim();
  }
  return result;
}

/** "Name" + "Context" -> "Name (Context)"; a context typed with its own wrapping brackets is accepted too. */
export function composeCardName(name: string, context: string): string {
  const cleanName = name.trim();
  const cleanContext = unwrapBrackets(context);
  return cleanContext ? `${cleanName} (${cleanContext})` : cleanName;
}

export function renameCard(name: string, newName: string): Promise<BoardData> {
  return fetchJson<BoardData>(`board:rename:${name}:${newName}`, `${API}/api/v1/board/rename`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, new_name: newName }),
  });
}

/** Bulk rename: every card of the context group `oldContext` gets `newContext` (one request, all or nothing). */
export function renameContext(oldContext: string, newContext: string): Promise<BoardData> {
  return fetchJson<BoardData>(`board:context-rename:${oldContext}:${newContext}`, `${API}/api/v1/board/contexts/rename`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ old_context: oldContext, new_context: newContext }),
  });
}

let overridesMigration: Promise<boolean> | null = null;

/** Older versions kept renamed cards only in this browser (localStorage); move them into the shared board once. */
export function migrateCardOverrides(board: BoardData): Promise<boolean> {
  if (localStorage.getItem("keypix-overrides-migrated") === "1") return Promise.resolve(false);
  if (overridesMigration) return overridesMigration;
  overridesMigration = (async () => {
    let overrides: Record<string, { name?: string; context?: string }> = {};
    try { overrides = JSON.parse(localStorage.getItem("keypix-card-overrides") || "{}"); } catch {}
    const present = new Set([...board.grid.flat(), ...board.todos].filter(Boolean));
    let changed = false;
    for (const [original, edit] of Object.entries(overrides)) {
      if (!present.has(original) || !edit?.name) continue;
      const target = composeCardName(edit.name, edit.context || "");
      if (!target || target === original) continue;
      try { await renameCard(original, target); changed = true; } catch { /* a duplicate or missing card is skipped */ }
    }
    localStorage.removeItem("keypix-card-overrides");
    localStorage.setItem("keypix-overrides-migrated", "1");
    return changed;
  })().finally(() => { overridesMigration = null; });
  return overridesMigration;
}

export function useBoard() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  async function reload() {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const next = await getBoard();
      if (id === requestId.current) {
        setBoard(next);
        setRevision(next.revision);
        setLoading(false);
        void migrateLocalTodos(next);
        void migrateCardOverrides(next).then((changed) => { if (changed && id === requestId.current) void reload(); });
      }
    } catch (exc) {
      if (id === requestId.current) {
        setError(exc instanceof Error ? exc.message : "Could not load the board");
        setLoading(false);
      }
    }
  }

  useEffect(() => { void reload(); }, []);

  async function migrateLocalTodos(next: BoardData) {
    if (localStorage.getItem("keypix-todos-migrated") === "1") return;
    let custom: string[] = [];
    let deleted: string[] = [];
    try { custom = JSON.parse(localStorage.getItem("keypix-todos") || "[]"); } catch {}
    try { deleted = JSON.parse(localStorage.getItem("keypix-deleted-todos") || "[]"); } catch {}
    for (const name of custom) {
      try { await addTodo(name); } catch {}
    }
    for (const name of deleted) {
      try { await deleteTodo(name); } catch {}
    }
    localStorage.removeItem("keypix-todos");
    localStorage.removeItem("keypix-deleted-todos");
    localStorage.setItem("keypix-todos-migrated", "1");
  }

  async function addTodoAndReload(name: string) {
    const next = await addTodo(name);
    setBoard(next);
    setRevision(next.revision);
    return next;
  }

  async function deleteTodoAndReload(name: string) {
    const next = await deleteTodo(name);
    setBoard(next);
    setRevision(next.revision);
    return next;
  }

  async function renameCardAndReload(name: string, newName: string) {
    const next = await renameCard(name, newName);
    setBoard(next);
    setRevision(next.revision);
    return next;
  }

  async function renameContextAndReload(oldContext: string, newContext: string) {
    const next = await renameContext(oldContext, newContext);
    setBoard(next);
    setRevision(next.revision);
    return next;
  }

  async function saveLayoutAndReload(grid: string[][], todos: string[], baseRevision: number) {
    const next = await saveLayout(grid, todos, baseRevision);
    setBoard(next);
    setRevision(next.revision);
    return next;
  }

  return {
    board,
    revision,
    loading,
    error,
    reload,
    addTodo: addTodoAndReload,
    deleteTodo: deleteTodoAndReload,
    renameCard: renameCardAndReload,
    renameContext: renameContextAndReload,
    saveLayout: saveLayoutAndReload,
  };
}
