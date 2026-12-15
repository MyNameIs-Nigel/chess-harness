# Architecture

See [Deployment](DEPLOYMENT.md) for Vercel, Supabase and provider setup.

## What makes this fun

Losing to an LLM is rare. The fun is watching one think, scheme and trip up.

- **Stockfish as referee.** It analyzes every move from both sides. An eval bar
  swings live, and each move gets a badge: best, excellent, good, inaccuracy,
  mistake or blunder. "GPT hung its queen" shows up the moment it happens.
- **Spy on the AI.** Its private notebook, reasoning text and every tool call,
  illegal attempts included, appear in a "mind" panel.
- **Banter.** Personas (trash talker, pompous GM, nervous novice, pirate,
  coach) talk through an optional `say` field. You can chat back, and the AI
  can reply while you wait and after the result.
- **Real chess etiquette.** Either side can offer a draw, accept one or resign.
- **Scoreboard at the end.** Accuracy per side, blunder counts, illegal-move
  "hallucinations", hints you used, dollars spent, and a PGN with `[%eval]`
  comments you can paste into Lichess.
- **Any matchup.** Each side is a human, an LLM or Stockfish at a skill level.
  Watching LLM vs LLM, or an LLM against Stockfish level 0, is a show in itself.

## Stack

| Concern                 | Choice                                                                                            | Why / alternatives                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Rules, SAN/UCI, FEN/PGN | `chess.js` (BSD-2, TypeScript)                                                                    | `chessops` is stricter and handles variants, but it is GPL and we need neither.                                     |
| Engine                  | `stockfish` npm 19 (lite single-threaded WASM, GPL-3), spawned as a child process that speaks UCI | It loads in about 200ms and needs no native install. `STOCKFISH_PATH` swaps in a native binary using the same code. |
| Board UI                | `react-chessboard` v5 (MIT)                                                                       | `chessground` gives the Lichess look but is GPL and not React.                                                      |
| Server                  | Hono on Node, with polling on Vercel and SSE locally                                              | Tiny and typed, and `app.request()` makes routes testable without a socket.                                         |
| LLM API                 | Provider adapters using plain `fetch` (OpenAI-compatible chat or Anthropic Messages)              | Local mode selects one provider. Hosted mode uses OpenRouter and configured OpenAI-compatible routers together.     |
| UI / tests              | Vite + React 19, Vitest                                                                           |                                                                                                                     |

## Layout

```
src/
  shared/      types, win%/accuracy/badge math, PGN export (used by server and client)
  server/
    chess/     move parsing that tolerates LLM-style input
    engine/    UCI process wrapper, Stockfish analyzer and player
    llm/       provider config/adapters, shared HTTP retries, model catalog, offline random-mover
    agent/     prompt, toolset and the per-turn agent loop
    game/      GameSession (state machine + orchestration), in-memory store
    test/      fakes: scripted LLM, material-count analyzer
    app.ts     HTTP routes (createApp(deps) for tests)
    index.ts   wiring + static hosting
    arena.ts   headless CLI for running games (LLM vs Stockfish/LLM)
  client/      React app
docs/
```

## Hosted games

Vercel serves the static frontend and one Hono function. PostgreSQL stores snapshots, account policy and usage. The function restores the chess position by replaying UCI moves, retaining draw-by-repetition history. An owner action takes the game row lock before mutation. AI turns are requested separately, with the expected snapshot version, so parallel tabs cannot advance the same turn twice. Readers only see committed snapshots. The owner's page can request the next AI turn, and spectators only read public board state.

Signed-in accounts get one free model (`openrouter/free`) and a short list of inexpensive premium models limited by a weekly allowance per account and a monthly budget for the site. A separate ledger transaction reserves the estimated cost before each remote request. It holds a short PostgreSQL advisory lock to serialize budget and quota checks. Successful OpenRouter requests reconcile against reported cost. The snapshot stores the game and its transcript together. Public responses omit chat, reasoning, notebook and spend data.

## Local game flow

```
human move ─► POST /api/games/:id/actions ─► GameSession.apply()
                                               ├─► Analyzer (Stockfish queue) ─► move badge + eval
                                               ├─► emit snapshot ─► SSE ─► UI
                                               └─► next player is AI? ─► runTurn()
                                                      LLM: agent loop (tools) ─► apply()
                                                      Stockfish: bestmove at skill N ─► apply()
```

`GameSession` is the single authority. Players are adapters that produce an
action for a position. The server pushes the whole snapshot on every change
(it stays small), so the client stays a pure renderer and reconnects for free.

## The harness

**Fresh context every turn.** Each turn sends `[system, state]` and nothing
else. The state message holds an ASCII board, FEN, the piece list, the move
history in SAN, the last move, any check warning, a pending draw offer, the
opponent's chat, and the AI's own notes. The prompt grows with SAN history but does not resend prior tool exchanges. The notebook is the AI's only memory, so
keeping it is a real decision the model makes.

**Toolset** (deliberately tiny):

