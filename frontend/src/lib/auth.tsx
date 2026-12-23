import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { api, whenSignedOut } from "./api";
import { errorMessage } from "./format";
import type { SessionState } from "./types";

interface AuthState {
  /** Who is signed in. Null until the server has answered. */
  session: SessionState | null;
  /** Set when the server could not be reached. */
  error: string | null;
  reload: () => void;
  signIn: (username: string, password: string) => Promise<void>;
  signUp: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** Knows who is signed in. The sign-in itself is a cookie that scripts cannot read. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    api
      .session()
      .then((value) => {
        setSession(value);
        setError(null);
      })
      .catch((reason) => setError(errorMessage(reason)));
  }, []);

  useEffect(() => {
    reload();
    whenSignedOut(() => setSession((current) => current && { ...current, user: null }));
  }, [reload]);

  const state = useMemo<AuthState>(
    () => ({
      session,
      error,
      reload,
      signIn: async (username, password) => setSession(await api.signIn(username, password)),
      signUp: async (username, password) => setSession(await api.signUp(username, password)),
      signOut: async () => setSession(await api.signOut()),
    }),
    [session, error, reload],
  );

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const state = useContext(AuthContext);
  if (!state) throw new Error("useAuth needs an AuthProvider around it.");
  return state;
}
