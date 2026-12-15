import { Chess, DEFAULT_POSITION } from "chess.js";
import { useEffect, useRef, useState } from "react";
import type { Arrow } from "react-chessboard";
import {
  canAbort,
  opposite,
  type Action,
  type Color,
  type GameSnapshot,
  type Hint,
  type MoveRecord,
  type ModelInfo,
} from "../../shared/types";
import { api, useGame } from "../api";
import { Link, navigate } from "../router";
import {
  ChartNoAxesColumn,
  Flag,
  FlipVertical2,
  Handshake,
  Lightbulb,
  Link2,
  SkipForward,
  X,
} from "lucide-react";
import { Icon } from "./icons";
import { BADGES, captures } from "../format";
import { Board } from "./Board";
import { ChatPanel } from "./ChatPanel";
import { EvalBar } from "./EvalBar";
import { MindPanel } from "./MindPanel";
import { MoveList } from "./MoveList";
import { PlayerBar } from "./PlayerBar";
import { Summary } from "./Summary";

function useStoredFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? initial : saved === "1";
    } catch {
      return initial;
    }
  });
  const toggle = () =>
    setValue((v) => {
      try {
        localStorage.setItem(key, v ? "0" : "1");
      } catch {
        // storage may be unavailable
      }
      return !v;
    });
  return [value, toggle] as const;
}

const squares = (uci: string) => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4) });

function latestEval(game: GameSnapshot) {
  for (let i = game.moves.length; i >= 0; i--) if (game.evals[i]) return game.evals[i]!;
  return null;
}

function Verdict({ game, move }: { game: GameSnapshot; move: MoveRecord | undefined }) {
  if (!move?.analysis) {
    return <div className="verdict muted">Stockfish grades every move</div>;
  }
  const { class: cls, bestSan } = move.analysis;
  const who = game.players[move.color].label;
  const better =
    bestSan && cls !== "best" && cls !== "forced" && bestSan !== move.san
      ? ` Best was ${bestSan}.`
      : "";
  return (
    <div className={`verdict verdict-${cls}`}>
      <span className={`badge badge-${cls}`}>{BADGES[cls].icon}</span>
      <span>
        <strong>{BADGES[cls].label}.</strong> {who} played {move.san}.{better}
      </span>
    </div>
  );
}

