import { Compass, FolderOpen, LoaderCircle, LogOut, MessageSquareText, UserRound } from "lucide-react";
import { Suspense } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";

import { Logo } from "@/components/ui/Logo";
import { useToast } from "@/components/ui/Toasts";
import { useAuth } from "@/lib/auth";
import { ChatProvider } from "@/lib/chat";
import { useConfig } from "@/lib/config";
import { FilesProvider } from "@/lib/files";
import { cn, errorMessage } from "@/lib/format";

const PAGES = [
  { to: "/app", label: "Ask", icon: MessageSquareText },
  { to: "/data", label: "Data", icon: FolderOpen },
  { to: "/explore", label: "Explore", icon: Compass },
];

/** The frame around every page behind the sign-in: the top bar, and the state the pages share. */
export function AppLayout() {
  return (
    <FilesProvider>
      <ChatProvider>
        <div className="flex h-dvh flex-col gap-3 p-3">
          <div className="app-backdrop fixed inset-0 -z-10" />
          <TopBar />
          <Suspense
            fallback={
              <p className="m-auto flex items-center gap-2 text-sm text-ink-2">
                <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
                Opening the page
              </p>
            }
          >
            <Outlet />
          </Suspense>
        </div>
      </ChatProvider>
    </FilesProvider>
  );
}

function TopBar() {
  const { config } = useConfig();
  const { session, signOut } = useAuth();
  const notify = useToast();
  const username = session?.user?.username ?? "";

  return (
    <header className="glass flex shrink-0 items-center justify-between gap-2 rounded-2xl px-3 py-2">
      <div className="flex min-w-0 items-center gap-2 sm:gap-5">
        <Link to="/" className="flex" aria-label={`${config.name} home`}>
          <Logo name={config.name} nameClassName="hidden md:inline" />
        </Link>
        <nav aria-label="Pages" className="flex items-center gap-1">
          {PAGES.map((page) => (
            <NavLink
              key={page.to}
              to={page.to}
              className={({ isActive }) =>
                cn(
                  "flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors duration-200",
                  isActive ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:bg-white/[0.06] hover:text-ink",
                )
              }
            >
              <page.icon className="hidden h-4 w-4 sm:block" />
              {page.label}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span
          className="chip hidden md:inline-flex"
          title={config.llm.configured ? "AI model in use" : "Add your key to the .env file"}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", config.llm.configured ? "bg-good" : "bg-warn")} />
          {config.llm.configured ? config.llm.model : "No AI key"}
        </span>
        <span className="chip hidden max-w-40 sm:inline-flex" title={`Signed in as ${username}`}>
          <UserRound className="h-3 w-3 shrink-0" />
          <span className="truncate">{username}</span>
        </span>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          onClick={() => signOut().catch((reason) => notify("error", errorMessage(reason)))}
          aria-label={`Sign out ${username}`}
          title="Sign out"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
