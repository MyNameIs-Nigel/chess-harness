import { Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { AccountState } from "../account";
import { request } from "../api";
import { Icon } from "../components/icons";

type Overview = {
  accounts: number;
  activeWeek: number;
  blocked: number;
  gamesDay: number;
  gamesWeek: number;
  monthSpend: number;
  freeRequestsDay: number;
  settings: {
    monthlyBudget: number;
    defaultWeeklyLimit: number;
    freeDailyRequests: number;
    userDailyRequests: number;
  };
  catalogLive: boolean;
  models: {
    id: string;
    name: string;
    free: boolean;
    promptPrice: number;
    completionPrice: number;
    pricingKnown: boolean;
  }[];
};
type Row = {
  id: string;
  github: string | null;
  admin: boolean;
  blocked: boolean;
  weeklyLimit: number | null;
  effectiveLimit: number;
  weekSpend: number;
  monthSpend: number;
  games: number;
  createdAt: string;
  seenAt: string;
};

const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
};

export function AdminPage({ session }: { session: AccountState }) {
  const { account, ready } = session;
  const [overview, setOverview] = useState<Overview | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const admin = !!account?.admin;
  useEffect(() => {
    if (!admin) return;
    request<Overview>("/api/admin/overview").then(setOverview, (err: Error) =>
      setStatus(err.message),
    );
  }, [admin]);
  useEffect(() => {
    if (!admin) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () =>
        request<Row[]>(`/api/admin/accounts?q=${encodeURIComponent(query)}`, {
          signal: abort.signal,
        }).then(setRows, (err: Error) => !abort.signal.aborted && setStatus(err.message)),
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [admin, query]);

  if (!ready) return <p className="center muted">Loading…</p>;
  if (!admin)
    return (
      <div className="center">
        <h1>Admins only</h1>
        <p className="muted">This account is not on the admin list.</p>
      </div>
    );

  async function save(row: Row, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const raw = String(data.get("limit") ?? "").trim();
    const weeklyLimit = raw === "" ? null : Number(raw);
    const blocked = data.get("blocked") === "on";
    if (weeklyLimit !== null && !(weeklyLimit >= 0 && weeklyLimit <= 1000)) {
      setStatus("Weekly limit must be between 0 and 1000 dollars");
      return;
    }
    try {
      await request(`/api/admin/accounts/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ weeklyLimit, blocked }),
      });
      setRows((all) =>
        all!.map((r) =>
          r.id === row.id
            ? {
                ...r,
                weeklyLimit,
                blocked,
                effectiveLimit: weeklyLimit ?? overview?.settings.defaultWeeklyLimit ?? 0,
              }
            : r,
        ),
      );
      setEditing(null);
      setStatus(`Saved ${row.github ?? row.id}`);
    } catch (err) {
      setStatus((err as Error).message);
    }
  }

  const s = overview?.settings;
  const budgetShare =
    s && s.monthlyBudget > 0 ? Math.min(1, overview.monthSpend / s.monthlyBudget) : 0;
  return (
    <div className="admin">
      <header className="page-head">
        <h1>Admin</h1>
        <p className="muted">Allowances, accounts and the site’s model budget</p>
      </header>
      {status && (
        <p className="banner" role="status">
          {status}
        </p>
      )}

      {overview && s && (
        <section className="stats">
          <div className="stat stat-wide">
            <span className="stat-label">Model spend this month</span>
            <span className="stat-figure">
              {usd(overview.monthSpend)}
              <span className="stat-of"> of {usd(s.monthlyBudget)}</span>
            </span>
            <span className="meter" aria-hidden="true">
              <span style={{ width: `${budgetShare * 100}%` }} />
            </span>
            {s.monthlyBudget === 0 && (
              <span className="hint">
                Premium models are off until OPENROUTER_MONTHLY_BUDGET is set
              </span>
            )}
          </div>
          <div className="stat">
            <span className="stat-label">Accounts</span>
            <span className="stat-figure">{overview.accounts}</span>
            <span className="hint">
              {overview.activeWeek} active this week
              {overview.blocked > 0 && `, ${overview.blocked} blocked`}
            </span>
          </div>
          <div className="stat">
            <span className="stat-label">Games today</span>
            <span className="stat-figure">{overview.gamesDay}</span>
            <span className="hint">{overview.gamesWeek} this week</span>
          </div>
          <div className="stat">
            <span className="stat-label">Free requests today</span>
            <span className="stat-figure">
              {overview.freeRequestsDay}
              <span className="stat-of"> of {s.freeDailyRequests}</span>
            </span>
            <span className="hint">{s.userDailyRequests} per account</span>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2 className="card-title">Accounts</h2>
          <label className="search">
            <Icon as={Search} />
            <input
              type="search"
              placeholder="GitHub name or account ID"
              aria-label="Search accounts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <p className="hint">
          Default weekly allowance {usd(s?.defaultWeeklyLimit ?? 0)} per account. Leave a limit
          blank to use the default, or set 0 to turn premium models off for that account.
        </p>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Last seen</th>
                <th className="num">Games</th>
                <th className="num">This week</th>
                <th className="num">This month</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows?.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">
                    No accounts match
                  </td>
                </tr>
              )}
              {rows?.map((row) => (
                <AccountRow
                  key={row.id}
                  row={row}
                  editing={editing === row.id}
                  onEdit={() => setEditing(editing === row.id ? null : row.id)}
                  onSave={(e) => void save(row, e)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {overview && (
        <section className="card">
          <h2 className="card-title">Models</h2>
          <p className="hint">
            The premium list comes from OPENROUTER_PAID_MODELS. Prices are per million tokens
            {!overview.catalogLive &&
              ". OpenRouter’s catalog is unavailable, so ceilings are shown"}
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>ID</th>
                  <th className="num">Input</th>
                  <th className="num">Output</th>
                  <th>Access</th>
                </tr>
              </thead>
              <tbody>
                {overview.models.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td className="mono muted">{m.id}</td>
                    <td className="num">{m.free ? "–" : `$${m.promptPrice.toFixed(2)}`}</td>
                    <td className="num">{m.free ? "–" : `$${m.completionPrice.toFixed(2)}`}</td>
                    <td>{m.free ? "Everyone" : "Weekly allowance"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function AccountRow({
  row,
  editing,
  onEdit,
  onSave,
}: {
  row: Row;
  editing: boolean;
  onEdit: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const share = row.effectiveLimit > 0 ? row.weekSpend / row.effectiveLimit : 0;
  return (
    <>
      <tr className={editing ? "selected" : undefined}>
        <td>
          <span className="account-name">{row.github ?? "Unknown"}</span>
          <span className="mono muted small">{row.id.slice(0, 8)}</span>
        </td>
        <td className="muted">{ago(row.seenAt)}</td>
        <td className="num">{row.games}</td>
        <td className="num">
          {usd(row.weekSpend)}{" "}
          <span className={`muted${share > 0.8 ? " warn-text" : ""}`}>
            / {usd(row.effectiveLimit)}
            {row.weeklyLimit === null ? "" : "*"}
          </span>
        </td>
        <td className="num">{usd(row.monthSpend)}</td>
        <td>
          {row.blocked ? (
            <span className="status status-bad">Blocked</span>
          ) : row.admin ? (
            <span className="status">Admin</span>
          ) : (
            <span className="status status-ok">Active</span>
          )}
        </td>
        <td className="num">
          <button className="button tiny ghost" onClick={onEdit}>
            {editing ? "Close" : "Edit"}
          </button>
        </td>
      </tr>
      {editing && (
        <tr className="edit-row">
          <td colSpan={7}>
            <form className="inline-form" onSubmit={onSave}>
              <label>
                Weekly limit in dollars
                <input
                  name="limit"
                  type="number"
                  min="0"
                  max="1000"
                  step="0.01"
                  placeholder="Default"
                  defaultValue={row.weeklyLimit ?? ""}
                />
              </label>
              <label className="check">
                <input name="blocked" type="checkbox" defaultChecked={row.blocked} />
                Block this account from starting games and model turns
              </label>
              <button className="button primary">Save</button>
              <span className="mono muted small">{row.id}</span>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
