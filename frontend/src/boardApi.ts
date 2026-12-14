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
        migrateLocalTodos(next);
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
    saveLayout: saveLayoutAndReload,
  };
}
