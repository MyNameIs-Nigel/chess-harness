import { useEffect, useState, type FormEvent } from "react";
import { request } from "../api";

type GameLink = { id: string; status: "playing" | "over"; white: string; black: string };
type Account = { id: string; role: "guest" | "trusted"; monthly_budget: string };
type Model = { id: string; name: string; free: boolean; guest: boolean; trusted: boolean };
const write = (path: string, data: unknown) =>
  request(path, { method: "PUT", body: JSON.stringify(data) });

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
    <section className="panel hosted-panel">
      <div className="row">
        <h2>{mine ? "My games" : "Watch games"}</h2>
        {signedIn && (
          <button className="button" onClick={() => setMine(!mine)}>
            {mine ? "Watch games" : "My games"}
          </button>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !games.length && <p className="muted">No games yet.</p>
      )}
      {games.map((game) => (
        <a key={game.id} className="watch-game" href={`#/game/${game.id}`}>
          <span>
            {game.white} vs {game.black}
          </span>
          <span className={game.status === "playing" ? "live-label" : "muted"}>
            {game.status === "playing" ? "Live" : "Finished"}
          </span>
        </a>
      ))}
    </section>
  );
}

export function AdminPanel() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    Promise.all([request<Account[]>("/api/admin/accounts"), request<Model[]>("/api/admin/models")])
      .then(([users, catalog]) => {
        setAccounts(users);
        setModels(catalog);
      })
      .catch((err: Error) => setStatus(err.message));
  }, []);
  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const id = String(data.get("id"));
    const role = data.get("role") === "trusted" ? "trusted" : "guest";
    const budget = role === "trusted" ? Number(data.get("budget")) : 0;
    setPending(true);
    try {
      await write(`/api/admin/accounts/${encodeURIComponent(id)}`, { role, monthlyBudget: budget });
      setAccounts((rows) =>
        rows.map((row) => (row.id === id ? { id, role, monthly_budget: String(budget) } : row)),
      );
      setStatus("Account saved.");
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function saveModel(model: Model, role: "guest" | "trusted", enabled: boolean) {
    const next = { ...model, [role]: enabled };
    setPending(true);
    try {
      await write("/api/admin/models", {
        model: next.id,
        guest: next.guest,
        trusted: next.trusted,
      });
      setModels((rows) => rows.map((row) => (row.id === next.id ? next : row)));
      setStatus("Model policy saved.");
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="panel hosted-panel">
      <h2>Admin</h2>
      {status && <p role="status">{status}</p>}
      <h3>Accounts</h3>
      <form className="fields" onSubmit={saveAccount}>
        <label>
          Account ID
          <input name="id" list="account-ids" required />
        </label>
        <datalist id="account-ids">
          {accounts.map((row) => (
            <option key={row.id} value={row.id}>
              {row.role} · ${row.monthly_budget}/month
            </option>
          ))}
        </datalist>
        <label>
          Role
          <select name="role">
            <option value="guest">Guest</option>
            <option value="trusted">Trusted</option>
          </select>
        </label>
        <label>
          Monthly allowance (USD)
          <input
            name="budget"
            type="number"
            min="0"
            max="1000"
            step="0.01"
            defaultValue="0"
            required
          />
        </label>
        <button className="button primary" disabled={pending}>
          Save account
        </button>
      </form>
      <h3>Allowed models</h3>
      <div className="model-policy">
        {models.map((model) => (
          <div className="policy-row" key={model.id}>
            <span>{model.name}</span>
            {(["guest", "trusted"] as const).map((role) => (
              <label className="check" key={role}>
                <input
                  type="checkbox"
                  checked={model[role]}
                  disabled={pending || (!model.free && role === "guest")}
                  onChange={(event) => void saveModel(model, role, event.target.checked)}
                />
                {role === "guest" ? "Guest" : "Trusted"}
              </label>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
