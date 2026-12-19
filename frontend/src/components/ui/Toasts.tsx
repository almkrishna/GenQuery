import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

type ToastKind = "success" | "error" | "info";

interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

type Notify = (kind: ToastKind, text: string) => void;

const ToastContext = createContext<Notify>(() => {});

const ICONS = {
  success: <CheckCircle2 className="h-4 w-4 shrink-0 text-good" />,
  error: <AlertTriangle className="h-4 w-4 shrink-0 text-bad" />,
  info: <Info className="h-4 w-4 shrink-0 text-accent" />,
};

/** Short messages in the corner of the screen. Errors stay longer than confirmations. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback<Notify>(
    (kind, text) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, kind, text }]);
      window.setTimeout(() => dismiss(id), kind === "error" ? 9000 : 4500);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="fixed top-20 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className="glass flex items-start gap-3 rounded-2xl bg-[#0d1019]/90 px-4 py-3 text-sm text-ink">
            <span className="mt-0.5">{ICONS[toast.kind]}</span>
            <p className="min-w-0 flex-1 break-words">{toast.text}</p>
            <button
              type="button"
              className="-mr-1 rounded-md p-1 text-ink-3 transition-colors hover:text-ink"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): Notify {
  return useContext(ToastContext);
}
