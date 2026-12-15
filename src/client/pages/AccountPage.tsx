import { Download, LogOut, Trash2 } from "lucide-react";
import { useState } from "react";
import type { AccountState } from "../account";
import { request } from "../api";
import { auth } from "../auth";
import { Icon } from "../components/icons";
import { UsageRing, usageWords } from "../components/UsageRing";
import { Link, navigate } from "../router";

export function AccountPage({ session }: { session: AccountState }) {
  const { account, ready, signIn, signOut } = session;
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  if (!auth) return <p className="center muted">Accounts are only used on the hosted site.</p>;
  if (!ready) return <p className="center muted">Loading…</p>;
  if (!account)
    return (
      <div className="center">
        <h1>Your account</h1>
        <p className="muted">Sign in to see your account.</p>
        <button className="button primary" onClick={() => void signIn()}>
          Sign in with GitHub
        </button>
      </div>
    );

  async function download() {
    setBusy(true);
    try {
      const data = await request<unknown>("/api/account/export");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = Object.assign(document.createElement("a"), {
        href: url,
        download: "llm-chess-data.json",
      });
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await request("/api/account", { method: "DELETE" });
      await auth?.signOut();
      navigate("/");
    } catch (err) {
      setStatus((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <header className="page-head">
        <h1>Your account</h1>
        <p className="muted">
          Signed in with GitHub as <strong className="text">{account.github ?? "unknown"}</strong>
        </p>
      </header>
      {status && (
        <p className="banner error" role="alert">
          {status}
        </p>
      )}

      <section className="card">
        <h2 className="card-title">Weekly allowance</h2>
        <div className="allowance">
          <UsageRing premium={account.premium} size={40} />
          <p>
            {usageWords(account.premium)}.{" "}
            {account.premium.status !== "blocked" &&
              "The allowance covers the inexpensive models and refills over a rolling week. The free model doesn’t use it."}
          </p>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">Your data</h2>
        <p className="muted">
          A file with your account record, every game you created and your model usage. The{" "}
          <Link href="/privacy">privacy page</Link> explains what each part is.
        </p>
        <div className="card-actions">
          <button className="button" disabled={busy} onClick={() => void download()}>
            <Icon as={Download} /> Download my data
          </button>
          <button className="button ghost" onClick={signOut}>
            <Icon as={LogOut} /> Sign out
          </button>
        </div>
      </section>

      <section className="card danger-zone">
        <h2 className="card-title">Delete account</h2>
        <p className="muted">
          This deletes your account, your games and your sign-in record right away. It cannot be
          undone. Type <code>delete</code> to confirm.
        </p>
        <div className="card-actions">
          <input
            aria-label="Type delete to confirm"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="delete"
            autoComplete="off"
          />
          <button
            className="button danger"
            disabled={busy || confirm.trim().toLowerCase() !== "delete"}
            onClick={() => void remove()}
          >
            <Icon as={Trash2} /> Delete my account
          </button>
        </div>
      </section>
      <p className="muted small">Account ID {account.id}</p>
    </div>
  );
}
