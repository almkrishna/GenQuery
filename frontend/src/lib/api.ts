import type {
  AppConfig,
  CatalogReport,
  ChatEvent,
  Conversation,
  ConversationDetail,
  Dataset,
  Message,
  QueryPreview,
} from "./types";

/** Calls the backend and returns the JSON body, or throws an Error with the server's message. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("Cannot reach the GenQuery server. Check that it is still running.");
  }
  if (!response.ok) {
    throw new Error(await errorText(response));
  }
  return response.json() as Promise<T>;
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    // not JSON: fall through to the status text
  }
  return `The server answered with an error (${response.status}).`;
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export const api = {
  config: () => request<AppConfig>("/config"),

  datasets: () => request<Dataset[]>("/datasets"),

  upload(files: File[]) {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    return request<CatalogReport>("/datasets/upload", { method: "POST", body: form });
  },

  loadSamples: () => request<CatalogReport>("/datasets/samples", json("POST")),

  sync: () => request<CatalogReport>("/datasets/sync", json("POST")),

  deleteFile: (filename: string) =>
    request<{ datasets: Dataset[] }>(`/datasets/file?filename=${encodeURIComponent(filename)}`, json("DELETE")),

  preview: (datasetId: number, limit = 50) => request<QueryPreview>(`/datasets/${datasetId}/preview?limit=${limit}`),

  conversations: () => request<Conversation[]>("/conversations"),

  conversation: (id: number) => request<ConversationDetail>(`/conversations/${id}`),

  deleteConversation: (id: number) => request<{ ok: boolean }>(`/conversations/${id}`, json("DELETE")),

  runSql: (messageId: number, sql: string) => request<Message>(`/messages/${messageId}/run`, json("POST", { sql })),

  exportUrl: (messageId: number) => `/api/messages/${messageId}/export`,

  /**
   * Asks a question and calls onEvent for every progress event the server streams back.
   * Resolves when the stream ends.
   */
  async ask(
    question: string,
    conversationId: number | null,
    onEvent: (event: ChatEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    let response: Response;
    try {
      response = await fetch("/api/chat", {
        ...json("POST", { question, conversation_id: conversationId }),
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error("Cannot reach the GenQuery server. Check that it is still running.");
    }
    if (!response.ok || !response.body) {
      throw new Error(await errorText(response));
    }

    // The body is a server-sent event stream: blocks of "data: {json}" separated by blank lines.
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of block.split("\n")) {
          if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)) as ChatEvent);
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  },
};
