import { Database, KeyRound, LoaderCircle, MessagesSquare, PanelLeft, Pin } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Dropzone } from "@/components/files/Dropzone";
import { SampleDataButton } from "@/components/files/FileActions";
import { ScrambleText } from "@/components/ui/ScrambleText";
import { AnswerCard, PendingCard, QuestionBubble } from "@/components/workspace/AnswerCard";
import { Composer } from "@/components/workspace/Composer";
import { DatasetDialog } from "@/components/workspace/DatasetDialog";
import { FilesPanel } from "@/components/workspace/FilesPanel";
import { HistoryPanel } from "@/components/workspace/HistoryPanel";
import { PinnedPanel } from "@/components/workspace/PinnedPanel";
import { useChat } from "@/lib/chat";
import { useConfig } from "@/lib/config";
import { useFiles } from "@/lib/files";
import { cn, plural } from "@/lib/format";
import type { Dataset } from "@/lib/types";

type SidebarTab = "files" | "chats" | "pinned";

/** The chat, with files, earlier chats and pinned answers next to it. */
export default function Workspace() {
  const { config, loaded } = useConfig();
  const { ready, folder, datasets } = useFiles();
  const { conversations, messages, pending, pinned, target, clearTarget, ask, stop, open, startNew } = useChat();

  const [tab, setTab] = useState<SidebarTab>("chats");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [details, setDetails] = useState<Dataset | null>(null);

  const threadRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true); // keep the newest content in view unless the user scrolled up

  const stickToBottom = useCallback(() => {
    const thread = threadRef.current;
    if (thread && followRef.current) thread.scrollTop = thread.scrollHeight;
  }, []);

  useEffect(stickToBottom, [messages, pending, stickToBottom]);

  // Charts and the SQL editor settle their height a moment after they appear, so follow size changes too.
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(stickToBottom);
    observer.observe(content);
    return () => observer.disconnect();
  }, [stickToBottom]);

  // A pinned answer was opened: show that one instead of the end of its chat.
  useEffect(() => {
    const answer = target === null ? null : document.getElementById(`answer-${target}`);
    if (!answer) return;
    followRef.current = false;
    answer.scrollIntoView({ block: "start" });
    clearTarget();
  }, [target, messages, clearTarget]);

  const send = (question: string) => {
    followRef.current = true;
    ask(question);
  };

  const openChat = (conversationId: number, messageId?: number) => {
    followRef.current = messageId === undefined;
    open(conversationId, messageId);
    setSidebarOpen(false);
  };

  const suggestions = useMemo(() => {
    const fromAi = datasets.flatMap((dataset) => dataset.suggested_questions);
    if (fromAi.length > 0) return [...new Set(fromAi)].slice(0, 6);
    return datasets.slice(0, 3).flatMap((dataset) => [
      `How many rows are in ${dataset.table_name}?`,
      `Show the first 10 rows of ${dataset.table_name}`,
    ]);
  }, [datasets]);

  const needsKey = loaded && !config.llm.configured;
  const blockedReason =
    datasets.length === 0 ? "Add a file first, then ask about it" : needsKey ? "Set your AI key to ask questions" : null;
  const empty = messages.length === 0 && !pending;
  const firstFilesLoading = datasets.length === 0 && folder.files.some((file) => file.status === "loading");

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {sidebarOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-20 cursor-default bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close files and chats"
        />
      ) : null}

      <aside
        className={cn(
          "glass flex-col gap-4 rounded-3xl p-4 lg:static lg:flex lg:w-[21rem] lg:shrink-0",
          sidebarOpen ? "fixed inset-y-3 left-3 z-30 flex w-[min(21rem,calc(100vw-1.5rem))] bg-[#0d1019]/95" : "hidden",
        )}
      >
        <div role="tablist" aria-label="Workspace" className="glass-soft grid grid-cols-3 rounded-xl p-1">
          {(
            [
              { id: "files", label: "Files", icon: Database, count: datasets.length },
              { id: "chats", label: "Chats", icon: MessagesSquare, count: conversations.length },
              { id: "pinned", label: "Pinned", icon: Pin, count: pinned.length },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-1.5 py-2 text-sm font-medium transition-colors duration-200",
                tab === item.id ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:text-ink",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              <span className="text-xs text-ink-3 tabular-nums">{item.count}</span>
            </button>
          ))}
        </div>

        {tab === "files" ? <FilesPanel onOpen={setDetails} /> : null}
        {tab === "chats" ? (
          <HistoryPanel
            onSelect={openChat}
            onNew={() => {
              startNew();
              setSidebarOpen(false);
            }}
          />
        ) : null}
        {tab === "pinned" ? <PinnedPanel onSelect={openChat} /> : null}
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <button
          type="button"
          className="btn btn-ghost btn-sm mb-2 self-start lg:hidden"
          onClick={() => setSidebarOpen(true)}
          aria-expanded={sidebarOpen}
        >
          <PanelLeft className="h-4 w-4" />
          Files and chats
        </button>

        {needsKey ? (
          <div role="status" className="glass mx-auto mb-2 flex w-full max-w-4xl items-start gap-3 rounded-2xl px-4 py-3 text-sm">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <p className="text-ink-2">
              <span className="font-medium text-ink">No AI key is set.</span> You can add and explore files now. To get
              answers, open the <code className="font-mono text-ink">.env</code> file in the GenQuery folder, paste your
              Gemini key after <code className="font-mono text-ink">GEMINI_API_KEY=</code>, and restart the app.
            </p>
          </div>
        ) : null}

        <div
          ref={threadRef}
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={(event) => {
            const thread = event.currentTarget;
            followRef.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
          }}
        >
          <div ref={contentRef} className="mx-auto flex min-h-full max-w-4xl flex-col gap-4 px-1 py-3">
            {!ready || (empty && firstFilesLoading) ? (
              <p className="m-auto flex items-center gap-2 text-sm text-ink-2">
                <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
                {ready ? "Loading your files" : "Loading your workspace"}
              </p>
            ) : empty && datasets.length === 0 ? (
              <section className="glass m-auto w-full max-w-xl rounded-3xl p-8 text-center">
                <h1 className="text-2xl font-semibold text-ink">Add your data to begin</h1>
                <p className="mx-auto mt-2 max-w-sm text-sm text-ink-2">
                  Each file becomes a table you can ask questions about. Add several to ask across them.
                </p>
                <div className="mt-6">
                  <Dropzone large />
                </div>
                <SampleDataButton />
              </section>
            ) : empty ? (
              <section className="m-auto w-full max-w-2xl py-6 text-center">
                <h1 className="text-gradient text-4xl font-semibold sm:text-5xl">
                  <ScrambleText text={config.tagline} duration={1000} scrambleClassName="text-[#9fc3ff]" />
                </h1>
                <p className="mt-3 text-sm text-ink-2">
                  {plural(datasets.length, "table")} ready. Ask in your own words, or start with one of these.
                </p>
                <ul className="mt-7 grid gap-2.5 text-left sm:grid-cols-2">
                  {suggestions.map((suggestion) => (
                    <li key={suggestion}>
                      <button
                        type="button"
                        className="glass h-full w-full rounded-2xl px-4 py-3 text-left text-sm text-ink-2 transition-colors duration-200 hover:border-accent/50 hover:text-ink disabled:opacity-50"
                        onClick={() => send(suggestion)}
                        disabled={blockedReason !== null}
                      >
                        {suggestion}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <>
                {messages.map((message) => (
                  <div key={message.id} id={`answer-${message.id}`} className="flex scroll-mt-3 flex-col gap-3">
                    <QuestionBubble text={message.question} />
                    <AnswerCard message={message} />
                  </div>
                ))}
                {pending ? (
                  <div className="flex flex-col gap-3">
                    <QuestionBubble text={pending.question} />
                    <PendingCard pending={pending} />
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        <div className="mx-auto w-full max-w-4xl shrink-0 pt-2">
          <Composer busy={pending !== null} blockedReason={blockedReason} onAsk={send} onStop={stop} />
        </div>
      </main>

      <DatasetDialog dataset={details} onClose={() => setDetails(null)} />
    </div>
  );
}
