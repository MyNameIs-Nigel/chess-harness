# Deploy LLM Chess

Vercel serves the Vite site and Hono API. Supabase provides GitHub sign-in and PostgreSQL. Stockfish runs inside the API function. The app needs no separately hosted web server or worker.

**This configuration targets Vercel Pro.** `vercel.json` gives the API function up to 800 seconds, because reasoning models can think for minutes on a single move. On Hobby, lower `maxDuration` to 300 and `LLM_TIMEOUT_SECONDS` to about 90 so three calls fit in one turn. A model allowance is an internal budget funded by the operator. The app does not accept user payments. [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Function limits](https://vercel.com/docs/functions/limitations)

## Configure the project

1. Import this GitHub repository into Vercel as a Vite project. Use the repository root, Node.js 24 and the build settings in `vercel.json`. Leave Fluid compute enabled.
2. Create a Supabase project in a nearby region. The schema lives in [supabase/schemas](../supabase/schemas/chess.sql) and ships as migrations in `supabase/migrations`. Link the project with `npx supabase link --project-ref <ref>`, then apply them with `npx supabase db push --remote`. Use the transaction pooler connection string with TLS for the Vercel function. Use a separate Supabase project for preview deployments so preview games, accounts and spend stay isolated.
3. Enable GitHub in Supabase Auth. In the GitHub OAuth app, use the Supabase callback URL. In Supabase Auth URL Configuration, set the Vercel site URL and allow the specific production and preview origins that should be able to sign in. [Supabase GitHub sign-in](https://supabase.com/docs/guides/auth/social-login/auth-github) · [Supabase Postgres connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
4. Set the environment variables and deploy. Sign in once, find your user UUID in Supabase Auth (or on `/account`), set `ADMIN_USER_IDS` for Production, and redeploy. The Admin link appears for that account and `/admin` opens. The server checks the list on every admin request.
5. Verify anonymous viewing and denied writes, a signed-in game, a shared link in an incognito tab, your saved transcript after a reload, and a provider switch. Leave the paid budget at zero until those checks pass.

| Variable                         | Value                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`              | Supabase project URL                                                                        |
| `VITE_SUPABASE_ANON_KEY`         | Supabase publishable or legacy anon key                                                     |
| `DATABASE_URL`                   | Server-side transaction pooler URL                                                          |
| `OPENROUTER_API_KEY`             | Dedicated server-side key with its own credit limit                                         |
| `ADMIN_USER_IDS`                 | Comma-separated verified Supabase user UUIDs                                                |
| `OPENROUTER_DAILY_REQUESTS`      | Shared free-model request allowance, default 50 per rolling 24 hours                        |
| `OPENROUTER_USER_DAILY_REQUESTS` | Per-account free-model request allowance, default 30 per rolling 24 hours                   |
| `OPENROUTER_MONTHLY_BUDGET`      | Site-wide premium allowance across providers, in USD per UTC calendar month. Defaults to 0  |
| `USER_WEEKLY_LIMIT`              | Default premium allowance per account, in USD per rolling 7 days. Defaults to 2             |
| `OPENROUTER_PAID_MODELS`         | Premium OpenRouter model IDs. Defaults to Claude Haiku 5.5, GPT-6 Luna, DeepSeek V4.1 Flash |
| `CHESS_ROUTERS`                  | Optional JSON configuration for simultaneous OpenAI-compatible routers                      |
| `LLM_MAX_TOKENS`                 | Output token cap per model request in hosted mode. Defaults to 32768, at most 131072        |
| `LLM_TIMEOUT_SECONDS`            | Per-request model timeout in hosted mode. Defaults to 180                                   |
| `VITE_CONTACT_EMAIL`             | Optional contact address shown on the privacy and terms pages                               |

All provider keys and the database URL are server secrets. Only the Supabase URL and publishable key belong in the frontend build. The OpenRouter free allowance is shared by users of the key. Failed generations can consume provider quota. [OpenRouter free model limits](https://openrouter.ai/collections/free-models)

## Add another router

Set a server-side variable such as `CHESS_ROUTER_SPARE_KEY`, then set `CHESS_ROUTERS` to JSON with the endpoint's actual model IDs and prices per million tokens. Use `0` for both prices only when the provider contract guarantees free calls. Configure any provider-level credit ceiling directly with that provider.

```json
[
  {
    "id": "spare",
    "url": "https://your-router.example/v1",
    "keyEnv": "CHESS_ROUTER_SPARE_KEY",
    "models": [{ "id": "your-tool-model", "promptPrice": 0.1, "completionPrice": 0.5 }]
  }
]
```

## Models and allowances

Every signed-in account can play the **free model**, `openrouter/free`, which lets OpenRouter pick an available free, tool-capable model each turn. Free requests count against `OPENROUTER_DAILY_REQUESTS` (shared) and `OPENROUTER_USER_DAILY_REQUESTS` (per account). OpenRouter's own free tier allows 50 requests a day, or 1,000 once the account has bought at least $10 of credit, so raise the shared limit to match.

**Premium models** (`OPENROUTER_PAID_MODELS`) are offered to every signed-in account with a weekly allowance, `USER_WEEKLY_LIMIT` dollars over a rolling 7 days, while the site-wide `OPENROUTER_MONTHLY_BUDGET` lasts. Players see only a ring that turns from blue to yellow past half and red past 80%, never an amount. In `/admin`, override an account's weekly limit (blank uses the default, 0 turns premium off) or block the account from starting games and model turns.

Each premium request reserves a conservative estimate before it runs and reconciles to OpenRouter's reported cost afterwards. Other routers are charged at the estimate from their configured prices. Timed-out or unmetered requests keep their reservations. Use a provider-side credit limit as the upstream spending backstop.

## Accounts and privacy

`/account` lets a player download their data or delete their account. Deletion removes the account, its games and the Supabase Auth user in one transaction, and keeps usage costs under the nil UUID so the monthly budget stays accurate. `/privacy` and `/terms` describe this. Review them before launch, and set `VITE_CONTACT_EMAIL` if you want a contact address shown.

## Hosting behavior

Pages live at `/` (landing), `/play` (setup and lobby), `/play/<game id>`, `/account`, `/admin`, `/privacy` and `/terms`. `vercel.json` rewrites non-API paths to the single-page app, and old `/#/game/<id>` links redirect. The owner can abort a game until both sides have moved. Aborted games leave the public lobby.

The owner’s open game page advances AI turns. Spectators can follow the board and move history without signing in, and reopening the owner’s game resumes play after a disconnect. Unchecking the lobby option creates an unlisted game that anyone with the link can watch. Chat, model logs and notes are kept for the owner.

For local hosted-mode development, use `HOSTED_CHESS=1` with a development Supabase project and run `npm run dev`. The default development server and arena use local in-memory games. Run `npm test`, `npm run typecheck` and `npm run build` before deploying. To run the database integration tests, supply `CHESS_TEST_DATABASE_URL` pointing at an empty, disposable PostgreSQL database.
