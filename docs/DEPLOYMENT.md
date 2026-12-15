# Deploy LLM Chess

Vercel serves the Vite site and Hono API. Supabase provides GitHub sign-in and PostgreSQL. Stockfish runs inside the API function. The app needs no separately hosted web server or worker.

**Vercel Hobby can run this configuration** for a personal, non-commercial site within Hobby usage limits. The function has a 60-second ceiling. Choose Pro for commercial use or when you need more capacity. A model allowance is an internal budget funded by the operator. The app does not accept user payments. [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Function limits](https://vercel.com/docs/functions/limitations)

## Configure the project

1. Import this GitHub repository into Vercel as a Vite project. Use the repository root, Node.js 24 and the build settings in `vercel.json`. Leave Fluid compute enabled.
2. Create a Supabase project in a nearby region. The schema lives in [supabase/schemas](../supabase/schemas/chess.sql) and ships as migrations in `supabase/migrations`. Link the project with `npx supabase link --project-ref <ref>`, then apply them with `npx supabase db push --remote`. Use the transaction pooler connection string with TLS for the Vercel function. Use a separate Supabase project for preview deployments so preview games, accounts and spend stay isolated.
3. Enable GitHub in Supabase Auth. In the GitHub OAuth app, use the Supabase callback URL. In Supabase Auth URL Configuration, set the Vercel site URL and allow the specific production and preview origins that should be able to sign in. [Supabase GitHub sign-in](https://supabase.com/docs/guides/auth/social-login/auth-github) · [Supabase Postgres connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
4. Set the environment variables and deploy. Sign in once, find your user UUID in Supabase Auth, set `ADMIN_USER_IDS`, and redeploy. The Admin button appears for that account.
5. Verify anonymous viewing and denied writes, a signed-in game, a shared link in an incognito tab, your saved transcript after a reload, and a provider switch. Leave the paid budget at zero until those checks pass.

| Variable                         | Value                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `VITE_SUPABASE_URL`              | Supabase project URL                                                                       |
| `VITE_SUPABASE_ANON_KEY`         | Supabase publishable or legacy anon key                                                    |
| `DATABASE_URL`                   | Server-side transaction pooler URL                                                         |
| `OPENROUTER_API_KEY`             | Dedicated server-side key with its own credit limit                                        |
| `ADMIN_USER_IDS`                 | Comma-separated verified Supabase user UUIDs                                               |
| `OPENROUTER_DAILY_REQUESTS`      | Shared OpenRouter free-request allowance, default 50 per rolling 24 hours                  |
| `OPENROUTER_USER_DAILY_REQUESTS` | Per-account remote model call allowance across providers, default 30 per rolling 24 hours  |
| `OPENROUTER_MONTHLY_BUDGET`      | Site-wide paid allowance across providers, in USD per UTC calendar month. Defaults to zero |
| `OPENROUTER_PAID_MODELS`         | Explicit OpenRouter paid model IDs admins may grant                                        |
| `CHESS_ROUTERS`                  | Optional JSON configuration for simultaneous OpenAI-compatible routers                     |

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

In Admin, grant each model separately for Guest and Trusted. Guests can use only free models. Paid models start disabled and require a trusted role, a positive personal allowance and a positive site-wide allowance. OpenRouter requests use a provider price ceiling and reported usage. Other routers are charged against the app allowance using the conservative request estimate based on configured prices. Timed-out or unmetered requests keep their reservations. Use a provider-side credit limit as the upstream spending backstop.

## Hosting behavior

The owner’s open game page advances AI turns. Spectators can follow the board and move history without signing in, and reopening the owner’s game resumes play after a disconnect. Unchecking the lobby option creates an unlisted game that anyone with the link can watch. Chat, model logs and notes are kept for the owner.

For local hosted-mode development, use `HOSTED_CHESS=1` with a development Supabase project and run `npm run dev`. The default development server and arena use local in-memory games. Run `npm test`, `npm run typecheck` and `npm run build` before deploying. To run the database integration tests, supply `CHESS_TEST_DATABASE_URL` pointing at an empty, disposable PostgreSQL database.
