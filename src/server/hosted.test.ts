import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FREE_MODEL_ID, type GameSnapshot } from "../shared/types";
import { createHostedApp } from "./hosted";

const database = process.env.CHESS_TEST_DATABASE_URL;
const owner = "00000000-0000-4000-8000-000000000001";
const admin = "00000000-0000-4000-8000-000000000002";
const leaver = "00000000-0000-4000-8000-000000000003";
const users = [owner, admin, leaver];
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: (token: string) => ({
        data: users.includes(token)
          ? { claims: { sub: token, user_metadata: { user_name: `user-${token.slice(-1)}` } } }
          : null,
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
let lastBody: { max_tokens?: number } = {};
function upstream() {
  upstreamCalls = 0;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.endsWith("/models"))
      return Response.json({
        data: [
          {
            id: "anthropic/claude-haiku-5.5",
            name: "Anthropic: Claude Haiku 5.5",
            pricing: { prompt: "0.0000001", completion: "0.0000005" },
            supported_parameters: ["tools"],
          },
        ],
      });
    upstreamCalls++;
    if (input.includes("openrouter"))
      return Response.json({ error: { message: "OpenRouter is down" } }, { status: 503 });
    const body = JSON.parse(String(init?.body));
    lastBody = body;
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
      for (const user of users)
        await db`insert into auth.users values (${user}) on conflict do nothing`;
      await db.unsafe(
        await readFile(new URL("../../supabase/schemas/chess.sql", import.meta.url), "utf8"),
      );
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
    expect((await viewer("/api/games", { white: human, black: bot(FREE_MODEL_ID) })).status).toBe(
      401,
    );
    const created = await player("/api/games", { white: human, black: bot(FREE_MODEL_ID) });
    expect(created.status).toBe(201);
    const { id, players } = (await created.json()) as GameSnapshot;
    expect(players.b.label).toBe("Free model");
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
    // The free router gets one quick retry.
    expect(upstreamCalls).toBe(2);
    const switched = await resumed(`${path}/actions`, {
      type: "switch_model",
      color: "b",
      model: "spare:free",
    });
    expect(switched.status).toBe(200);
    const next = await advance((await switched.json()).snapshot.version);
    expect(next.moves.map((move) => move.san)).toEqual(["e4", "e5"]);
    expect(lastBody.max_tokens).toBe(32_768);
    await advance(snapshot.version);
    expect(upstreamCalls).toBe(3);
    expect((await resumed(`${path}/actions`, { type: "abort" })).status).toBe(400);

    const over = await resumed(`${path}/actions`, { type: "resign" });
    expect((await over.json()).snapshot.chat.at(-1)?.text).toBe("Good game.");
    await resumed(`${path}/actions`, { type: "chat", text: "Well played" });
    const transcript = (await (await resumed(path)).json()).chat;
    expect(transcript).toHaveLength(3);
    expect(transcript.at(-1)).toMatchObject({ speaker: "spare:free", text: "Good game." });
    const share = await (await viewer(path)).json();
    expect(share).toMatchObject({ canPlay: false, chat: [], mind: [], status: "over" });
    // Spectators and the lobby see the owner's GitHub name; the owner sees "You".
    expect(share.players.w.label).toBe("user-1");
    expect((await (await resumed(path)).json()).players.w.label).toBe("You");
    const lobby = (await (await viewer("/api/games")).json()) as { id: string; white: string }[];
    expect(lobby.find((game) => game.id === id)).toMatchObject({
      white: "user-1",
      black: "spare:free",
    });
  });

  it("aborts a game before both sides move and hides it from the lobby", async () => {
    upstream();
    const app = createHostedApp(env);
    const player = client(app, owner);
    const created = await player("/api/games", { white: human, black: bot("spare:free") });
    const { id } = (await created.json()) as GameSnapshot;
    const aborted = await player(`/api/games/${id}/actions`, { type: "abort" });
    expect(aborted.status).toBe(200);
    expect((await aborted.json()).snapshot).toMatchObject({
      status: "over",
      result: { winner: null, reason: "aborted" },
    });
    const lobby = (await (await client(app)("/api/games")).json()) as { id: string }[];
    expect(lobby.some((game) => game.id === id)).toBe(false);
    const mine = (await (await player("/api/games?mine=1")).json()) as { id: string }[];
    expect(mine.some((game) => game.id === id)).toBe(true);
    expect(upstreamCalls).toBe(0);
  });

  it("limits premium models to the weekly allowance an admin sets, and blocks accounts", async () => {
    upstream();
    const app = createHostedApp(env);
    const player = client(app, owner);
    const manage = client(app, admin);
    const me = await (await player("/api/account")).json();
    expect(me).toMatchObject({
      github: "user-1",
      admin: false,
      premium: { status: "available", used: 0 },
    });
    expect((await player("/api/admin/overview")).status).toBe(403);
    expect((await player("/api/admin/accounts")).status).toBe(403);
    const offered = (await (await player("/api/models")).json()).models.map(
      (m: { id: string }) => m.id,
    );
    expect(offered).toEqual([
      FREE_MODEL_ID,
      "anthropic/claude-haiku-5.5",
      "openai/gpt-6-luna",
      "deepseek/deepseek-v4.1-flash",
      "spare:free",
      "spare:paid",
    ]);
    const created = await player("/api/games", {
      white: bot("spare:paid"),
      black: human,
      listed: false,
    });
    expect(created.status).toBe(201);
    const { id, version } = (await created.json()) as GameSnapshot;

    const accounts = await (await manage("/api/admin/accounts?q=user-1")).json();
    expect(accounts).toMatchObject([{ id: owner, github: "user-1", effectiveLimit: 2 }]);
    expect(
      (
        await manage(
          `/api/admin/accounts/${owner}`,
          { weeklyLimit: 0.000001, blocked: false },
          "PUT",
        )
      ).status,
    ).toBe(200);
    const action = await player(`/api/games/${id}/actions`, { type: "advance", version });
    expect((await action.json()).snapshot.error).toContain("premium allowance");
    expect(upstreamCalls).toBe(0);
    expect((await (await player("/api/account")).json()).premium.status).toBe("used_up");
    const limited = (await (await player("/api/models")).json()).models.map(
      (m: { id: string }) => m.id,
    );
    expect(limited).toEqual([FREE_MODEL_ID, "spare:free"]);
    const lobby = await (await client(app)("/api/games")).json();
    expect(lobby.some((game: { id: string }) => game.id === id)).toBe(false);

    await manage(`/api/admin/accounts/${owner}`, { weeklyLimit: null, blocked: true }, "PUT");
    expect((await player("/api/games", { white: human, black: bot("spare:free") })).status).toBe(
      403,
    );
    await manage(`/api/admin/accounts/${owner}`, { weeklyLimit: null, blocked: false }, "PUT");
    const overview = await (await manage("/api/admin/overview")).json();
    expect(overview).toMatchObject({ settings: { monthlyBudget: 1, defaultWeeklyLimit: 2 } });
  });

  it("exports and deletes an account with its games", async () => {
    upstream();
    const app = createHostedApp(env);
    const player = client(app, leaver);
    const created = await player("/api/games", { white: human, black: bot("spare:free") });
    const { id } = (await created.json()) as GameSnapshot;
    await player(`/api/games/${id}/actions`, { type: "move", move: "e4" });
    await player(`/api/games/${id}/actions`, { type: "advance", version: 2 });
    const exported = await (await player("/api/account/export")).json();
    expect(exported.account.id).toBe(leaver);
    expect(exported.games).toHaveLength(1);
    expect((await player("/api/account", undefined, "DELETE")).status).toBe(200);
    const db = postgres(database!);
    try {
      expect(await db`select id from auth.users where id = ${leaver}`).toHaveLength(0);
      expect(await db`select id from chess.games where id = ${id}`).toHaveLength(0);
      expect(await db`select id from chess.usage where account = ${leaver}`).toHaveLength(0);
    } finally {
      await db.end();
    }
  });
});
