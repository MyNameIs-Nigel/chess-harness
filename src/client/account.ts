import { useEffect, useState } from "react";
import { request } from "./api";
import { auth } from "./auth";

export type PremiumStatus = "available" | "used_up" | "paused" | "off" | "blocked";
export interface Account {
  id: string;
  github: string | null;
  admin: boolean;
  blocked: boolean;
  /** Share of this week's premium allowance used, 0..1. Never shown as a number. */
  premium: { status: PremiumStatus; used: number };
}

/** The signed-in account, kept in step with the Supabase session. */
export function useAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  // Without hosted auth there is nothing to wait for.
  const [ready, setReady] = useState(!auth);
  const [error, setError] = useState("");
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    if (!auth) return;
    let current = 0;
    const { data } = auth.onAuthStateChange((_event, session) => {
      const mine = ++current;
      if (!session) {
        setAccount(null);
        setReady(true);
        return;
      }
      // The auth client holds its lock while notifying listeners.
      setTimeout(
        () =>
          void request<Account>("/api/account").then(
            (user) => {
              if (mine !== current) return;
              setAccount(user);
              setError("");
              setReady(true);
            },
            (err: Error) => {
              if (mine !== current) return;
              setError(err.message);
              setReady(true);
            },
          ),
        0,
      );
    });
    return () => {
      current++;
      data.subscription.unsubscribe();
    };
  }, []);

  // Refresh the allowance ring after games without a new session event.
  useEffect(() => {
    if (!epoch || !account) return;
    void request<Account>("/api/account").then(setAccount, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  async function signIn() {
    const res = await auth?.signInWithOAuth({
      provider: "github",
      options: {
        redirectTo: location.origin + (location.pathname === "/" ? "/play" : location.pathname),
      },
    });
    if (res?.error) setError(res.error.message);
  }

  return {
    account,
    ready,
    error,
    signIn,
    signOut: () => void auth?.signOut(),
    refresh: () => setEpoch((n) => n + 1),
  };
}

export type AccountState = ReturnType<typeof useAccount>;