export function Game({ id }: { id: string }) {
  const { game, missing, disconnected, setGame } = useGame(id);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [hint, setHint] = useState<(Hint & { ply: number }) | null>(null);
  const [queued, setQueued] = useState<{ uci: string; ply: number } | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [alternatives, setAlternatives] = useState<ModelInfo[] | null>(null);
  const [switching, setSwitching] = useState(false);
  const [advanceError, setAdvanceError] = useState("");
  const sentPremove = useRef<typeof queued>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [confirmAbort, setConfirmAbort] = useState(false);
  const [spy, toggleSpy] = useStoredFlag("chess-harness:spy", true);
  const plies = game?.moves.length ?? 0;

  useEffect(() => setPending(null), [plies]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const current = viewPly ?? plies;
      if (e.key === "ArrowLeft") setViewPly(Math.max(0, current - 1));
      else if (e.key === "ArrowRight") setViewPly(current + 1 >= plies ? null : current + 1);
      else if (e.key === "Home") setViewPly(0);
      else if (e.key === "End" || e.key === "Escape") setViewPly(null);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [viewPly, plies]);

  const owner = game?.canPlay;
  const version = game?.version;
  const shouldAdvance = !!(
    owner &&
    game?.status === "playing" &&
    !game.error &&
    game.players[game.turn].config.kind !== "human"
  );
  useEffect(() => {
    if (!shouldAdvance || version === undefined || advanceError || alternatives) return;
    let active = true;
    const timer = setTimeout(async () => {
      setAdvancing(true);
      try {
        const res = await api.act(id, { type: "advance", version });
        if (active) setGame(res.snapshot);
      } catch (err) {
        if (active) setAdvanceError((err as Error).message);
      } finally {
        if (active) setAdvancing(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      setAdvancing(false);
    };
  }, [id, version, shouldAdvance, advanceError, alternatives]);

  useEffect(() => {
    if (!queued || !game) return;
    if (game.status === "over" || game.canPlay === false || viewPly !== null) {
      setQueued(null);
      return;
    }
    if (game.moves.length <= queued.ply || game.thinking || sentPremove.current === queued) return;
    const human = (["w", "b"] as const).find((side) => game.players[side].config.kind === "human");
    sentPremove.current = queued;
    setQueued(null);
    if (game.turn !== human || game.moves.length !== queued.ply + 1) return;
    try {
      new Chess(game.fen).move(queued.uci);
    } catch {
      setNotice("Premove cancelled because the move is no longer legal");
      return;
    }
    setHint(null);
    void api.act(id, { type: "move", move: queued.uci }).then(
      (res) => setGame(res.snapshot),
      (err: Error) => setNotice(err.message),
    );
  }, [game, id, queued, viewPly]);

  if (missing) {
    return (
      <div className="center">
        <p>Game not found.</p>
        <Link className="button primary" href="/play">
          New game
        </Link>
      </div>
    );
  }
  if (!game)
    return (
      <div className="center muted">
        {disconnected ? "Reconnecting to the game…" : "Loading game…"}
      </div>
    );

  const humans = (["w", "b"] as const).filter((c) => game.players[c].config.kind === "human");
  const me: Color | null =
    game.canPlay === false ? null : humans.length === 2 ? game.turn : (humans[0] ?? null);
  const home: Color = humans.length === 1 ? humans[0]! : "w";
  const bottom = flipped ? opposite(home) : home;
  const live = viewPly === null || viewPly >= plies;
  const shownPly = live ? plies : viewPly;
  const playing = game.status === "playing";
  const myTurn = playing && me !== null && game.turn === me && !game.thinking;
  const canPremove =
    live && playing && humans.length === 1 && me !== null && game.turn !== me && !pending;
  const shownMove = shownPly > 0 ? game.moves[shownPly - 1] : undefined;
  const fen = live ? (pending ?? game.fen) : (shownMove?.fen ?? DEFAULT_POSITION);
  const taken = captures(fen);

  const arrows: Arrow[] = [];
  if (live && hint?.ply === plies)
    arrows.push({ ...squares(hint.uci), color: "rgba(60, 140, 255, 0.85)" });
  if (live && queued) arrows.push({ ...squares(queued.uci), color: "rgba(226, 100, 95, 0.85)" });
  const bestBefore = shownMove && game.evals[shownPly - 1]?.bestUci;
  if (
    !live &&
    bestBefore &&
    shownMove.analysis &&
    !["best", "forced"].includes(shownMove.analysis.class)
  ) {
    arrows.push({ ...squares(bestBefore), color: "rgba(40, 200, 120, 0.85)" });
  }

  async function act(action: Action) {
    try {
      const res = await api.act(id, action);
      setGame(res.snapshot);
      return res;
    } catch (e) {
      setPending(null);
      setNotice((e as Error).message);
      return null;
    }
  }

  function move(uci: string) {
    if (canPremove) {
      setQueued({ uci, ply: plies });
      return;
    }
    setQueued(null);
    const chess = new Chess(game!.fen);
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      setPending(chess.fen());
    } catch {
      // the server will reject it too
    }
    setHint(null);
    void act({ type: "move", move: uci });
  }

  async function rematch() {
    try {
      const next = await api.createGame(game!.players.b.config, game!.players.w.config);
      navigate(`/play/${next.id}`);
    } catch (e) {
      setNotice((e as Error).message);
    }
  }

  const lastSaid = (c: Color) => {
    const m = game.chat.findLast((msg) => msg.color === c);
    return m && plies - m.ply <= 1 ? m : null;
  };
  const bar = (c: Color) => (
    <PlayerBar
      color={c}
      info={game.players[c]}
      stats={game.stats[c]}
      toMove={playing && game.turn === c}
      thinking={game.thinking === c || (advancing && game.turn === c)}
      captured={taken[c]}
      bubble={lastSaid(c)}
    />
  );
  const offeredBy = game.drawOffer;

  return (
    <div className="game">
      <div className="board-col">
        {bar(opposite(bottom))}
        <div className="board-row">
          <EvalBar
            evaluation={live ? latestEval(game) : (game.evals[shownPly] ?? null)}
            flipped={bottom === "b"}
          />
          <Board
            fen={fen}
            orientation={bottom === "w" ? "white" : "black"}
            interactive={live && ((myTurn && !pending) || canPremove)}
            premoveColor={canPremove ? me : null}
            moveBadge={
              shownMove?.analysis && !pending
                ? {
                    square: shownMove.uci.slice(2, 4),
                    category: shownMove.analysis.class,
                  }
                : undefined
            }
            lastMove={
              shownMove ? { from: shownMove.uci.slice(0, 2), to: shownMove.uci.slice(2, 4) } : null
            }
            arrows={arrows}
            onMove={move}
          />
        </div>
        {bar(bottom)}

        <div className="controls">
          <button className="button ghost" onClick={() => setFlipped((f) => !f)} title="Flip board">
            <Icon as={FlipVertical2} /> Flip
          </button>
          {me && playing && (
            <>
              <button
                className="button"
                disabled={!myTurn || !live}
                onClick={async () => {
                  const res = await act({ type: "hint" });
                  if (res?.hint) setHint({ ...res.hint, ply: plies });
                }}
              >
                <Icon as={Lightbulb} /> Hint
              </button>
              <button
                className="button"
                disabled={offeredBy !== null}
                onClick={() => act({ type: "offer_draw" })}
              >
                <Icon as={Handshake} /> Offer draw
              </button>
              <button
                className={`button ${confirmResign ? "danger" : ""}`}
                onClick={() => (confirmResign ? act({ type: "resign" }) : setConfirmResign(true))}
                onBlur={() => setConfirmResign(false)}
              >
                <Icon as={Flag} /> {confirmResign ? "Confirm resign" : "Resign"}
              </button>
            </>
          )}
          {game.canPlay !== false && playing && canAbort(plies) && (
            <button
              className={`button ${confirmAbort ? "danger" : ""}`}
              title="End the game with no result. Available until both sides have moved."
              onClick={() => (confirmAbort ? act({ type: "abort" }) : setConfirmAbort(true))}
              onBlur={() => setConfirmAbort(false)}
            >
              <Icon as={X} /> {confirmAbort ? "Confirm abort" : "Abort"}
            </button>
          )}
          {game.canPlay !== undefined && (
            <button
              className="button ghost"
              onClick={() =>
                void navigator.clipboard.writeText(location.href).then(
                  () => setNotice("Game link copied"),
                  () => setNotice("Copy the game URL from your address bar."),
                )
              }
            >
              <Icon as={Link2} /> Share
            </button>
          )}
          {queued && (
            <button className="button" onClick={() => setQueued(null)}>
              Cancel premove
            </button>
          )}
          {!playing && (
            <button className="button primary" onClick={() => setSummaryOpen(true)}>
              <Icon as={ChartNoAxesColumn} /> Results
            </button>
          )}
          {!live && (
            <button className="button" onClick={() => setViewPly(null)}>
              <Icon as={SkipForward} /> Back to live
            </button>
          )}
        </div>

        {hint && hint.ply === plies && live && (
          <div className="banner info">Stockfish suggests {hint.san}</div>
        )}
        {disconnected && (
          <div className="banner" role="status">
            Reconnecting…
          </div>
        )}
        {advanceError && (
          <div className="banner error">
            {advanceError}{" "}
            <button className="button tiny" onClick={() => setAdvanceError("")}>
              Retry
            </button>
          </div>
        )}
        {game.canPlay &&
          playing &&
          game.players[game.turn].config.kind === "llm" &&
          (game.error || advanceError || alternatives) && (
            <div className="banner">
              {alternatives ? (
                <>
                  <label>
                    Replacement model{" "}
                    <select
                      aria-label="Replacement model"
                      disabled={switching}
                      defaultValue=""
                      onChange={async (event) => {
                        const model = event.target.value;
                        if (!model) return;
                        setSwitching(true);
                        try {
                          const res = await api.act(id, {
                            type: "switch_model",
                            color: game.turn,
                            model,
                          });
                          setGame(res.snapshot);
                          setAdvanceError("");
                          setAlternatives(null);
                        } catch (err) {
                          setNotice((err as Error).message);
                        } finally {
                          setSwitching(false);
                        }
                      }}
                    >
                      <option value="">Select model</option>
                      {alternatives.map((model) => (
                        <option value={model.id} key={model.id}>
                          {model.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="button tiny"
                    disabled={switching}
                    onClick={() => setAlternatives(null)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  className="button"
                  onClick={async () => {
                    try {
                      setAlternatives((await api.models()).models);
                    } catch (err) {
                      setNotice((err as Error).message);
                    }
                  }}
                >
                  Switch model
                </button>
              )}
            </div>
          )}
        {game.error && (
          <div className="banner error">
            {game.error}
            <button
              className="button tiny"
              disabled={game.canPlay === false}
              onClick={() => act({ type: "retry" })}
            >
              Retry
            </button>
          </div>
        )}
        {playing && offeredBy && me && offeredBy !== me && (
          <div className="banner info">
            {game.players[offeredBy].label} offers a draw
            <button className="button tiny primary" onClick={() => act({ type: "accept_draw" })}>
              Accept
            </button>
            <button className="button tiny" onClick={() => act({ type: "decline_draw" })}>
              Decline
            </button>
          </div>
        )}
        {playing && offeredBy && offeredBy === me && humans.length === 1 && (
          <div className="banner">
            You offered a draw. Waiting for {game.players[opposite(me)].label}…
          </div>
        )}
        {playing && offeredBy && !me && (
          <div className="banner info">
            {game.players[offeredBy].label} offers {game.players[opposite(offeredBy)].label} a draw
          </div>
        )}
        {!me && playing && (
          <div className="banner">
            Watching {game.players.w.label} vs {game.players.b.label}
          </div>
        )}
        {!live && (
          <p className="muted small">Reviewing move {shownPly}. Use ← → to step, Esc to return.</p>
        )}
      </div>

      <div className="side-col">
        <Verdict game={game} move={live ? game.moves.findLast((m) => m.analysis) : shownMove} />
        <MoveList
          game={game}
          viewPly={live ? null : shownPly}
          onSelect={(p) => setViewPly(p === null || p >= plies ? null : p)}
        />
        {game.canPlay !== false && (
          <ChatPanel
            game={game}
            me={me}
            onSend={async (text) => !!(await act({ type: "chat", text }))}
          />
        )}
      </div>

      {game.canPlay !== false && (
        <div className="mind-col">
          <MindPanel game={game} spy={spy} onToggleSpy={toggleSpy} />
        </div>
      )}

      {!playing && summaryOpen && (
        <Summary
          game={game}
          onClose={() => setSummaryOpen(false)}
          onRematch={game.canPlay === false ? undefined : rematch}
        />
      )}
      {notice && <div className="toast">{notice}</div>}
    </div>
  );
}
