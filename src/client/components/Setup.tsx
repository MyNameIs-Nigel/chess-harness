import { ArrowLeftRight } from "lucide-react";
import { useEffect, useState } from "react";
import { PERSONAS } from "../../shared/personas";
import {
  FREE_MODEL_ID,
  type Color,
  type Health,
  type ModelInfo,
  type PersonaId,
  type PlayerConfig,
  type ReasoningEffort,
} from "../../shared/types";
import type { Account } from "../account";
import { api } from "../api";
import { auth } from "../auth";
import { estimateGameCost, formatUsd } from "../format";
import { Icon, KIND_ICONS } from "./icons";
import { usageWords } from "./UsageRing";

type Kind = PlayerConfig["kind"];

interface Seat {
  kind: Kind;
  model: string;
  customModel: string;
  persona: PersonaId;
  showLegalMoves: boolean;
  reasoning: ReasoningEffort | "";
  skill: number;
}

const STORAGE_KEY = "chess-harness:setup";
const DEFAULT_MODEL = auth ? FREE_MODEL_ID : "anthropic/claude-haiku-5.5";
const KIND_LABELS: Record<Kind, string> = { human: "You", llm: "Model", stockfish: "Stockfish" };
/** What each curated model is like, from live tests. */
const BLURBS: Record<string, string> = {
  [FREE_MODEL_ID]: "OpenRouter picks an available free model each turn, so strength varies",
  "anthropic/claude-haiku-5.5": "The best banter, and it keeps useful notes",
  "openai/gpt-6-luna": "Quick and steady",
  "deepseek/deepseek-v4.1-flash": "The strongest player here, and a slower thinker",
};

const defaultSeat = (kind: Kind): Seat => ({
  kind,
  model: DEFAULT_MODEL,
  customModel: "",
  persona: "trash_talker",
  showLegalMoves: true,
  reasoning: "",
  skill: 3,
});

function loadSeats(): Record<Color, Seat> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Record<
      Color,
      Seat
    > | null;
    if (saved?.w && saved.b) return saved;
  } catch {
    // ignore unreadable storage
  }
  return { w: defaultSeat("human"), b: defaultSeat("llm") };
}

function toConfig(seat: Seat): PlayerConfig {
  switch (seat.kind) {
    case "human":
      return { kind: "human" };
    case "stockfish":
      return { kind: "stockfish", skill: seat.skill };
    case "llm":
      return {
        kind: "llm",
        model: (!auth && seat.customModel.trim()) || seat.model,
        persona: seat.persona,
        showLegalMoves: seat.showLegalMoves,
        ...(!auth && seat.reasoning && { reasoning: seat.reasoning }),
      };
  }
}

const price = (m: ModelInfo) =>
  m.pricingKnown === false
    ? "pricing unavailable"
    : m.promptPrice === 0 && m.completionPrice === 0
      ? "free"
      : `$${m.promptPrice}/$${m.completionPrice} per M`;

type Catalog = { models: ModelInfo[]; recommended: string[]; live: boolean };

export function Setup({
  account,
  onStart,
}: {
  account?: Account | null;
  onStart: (id: string) => void;
}) {
  const [seats, setSeats] = useState(loadSeats);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [listed, setListed] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.models().then(
      (data) => {
        setCatalog(data);
        const preferred = data.models.some((m) => m.id === DEFAULT_MODEL)
          ? DEFAULT_MODEL
          : (data.recommended.find((id) => data.models.some((m) => m.id === id)) ??
            data.models.find((m) => m.id !== "local/random-mover")?.id ??
            "local/random-mover");
        setSeats(
          (current) =>
            Object.fromEntries(
              (["w", "b"] as const).map((color) => {
                const seat = current[color];
                return [
                  color,
                  data.models.some((m) => m.id === seat.model)
                    ? seat
                    : { ...seat, model: preferred, reasoning: "" },
                ];
              }),
            ) as Record<Color, Seat>,
        );
      },
      (e: Error) => setError(e.message),
    );
    api.health().then(setHealth, () => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seats));
    } catch {
      // storage may be unavailable
    }
  }, [seats]);

  const update = (color: Color, patch: Partial<Seat>) =>
    setSeats((s) => ({ ...s, [color]: { ...s[color], ...patch } }));

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const game = await api.createGame(toConfig(seats.w), toConfig(seats.b), listed);
      onStart(game.id);
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  }

  const usesLlm = seats.w.kind === "llm" || seats.b.kind === "llm";
  const premium = account?.premium;
  return (
    <section className="setup">
      <header className="page-head">
        <h1>New game</h1>
        <p className="lede">
          Choose who sits on each side. Stockfish grades every move, and you can read the model’s
          notebook while it plans.
        </p>
      </header>
      {health && !health.llm && usesLlm && (
        <div className="banner warn">
          Remote models are unavailable. You can still play an offline opponent.
        </div>
      )}
      {catalog && !catalog.live && (
        <div className="banner">Some model details are unavailable right now.</div>
      )}
      {auth && usesLlm && premium && premium.status !== "available" && premium.status !== "off" && (
        <div className="banner">{usageWords(premium)}. The free model is always available.</div>
      )}
      <div className="seats">
        {(["w", "b"] as const).map((color) => (
          <SeatCard
            key={color}
            color={color}
            seat={seats[color]}
            catalog={catalog}
            onChange={(p) => update(color, p)}
          />
        ))}
      </div>
      <div className="setup-actions">
        <button className="button ghost" onClick={() => setSeats((s) => ({ w: s.b, b: s.w }))}>
          <Icon as={ArrowLeftRight} /> Swap sides
        </button>
        {auth && (
          <label className="check">
            <input
              type="checkbox"
              checked={listed}
              onChange={(event) => setListed(event.target.checked)}
            />
            List in the public lobby
          </label>
        )}
        <button
          className="button primary big"
          disabled={
            starting ||
            (!!auth &&
              usesLlm &&
              (!catalog ||
                [seats.w, seats.b].some(
                  (seat) =>
                    seat.kind === "llm" && !catalog.models.some((model) => model.id === seat.model),
                )))
          }
          onClick={start}
        >
          {starting ? "Setting up the board…" : "Start game"}
        </button>
      </div>
      {error && <div className="banner error">{error}</div>}
    </section>
  );
}

