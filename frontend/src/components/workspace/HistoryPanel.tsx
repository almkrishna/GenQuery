import { MessageSquarePlus, Pencil, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toasts";
import { api } from "@/lib/api";
import { useChat } from "@/lib/chat";
import { cn, errorMessage, timeAgo } from "@/lib/format";
import type { Conversation } from "@/lib/types";

interface HistoryPanelProps {
  onSelect: (id: number) => void;
  onNew: () => void;
}

// Shown on hover, on keyboard focus, and always where there is no pointer to hover with.
const ROW_ACTION =
  "rounded-lg p-2 text-ink-3 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100";

/** Earlier chats, newest first, with search. */
export function HistoryPanel({ onSelect, onNew }: HistoryPanelProps) {
  const { conversations, conversationId, rename, remove } = useChat();
  const notify = useToast();
  const [words, setWords] = useState("");
  const [found, setFound] = useState<Conversation[] | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Conversation | null>(null);

  // The server searches, because questions and answers of chats that are not open are only there.
  useEffect(() => {
    if (!words.trim()) {
      setFound(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .conversations(words)
        .then((matches) => !cancelled && setFound(matches))
        .catch((reason) => !cancelled && notify("error", errorMessage(reason)));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [words, conversations, notify]);

  const finishRenaming = (conversation: Conversation, title: string | null) => {
    setRenaming(null);
    if (title && title !== conversation.title) rename(conversation.id, title);
  };

  const shown = found ?? conversations;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <button type="button" className="btn btn-ghost w-full" onClick={onNew}>
        <MessageSquarePlus className="h-4 w-4" />
        New chat
      </button>

      {conversations.length === 0 ? (
        <p className="px-1 text-sm text-ink-3">Your chats will be listed here.</p>
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input
              type="search"
              value={words}
              onChange={(event) => setWords(event.target.value)}
              aria-label="Search chats"
              placeholder="Search questions and answers"
              className="h-10 w-full rounded-xl border border-line bg-white/[0.04] pr-3 pl-9 text-sm text-ink outline-none transition-colors duration-200 placeholder:text-ink-3 focus:border-accent"
            />
          </div>

          {shown.length === 0 ? <p className="px-1 text-sm text-ink-3">No chat mentions that.</p> : null}

          <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-2">
            {shown.map((conversation) => {
              const active = conversation.id === conversationId;
              if (conversation.id === renaming) {
                return (
                  <li key={conversation.id}>
                    <NameField title={conversation.title} onDone={(title) => finishRenaming(conversation, title)} />
                  </li>
                );
              }
              return (
                <li key={conversation.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onSelect(conversation.id)}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "w-full rounded-xl border px-3 py-2.5 text-left transition-colors duration-200",
                      // Room for the two buttons, only while they show.
                      "group-focus-within:pr-[4.5rem] group-hover:pr-[4.5rem] [@media(hover:none)]:pr-[4.5rem]",
                      active ? "border-accent/40 bg-accent/10" : "border-transparent hover:bg-white/[0.06]",
                    )}
                  >
                    <span className="block truncate text-sm text-ink" title={conversation.title}>
                      {conversation.title}
                    </span>
                    <span className="block text-xs text-ink-3">{timeAgo(conversation.updated_at)}</span>
                  </button>
                  <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2">
                    <button
                      type="button"
                      onClick={() => setRenaming(conversation.id)}
                      aria-label={`Rename chat: ${conversation.title}`}
                      title="Rename this chat"
                      className={cn(ROW_ACTION, "hover:text-ink")}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRemoving(conversation)}
                      aria-label={`Delete chat: ${conversation.title}`}
                      title="Delete this chat"
                      className={cn(ROW_ACTION, "hover:text-bad")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this chat?"
        description={`"${removing?.title ?? ""}" and its answers will be removed, pinned ones too. Your files are not affected.`}
        confirmLabel="Delete chat"
        onConfirm={() => removing && remove(removing.id)}
      />
    </div>
  );
}

/** Edits a chat's name in place. Enter or clicking elsewhere saves it, Escape does not. */
function NameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [text, setText] = useState(title);
  const doneRef = useRef(false); // leaving the field after Enter or Escape would report a second time

  const finish = (result: string | null) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(result);
  };

  return (
    <input
      autoFocus
      value={text}
      maxLength={120}
      aria-label="Chat name"
      onFocus={(event) => event.target.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(text.trim())}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(text.trim());
        if (event.key === "Escape") finish(null);
      }}
      className="h-14 w-full rounded-xl border border-accent bg-[#0d1019] px-3 text-sm text-ink outline-none"
    />
  );
}
