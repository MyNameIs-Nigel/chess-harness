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
import { ActionError, GameSession, playerLabel } from "./game/session.js";
import { OFFLINE_MODEL_ID } from "./llm/models.js";
import { hostedModels } from "./hosted-models.js";
import { RandomMoverClient } from "./llm/random-mover.js";
import type { LlmClient } from "./llm/types.js";

const uuid = z.uuid();
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const accountChange = z.object({
  weeklyLimit: z.number().min(0).max(1000).nullable(),
  blocked: z.boolean(),
});
type Account = {
  id: string;
  github: string | null;
  weekly_limit: string | null;
  blocked: boolean;
  created_at: Date;
  seen_at: Date;
};
type Row = { snapshot: GameSnapshot; owner: string; listed: boolean };
type Totals = { day: string; personal_day: string; minute: string; month: string; week: string };
export type PremiumStatus = "available" | "used_up" | "paused" | "off" | "blocked";

const MONTH_START = "date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'";
/** Request counts and spend relevant to one account's next model request. $1 is the account. */
const TOTALS_SQL = `
  select
    count(*) filter (where created_at > now() - interval '24 hours' and provider = 'openrouter' and not paid) as day,
    count(*) filter (where created_at > now() - interval '24 hours' and account = $1 and not paid) as personal_day,
    count(*) filter (where created_at > now() - interval '1 minute' and provider = 'openrouter' and not paid) as minute,
    coalesce(sum(amount) filter (where created_at >= ${MONTH_START}), 0) as month,
    coalesce(sum(amount) filter (where account = $1 and created_at > now() - interval '7 days'), 0) as week
  from chess.usage
  where created_at >= least(${MONTH_START}, now() - interval '7 days')`;
/** A seat's lobby label: the owner's GitHub name for the human seat. */
const seatLabel = (color: "w" | "b") => `case
    when g.snapshot->'players'->'${color}'->'config'->>'kind' = 'human'
      and g.snapshot->'players'->'${color}'->>'label' = 'You'
    then coalesce(a.github, 'You')
    else g.snapshot->'players'->'${color}'->>'label'
  end`;
/** Smallest remaining allowance worth starting a premium request with. */
const HEADROOM = 0.01;

function fail(status: 400 | 401 | 403 | 404 | 409 | 429 | 503, message: string): never {
  throw new HTTPException(status, { message });
}

/** Others see the owner's GitHub name where the owner sees "You". */
function ownerLabels(snapshot: GameSnapshot, ownerName: string | null | undefined) {
  if (!ownerName) return snapshot.players;
  const relabel = (player: GameSnapshot["players"]["w"]) =>
    player.config.kind === "human" && player.label === "You"
      ? { ...player, label: ownerName }
      : player;
  return { w: relabel(snapshot.players.w), b: relabel(snapshot.players.b) };
}

