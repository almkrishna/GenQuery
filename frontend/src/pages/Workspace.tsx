import { Database, KeyRound, LoaderCircle, MessagesSquare, PanelLeft, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { Logo } from "@/components/ui/Logo";
import { ScrambleText } from "@/components/ui/ScrambleText";
import { useToast } from "@/components/ui/Toasts";
import { AnswerCard, PendingCard, QuestionBubble } from "@/components/workspace/AnswerCard";
import { Composer } from "@/components/workspace/Composer";
import { DatasetDialog } from "@/components/workspace/DatasetDialog";
import { Dropzone, FilesPanel, type FilesBusy } from "@/components/workspace/FilesPanel";
import { HistoryPanel } from "@/components/workspace/HistoryPanel";
import { api } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { cn, plural } from "@/lib/format";
import type { CatalogReport, ChatEvent, Conversation, Dataset, Message, PendingAnswer } from "@/lib/types";

type SidebarTab = "files" | "chats";

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : "Something went wrong.";
}

export default function Workspace() {
  const { config, loaded } = useConfig();
  const notify = useToast();

  const [ready, setReady] = useState(false);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [busy, setBusy] = useState<FilesBusy>(null);
  const [tab, setTab] = useState<SidebarTab>("chats");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [opened, setOpened] = useState<Dataset | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true); // keep the newest content in view unless the user scrolled up

  useEffect(() => {
    Promise.all([api.datasets(), api.conversations()])
      .then(([files, chats]) => {
        setDatasets(files);
        setConversations(chats);
      })
      .catch((reason) => notify("error", errorMessage(reason)))
      .finally(() => setReady(true));
    return () => abortRef.current?.abort();
  }, [notify]);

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

  // ----- files ---------------------------------------------------------------------

  const applyReport = useCallback(
    (report: CatalogReport, done: (report: CatalogReport) => string | null) => {
      setDatasets(report.datasets);
      for (const failure of report.errors) notify("error", `${failure.filename}: ${failure.error}`);
      const text = done(report);
      if (text) notify("success", text);
      if (report.ai.message) notify("info", report.ai.message);
    },
    [notify],
  );

  const runFileAction = useCallback(
    async (kind: Exclude<FilesBusy, null>, action: () => Promise<CatalogReport>, done: (report: CatalogReport) => string | null) => {
      setBusy(kind);
      try {
        applyReport(await action(), done);
      } catch (reason) {
        notify("error", errorMessage(reason));
      } finally {
        setBusy(null);
      }
    },
    [applyReport, notify],
  );

  const addFiles = (files: File[]) =>
    runFileAction(
      "upload",
      () => api.upload(files),
      (report) => (report.loaded.length > 0 ? `Added ${report.loaded.join(", ")}` : null),
    );

  const loadSamples = () =>
    runFileAction(
      "samples",
      () => api.loadSamples(),
      (report) => (report.loaded.length > 0 ? `Sample data loaded: ${report.loaded.join(", ")}` : null),
    );

  const sync = () =>
    runFileAction(
      "sync",
      () => api.sync(),
      (report) => {
        const parts = [`Metadata rewritten for ${plural(report.loaded.length, "file")}`];
        if (report.removed.length > 0) parts.push(`removed ${report.removed.join(", ")}`);
        return parts.join("; ");
      },
    );

  const deleteFile = async (filename: string) => {
    try {
      const result = await api.deleteFile(filename);
      setDatasets(result.datasets);
      notify("success", `Deleted ${filename}`);
    } catch (reason) {
      notify("error", errorMessage(reason));
    }
  };

  // ----- chat ----------------------------------------------------------------------

  const ask = async (question: string) => {
    if (pending) return;
    const controller = new AbortController();
    abortRef.current = controller;
    followRef.current = true;
    setPending({ question, steps: [], sql: "", explanation: "", summary: "", result: null });

    const onEvent = (event: ChatEvent) => {
      switch (event.type) {
        case "step":
          setPending((current) => current && { ...current, steps: [...current.steps, { step: event.step, label: event.label }] });
          break;
        case "sql":
          setPending((current) => current && { ...current, sql: event.sql, explanation: event.explanation });
          break;
        case "result":
          setPending((current) => current && { ...current, result: event });
          break;
        case "summary_delta":
          setPending((current) => current && { ...current, summary: current.summary + event.text });
          break;
        case "summary_reset":
          setPending((current) => current && { ...current, summary: "" });
          break;
        case "done":
          setPending(null);
          setMessages((current) => [...current, event.message]);
          setConversationId(event.conversation.id);
          setConversations((current) => [event.conversation, ...current.filter((item) => item.id !== event.conversation.id)]);
          break;
        case "fatal":
          notify("error", event.message);
          break;
      }
    };

    try {
      await api.ask(question, conversationId, onEvent, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) notify("error", errorMessage(reason));
    } finally {
      setPending(null);
      abortRef.current = null;
    }
  };

  const stop = () => abortRef.current?.abort();

  const openConversation = async (id: number) => {
    if (pending) return;
    try {
      const detail = await api.conversation(id);
      followRef.current = true;
      setConversationId(detail.id);
      setMessages(detail.messages);
      setSidebarOpen(false);
    } catch (reason) {
      notify("error", errorMessage(reason));
    }
  };

  const newChat = () => {
    if (pending) return;
    setConversationId(null);
    setMessages([]);
    setSidebarOpen(false);
  };

  const deleteConversation = async (id: number) => {
    try {
      await api.deleteConversation(id);
      setConversations((current) => current.filter((item) => item.id !== id));
      if (id === conversationId) {
        setConversationId(null);
        setMessages([]);
      }
    } catch (reason) {
      notify("error", errorMessage(reason));
    }
  };

  const rerun = async (messageId: number, sql: string) => {
    const updated = await api.runSql(messageId, sql); // a failure is shown under the editor by SqlPanel
    setMessages((current) => current.map((message) => (message.id === updated.id ? updated : message)));
  };

  // ----- derived -------------------------------------------------------------------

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

  return (
    <div className="flex h-dvh flex-col gap-3 p-3">
      <div className="app-backdrop fixed inset-0 -z-10" />

      <header className="glass flex shrink-0 items-center justify-between gap-3 rounded-2xl px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-quiet btn-icon lg:hidden"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Toggle files and chats"
            aria-expanded={sidebarOpen}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <Link to="/" aria-label={`${config.name} home`}>
            <Logo name={config.name} />
          </Link>
        </div>
        <span className="chip" title={config.llm.configured ? "AI model in use" : "Add your key to the .env file"}>
          <span className={cn("h-1.5 w-1.5 rounded-full", config.llm.configured ? "bg-good" : "bg-warn")} />
          {config.llm.configured ? config.llm.model : "No AI key"}
        </span>
      </header>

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
          <div role="tablist" aria-label="Workspace" className="glass-soft grid grid-cols-2 rounded-xl p-1">
            {(
              [
                { id: "files", label: "Files", icon: Database, count: datasets.length },
                { id: "chats", label: "Chats", icon: MessagesSquare, count: conversations.length },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-200",
                  tab === item.id ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:text-ink",
                )}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
                <span className="text-xs text-ink-3 tabular-nums">{item.count}</span>
              </button>
            ))}
          </div>

          {tab === "files" ? (
            <FilesPanel
              config={config}
              datasets={datasets}
              busy={busy}
              onFiles={addFiles}
              onSync={sync}
              onDelete={deleteFile}
              onOpen={setOpened}
            />
          ) : (
            <HistoryPanel
              conversations={conversations}
              activeId={conversationId}
              onSelect={openConversation}
              onNew={newChat}
              onDelete={deleteConversation}
            />
          )}
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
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
              {!ready ? (
                <p className="m-auto flex items-center gap-2 text-sm text-ink-2">
                  <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
                  Loading your workspace
                </p>
              ) : datasets.length === 0 ? (
                <section className="glass m-auto w-full max-w-xl rounded-3xl p-8 text-center">
                  <h1 className="text-2xl font-semibold text-ink">Add your data to begin</h1>
                  <p className="mx-auto mt-2 max-w-sm text-sm text-ink-2">
                    Each file becomes a table you can ask questions about. Add several to ask across them.
                  </p>
                  <div className="mt-6">
                    <Dropzone config={config} busy={busy} onFiles={addFiles} large />
                  </div>
                  {config.has_samples ? (
                    <div className="mt-5">
                      <button type="button" className="btn btn-ghost" onClick={loadSamples} disabled={busy !== null}>
                        {busy === "samples" ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4 text-accent" />
                        )}
                        Use the sample data
                      </button>
                      <p className="mt-2 text-xs text-ink-3">Three small retail tables: orders, products and customers.</p>
                    </div>
                  ) : null}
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
                          onClick={() => ask(suggestion)}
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
                    <div key={message.id} className="flex flex-col gap-3">
                      <QuestionBubble text={message.question} />
                      <AnswerCard message={message} datasets={datasets} onRun={rerun} />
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
            <Composer busy={pending !== null} blockedReason={blockedReason} onAsk={ask} onStop={stop} />
          </div>
        </main>
      </div>

      <DatasetDialog dataset={opened} onClose={() => setOpened(null)} />
    </div>
  );
}
