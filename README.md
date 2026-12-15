# chess-harness

[Deploy to Vercel](docs/DEPLOYMENT.md) · [Architecture](docs/ARCHITECTURE.md)

Play chess against LLMs, or watch them play each other, in the browser. Stockfish
referees every move.

![A live game against Claude Haiku 5.5 playing a pirate](docs/screenshot.png)

The AI gets a deliberately tiny toolset: `make_move`, `write_notes`, `offer_draw`,
`accept_draw` and `resign`. Its notebook is its only memory between turns. Stockfish grades
every move from both sides (best, excellent, good, inaccuracy, mistake, blunder),
drives a live eval bar and ends the game with an accuracy report.

What makes it fun:

- **Spy mode.** Read the AI's private notebook, reasoning and every tool call,
  including its illegal-move hallucinations.
- **Personalities.** Trash talker, pompous grandmaster, nervous novice, pirate,
  coach. Chat back, and the AI reads your message on its next turn.
- **Draw offers and resignations** in both directions.
- **Any matchup.** Each side can be you, any model from the configured provider, or Stockfish at
  skill 0–20.
- **The aftermath.** Accuracy, blunder counts, the worst move with the engine's
  better idea, dollars spent, and an annotated PGN for Lichess.

## Quick start

```bash
npm install
cp .env.example .env        # then choose LLM_PROVIDER and set its API key
npm run dev                 # http://localhost:5173
```

Leave `npm run dev` running and open <http://localhost:5173/> once Vite is ready.
The API listens on port `8787` by default. If port `5173` is busy, stop the other
process or pass a different web port with `npm run dev:web -- --port 5174` while
running `npm run dev:server` in a separate terminal.

No key yet? Pick **Random mover (offline test bot)** as the opponent. It speaks the
same tool protocol and plays random moves, which is enough to try everything.

For a single-port production build:

```bash
npm run build && npm start  # http://localhost:8787
```

## Model providers

Choose one provider in `.env`, then restart the server. The browser and headless
arena both use that provider. Existing environments default to OpenRouter.

For local Ollama, start Ollama and pull a **tool-capable** model, then set:

```dotenv
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434/v1
# Optional: restrict the dropdown to models you want to play.
# LLM_MODELS=your-model:latest
```

For Anthropic or OpenAI directly:

```dotenv
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=your-key
# Or: LLM_PROVIDER=openai with OPENAI_API_KEY=your-key
```

For another OpenAI-compatible service (such as LM Studio or a hosted gateway):

```dotenv
LLM_PROVIDER=compatible
LLM_BASE_URL=http://localhost:1234/v1
# LLM_API_KEY=your-key
LLM_MODELS=your-model-id
```

Use the provider's native model IDs in the dropdown, custom-model field, and arena
arguments. OpenRouter's `anthropic/...` and `openai/...` prefixes apply only to
OpenRouter. `local/random-mover` always selects the offline test bot.

Model discovery uses the selected provider's `/models` endpoint. Set `LLM_MODELS`
if discovery is unavailable, to restrict the choices, or to exclude models that
cannot call tools. OpenAI, Ollama, and custom catalogs may include models without
tool support; choose a tool-capable chat model. Only OpenRouter has built-in
fallback picks. Other providers fall back to the offline bot and custom-ID input.

Reasoning effort is forwarded for OpenRouter and OpenAI-compatible providers when
selected; model support varies. Direct Anthropic currently uses default thinking
without exposing effort controls. Token counts work across providers. Dollar costs
are recorded only when the response includes billing data (normally OpenRouter);
a zero total for another provider does **not** mean the calls were free. Catalogs
without price metadata show “pricing unavailable” and omit game-cost estimates.

Protocol references: [Ollama compatibility](https://docs.ollama.com/api/openai-compatibility),
[Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview),
and the [OpenAI Chat Completions API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).

## Headless arena

Run games from the terminal to smoke-test models or compare them:

```bash
npm run arena -- --white anthropic/claude-haiku-5.5 --black stockfish:1 --max-plies 60
npm run arena -- --white openai/gpt-6-luna --black deepseek/deepseek-v4.1-flash
npm run arena -- --white google/gemini-2.5-flash-lite --black stockfish:0 --no-legal --persona pirate
```

Each move prints with its badge and eval, along with illegal attempts and chat.
At the end you get accuracy, cost and the PGN.

## Development

```bash
npm test            # unit + integration tests (spawns the real Stockfish WASM engine)
npm run typecheck
npm run format
```

| Env var               | Default                                          | Purpose                                                                  |
| --------------------- | ------------------------------------------------ | ------------------------------------------------------------------------ |
| `LLM_PROVIDER`        | `openrouter`                                     | `openrouter`, `ollama`, `anthropic`, `openai`, or `compatible`           |
| `OPENROUTER_API_KEY`  | none                                             | Key when using OpenRouter                                                |
| `ANTHROPIC_API_KEY`   | none                                             | Key when using Anthropic directly                                        |
| `OPENAI_API_KEY`      | none                                             | Key when using OpenAI directly                                           |
| `OLLAMA_API_KEY`      | none                                             | Optional auth for remote Ollama                                          |
| `LLM_API_KEY`         | none                                             | Optional auth for a custom compatible endpoint                           |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1`                   | OpenRouter endpoint                                                      |
| `ANTHROPIC_BASE_URL`  | `https://api.anthropic.com/v1`                   | Anthropic endpoint                                                       |
| `OPENAI_BASE_URL`     | `https://api.openai.com/v1`                      | OpenAI endpoint                                                          |
| `OLLAMA_BASE_URL`     | `http://localhost:11434/v1`                      | Ollama OpenAI-compatible endpoint                                        |
| `LLM_BASE_URL`        | none                                             | Required endpoint for `compatible` (include `/v1` if needed)             |
| `LLM_MODELS`          | automatic discovery                              | Comma-separated model IDs; overrides discovery and supplies the UI picks |
| `STOCKFISH_PATH`      | bundled WASM build                               | Use a native Stockfish binary instead                                    |
| `ANALYSIS_DEPTH`      | `14`                                             | Depth of the referee's search                                            |
| `LLM_MAX_TOKENS`      | Provider default on OpenRouter, `4096` elsewhere | Output token limit per LLM request                                       |
| `PORT`                | `8787`                                           | API port (Vite proxies `/api` to it in dev)                              |

Behind an HTTP proxy? Node's `fetch` ignores `HTTPS_PROXY` unless you set
`NODE_USE_ENV_PROXY=1` (Node 22.21+).

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers how the harness, game loop
and analysis fit together, and which cheap models played well in live tests.

## License note

The bundled engine (`stockfish` npm package) is GPL-3.0. Keep that in mind if
you distribute this project.
