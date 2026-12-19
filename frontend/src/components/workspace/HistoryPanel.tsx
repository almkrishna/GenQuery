import { MessageSquarePlus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/Dialog";
import { cn, timeAgo } from "@/lib/format";
import type { Conversation } from "@/lib/types";

interface HistoryPanelProps {
  conversations: Conversation[];
  activeId: number | null;
  onSelect: (id: number) => void;
  onNew: () => void;
  onDelete: (id: number) => void;
}

/** Earlier chats, newest first. */
export function HistoryPanel({ conversations, activeId, onSelect, onNew, onDelete }: HistoryPanelProps) {
  const [removing, setRemoving] = useState<Conversation | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <button type="button" className="btn btn-ghost w-full" onClick={onNew}>
        <MessageSquarePlus className="h-4 w-4" />
        New chat
      </button>

      {conversations.length === 0 ? (
        <p className="px-1 text-sm text-ink-3">Your chats will be listed here.</p>
      ) : (
        <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-2">
          {conversations.map((conversation) => {
            const active = conversation.id === activeId;
            return (
              <li key={conversation.id} className="group relative">
                <button
                  type="button"
                  onClick={() => onSelect(conversation.id)}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "w-full rounded-xl border px-3 py-2.5 pr-10 text-left transition-colors duration-200",
                    active ? "border-accent/40 bg-accent/10" : "border-transparent hover:bg-white/[0.06]",
                  )}
                >
                  <span className="block truncate text-sm text-ink">{conversation.title}</span>
                  <span className="block text-xs text-ink-3">{timeAgo(conversation.updated_at)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRemoving(conversation)}
                  aria-label={`Delete chat: ${conversation.title}`}
                  title="Delete this chat"
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-lg p-2 text-ink-3 opacity-0 transition-opacity duration-200 group-hover:opacity-100 hover:text-bad focus-visible:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this chat?"
        description={`"${removing?.title ?? ""}" and its answers will be removed. Your files are not affected.`}
        confirmLabel="Delete chat"
        onConfirm={() => removing && onDelete(removing.id)}
      />
    </div>
  );
}
