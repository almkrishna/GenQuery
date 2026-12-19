import { LoaderCircle } from "lucide-react";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { ToastProvider } from "@/components/ui/Toasts";
import { ConfigProvider } from "@/lib/config";
import Landing from "@/pages/Landing";

// The workspace (charts, SQL editor) is loaded only when it is opened, so the landing page stays light.
const Workspace = lazy(() => import("@/pages/Workspace"));

function Loading() {
  return (
    <div className="app-backdrop flex h-dvh items-center justify-center gap-2 text-sm text-ink-2">
      <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
      Opening the workspace
    </div>
  );
}

export default function App() {
  return (
    <ConfigProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/app" element={<Workspace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </ConfigProvider>
  );
}
