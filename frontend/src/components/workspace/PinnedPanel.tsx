import { Pin, PinOff, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useChat } from "@/lib/chat";
import { cn, plural, timeAgo } from "@/lib/format";

/** Answers worth keeping. One button brings all of them up to date without the AI. */
export function PinnedPanel({ onSelect }: { onSelect: (conversationId: number, messageId: number) => void }) {
  const { pinned, pin, refreshPinned } = useChat();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await refreshPinned();
    setRefreshing(false);
  };

  if (pinned.length === 0) {
    return (
      <div className="px-1 text-sm text-ink-3">
        <Pin className="mb-2 h-5 w-5 text-accent" />
        <p>
          Press <span className="text-ink-2">Pin</span> under an answer to keep it here. You can then update its chart and
          table with the latest data at any time, without using the AI.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">{plural(pinned.length, "answer")}</p>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={refresh}
          disabled={refreshing}
          title="Update every pinned chart and table with the latest data. The AI is not used."
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          {refreshing ? "Refreshing" : "Refresh all"}
        </button>
      </div>

      <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-2">
        {pinned.map((answer) => (
          <li key={answer.id} className="glass-soft flex items-start gap-1 rounded-2xl p-1.5">
            <button
              type="button"
              onClick={() => onSelect(answer.conversation_id, answer.id)}
              className="min-w-0 flex-1 rounded-xl px-2 py-1.5 text-left transition-colors duration-200 hover:bg-white/[0.06]"
            >
              <span className="line-clamp-3 text-sm text-ink" title={answer.question}>
                {answer.question}
              </span>
              <span className="mt-0.5 block text-xs text-ink-3">
                {answer.refreshed_at ? `Refreshed ${timeAgo(answer.refreshed_at)}` : `Answered ${timeAgo(answer.created_at)}`}
              </span>
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm btn-icon shrink-0"
              onClick={() => pin(answer.id, false)}
              aria-label={`Unpin: ${answer.question}`}
              title="Take off this list"
            >
              <PinOff className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
