import { useEffect, useState } from "react";
import { request, useHashRoute } from "./api";
import { auth } from "./auth";
import { Game } from "./components/Game";
import { AdminPanel, HostedLobby } from "./components/HostedLobby";
import { Setup } from "./components/Setup";

export function App() {
  const { gameId, go } = useHashRoute();
  const [account, setAccount] = useState<{ id: string; admin: boolean } | null>(null);
  const [authError, setAuthError] = useState("");
  const [adminOpen, setAdminOpen] = useState(false);
  useEffect(() => {
    if (!auth) return;
    let epoch = 0;
    const { data } = auth.onAuthStateChange((_event, session) => {
      const current = ++epoch;
      if (!session) {
        setAccount(null);
        setAdminOpen(false);
        return;
      }
      // The auth client holds its lock while notifying listeners.
      setTimeout(
        () =>
          void request<{ id: string; admin: boolean }>("/api/account").then(
            (user) => {
              if (current === epoch) {
                setAccount(user);
                setAuthError("");
              }
            },
            (err: Error) => {
              if (current === epoch) setAuthError(err.message);
            },
          ),
        0,
      );
    });
    return () => {
      epoch++;
      data.subscription.unsubscribe();
    };
  }, []);

  async function signIn() {
    const res = await auth?.signInWithOAuth({
      provider: "github",
      options: { redirectTo: location.origin },
    });
    if (res?.error) setAuthError(res.error.message);
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/" onClick={() => setAdminOpen(false)}>
          <span className="brand-icon">♞</span> LLM Chess
        </a>
        <span className="tagline">Language models play. Stockfish keeps score.</span>
        {gameId && (
          <a className="button ghost" href="#/">
            New game
          </a>
        )}
        {account?.admin && (
          <button
            className="button ghost"
            onClick={() => {
              setAdminOpen(!adminOpen);
              go("#/");
            }}
          >
            Admin
          </button>
        )}
        {auth &&
          (account ? (
            <button className="button ghost" onClick={() => void auth?.signOut()}>
              Sign out
            </button>
          ) : (
            <button className="button" onClick={() => void signIn()}>
              Sign in with GitHub
            </button>
          ))}
      </header>
      <main>
        {authError && (
          <p className="banner error" role="alert">
            {authError}
          </p>
        )}
        {gameId ? (
          <Game key={`${gameId}:${account?.id ?? "public"}`} id={gameId} />
        ) : adminOpen && account?.admin ? (
          <AdminPanel />
        ) : (
          <>
            {(!auth || account) && <Setup onStart={(id) => go(`#/game/${id}`)} />}
            {auth && <HostedLobby key={account?.id ?? "public"} signedIn={!!account} />}
          </>
        )}
      </main>
    </div>
  );
}
