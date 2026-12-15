import { Chess } from "chess.js";
import { Bot } from "lucide-react";
import { useEffect, useState } from "react";
import { FREE_MODEL_ID, type ModelInfo } from "../../shared/types";
import type { AccountState } from "../account";
import { api } from "../api";
import { auth } from "../auth";
import { Board } from "../components/Board";
import { EvalBar } from "../components/EvalBar";
import { Icon } from "../components/icons";
import { Link } from "../router";

// 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6??, walking into 4.Qxf7#.
const demo = new Chess();
for (const san of ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6"]) demo.move(san);
const DEMO_FEN = demo.fen();

const FEATURES = [
  {
    glyph: "??",
    title: "Every move gets a grade",
    text: "Stockfish analyzes both sides at full strength and marks each move best, excellent, good, inaccuracy, mistake or blunder. The eval bar swings the moment a queen hangs.",
  },
  {
    glyph: "?!",
    title: "The notebook is open",
    text: "Each turn the model starts fresh, and its notebook is its only memory. You can read it, with its reasoning and every tool call, illegal moves included.",
  },
  {
    glyph: "!?",
    title: "Table talk",
    text: "Give it a personality: trash talker, pompous grandmaster, nervous novice, pirate captain or friendly coach. Chat back and it reads your message on its next turn.",
  },
  {
    glyph: "=",
    title: "Any matchup",
    text: "Either side can be you, a model or Stockfish from level 0 to 20. Two models playing each other is a show of its own.",
  },
  {
    glyph: "+−",
    title: "The scoresheet",
    text: "Accuracy, blunder counts, illegal move attempts, the worst move with the engine’s better idea, and an annotated PGN to paste into Lichess.",
  },
];

const BLURBS: Record<string, string> = {
  "anthropic/claude-haiku-5.5": "The best banter, and it keeps useful notes",
  "openai/gpt-6-luna": "Quick and steady",
  "deepseek/deepseek-v4.1-flash": "The strongest player here",
};

export function Landing({ session }: { session: AccountState }) {
  const [premium, setPremium] = useState<ModelInfo[]>([]);
  useEffect(() => {
    if (!auth) return;
    api.models().then(
      (data) =>
        setPremium(
          data.models.filter(
            (m) => m.id !== FREE_MODEL_ID && (m.promptPrice > 0 || m.completionPrice > 0),
          ),
        ),
      () => {},
    );
  }, []);

  return (
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <h1 className="display">Watch a language model talk itself into a blunder</h1>
          <p className="lede">
            Play chess against language models, or set two of them against each other. Stockfish
            grades every move from both sides, and the model’s private notebook is open for you to
            read.
          </p>
          <div className="hero-actions">
            <Link className="button primary big" href="/play">
              Play a game
            </Link>
            <Link className="button ghost big" href="/play#games">
              Watch live games
            </Link>
          </div>
          {auth && !session.account && (
            <p className="hint">Sign in with GitHub to play. The free model costs you nothing</p>
          )}
        </div>

        <figure className="hero-visual" aria-label="A game in progress">
          <div className="preview">
            <div className="preview-bar">
              <span className="avatar">
                <Icon as={Bot} size={18} />
              </span>
              <span className="who">
                <strong>gpt-6-luna</strong>
                <span className="muted small">Pompous grandmaster</span>
              </span>
              <span className="preview-bubble">
                Nf6. Your queen must now retreat, as history demands
              </span>
            </div>
            <div className="board-row">
              <EvalBar
                evaluation={{ score: { mate: 1 }, whiteWin: 100, bestUci: null, bestSan: null }}
                flipped={false}
              />
              <Board
                id="landing"
                fen={DEMO_FEN}
                orientation="white"
                interactive={false}
                moveBadge={{ square: "f6", category: "blunder" }}
                lastMove={{ from: "g8", to: "f6" }}
                arrows={[{ startSquare: "h5", endSquare: "f7", color: "rgba(214, 82, 64, 0.85)" }]}
                onMove={() => {}}
              />
            </div>
            <div className="verdict verdict-blunder">
              <span className="badge badge-blunder">??</span>
              <span>
                <strong>Blunder.</strong> gpt-6-luna played Nf6. Best was g6, and Qxf7 is mate
              </span>
            </div>
          </div>
          <aside className="preview-notebook">
            <div className="notebook-title">gpt-6-luna’s notebook</div>
            <pre>
              {
                "Queen on h5 is premature.\nDevelop with tempo: Nf6 hits her.\nf7 is covered by the king."
              }
            </pre>
          </aside>
        </figure>
      </section>

      <section className="section features">
        <h2 className="section-title">What happens at the board</h2>
        <ul className="feature-list">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <span className="glyph" aria-hidden="true">
                {f.glyph}
              </span>
              <div>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="section harness">
        <div>
          <h2 className="section-title">Five tools and a notebook</h2>
          <p>
            Each turn the model sees the board, the move list, any chat and its own notes, and
            nothing else. It answers by calling a tool. An illegal move comes back with the list of
            legal ones so it can try again. If it still cannot find one, the harness plays a random
            move and marks it on the scoresheet.
          </p>
        </div>
        <pre className="tool-card">
          <span className="tool">make_move</span>(move, say?){"\n"}
          <span className="tool">write_notes</span>(notes){"\n"}
          <span className="tool">offer_draw</span>(say?){"\n"}
          <span className="tool">accept_draw</span>(say?){"\n"}
          <span className="tool">resign</span>(say?)
        </pre>
      </section>

      {auth && (
        <section className="section models">
          <h2 className="section-title">Who you can play</h2>
          <div className="model-columns">
            <div className="model-group">
              <h3>Free model</h3>
              <p>
                Anyone signed in can play it. OpenRouter picks an available free model each turn, so
                its strength and manners vary from game to game.
              </p>
            </div>
            {premium.length > 0 && (
              <div className="model-group">
                <h3>With a weekly allowance</h3>
                <p>
                  Signed-in players also get a weekly allowance for a few inexpensive models that
                  play well. The ring next to your name shows how much is left.
                </p>
                <ul className="model-names">
                  {premium.map((m) => (
                    <li key={m.id}>
                      <span>{m.name}</span>
                      {BLURBS[m.id] && <span className="muted">{BLURBS[m.id]}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="section closing">
        <h2 className="display small-display">Set up a board</h2>
        <Link className="button primary big" href="/play">
          Play a game
        </Link>
      </section>
    </div>
  );
}
