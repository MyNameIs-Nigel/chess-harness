import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import postgres from "postgres";
import { z } from "zod";
import type { GameSnapshot, ModelInfo, PlayerConfig } from "../shared/types.js";
import { ActionSchema, NewGameSchema } from "./app.js";
import { StockfishAnalyzer, startEnginePlayer } from "./engine/stockfish.js";
import { ActionError, GameSession } from "./game/session.js";
import { OFFLINE_MODEL_ID } from "./llm/models.js";
import { hostedModels } from "./hosted-models.js";
import { RandomMoverClient } from "./llm/random-mover.js";
import type { LlmClient } from "./llm/types.js";

const uuid = z.uuid();
const roleChange = z.object({
  role: z.enum(["guest", "trusted"]),
  monthlyBudget: z.number().min(0).max(1000),
});
type Policy = { model: string; guest: boolean; trusted: boolean };
type Account = { id: string; role: "guest" | "trusted"; monthly_budget: string };
type Row = { snapshot: GameSnapshot; owner: string; listed: boolean };

function fail(status: 400 | 401 | 403 | 404 | 409 | 429 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

function publicGame(snapshot: GameSnapshot, canPlay: boolean) {
  return {
    ...snapshot,
    canPlay,
    ...(canPlay
      ? {}
      : {
          chat: [],
          mind: [],
          notes: { w: "", b: "" },
          error: null,
          stats: Object.fromEntries(
            Object.entries(snapshot.stats).map(([side, stats]) => [
              side,
              { ...stats, costUsd: 0, tokens: 0 },
            ]),
          ),
        }),
  };
}

export function createHostedApp(env: NodeJS.ProcessEnv) {
  const { DATABASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY } = env;
  if (!DATABASE_URL || !VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY)
    throw new Error("Hosted database and account settings are required");

  const dayLimit = z.coerce
    .number()
    .int()
    .positive()
    .parse(env.OPENROUTER_DAILY_REQUESTS ?? 50);
  const userLimit = z.coerce
    .number()
    .int()
    .positive()
    .parse(env.OPENROUTER_USER_DAILY_REQUESTS ?? 30);
  const globalBudget = z.coerce
    .number()
    .min(0)
    .max(1000)
    .parse(env.OPENROUTER_MONTHLY_BUDGET ?? 0);
  const admins = new Set((env.ADMIN_USER_IDS ?? "").split(",").map((s) => s.trim()));
  const sql = postgres(DATABASE_URL, {
    prepare: false,
    max: 8,
    idle_timeout: 20,
    connect_timeout: 5,
  });
  const auth = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const modelRoutes = hostedModels(env);
  const ledger = postgres(DATABASE_URL, {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 5,
  });
  const offline = new RandomMoverClient();
  const app = new Hono();
  app.use(
    "/api/*",
    bodyLimit({ maxSize: 8192, onError: (c) => c.json({ error: "Request is too large" }, 413) }),
  );
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    if (error instanceof ActionError) return c.json({ error: error.message }, 400);
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return c.json({ error: "Invalid request" }, 400);
    console.error("Hosted chess request failed", error.name, (error as { code?: string }).code);
    return c.json({ error: "Chess service unavailable" }, 503);
  });

  async function identity(c: Context, required: true): Promise<string>;
  async function identity(c: Context, required?: false): Promise<string | null>;
  async function identity(c: Context, required = false) {
    const token = c.req.header("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (token) {
      const { data, error } = await auth.auth.getClaims(token);
      if (!error && data?.claims.sub) return data.claims.sub;
    }
    if (required) fail(401, "Sign in to play");
    return null;
  }

  async function account(id: string) {
    await sql`insert into chess.accounts (id) values (${id}) on conflict do nothing`;
    const [row] = await sql<Account[]>`select * from chess.accounts where id = ${id}`;
    return row!;
  }

  const modelPolicy = () => sql<Policy[]>`select * from chess.model_policy`;
  const allowed = (model: ModelInfo, policies: Policy[], acct?: Account) => {
    const free = modelRoutes.free(model);
    const role = acct?.role ?? "guest";
    const rule = policies.find((entry) => entry.model === model.id);
    return (
      (rule?.[role] ?? free) &&
      (free || (role === "trusted" && Number(acct?.monthly_budget) > 0 && globalBudget > 0))
    );
  };

  function modelClient(owner: string): LlmClient {
    return {
      async complete(req) {
        const route = modelRoutes.route(req.model);
        if (req.model !== OFFLINE_MODEL_ID && !route)
          fail(503, "This provider or model is unavailable");
        const paid = route?.paid ?? false;
        const maxTokens = Math.min(req.maxTokens ?? 1024, 1024);
        const inputBytes = Buffer.byteLength(JSON.stringify([req.messages, req.tools]));
        if (inputBytes > 48_000)
          throw new Error("The model request exceeded the hosted context limit.");
        const estimate =
          route && paid
            ? (inputBytes + 2048) * route.price.prompt + maxTokens * route.price.completion
            : 0;
        const reserved = estimate / 1e6;
        const usageId = randomUUID();

        await ledger.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(823401)`;
          const [acct] = await tx<Account[]>`select * from chess.accounts where id = ${owner}`;
          const [rule] = await tx<
            Policy[]
          >`select * from chess.model_policy where model = ${req.model}`;
          const role = acct?.role ?? "guest";
          if (!(rule?.[role] ?? !paid) || (paid && role !== "trusted"))
            fail(403, "This model is no longer available for this account");
          if (!route) return;
          const [usage] = await tx`
          select
            count(*) filter (where created_at > now() - interval '24 hours' and provider = 'openrouter' and not paid) as day,
            count(*) filter (where created_at > now() - interval '24 hours' and account = ${owner}) as personal_day,
            count(*) filter (where created_at > now() - interval '1 minute' and provider = 'openrouter' and not paid) as minute
          from chess.usage
          where created_at >= least(date_trunc('month', now() at time zone 'UTC') at time zone 'UTC', now() - interval '24 hours')
        `;
          // Exclude the previous month's rolling rate-limit window from spend.
          const [spend] = await tx`
          select coalesce(sum(amount), 0) as total,
            coalesce(sum(amount) filter (where account = ${owner}), 0) as personal
          from chess.usage
          where created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
        `;
          if (
            Number(usage?.personal_day) >= userLimit ||
            (!paid &&
              route.provider === "openrouter" &&
              (Number(usage?.day) >= dayLimit || Number(usage?.minute) >= 20))
          )
            fail(429, "The model request limit has been reached. Try again later.");
          if (
            paid &&
            (Number(spend?.personal) + reserved > Number(acct?.monthly_budget) ||
              Number(spend?.total) + reserved > globalBudget)
          )
            fail(429, "The monthly model budget has been reached.");
          await tx`insert into chess.usage (id, account, paid, amount, provider)
                 values (${usageId}, ${owner}, ${paid}, ${reserved}, ${route.provider})`;
        });

        if (!route) return offline.complete(req);
        const res = await route.client.complete({ ...req, model: route.upstream, maxTokens });
        if (route.provider === "openrouter") {
          await ledger`update chess.usage set amount = ${Math.ceil(res.costUsd * 1e6) / 1e6} where id = ${usageId}`;
        } else {
          res.costUsd = reserved;
        }
        return res;
      },
    };
  }

  async function withGame<T>(
    owner: string,
    id: string,
    players: { w: PlayerConfig; b: PlayerConfig },
    previous: GameSnapshot | undefined,
    fn: (game: GameSession) => Promise<T>,
  ) {
    const analyzer = new StockfishAnalyzer(undefined, 10);
    const game = new GameSession(
      id,
      players,
      {
        analyzer,
        startEnginePlayer,
        llm: modelClient(owner),
        manualTurns: true,
        maxCallsPerTurn: 3,
      },
      previous,
    );
    try {
      if (!previous) game.start();
      return await fn(game);
    } finally {
      game.dispose();
      await analyzer.quit().catch(() => {});
    }
  }

  app.get("/api/health", (c) =>
    c.json({
      hosted: true,
      openrouter: !!env.OPENROUTER_API_KEY,
      llm: modelRoutes.configured,
      provider: "openrouter",
      stockfish: true,
    }),
  );
  app.get("/api/account", async (c) => {
    const id = await identity(c, true);
    await account(id);
    return c.json({ id, admin: admins.has(id) });
  });
  app.get("/api/admin/accounts", async (c) => {
    if (!admins.has(await identity(c, true))) fail(403, "Admin access required");
    return c.json(await sql<Account[]>`select * from chess.accounts order by id limit 100`);
  });
  app.put("/api/admin/accounts/:id", async (c) => {
    if (!admins.has(await identity(c, true))) fail(403, "Admin access required");
    const id = uuid.parse(c.req.param("id"));
    const { role, monthlyBudget } = roleChange.parse(await c.req.json());
    const updated = await sql`update chess.accounts set role = ${role},
      monthly_budget = ${role === "trusted" ? monthlyBudget : 0} where id = ${id} returning id`;
    if (!updated.length) fail(404, "Account not found");
    return c.json({ ok: true });
  });
  app.get("/api/admin/models", async (c) => {
    if (!admins.has(await identity(c, true))) fail(403, "Admin access required");
    const [catalog, policies] = await Promise.all([modelRoutes.catalog(), modelPolicy()]);
    return c.json(
      catalog.models.map((model) => {
        const free = modelRoutes.free(model);
        const rule = policies.find((item) => item.model === model.id);
        return {
          id: model.id,
          name: model.name,
          free,
          guest: free && (rule?.guest ?? true),
          trusted: rule?.trusted ?? free,
        };
      }),
    );
  });
  app.put("/api/admin/models", async (c) => {
    if (!admins.has(await identity(c, true))) fail(403, "Admin access required");
    const rule = z
      .object({ model: z.string().min(1).max(200), guest: z.boolean(), trusted: z.boolean() })
      .parse(await c.req.json());
    const { models } = await modelRoutes.catalog();
    const model = models.find((item) => item.id === rule.model);
    if (!model || (rule.guest && !modelRoutes.free(model)))
      fail(400, "Guests can only use free models");
    await sql`insert into chess.model_policy (model, guest, trusted)
      values (${rule.model}, ${rule.guest}, ${rule.trusted})
      on conflict (model) do update set guest = excluded.guest, trusted = excluded.trusted`;
    return c.json({ ok: true });
  });
  app.get("/api/models", async (c) => {
    const id = await identity(c);
    const acct = id ? await account(id) : undefined;
    const [result, policies] = await Promise.all([modelRoutes.catalog(), modelPolicy()]);
    const models = result.models.filter((m) => allowed(m, policies, acct));
    return c.json({
      ...result,
      models,
      recommended: models
        .filter((m) => m.id !== OFFLINE_MODEL_ID)
        .slice(0, 3)
        .map((m) => m.id),
    });
  });
  app.get("/api/games", async (c) => {
    const id = await identity(c);
    const mine = c.req.query("mine") === "1";
    if (mine && !id) fail(401, "Sign in to see your games");
    const games = await sql`
      select id, snapshot->>'status' as status,
        snapshot->'players'->'w'->>'label' as white,
        snapshot->'players'->'b'->>'label' as black
      from chess.games
      where ${mine ? sql`owner = ${id}` : sql`listed`}
      order by ${mine ? sql`created_at desc` : sql`(snapshot->>'status' = 'playing') desc, created_at desc`}
      limit 30
    `;
    return c.json(games);
  });
  app.post("/api/games", async (c) => {
    const owner = await identity(c, true);
    const acct = await account(owner);
    const { white, black, listed } = NewGameSchema.extend({
      listed: z.boolean().default(true),
    }).parse(await c.req.json());
    const [{ models }, policies] = await Promise.all([modelRoutes.catalog(), modelPolicy()]);
    for (const player of [white, black]) {
      if (
        player.kind === "llm" &&
        !models.some((m) => m.id === player.model && allowed(m, policies, acct))
      )
        fail(400, "Select an available model");
    }
    const id = randomUUID();
    const snap = await withGame(owner, id, { w: white, b: black }, undefined, (game) =>
      game.settled(),
    );
    await sql.begin(async (tx) => {
      await tx`select id from chess.accounts where id = ${owner} for update`;
      const [row] =
        await tx`select count(*) as count from chess.games where owner = ${owner} and created_at > now() - interval '24 hours'`;
      if (Number(row?.count) >= 20) fail(429, "Daily game limit reached");
      await tx`insert into chess.games (id, owner, snapshot, listed) values (${id}, ${owner}, ${sql.json(snap as never)}, ${listed})`;
    });
    return c.json(publicGame(snap, true), 201);
  });
  app.get("/api/games/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const viewer = await identity(c);
    const [row] = await sql<Row[]>`select * from chess.games where id = ${id}`;
    if (!row) fail(404, "Game not found");
    return c.json(publicGame(row.snapshot, row.owner === viewer));
  });
  app.post("/api/games/:id/actions", async (c) => {
    const owner = await identity(c, true);
    const id = uuid.parse(c.req.param("id"));
    const action = z
      .union([
        ActionSchema,
        z.object({
          type: z.literal("switch_model"),
          color: z.enum(["w", "b"]),
          model: z.string().min(1).max(200),
        }),
        z.object({
          type: z.literal("advance"),
          version: z.number().int().nonnegative(),
        }),
      ])
      .parse(await c.req.json());
    return sql.begin(async (tx) => {
      const [row] = await tx<
        Row[]
      >`select * from chess.games where id = ${id} and owner = ${owner} for update skip locked`;
      if (!row) {
        const [existing] =
          await tx`select id from chess.games where id = ${id} and owner = ${owner}`;
        if (existing) fail(409, "Another game action is still running");
        fail(404, "Game not found");
      }
      const previous = row.snapshot;
      if (
        action.type === "advance" &&
        (action.version !== previous.version ||
          previous.status === "over" ||
          previous.error ||
          previous.players[previous.turn].config.kind === "human")
      )
        return c.json({ snapshot: publicGame(previous, true) });
      if (action.type === "switch_model") {
        const player = previous.players[action.color];
        if (previous.status === "over" || player.config.kind !== "llm")
          fail(400, "Only active model players can switch models");
        const [acct] = await tx<Account[]>`select * from chess.accounts where id = ${owner}`;
        const [{ models }, policies] = await Promise.all([
          modelRoutes.catalog(),
          tx<Policy[]>`select * from chess.model_policy`,
        ]);
        if (!models.some((model) => model.id === action.model && allowed(model, policies, acct)))
          fail(400, "Select an available model");
        player.config = { ...player.config, model: action.model, reasoning: undefined };
        player.label = action.model.split("/").pop()!;
        if (previous.turn === action.color) previous.error = null;
        previous.version++;
        await tx`update chess.games set snapshot = ${sql.json(previous as never)} where id = ${id}`;
        return c.json({ snapshot: publicGame(previous, true) });
      }
      if (action.type === "chat" && previous.chat.length >= 500)
        fail(429, "This game’s transcript is full");

      return withGame(
        owner,
        id,
        { w: previous.players.w.config, b: previous.players.b.config },
        previous,
        async (game) => {
          let hint;
          if (action.type === "advance") await game.advance();
          else ({ hint } = await game.act(action));
          const snap = await game.settled();
          await tx`update chess.games set snapshot = ${sql.json(snap as never)} where id = ${id}`;
          return c.json({ snapshot: publicGame(snap, true), hint });
        },
      );
    });
  });
  return app;
}
