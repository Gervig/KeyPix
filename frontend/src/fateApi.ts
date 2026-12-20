import { API } from "./boardApi";
import type { FateGame, FateSlot } from "./fateLogic";

export type FateGameDraft = { title: string; description: string; slots: FateSlot[] };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}/api/v1/fate/games${path}`, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    throw new Error("Could not reach the server");
  }
  if (!response.ok) {
    let detail = `Request failed with status ${response.status}`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail) && body.detail[0]?.msg) detail = String(body.detail[0].msg);
    } catch { /* keep the generic message */ }
    throw new Error(detail);
  }
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}

export const listFateGames = () => request<FateGame[]>("");
export const createFateGame = (draft: FateGameDraft) => request<FateGame>("", { method: "POST", body: JSON.stringify(draft) });
export const updateFateGame = (id: string, draft: FateGameDraft) => request<FateGame>(`/${id}`, { method: "PUT", body: JSON.stringify(draft) });
export const deleteFateGame = (id: string) => request<void>(`/${id}`, { method: "DELETE" });
