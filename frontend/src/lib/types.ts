// Shapes of the data the backend sends. They mirror backend/app/storage.py.

export type ColumnKind = "number" | "date" | "bool" | "text";

export type Cell = string | number | boolean | null | Cell[] | { [key: string]: Cell };

export interface ResultColumn {
  name: string;
  type: string;
  kind: ColumnKind;
}

export type ChartType = "bar" | "line" | "area" | "share" | "scatter" | "kpi" | "none";

export interface ChartSpec {
  type: ChartType;
  x: string | null;
  y: string[];
  title: string;
}

export interface ColumnProfile {
  name: string;
  type: string;
  kind: ColumnKind;
  null_count: number;
  null_pct: number;
  distinct_count: number;
  min: string | null;
  max: string | null;
  avg: number | null;
  samples: string[];
  description: string;
}

export interface Dataset {
  id: number;
  filename: string;
  sheet: string | null;
  table_name: string;
  file_size: number;
  row_count: number;
  column_count: number;
  duplicate_rows: number;
  description: string;
  columns: ColumnProfile[];
  suggested_questions: string[];
  ai_described: boolean;
  created_at: string;
  synced_at: string;
}

export interface CatalogReport {
  datasets: Dataset[];
  loaded: string[];
  removed: string[];
  errors: { filename: string; error: string }[];
  ai: { used: boolean; message: string | null };
}

export type MessageStatus = "answer" | "clarify" | "refuse" | "error";

export interface Message {
  id: number;
  conversation_id: number;
  question: string;
  status: MessageStatus;
  sql: string;
  explanation: string;
  summary: string;
  error: string;
  chart: ChartSpec | null;
  columns: ResultColumn[];
  rows: Cell[][];
  row_count: number;
  total_rows: number | null;
  truncated: boolean;
  edited: boolean;
  elapsed_ms: number;
  created_at: string;
}

export interface Conversation {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
}

export interface AppConfig {
  name: string;
  tagline: string;
  llm: { provider: string; model: string; configured: boolean };
  limits: { max_upload_mb: number; allowed_extensions: string[]; max_result_rows: number };
  has_samples: boolean;
}

export interface QueryPreview {
  columns: ResultColumn[];
  rows: Cell[][];
}

export type StepName = "schema" | "sql" | "run" | "fix" | "summary";

/** Events streamed by POST /api/chat while a question is being answered. */
export type ChatEvent =
  | { type: "step"; step: StepName; label: string }
  | { type: "sql"; sql: string; explanation: string }
  | {
      type: "result";
      sql: string;
      explanation: string;
      chart: ChartSpec;
      columns: ResultColumn[];
      rows: Cell[][];
      row_count: number;
      total_rows: number | null;
      truncated: boolean;
    }
  | { type: "summary_delta"; text: string }
  | { type: "summary_reset"; note: string }
  | { type: "done"; message: Message; conversation: Conversation }
  | { type: "fatal"; message: string };

/** An answer that is still being produced. */
export interface PendingAnswer {
  question: string;
  steps: { step: StepName; label: string }[];
  sql: string;
  explanation: string;
  summary: string;
  result: Extract<ChatEvent, { type: "result" }> | null;
}
