import { useEffect } from "react";
import { useAccount } from "./account";
import { auth } from "./auth";
import { Game } from "./components/Game";
import { Icon } from "./components/icons";
import { UsageRing } from "./components/UsageRing";
import { User } from "lucide-react";
import { AccountPage } from "./pages/AccountPage";
import { AdminPage } from "./pages/AdminPage";
import { Landing } from "./pages/Landing";
import { Privacy, Terms } from "./pages/Legal";
import { Play } from "./pages/Play";
import { Link, matchRoute, usePath } from "./router";

const TITLES: Record<string, string> = {
  home: "LLM Chess · Play chess against language models",
  play: "Play · LLM Chess",
  game: "Game · LLM Chess",
  admin: "Admin · LLM Chess",
  account: "Account · LLM Chess",
  privacy: "Privacy · LLM Chess",
  terms: "Terms · LLM Chess",
  missing: "Not found · LLM Chess",
};

export function App() {
  const path = usePath();
  const route = matchRoute(path);
  const session = useAccount();
  const { account, signIn, refresh } = session;

  useEffect(() => {
    document.title = TITLES[route.page]!;
    // Spending changes during games, so refresh the ring between pages.
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return (
    <div className={`app page-${route.page}`}>
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-icon" aria-hidden="true">
            ♞
          </span>{" "}
          LLM Chess
        </Link>
        <nav className="topnav" aria-label="Main">
          <Link href="/play" aria-current={route.page === "play" ? "page" : undefined}>
            Play
          </Link>
          {account?.admin && (
            <Link href="/admin" aria-current={route.page === "admin" ? "page" : undefined}>
              Admin
            </Link>
          )}
        </nav>
        <div className="topbar-end">
          {auth &&
            (account ? (
              <Link className="account-chip" href="/account" title="Your account">
                {account.premium.status === "off" ? (
                  <Icon as={User} />
                ) : (
                  <UsageRing premium={account.premium} />
                )}
                <span>{account.github ?? "Account"}</span>
              </Link>
            ) : (
              session.ready && (
                <button className="button" onClick={() => void signIn()}>
                  Sign in with GitHub
                </button>
              )
            ))}
        </div>
      </header>
      <main>
        {session.error && (
          <p className="banner error" role="alert">
            {session.error}
          </p>
        )}
        {route.page === "home" && <Landing session={session} />}
        {route.page === "play" && <Play session={session} />}
        {route.page === "game" && (
          <Game key={`${route.id}:${account?.id ?? "public"}`} id={route.id} />
        )}
        {route.page === "admin" && <AdminPage session={session} />}
        {route.page === "account" && <AccountPage session={session} />}
        {route.page === "privacy" && <Privacy />}
        {route.page === "terms" && <Terms />}
        {route.page === "missing" && (
          <div className="center">
            <h1>Nothing on this square</h1>
            <p className="muted">That page does not exist.</p>
            <Link className="button primary" href="/">
              Back to the start
            </Link>
          </div>
        )}
      </main>
      <footer className="footer">
        <span>
          LLM Chess. Moves graded by <a href="https://stockfishchess.org">Stockfish</a> (GPL-3.0)
        </span>
        <nav aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          {account && <Link href="/account">Account</Link>}
        </nav>
      </footer>
    </div>
  );
}
