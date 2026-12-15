import { useEffect, useState } from "react";
import { request } from "../api";
import { Link } from "../router";

type GameLink = {
  id: string;
  status: "playing" | "over";
  reason: string | null;
  white: string;
  black: string;
};

export function HostedLobby({ signedIn }: { signedIn: boolean }) {
  const [mine, setMine] = useState(false);
  const [games, setGames] = useState<GameLink[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const refresh = () =>
      request<GameLink[]>(`/api/games${mine ? "?mine=1" : ""}`, { signal: abort.signal })
        .then((games) => {
          setGames(games);
          setError("");
        })
        .catch((err: Error) => {
          if (!abort.signal.aborted) setError(err.message);
        });
    void refresh();
    const interval = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15_000);
    return () => {
      abort.abort();
      clearInterval(interval);
    };
  }, [mine]);
  return (
    <section className="panel hosted-panel" id="games">
      <div className="row">
        <h2>{mine ? "My games" : "Watch games"}</h2>
        {signedIn && (
          <div className="segmented compact" role="radiogroup" aria-label="Games to show">
            {([false, true] as const).map((value) => (
              <button
                key={String(value)}
                role="radio"
                aria-checked={mine === value}
                className={mine === value ? "active" : ""}
                onClick={() => setMine(value)}
              >
                {value ? "Mine" : "Everyone"}
              </button>
            ))}
          </div>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !games.length && <p className="muted">No games yet.</p>
      )}
      {games.map((game) => (
        <Link key={game.id} className="watch-game" href={`/play/${game.id}`}>
          <span>
            {game.white} <span className="muted">vs</span> {game.black}
          </span>
          <span className={game.status === "playing" ? "live-label" : "muted"}>
            {game.status === "playing"
              ? "Live"
              : game.reason === "aborted"
                ? "Aborted"
                : "Finished"}
          </span>
        </Link>
      ))}
    </section>
  );
}