| Tool          | Args                                                                                                                                                            | Ends turn       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `make_move`   | `move` (SAN or UCI), `say?`                                                                                                                                     | yes, when legal |
| `write_notes` | `notes` (replaces notebook, capped)                                                                                                                             | no              |
| `offer_draw`  | `say?`; the offer goes out with the next `make_move`. Hidden while the opponent's offer is pending, and for three of the model's own moves after its last offer | no              |
| `resign`      | `say?`                                                                                                                                                          | yes             |
| `accept_draw` | `say?`; offered only while the opponent's draw offer is pending                                                                                                 | yes             |

**Turn budget.** Hosted turns allow three model calls, each with an output cap of `LLM_MAX_TOKENS` (default 32,768) and a `LLM_TIMEOUT_SECONDS` deadline (default 180), so reasoning models can think at length. The local default is six. An illegal move returns an
error that lists the legal moves, so the model can correct itself. A reply with
no tool call gets a nudge. When the budget runs out, the harness plays a random
legal move, marks it as a fallback, and counts it against the model. API
failures retry with backoff. If they persist, the game pauses with a Retry
button rather than playing on the model's behalf.

**Robustness for cheap models.** Move input tolerates `1. e4`, `Nf3+`, `e4!`,
`0-0` and UCI. Tool calls written as JSON in plain text are salvaged. A setup
toggle puts the legal-move list in every prompt, which cuts illegal moves a lot
and costs about 100 tokens.

Personas only change the tone of `say`. The system prompt tells every persona
to play its best.

## Stockfish

There are two engine roles, so skill settings never leak into analysis:

- **Analyzer.** One per server, full strength, fixed depth, queued. It
  evaluates every position once and caches the result by ply.
- **Player.** One per Stockfish seat, using `Skill Level` 0–20 and a short
  movetime. It accepts a draw offer only when it is worse.

Move quality uses the Lichess formulas. Here `cp` is centipawns and win% is
from the mover's side:

- `win% = 50 + 50 * (2 / (1 + e^(-0.00368208 * cp)) - 1)`. Mate counts as 0 or 100.
- `accuracy = 103.1668 * e^(-0.04354 * (win%before - win%after)) - 3.1669`, clamped to 0–100.
  Game accuracy is the mean.
- Badges by win% lost: `best` means it matches the engine's move. Then
  `excellent` < 2, `good` < 5, `inaccuracy` < 10, `mistake` < 20, and
  `blunder` from 20 up. A move with no alternative is `forced`.

Hints for the human reuse the cached analysis and are counted on the scoreboard.

## HTTP API

| Method | Path                     | Purpose                                                                                        |
| ------ | ------------------------ | ---------------------------------------------------------------------------------------------- |
| GET    | `/api/models`            | Selected provider’s models, cached 1h, or `LLM_MODELS`. OpenRouter has curated fallback picks. |
| POST   | `/api/games`             | `{ white, black }` player configs; returns a snapshot                                          |
| GET    | `/api/games/:id`         | snapshot                                                                                       |
| GET    | `/api/games/:id/stream`  | SSE: a snapshot on every change                                                                |
| POST   | `/api/games/:id/actions` | `move`, `resign`, `offer_draw`, `accept_draw`, `decline_draw`, `chat`, `hint`, `retry`         |

## Cheap models to try

With the default OpenRouter provider, `/api/models` lists live, priced, tool-capable
models, cheapest first. These were tested live in October 2026, each playing 6–8 moves against
Stockfish level 1:

| Model                                      | $/M in/out   | Accuracy | Cost per move | Notes                                          |
| ------------------------------------------ | ------------ | -------- | ------------- | ---------------------------------------------- |
| `anthropic/claude-haiku-5.5`               | 0.10 / 0.50  | 82–99%   | ~$0.0004      | Best banter, writes useful notes. The default. |
| `openai/gpt-6-luna`                        | 0.10 / 0.50  | 89–98%   | ~$0.0002      | Cheap, solid, fast.                            |
| `deepseek/deepseek-v4.1-flash`             | 0.14 / 0.42  | 99%      | ~$0.0018      | Strongest play, spends reasoning tokens.       |
| `google/gemini-2.5-flash-lite`             | 0.10 / 0.40  | 73%      | ~$0.0002      | Fun, and hallucinates captures.                |
| `qwen/qwen3.7-flash`                       | 0.03 / 0.13  | 82%      | ~$0.0003      | Very cheap, uses lots of emoji.                |
| `mistralai/mistral-small-3.2-24b-instruct` | 0.075 / 0.20 | 78%      | ~$0.0001      | Cheapest, and repeats itself.                  |

Avoid `openai/gpt-5-nano` for live play: it took minutes per move. Some models
(for example `meta/muse-spark-*`) are blocked by OpenRouter account data
policies, and the error surfaces in the game with a Retry button. A full game
costs a cent or two on the models above.

## Not built (yet)

- Persisting games and a per-model Elo leaderboard (SQLite would be enough).
- Clocks and time controls.
- Brilliant-move detection, which needs MultiPV and sacrifice heuristics.
- Letting the LLM "see" the Stockfish eval as a handicap or coaching mode.
