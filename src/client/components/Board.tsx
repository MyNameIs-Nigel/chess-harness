import { Chess, type Square } from "chess.js";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { Color, MoveClass } from "../../shared/types";
import { BADGES } from "../format";
import { Chessboard, type Arrow } from "react-chessboard";

interface Props {
  /** Distinct per board on one page. */
  id?: string;
  fen: string;
  orientation: "white" | "black";
  /** The human may move the side to move. */
  interactive: boolean;
  premoveColor?: Color | null;
  moveBadge?: { square: string; category: MoveClass };
  lastMove: { from: string; to: string } | null;
  arrows: Arrow[];
  onMove: (uci: string) => void;
}

const PROMOTIONS = ["q", "r", "b", "n"] as const;
const GLYPH: Record<string, string> = { q: "♛", r: "♜", b: "♝", n: "♞" };

export function Board({
  id = "main",
  fen,
  orientation,
  interactive,
  premoveColor,
  moveBadge,
  lastMove,
  arrows,
  onMove,
}: Props) {
  const chess = useMemo(() => new Chess(fen), [fen]);
  const preview = useMemo(() => {
    if (!premoveColor) return chess;
    const parts = fen.split(" ");
    parts[1] = premoveColor;
    parts[3] = "-";
    return new Chess(parts.join(" "));
  }, [chess, fen, premoveColor]);
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);

  useEffect(() => {
    setSelected(null);
    setPromotion(null);
  }, [fen, interactive]);

  const targets = useMemo(
    () => (selected ? preview.moves({ square: selected, verbose: true }) : []),
    [preview, selected],
  );

  function attempt(from: Square, to: Square): "moved" | "promoting" | null {
    const candidates = preview.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!candidates.length) return null;
    setSelected(null);
    if (candidates.some((m) => m.promotion)) {
      setPromotion({ from, to });
      return "promoting";
    }
    onMove(from + to);
    return "moved";
  }

  const squareStyles: Record<string, CSSProperties> = {};
  if (lastMove) {
    squareStyles[lastMove.from] = squareStyles[lastMove.to] = {
      background: "rgba(214, 170, 82, 0.5)",
    };
  }
  if (chess.inCheck()) {
    const king = chess.findPiece({ type: "k", color: chess.turn() })[0];
    if (king)
      squareStyles[king] = {
        background:
          "radial-gradient(circle, rgba(214,82,64,.85) 0%, rgba(214,82,64,.25) 60%, transparent 75%)",
      };
  }
  if (selected) squareStyles[selected] = { background: "rgba(110, 160, 230, 0.5)" };
  for (const m of targets) {
    squareStyles[m.to] = {
      ...squareStyles[m.to],
      backgroundImage: m.captured
        ? "radial-gradient(circle, transparent 58%, rgba(20,30,40,.35) 60%)"
        : "radial-gradient(circle, rgba(20,30,40,.35) 22%, transparent 24%)",
    };
  }

  const mine = (pieceType: string) => interactive && pieceType[0] === preview.turn();

  return (
    <div className="board">
      <Chessboard
        options={{
          id,
          position: fen,
          boardOrientation: orientation,
          allowDragging: interactive,
          canDragPiece: ({ piece }) => mine(piece.pieceType),
          onPieceDrop: ({ sourceSquare, targetSquare }) =>
            !!targetSquare &&
            attempt(sourceSquare as Square, targetSquare as Square) === "moved" &&
            !premoveColor,
          onSquareClick: ({ square, piece }) => {
            if (!interactive) return;
            if (selected && attempt(selected, square as Square)) return;
            setSelected(
              piece && mine(piece.pieceType) && square !== selected ? (square as Square) : null,
            );
          },
          squareStyles,
          arrows,
          lightSquareStyle: { backgroundColor: "#e9e0cc" },
          darkSquareStyle: { backgroundColor: "#b08a62" },
          lightSquareNotationStyle: { color: "#9c7b55", fontSize: "11px", fontWeight: 500 },
          darkSquareNotationStyle: { color: "#f1e9d8", fontSize: "11px", fontWeight: 500 },
          animationDurationInMs: 180,
        }}
      />
      {moveBadge &&
        (() => {
          const file = moveBadge.square.charCodeAt(0) - 97;
          const rank = Number(moveBadge.square[1]) - 1;
          const col = orientation === "white" ? file : 7 - file;
          const row = orientation === "white" ? 7 - rank : rank;
          const badge = BADGES[moveBadge.category];
          return (
            <span
              className={`board-badge badge badge-${moveBadge.category}`}
              title={badge.label}
              aria-label={badge.label}
              style={{ top: `${row * 12.5}%`, left: `${col * 12.5 + 11.5}%` }}
            >
              {badge.icon}
            </span>
          );
        })()}
      {promotion && (
        <div className="promotion" role="dialog" aria-label="Choose promotion piece">
          {PROMOTIONS.map((p) => (
            <button
              key={p}
              className={preview.turn() === "w" ? "white-piece" : "black-piece"}
              onClick={() => {
                onMove(promotion.from + promotion.to + p);
                setPromotion(null);
              }}
            >
              {GLYPH[p]}
            </button>
          ))}
          <button className="cancel" onClick={() => setPromotion(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
