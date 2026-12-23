import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { useToast } from "@/components/ui/Toasts";

import { api } from "./api";
import { errorMessage, plural } from "./format";
import type { ChatEvent, Conversation, Message, PendingAnswer, PinnedAnswer } from "./types";

interface ChatState {
  conversations: Conversation[];
  conversationId: number | null;
  messages: Message[];
  pending: PendingAnswer | null;
  pinned: PinnedAnswer[];
  /** An answer to scroll to, set when a pinned answer is opened. */
  target: number | null;
  clearTarget: () => void;
  ask: (question: string, options?: { newChat: boolean }) => void;
  stop: () => void;
  open: (conversationId: number, messageId?: number) => void;
  startNew: () => void;
  rename: (conversationId: number, title: string) => Promise<void>;
  remove: (conversationId: number) => void;
  /** Runs SQL the user edited. Rejects when it fails, so the editor can show why. */
  rerun: (messageId: number, sql: string) => Promise<void>;
  refresh: (messageId: number) => Promise<void>;
  pin: (messageId: number, pinned: boolean) => void;
  refreshPinned: () => Promise<void>;
}

const ChatContext = createContext<ChatState | null>(null);

/** Why a refresh failed, without the lines of query that can follow the message. */
function refreshFailure(what: string, error: string): string {
  return `Could not refresh ${what}. ${error.split("\n")[0]}`;
}

/** The open chat. It lives above the pages, so an answer keeps coming while another page is open. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const notify = useToast();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [pinned, setPinned] = useState<PinnedAnswer[]>([]);
  const [target, setTarget] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fail = (reason: unknown) => notify("error", errorMessage(reason));
  const clearTarget = useCallback(() => setTarget(null), []);

  /** True while an answer is coming in. The open chat has to stay open until it is there. */
  const answering = () => {
    if (pending) notify("info", "An answer is still coming in. Wait for it, or stop it first.");
    return pending !== null;
  };

  useEffect(() => {
    Promise.all([api.conversations(), api.pinned()])
      .then(([chats, pins]) => {
        setConversations(chats);
        setPinned(pins);
      })
      .catch((reason) => notify("error", errorMessage(reason)));
    return () => abortRef.current?.abort();
  }, [notify]);

  const replace = (updated: Message) =>
    setMessages((current) => current.map((message) => (message.id === updated.id ? updated : message)));

  const ask = async (question: string, options?: { newChat: boolean }) => {
    if (pending) return;
    const chatId = options?.newChat ? null : conversationId;
    if (options?.newChat) startNew();
    const controller = new AbortController();
    abortRef.current = controller;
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
      await api.ask(question, chatId, onEvent, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) fail(reason);
    } finally {
      setPending(null);
      abortRef.current = null;
    }
  };

  const startNew = () => {
    if (answering()) return;
    setConversationId(null);
    setMessages([]);
  };

  const open = async (id: number, messageId?: number) => {
    if (answering()) return;
    try {
      const detail = await api.conversation(id);
      setConversationId(detail.id);
      setMessages(detail.messages);
      setTarget(messageId ?? null);
    } catch (reason) {
      fail(reason);
    }
  };

  const rename = async (id: number, title: string) => {
    try {
      const renamed = await api.renameConversation(id, title);
      setConversations((current) => current.map((item) => (item.id === id ? renamed : item)));
    } catch (reason) {
      fail(reason);
    }
  };

  const remove = async (id: number) => {
    try {
      await api.deleteConversation(id);
      setConversations((current) => current.filter((item) => item.id !== id));
      setPinned((current) => current.filter((item) => item.conversation_id !== id));
      if (id === conversationId) {
        setConversationId(null);
        setMessages([]);
      }
    } catch (reason) {
      fail(reason);
    }
  };

  const rerun = async (messageId: number, sql: string) => replace(await api.runSql(messageId, sql));

  const refresh = async (messageId: number) => {
    try {
      const updated = await api.refresh(messageId);
      replace(updated);
      setPinned((current) => current.map((item) => (item.id === updated.id ? { ...item, refreshed_at: updated.refreshed_at } : item)));
    } catch (reason) {
      notify("error", refreshFailure("this answer", errorMessage(reason)));
    }
  };

  const pin = async (messageId: number, wanted: boolean) => {
    try {
      const updated = await api.pin(messageId, wanted);
      const pins = await api.pinned();
      replace(updated);
      setPinned(pins);
    } catch (reason) {
      fail(reason);
    }
  };

  const refreshPinned = async () => {
    try {
      const report = await api.refreshPinned();
      setPinned(report.pinned);
      for (const failure of report.errors) notify("error", refreshFailure(`"${failure.question}"`, failure.error));
      const refreshed = report.pinned.length - report.errors.length;
      if (refreshed > 0) notify("success", `Refreshed ${plural(refreshed, "answer")}`);
      // The open chat may show some of them.
      if (conversationId !== null && report.pinned.some((item) => item.conversation_id === conversationId)) {
        setMessages((await api.conversation(conversationId)).messages);
      }
    } catch (reason) {
      fail(reason);
    }
  };

  return (
    <ChatContext.Provider
      value={{
        conversations,
        conversationId,
        messages,
        pending,
        pinned,
        target,
        clearTarget,
        ask,
        stop: () => abortRef.current?.abort(),
        open,
        startNew,
        rename,
        remove,
        rerun,
        refresh,
        pin,
        refreshPinned,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat(): ChatState {
  const state = useContext(ChatContext);
  if (!state) throw new Error("useChat needs a ChatProvider around it.");
  return state;
}
