import { LoaderCircle, Unplug } from "lucide-react";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";

import { AppLayout } from "@/components/app/AppLayout";
import { ToastProvider } from "@/components/ui/Toasts";
import { AuthProvider, useAuth } from "@/lib/auth";
import { ConfigProvider } from "@/lib/config";
import Landing from "@/pages/Landing";

// Each page is loaded when it is first opened, so the landing page stays light.
const Login = lazy(() => import("@/pages/Login"));
const Workspace = lazy(() => import("@/pages/Workspace"));
const Data = lazy(() => import("@/pages/Data"));
const Explore = lazy(() => import("@/pages/Explore"));

function Loading() {
  return (
    <div className="app-backdrop flex h-dvh items-center justify-center gap-2 text-sm text-ink-2">
      <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
      Opening GenQuery
    </div>
  );
}

/** Waits until it is known who is signed in, or says why that cannot be found out. */
function SessionKnown() {
  const { session, error, reload } = useAuth();
  if (session) return <Outlet />;
  if (!error) return <Loading />;
  return (
    <div className="app-backdrop flex min-h-dvh items-center justify-center p-4">
      <main className="glass w-full max-w-md rounded-3xl p-8 text-center">
        <Unplug className="mx-auto h-8 w-8 text-warn" />
        <h1 className="mt-4 text-xl font-semibold text-ink">No connection to GenQuery</h1>
        <p role="alert" className="mt-2 text-sm text-ink-2">
          {error}
        </p>
        <button type="button" className="btn btn-primary mt-6" onClick={reload}>
          Try again
        </button>
      </main>
    </div>
  );
}

/** Lets signed-in people through and sends everyone else to the sign-in page and back. */
function SignedIn() {
  const { session } = useAuth();
  const location = useLocation();
  if (!session?.user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <AppLayout key={session.user.id} />;
}

export default function App() {
  return (
    <ConfigProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route element={<SessionKnown />}>
                  <Route path="/login" element={<Login />} />
                  <Route element={<SignedIn />}>
                    <Route path="/app" element={<Workspace />} />
                    <Route path="/data" element={<Data />} />
                    <Route path="/explore/:table?" element={<Explore />} />
                  </Route>
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </ConfigProvider>
  );
}
