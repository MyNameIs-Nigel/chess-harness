import { auth } from "./auth";
import { useEffect, useState } from "react";
import type {
  Action,
  ActionResponse,
  GameSnapshot,
  Health,
  ModelInfo,
  PlayerConfig,
} from "../shared/types";

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const access = (await auth?.getSession())?.data.session?.access_token;
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body && { "Content-Type": "application/json" }),
      ...(access && { Authorization: `Bearer ${access}` }),
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `HTTP ${res.status}`, res.status);
  return body;
}

export const api = {
  health: () => request<Health>("/api/health"),
  models: () =>
    request<{ models: ModelInfo[]; recommended: string[]; live: boolean }>("/api/models"),
  createGame: (white: PlayerConfig, black: PlayerConfig, listed = true) =>
    request<GameSnapshot>("/api/games", {
      method: "POST",
      body: JSON.stringify({ white, black, listed }),
    }),
  act: (
    id: string,
    action:
      | Action
      | { type: "advance"; version: number }
      | { type: "switch_model"; color: "w" | "b"; model: string },
  ) =>
    request<ActionResponse>(`/api/games/${id}/actions`, {
      method: "POST",
      body: JSON.stringify(action),
    }),
};

/** Live game state over SSE. EventSource reconnects on its own. */
export function useGame(id: string) {
  const [game, setLatest] = useState<GameSnapshot | null>(null);
  const [missing, setMissing] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  // HTTP responses and SSE events can arrive out of order: keep the newest.
  const setGame = (next: GameSnapshot) =>
    setLatest((prev) => (prev?.id === next.id && prev.version > next.version ? prev : next));

  useEffect(() => {
    setLatest(null);
    setMissing(false);
    if (auth) {
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      const poll = async () => {
        try {
          const snapshot = await request<GameSnapshot>(`/api/games/${id}`, {
            signal: abort.signal,
          });
          if (abort.signal.aborted) return;
          setGame(snapshot);
          setDisconnected(false);
          if (snapshot.status === "over" && !snapshot.canPlay) return;
        } catch (err) {
          if (abort.signal.aborted) return;
          if (err instanceof ApiError && (err.status === 404 || err.status === 400)) {
            setMissing(true);
            return;
          }
          setDisconnected(true);
        }
        timer = setTimeout(poll, document.hidden ? 15_000 : 2500);
      };
      void poll();
      return () => {
        abort.abort();
        clearTimeout(timer);
      };
    }
    const source = new EventSource(`/api/games/${id}/stream`);
    source.addEventListener("snapshot", (e) =>
      setGame(JSON.parse((e as MessageEvent<string>).data)),
    );
    source.onerror = () => {
      // A 404 closes the stream for good; a dropped connection retries.
      if (source.readyState === EventSource.CLOSED) setMissing(true);
    };
    return () => source.close();
  }, [id]);

  return { game, missing, disconnected, setGame };
}

/** Minimal hash router: "#/game/<id>" or the setup screen. */
export function useHashRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  const gameId = /^#\/game\/([\w-]+)/.exec(hash)?.[1] ?? null;
  return { gameId, go: (path: string) => (location.hash = path) };
}