function SeatCard({
  color,
  seat,
  catalog,
  onChange,
}: {
  color: Color;
  seat: Seat;
  catalog: Catalog | null;
  onChange: (patch: Partial<Seat>) => void;
}) {
  const models = catalog?.models ?? [];
  const byId = new Map(models.map((m) => [m.id, m]));
  const chosen = byId.get(seat.customModel.trim() || seat.model);

  return (
    <div className={`seat seat-${color}`}>
      <h2 className="seat-title">
        <span className={`swatch swatch-${color}`} aria-hidden="true" />
        {color === "w" ? "White" : "Black"}
      </h2>
      <div
        className="segmented"
        role="radiogroup"
        aria-label={`${color === "w" ? "White" : "Black"} player`}
      >
        {(["human", "llm", "stockfish"] as const).map((kind) => (
          <button
            key={kind}
            role="radio"
            aria-checked={seat.kind === kind}
            className={seat.kind === kind ? "active" : ""}
            onClick={() => onChange({ kind })}
          >
            <Icon as={KIND_ICONS[kind]} /> {KIND_LABELS[kind]}
          </button>
        ))}
      </div>

      {seat.kind === "llm" && (
        <div className="fields">
          {auth ? (
            <fieldset className="model-list">
              <legend>Model</legend>
              {!catalog && <p className="hint">Loading models…</p>}
              {models.map((m) => {
                const free = m.promptPrice === 0 && m.completionPrice === 0;
                return (
                  <label
                    key={m.id}
                    className={`model-option${seat.model === m.id ? " chosen" : ""}`}
                  >
                    <input
                      type="radio"
                      name={`model-${color}`}
                      checked={seat.model === m.id}
                      onChange={() => onChange({ model: m.id, customModel: "", reasoning: "" })}
                    />
                    <span className="model-text">
                      <span className="model-name">
                        {m.name}
                        {!free && <span className="tag">Weekly allowance</span>}
                      </span>
                      {BLURBS[m.id] && <span className="hint">{BLURBS[m.id]}</span>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : (
            <>
              <label>
                Model
                <select
                  value={seat.model}
                  onChange={(e) => onChange({ model: e.target.value, customModel: "" })}
                >
                  {!byId.has(seat.model) && <option value={seat.model}>{seat.model}</option>}
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {price(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Or a model ID from your configured provider
                <input
                  placeholder="Model ID"
                  value={seat.customModel}
                  onChange={(e) => onChange({ customModel: e.target.value })}
                />
              </label>
            </>
          )}
          <div className="row">
            <label>
              Personality
              <select
                value={seat.persona}
                onChange={(e) => onChange({ persona: e.target.value as PersonaId })}
              >
                {Object.entries(PERSONAS).map(([id, p]) => (
                  <option key={id} value={id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {!auth && (
              <label>
                Reasoning
                <select
                  value={seat.reasoning}
                  onChange={(e) => onChange({ reasoning: e.target.value as Seat["reasoning"] })}
                  disabled={chosen ? !chosen.reasoning : false}
                >
                  <option value="">Model default</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>
            )}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={seat.showLegalMoves}
              onChange={(e) => onChange({ showLegalMoves: e.target.checked })}
            />
            Show the model its legal moves
          </label>
          {!auth && chosen && chosen.pricingKnown !== false && (
            <p className="hint">
              About {formatUsd(estimateGameCost(chosen, Boolean(seat.reasoning)))} per 40-move game
            </p>
          )}
        </div>
      )}

      {seat.kind === "stockfish" && (
        <div className="fields">
          <label>
            <span className="row-label">
              Skill level <span className="figure">{seat.skill} / 20</span>
            </span>
            <input
              type="range"
              min={0}
              max={20}
              value={seat.skill}
              onChange={(e) => onChange({ skill: Number(e.target.value) })}
            />
          </label>
          <p className="hint">Level 0 still beats most language models. Level 20 beats everyone</p>
        </div>
      )}

      {seat.kind === "human" && (
        <div className="fields">
          <p className="hint">Drag or click pieces to move. Hints are counted on the scoresheet</p>
        </div>
      )}
    </div>
  );
}
