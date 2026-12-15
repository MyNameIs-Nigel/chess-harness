import type { AccountState } from "../account";
import { auth } from "../auth";
import { HostedLobby } from "../components/HostedLobby";
import { Setup } from "../components/Setup";
import { navigate } from "../router";

export function Play({ session }: { session: AccountState }) {
  const { account, ready, signIn } = session;
  return (
    <div className="play">
      {(!auth || account) && !account?.blocked && (
        <Setup account={account} onStart={(id) => navigate(`/play/${id}`)} />
      )}
      {account?.blocked && (
        <p className="banner warn" role="status">
          This account can watch games but can no longer start them.
        </p>
      )}
      {auth && ready && !account && (
        <section className="signin-card">
          <div>
            <h1>Sign in to play</h1>
            <p className="muted">
              Games belong to a GitHub account so you can come back to them. Everyone gets the free
              model, and signed-in players also get a few inexpensive, capable models each week.
            </p>
          </div>
          <button className="button primary big" onClick={() => void signIn()}>
            Sign in with GitHub
          </button>
        </section>
      )}
      {auth && <HostedLobby key={account?.id ?? "public"} signedIn={!!account} />}
    </div>
  );
}
