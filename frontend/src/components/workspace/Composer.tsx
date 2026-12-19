import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

interface ComposerProps {
  /** A question is being answered: the send button becomes Stop. */
  busy: boolean;
  /** Why asking is not possible right now, shown as the placeholder. */
  blockedReason: string | null;
  onAsk: (question: string) => void;
  onStop: () => void;
}

/** The question box. Enter sends, Shift+Enter starts a new line. */
export function Composer({ busy, blockedReason, onAsk, onStop }: ComposerProps) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const blocked = blockedReason !== null;

  // Grow with the text, up to a limit.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }, [text]);

  const send = () => {
    const question = text.trim();
    if (!question || busy || blocked) return;
    onAsk(question);
    setText("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  return (
    <form
      className="glass flex items-end gap-2 rounded-3xl p-2 pl-4 transition-colors duration-200 focus-within:border-accent/50"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor="question" className="sr-only">
        Your question
      </label>
      <textarea
        id="question"
        ref={inputRef}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        disabled={blocked}
        placeholder={blockedReason ?? "Ask a question about your data"}
        className="max-h-[180px] min-h-[2.75rem] flex-1 resize-none bg-transparent py-2.5 text-[0.95rem] text-ink outline-none placeholder:text-ink-3 disabled:cursor-not-allowed"
      />
      {busy ? (
        <button type="button" className="btn btn-ghost h-11 w-11 shrink-0 rounded-2xl p-0" onClick={onStop} aria-label="Stop answering" title="Stop">
          <Square className="h-4 w-4 fill-current" />
        </button>
      ) : (
        <button
          type="submit"
          className="btn btn-primary h-11 w-11 shrink-0 rounded-2xl p-0"
          disabled={blocked || !text.trim()}
          aria-label="Ask"
          title="Ask (Enter)"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      )}
    </form>
  );
}
