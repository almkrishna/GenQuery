import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";

import { FluidCanvas } from "@/components/landing/FluidCanvas";
import { Logo } from "@/components/ui/Logo";
import { useAuth } from "@/lib/auth";
import { useConfig } from "@/lib/config";
import { errorMessage } from "@/lib/format";

const FIELD =
  "h-11 w-full rounded-xl border border-line-2 bg-[#0d1019]/70 px-3.5 text-base text-ink outline-none transition-colors duration-200 placeholder:text-ink-3 focus:border-accent";

/** Signs in, or creates an account: always on the first visit, and later when new accounts are allowed. */
export default function Login() {
  const { config } = useConfig();
  const { session, signIn, signUp } = useAuth();
  const location = useLocation();
  const [wantsAccount, setWantsAccount] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  if (session?.user) {
    return <Navigate to={(location.state as { from?: string } | null)?.from ?? "/app"} replace />;
  }

  const firstRun = session?.first_run ?? false;
  const creating = firstRun || (wantsAccount && (session?.allow_signup ?? false));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (creating ? signUp : signIn)(username, password);
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
      passwordRef.current?.select();
    }
  };

  return (
    <div className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden px-4 py-10">
      <div className="app-backdrop fixed inset-0 -z-20" />
      <FluidCanvas className="fixed inset-0 -z-10 h-full w-full" />

      <main className="glass w-full max-w-md rounded-3xl bg-[#0d1019]/75 p-7 sm:p-9">
        <Link to="/" aria-label={`${config.name} home`}>
          <Logo name={config.name} />
        </Link>
        <h1 className="mt-7 text-2xl font-semibold text-ink">
          {firstRun ? "Create the first account" : creating ? "Create an account" : "Sign in"}
        </h1>
        <p className="mt-2 text-sm text-ink-2">
          {creating
            ? "Everyone who uses GenQuery here has their own account, with their own files and chats."
            : "Your files and chats are waiting."}
        </p>

        <form className="mt-6 flex flex-col gap-4" onSubmit={submit}>
          <div>
            <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-ink">
              Username
            </label>
            <input
              id="username"
              className={FIELD}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              aria-describedby={creating ? "username-hint" : undefined}
            />
            {creating ? (
              <p id="username-hint" className="mt-1.5 text-xs text-ink-3">
                Letters, numbers, dots, dashes or underscores. Your data folder gets the same name.
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-ink">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                ref={passwordRef}
                type={visible ? "text" : "password"}
                className={`${FIELD} pr-12`}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={creating ? "new-password" : "current-password"}
                required
                aria-describedby={creating ? "password-hint" : undefined}
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-xl text-ink-3 transition-colors duration-200 hover:text-ink"
                onClick={() => setVisible((current) => !current)}
                aria-label={visible ? "Hide the password" : "Show the password"}
              >
                {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {creating ? (
              <p id="password-hint" className="mt-1.5 text-xs text-ink-3">
                At least 8 characters.
              </p>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary h-11 w-full text-base" disabled={busy}>
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {creating ? "Create account" : "Sign in"}
          </button>
        </form>

        {firstRun ? null : (
          <div className="mt-5 flex flex-col gap-3 text-sm text-ink-2">
            {session?.allow_signup ? (
              <p>
                {creating ? "Already have an account? " : "New here? "}
                <button
                  type="button"
                  className="font-medium text-accent hover:underline"
                  onClick={() => {
                    setWantsAccount(!creating);
                    setError(null);
                  }}
                >
                  {creating ? "Sign in" : "Create an account"}
                </button>
              </p>
            ) : null}
            {creating ? null : (
              <details>
                <summary className="w-fit text-ink-3 transition-colors duration-200 hover:text-ink">
                  Forgot your password?
                </summary>
                <p className="mt-2 text-xs leading-relaxed">
                  Set a new one on the computer that runs GenQuery. Open a terminal in the GenQuery folder and run{" "}
                  <code className="font-mono text-ink">.\start.bat --reset-password your-name</code>, or{" "}
                  <code className="font-mono text-ink">bash start.sh --reset-password your-name</code> on macOS and Linux.
                </p>
              </details>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
