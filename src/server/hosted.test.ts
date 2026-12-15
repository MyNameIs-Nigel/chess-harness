import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { GameSnapshot } from "../shared/types";
import { createHostedApp } from "./hosted";

const database = process.env.CHESS_TEST_DATABASE_URL;
const owner = "00000000-0000-4000-8000-000000000001";
const admin = "00000000-0000-4000-8000-000000000002";
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: (token: string) => ({
        data: token === owner || token === admin ? { claims: { sub: token } } : null,
      }),
    },
  }),
}));

const env = {
  DATABASE_URL: database,
  VITE_SUPABASE_URL: "https://supabase.example",
  VITE_SUPABASE_ANON_KEY: "test-key",
  ADMIN_USER_IDS: admin,
  OPENROUTER_API_KEY: "mock-key",
  OPENROUTER_MONTHLY_BUDGET: "1",
  CHESS_ROUTER_SPARE_KEY: "mock-spare-key",
  CHESS_ROUTERS: JSON.stringify([
    {
      id: "spare",
      url: "https://spare.example/v1",
      keyEnv: "CHESS_ROUTER_SPARE_KEY",
      models: [
        { id: "free", promptPrice: 0, completionPrice: 0 },
        { id: "paid", promptPrice: 0.1, completionPrice: 0.5 },
      ],
    },
  ]),
};
const bot = (model: string) => ({ kind: "llm", model });
const human = { kind: "human" };
let upstreamCalls = 0;
function upstream() {
  upstreamCalls = 0;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.endsWith("/models"))
      return Response.json({
        data: [
          {
            id: "spare/free:free",
            pricing: { prompt: "0", completion: "0" },
            supported_parameters: ["tools"],
          },
        ],
      });
    upstreamCalls++;
    if (input.includes("openrouter"))
      return Response.json({ error: { message: "OpenRouter is down" } }, { status: 503 });
    const body = JSON.parse(String(init?.body));
    const message = body.tools
      ? {
          tool_calls: [{ id: "move", function: { name: "make_move", arguments: '{"move":"e5"}' } }],
        }
      : { content: "Good game." };
    return Response.json({ choices: [{ message }], usage: { total_tokens: 50 } });
  });
}
function client(app: ReturnType<typeof createHostedApp>, token?: string) {
  return (path: string, body?: object, method?: string) =>
    app.request(path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body && { "Content-Type": "application/json" }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
}

describe.skipIf(!database)("hosted game routes using disposable PostgreSQL", () => {
  beforeAll(async () => {
    const db = postgres(database!);
    try {
      await db.unsafe(
        "create schema if not exists auth; create table if not exists auth.users (id uuid primary key)",
      );
      await db`insert into auth.users values (${owner}), (${admin}) on conflict do nothing`;
      await db.unsafe(await readFile(new URL("../../supabase/schemas/chess.sql", import.meta.url), "utf8"));
    } finally {
      await db.end();
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  it("persists a game across server instances, protects its transcript and switches routers", async () => {
    upstream();
    const app = createHostedApp(env);
    const player = client(app, owner);
    const viewer = client(app);
    expect(
      (await viewer("/api/games", { white: human, black: bot("spare/free:free") })).status,
    ).toBe(401);
    const created = await player("/api/games", { white: human, black: bot("spare/free:free") });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as GameSnapshot;
    const path = `/api/games/${id}`;
    expect((await client(app, admin)(`${path}/actions`, { type: "resign" })).status).toBe(404);
    const reply = await player(`${path}/actions`, { type: "move", move: "e4" });
    const { snapshot } = (await reply.json()) as { snapshot: GameSnapshot };
    const second = createHostedApp(env);
    const resumed = client(second, owner);
    const advance = async (version: number) =>
      (
        await (
          await resumed(`${path}/actions`, {
            type: "advance",
            version,
          })
        ).json()
      ).snapshot as GameSnapshot;
    const stalled = await advance(snapshot.version);
    expect(stalled.error).toContain("OpenRouter is down");
    const switched = await resumed(`${path}/actions`, {
      type: "switch_model",
      color: "b",
      model: "spare:free",
    });
    expect(switched.status).toBe(200);
    const next = await advance((await switched.json()).snapshot.version);
    expect(next.moves.map((move) => move.san)).toEqual(["e4", "e5"]);
    await advance(snapshot.version);
    expect(upstreamCalls).toBe(2);

    const over = await resumed(`${path}/actions`, { type: "resign" });
    expect((await over.json()).snapshot.chat.at(-1)?.text).toBe("Good game.");
    await resumed(`${path}/actions`, { type: "chat", text: "Well played" });
    const transcript = (await (await resumed(path)).json()).chat;
    expect(transcript).toHaveLength(3);
    expect(transcript.at(-1)).toMatchObject({ speaker: "spare:free", text: "Good game." });
    const share = await (await viewer(path)).json();
    expect(share).toMatchObject({ canPlay: false, chat: [], mind: [], status: "over" });
  });

  it("enforces per-role policies and denies paid requests above the monthly allowance", async () => {
    upstream();
    const app = createHostedApp(env);
    const player = client(app, owner);
    const manage = client(app, admin);
    await player("/api/account");
    expect((await player("/api/admin/models")).status).toBe(403);
    expect(
      (
        await manage(
          "/api/admin/models",
          { model: "spare:paid", guest: true, trusted: true },
          "PUT",
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await manage(
          "/api/admin/models",
          { model: "spare:paid", guest: false, trusted: true },
          "PUT",
        )
      ).status,
    ).toBe(200);
    expect((await player("/api/games", { white: bot("spare:paid"), black: human })).status).toBe(
      400,
    );
    expect(
      (
        await manage(
          `/api/admin/accounts/${owner}`,
          { role: "trusted", monthlyBudget: 0.000001 },
          "PUT",
        )
      ).status,
    ).toBe(200);
    const created = await player("/api/games", {
      white: bot("spare:paid"),
      black: human,
      listed: false,
    });
    expect(created.status).toBe(201);
    const { id, version } = (await created.json()) as GameSnapshot;
    const action = await player(`/api/games/${id}/actions`, { type: "advance", version });
    expect((await action.json()).snapshot.error).toContain("monthly model budget");
    expect(upstreamCalls).toBe(0);
    const lobby = await (await client(app)("/api/games")).json();
    expect(lobby.some((game: { id: string }) => game.id === id)).toBe(false);
  });
});