function publicGame(snapshot: GameSnapshot, canPlay: boolean, ownerName?: string | null) {
  return {
    ...snapshot,
    canPlay,
    ...(canPlay
      ? {}
      : {
          players: ownerLabels(snapshot, ownerName),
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

  const count = (value: string | undefined, fallback: number) =>
    z.coerce
      .number()
      .int()
      .positive()
      .parse(value ?? fallback);
  const dollars = (value: string | undefined, fallback: number) =>
    z.coerce
      .number()
      .min(0)
      .max(1000)
      .parse(value ?? fallback);
  const dayLimit = count(env.OPENROUTER_DAILY_REQUESTS, 50);
  const userLimit = count(env.OPENROUTER_USER_DAILY_REQUESTS, 30);
  const globalBudget = dollars(env.OPENROUTER_MONTHLY_BUDGET, 0);
  const defaultWeekly = dollars(env.USER_WEEKLY_LIMIT, 2);
  // Reasoning models spend thousands of tokens thinking before they call a
  // tool. The cap bounds a runaway reply; a normal turn stops well short of it.
  const tokenCap = z.coerce
    .number()
    .int()
    .min(1024)
    .max(131_072)
    .parse(env.LLM_MAX_TOKENS ?? 32_768);
  const admins = new Set(
    (env.ADMIN_USER_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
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

  type Identity = { id: string; github: string | null };
  async function identity(c: Context, required: true): Promise<Identity>;
  async function identity(c: Context, required?: false): Promise<Identity | null>;
  async function identity(c: Context, required = false) {
    const token = c.req.header("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (token) {
      const { data, error } = await auth.auth.getClaims(token);
      if (!error && data?.claims.sub) {
        const meta = data.claims.user_metadata as
          { user_name?: unknown; preferred_username?: unknown } | undefined;
        const name = meta?.user_name ?? meta?.preferred_username;
        return {
          id: data.claims.sub,
          github: typeof name === "string" ? name.slice(0, 100) : null,
        };
      }
    }
    if (required) fail(401, "Sign in to play");
    return null;
  }
  async function requireAdmin(c: Context) {
    const who = await identity(c, true);
    if (!admins.has(who.id)) fail(403, "Admin access required");
    return who;
  }

  async function account({ id, github }: Identity) {
    const [row] = await sql<Account[]>`
      insert into chess.accounts (id, github) values (${id}, ${github})
      on conflict (id) do update
        set seen_at = now(), github = coalesce(excluded.github, chess.accounts.github)
      returning *`;
    return row!;
  }

  async function totals(db: { unsafe: typeof sql.unsafe }, owner: string) {
    const [row] = await db.unsafe<Totals[]>(TOTALS_SQL, [owner]);
    return { ...row!, week: Number(row!.week), month: Number(row!.month) };
  }
  const weeklyLimit = (acct: Account) =>
    acct.weekly_limit === null ? defaultWeekly : Number(acct.weekly_limit);
  function premium(acct: Account, spend: { week: number; month: number }) {
    const limit = weeklyLimit(acct);
    const used = limit > 0 ? Math.min(1, spend.week / limit) : 0;
    const status: PremiumStatus = acct.blocked
      ? "blocked"
      : limit <= 0 || globalBudget <= 0
        ? "off"
        : spend.month + HEADROOM > globalBudget
          ? "paused"
          : spend.week + HEADROOM > limit
            ? "used_up"
            : "available";
    return { status, used: Math.round(used * 100) / 100 };
  }
  const allowed = (model: ModelInfo, acct: Account, status: PremiumStatus) =>
    !acct.blocked && (modelRoutes.free(model) || status === "available");
  async function allowedModels(acct: Account) {
    const [{ models }, spend] = await Promise.all([modelRoutes.catalog(), totals(sql, acct.id)]);
    const { status } = premium(acct, spend);
    return models.filter((m) => allowed(m, acct, status));
  }

  function modelClient(owner: string): LlmClient {
    return {
      async complete(req) {
        const route = modelRoutes.route(req.model);
        if (req.model !== OFFLINE_MODEL_ID && !route)
          fail(503, "This provider or model is unavailable");
        const paid = route?.paid ?? false;
        const maxTokens = Math.min(req.maxTokens ?? tokenCap, tokenCap);
        const inputBytes = Buffer.byteLength(JSON.stringify([req.messages, req.tools]));
        if (inputBytes > 48_000)
          throw new Error("The model request exceeded the hosted context limit.");
        // Bytes overcount tokens, so this reservation is conservative.
        const estimate =
          route && paid
            ? (inputBytes + 2048) * route.price.prompt + maxTokens * route.price.completion
            : 0;
        const reserved = estimate / 1e6;
        const usageId = randomUUID();

        await ledger.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(823401)`;
          const [acct] = await tx<Account[]>`select * from chess.accounts where id = ${owner}`;
          if (!acct || acct.blocked) fail(403, "This account can no longer use models");
          if (!route) return;
          const spend = await totals(tx, owner);
          if (
            !paid &&
            (Number(spend.personal_day) >= userLimit ||
              (route.provider === "openrouter" &&
                (Number(spend.day) >= dayLimit || Number(spend.minute) >= 20)))
          )
            fail(429, "The free model is busy right now. Try again later.");
          if (paid) {
            if (spend.month + reserved > globalBudget)
              fail(
                429,
                "Premium models are paused for the rest of the month. The free model still works.",
              );
            if (spend.week + reserved > weeklyLimit(acct))
              fail(
                429,
                "This week’s premium allowance is used up. Switch to the free model to keep playing.",
              );
          }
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
    const who = await identity(c, true);
    const acct = await account(who);
    return c.json({
      id: acct.id,
      github: acct.github,
      admin: admins.has(acct.id),
      blocked: acct.blocked,
      premium: premium(acct, await totals(sql, acct.id)),
    });
  });
  app.get("/api/account/export", async (c) => {
    const { id } = await identity(c, true);
    const [acct] = await sql<Account[]>`select * from chess.accounts where id = ${id}`;
    const games = await sql`select id, listed, created_at, snapshot from chess.games
      where owner = ${id} order by created_at desc`;
    const usage = await sql`select amount, paid, provider, created_at from chess.usage
      where account = ${id} order by created_at desc`;
    c.header("Content-Disposition", 'attachment; filename="llm-chess-data.json"');
    return c.json({ exportedAt: new Date().toISOString(), account: acct ?? null, games, usage });
  });
  app.delete("/api/account", async (c) => {
    const { id } = await identity(c, true);
    await sql.begin(async (tx) => {
      // Keep spend totals for the site-wide budget, without the account.
      await tx`update chess.usage set account = ${NIL_UUID} where account = ${id}`;
      await tx`delete from chess.accounts where id = ${id}`;
      await tx`delete from auth.users where id = ${id}`;
    });
    return c.json({ ok: true });
  });

  app.get("/api/admin/overview", async (c) => {
    await requireAdmin(c);
    const [[stats], spend, { models, live }] = await Promise.all([
      sql`select
          (select count(*) from chess.accounts) as accounts,
          (select count(*) from chess.accounts where seen_at > now() - interval '7 days') as active_week,
          (select count(*) from chess.accounts where blocked) as blocked,
          (select count(*) from chess.games where created_at > now() - interval '24 hours') as games_day,
          (select count(*) from chess.games where created_at > now() - interval '7 days') as games_week`,
      totals(sql, NIL_UUID),
      modelRoutes.catalog(),
    ]);
    return c.json({
      accounts: Number(stats!.accounts),
      activeWeek: Number(stats!.active_week),
      blocked: Number(stats!.blocked),
      gamesDay: Number(stats!.games_day),
      gamesWeek: Number(stats!.games_week),
      monthSpend: spend.month,
      freeRequestsDay: Number(spend.day),
      settings: {
        monthlyBudget: globalBudget,
        defaultWeeklyLimit: defaultWeekly,
        freeDailyRequests: dayLimit,
        userDailyRequests: userLimit,
      },
      catalogLive: live,
      models: models.map((m) => ({
        id: m.id,
        name: m.name,
        free: modelRoutes.free(m),
        promptPrice: m.promptPrice,
        completionPrice: m.completionPrice,
        pricingKnown: m.pricingKnown !== false,
      })),
    });
  });
  app.get("/api/admin/accounts", async (c) => {
    await requireAdmin(c);
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const rows = await sql<(Account & { week: string; month: string; games: string })[]>`
      select a.*, coalesce(u.week, 0) as week, coalesce(u.month, 0) as month,
        coalesce(g.games, 0) as games
      from chess.accounts a
      left join lateral (
        select sum(amount) filter (where created_at > now() - interval '7 days') as week,
          sum(amount) filter (where created_at >= ${sql.unsafe(MONTH_START)}) as month
        from chess.usage
        where account = a.id and created_at >= least(${sql.unsafe(MONTH_START)}, now() - interval '7 days')
      ) u on true
      left join lateral (select count(*) as games from chess.games where owner = a.id) g on true
      where ${q ? sql`(a.github ilike ${"%" + q.replace(/[\\%_]/g, "\\$&") + "%"} or a.id::text = ${q})` : sql`true`}
      order by a.seen_at desc
      limit 200`;
    return c.json(
      rows.map((row) => ({
        id: row.id,
        github: row.github,
        admin: admins.has(row.id),
        blocked: row.blocked,
        weeklyLimit: row.weekly_limit === null ? null : Number(row.weekly_limit),
        effectiveLimit: weeklyLimit(row),
        weekSpend: Number(row.week),
        monthSpend: Number(row.month),
        games: Number(row.games),
        createdAt: row.created_at,
        seenAt: row.seen_at,
      })),
    );
  });
  app.put("/api/admin/accounts/:id", async (c) => {
    await requireAdmin(c);
    const id = uuid.parse(c.req.param("id"));
    const { weeklyLimit: limit, blocked } = accountChange.parse(await c.req.json());
    const updated = await sql`update chess.accounts
      set weekly_limit = ${limit}, blocked = ${blocked} where id = ${id} returning id`;
    if (!updated.length) fail(404, "Account not found");
    return c.json({ ok: true });
  });

  app.get("/api/models", async (c) => {
    const who = await identity(c);
    const result = await modelRoutes.catalog();
    const models = who ? await allowedModels(await account(who)) : result.models;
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
    const who = await identity(c);
    const mine = c.req.query("mine") === "1";
    if (mine && !who) fail(401, "Sign in to see your games");
    const games = await sql`
      select g.id, g.snapshot->>'status' as status,
        g.snapshot->'result'->>'reason' as reason,
        ${sql.unsafe(seatLabel("w"))} as white,
        ${sql.unsafe(seatLabel("b"))} as black
      from chess.games g
      left join chess.accounts a on a.id = g.owner
      where ${
        mine
          ? sql`g.owner = ${who!.id}`
          : sql`g.listed and coalesce(g.snapshot->'result'->>'reason', '') <> 'aborted'`
      }
      order by ${mine ? sql`g.created_at desc` : sql`(g.snapshot->>'status' = 'playing') desc, g.created_at desc`}
      limit 30
    `;
    return c.json(games);
  });
  app.post("/api/games", async (c) => {
    const acct = await account(await identity(c, true));
    if (acct.blocked) fail(403, "This account can no longer start games");
    const owner = acct.id;
    const { white, black, listed } = NewGameSchema.extend({
      listed: z.boolean().default(true),
    }).parse(await c.req.json());
    const models = await allowedModels(acct);
    for (const player of [white, black]) {
      if (player.kind === "llm" && !models.some((m) => m.id === player.model))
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
    const [row] = await sql<(Row & { github: string | null })[]>`
      select g.*, a.github from chess.games g
      left join chess.accounts a on a.id = g.owner
      where g.id = ${id}`;
    if (!row) fail(404, "Game not found");
    return c.json(publicGame(row.snapshot, row.owner === viewer?.id, row.github));
  });
  app.post("/api/games/:id/actions", async (c) => {
    const { id: owner } = await identity(c, true);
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
        if (!acct || !(await allowedModels(acct)).some((model) => model.id === action.model))
          fail(400, "Select an available model");
        player.config = { ...player.config, model: action.model, reasoning: undefined };
        player.label = playerLabel(player.config);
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
