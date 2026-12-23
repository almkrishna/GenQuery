import {
  AreaChart,
  BarChart3,
  Check,
  CircleHelp,
  Code2,
  Download,
  Hash,
  Info,
  LineChart,
  LoaderCircle,
  PieChart,
  Pin,
  RefreshCw,
  ScatterChart,
  Table2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Rich } from "@/components/ui/Rich";
import { ScrambleText } from "@/components/ui/ScrambleText";
import { api } from "@/lib/api";
import { useChat } from "@/lib/chat";
import { useFiles } from "@/lib/files";
import { cn, formatDuration, formatNumber, plural, timeAgo } from "@/lib/format";
import type { Cell, ChartSpec, ChartType, Dataset, Message, PendingAnswer, ResultColumn } from "@/lib/types";

import { CHART_LABELS, chartOptions, ResultChart } from "./ResultChart";
import { ResultTable } from "./ResultTable";
import { SqlPanel } from "./SqlPanel";

const CHART_ICONS: Record<ChartType, LucideIcon> = {
  bar: BarChart3,
  line: LineChart,
  area: AreaChart,
  share: PieChart,
  scatter: ScatterChart,
  kpi: Hash,
  none: Table2,
};

export function QuestionBubble({ text }: { text: string }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md border border-accent/25 bg-accent/15 px-4 py-2.5 text-[0.95rem] whitespace-pre-wrap text-ink">
      {text}
    </p>
  );
}

type View = "chart" | "table" | "sql";

interface ResultViewsProps {
  chart: ChartSpec | null;
  columns: ResultColumn[];
  rows: Cell[][];
  sql: string;
  datasets: Dataset[];
  /** Omit while the answer is still streaming: the SQL tab is then left out. */
  onRun?: (sql: string) => Promise<void>;
  footer?: ReactNode;
}

/** The Chart / Table / SQL tabs under an answer. */
function ResultViews({ chart, columns, rows, sql, datasets, onRun, footer }: ResultViewsProps) {
  const options = useMemo(() => chartOptions(chart, columns, rows), [chart, columns, rows]);
  const preferred = chart && options.includes(chart.type) ? chart.type : options[0];
  const startsOnChart = options.length > 0 && chart?.type !== "none";

  const [view, setView] = useState<View>(startsOnChart ? "chart" : "table");
  const [chartType, setChartType] = useState<ChartType | undefined>(preferred);

  // A re-run can change the shape of the result, so fall back to views that still apply.
  useEffect(() => {
    setChartType(preferred);
    setView((current) => (current === "chart" && options.length === 0 ? "table" : current));
  }, [preferred, options.length]);

  const tabs: { id: View; label: string; icon: LucideIcon }[] = [
    ...(options.length > 0 ? [{ id: "chart" as const, label: "Chart", icon: BarChart3 }] : []),
    { id: "table", label: "Table", icon: Table2 },
    ...(onRun ? [{ id: "sql" as const, label: "SQL", icon: Code2 }] : []),
  ];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Result views" className="glass-soft inline-flex rounded-xl p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={view === tab.id}
              onClick={() => setView(tab.id)}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                view === tab.id ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:text-ink",
              )}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>

        {view === "chart" && options.length > 1 ? (
          <div role="group" aria-label="Chart type" className="inline-flex gap-1">
            {options.map((option) => {
              const Icon = CHART_ICONS[option];
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={chartType === option}
                  onClick={() => setChartType(option)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors duration-200",
                    chartType === option
                      ? "border-accent/50 bg-accent/15 text-ink"
                      : "border-transparent text-ink-2 hover:bg-white/[0.06] hover:text-ink",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {CHART_LABELS[option]}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div role="tabpanel" className="data-surface mt-3 overflow-hidden rounded-2xl">
        {view === "chart" && chart && chartType ? (
          <ResultChart chart={chart} type={chartType} columns={columns} rows={rows} />
        ) : null}
        {view === "table" ? <ResultTable columns={columns} rows={rows} /> : null}
        {view === "sql" && onRun ? <SqlPanel sql={sql} datasets={datasets} onRun={onRun} /> : null}
      </div>

      {footer}
    </div>
  );
}

function StatusNote({ icon: Icon, tone, children }: { icon: LucideIcon; tone: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]", tone)}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 text-[0.95rem] leading-relaxed text-ink-2">{children}</div>
    </div>
  );
}

/** A stored answer: what was understood, the written answer, and the result views. */
export function AnswerCard({ message }: { message: Message }) {
  const { rerun } = useChat();
  const { datasets } = useFiles();
  const run = (sql: string) => rerun(message.id, sql);

  if (message.status === "clarify") {
    return (
      <article className="glass rounded-3xl p-5">
        <StatusNote icon={CircleHelp} tone="text-accent">
          <p className="text-ink">{message.summary}</p>
          <p className="mt-1 text-sm text-ink-3">Reply below to continue.</p>
        </StatusNote>
      </article>
    );
  }

  if (message.status === "refuse") {
    return (
      <article className="glass rounded-3xl p-5">
        <StatusNote icon={Info} tone="text-ink-2">
          <p className="text-ink">{message.summary}</p>
        </StatusNote>
      </article>
    );
  }

  if (message.status === "error") {
    return (
      <article className="glass rounded-3xl p-5">
        <StatusNote icon={TriangleAlert} tone="text-bad">
          <p className="font-medium text-ink">This question could not be answered.</p>
          <p className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre-wrap">{message.error}</p>
        </StatusNote>
        {message.sql ? (
          <div className="data-surface mt-4 overflow-hidden rounded-2xl">
            <SqlPanel sql={message.sql} datasets={datasets} onRun={run} />
          </div>
        ) : null}
      </article>
    );
  }

  const total = message.total_rows ?? message.row_count;
  return (
    <article className="glass rounded-3xl p-5">
      <p className="text-[0.98rem] leading-relaxed text-ink-2">
        <Rich text={message.summary} />
      </p>
      {message.summary_outdated ? (
        <p className="mt-2 flex items-start gap-2 text-sm text-ink-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          The data has changed since this was written. The chart and table below are up to date.
        </p>
      ) : null}
      {message.explanation ? <p className="mt-2 text-sm text-ink-3">How this was read: {message.explanation}</p> : null}

      <ResultViews
        chart={message.chart}
        columns={message.columns}
        rows={message.rows}
        sql={message.sql}
        datasets={datasets}
        onRun={run}
        footer={
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {message.truncated
                  ? `Showing ${formatNumber(message.row_count)} of ${plural(total, "row")}`
                  : plural(total, "row")}
              </span>
              <span>{formatDuration(message.elapsed_ms)}</span>
              {message.refreshed_at ? <span>Refreshed {timeAgo(message.refreshed_at)}</span> : null}
              {message.edited ? <span className="chip">Edited query</span> : null}
            </span>
            <AnswerActions message={message} />
          </div>
        }
      />
    </article>
  );
}

function AnswerActions({ message }: { message: Message }) {
  const { pin, refresh } = useChat();
  const [refreshing, setRefreshing] = useState(false);
  const pinned = message.pinned_at !== null;

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh(message.id);
    setRefreshing(false);
  };

  return (
    <span className="flex flex-wrap gap-1">
      <button
        type="button"
        className={cn("btn btn-quiet btn-sm", pinned && "text-accent")}
        aria-pressed={pinned}
        onClick={() => pin(message.id, !pinned)}
        title={pinned ? "Take this answer off the Pinned list" : "Keep this answer on the Pinned list"}
      >
        <Pin className={cn("h-3.5 w-3.5", pinned && "fill-current")} />
        {pinned ? "Pinned" : "Pin"}
      </button>
      <button
        type="button"
        className="btn btn-quiet btn-sm"
        onClick={onRefresh}
        disabled={refreshing}
        title="Update the chart and table with the latest data. The AI is not used."
      >
        <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
        Refresh
      </button>
      <a href={api.exportUrl(message.id)} download className="btn btn-quiet btn-sm">
        <Download className="h-3.5 w-3.5" />
        Export CSV
      </a>
    </span>
  );
}

/** An answer in progress: the steps so far, then the result and the text as they arrive. */
export function PendingCard({ pending }: { pending: PendingAnswer }) {
  const writing = pending.summary.length > 0;
  return (
    <article className="glass rounded-3xl p-5" aria-live="polite" aria-busy="true">
      <ol className="flex flex-col gap-2">
        {pending.steps.map((item, index) => {
          const current = index === pending.steps.length - 1;
          return (
            <li key={`${item.step}-${index}`} className="flex items-center gap-2.5 text-sm">
              {current ? (
                <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-accent" />
              ) : (
                <Check className="h-4 w-4 shrink-0 text-good" />
              )}
              <span className={current ? "font-medium text-ink" : "text-ink-2"}>
                {current ? <ScrambleText text={item.label} duration={520} /> : item.label}
              </span>
            </li>
          );
        })}
        {pending.steps.length === 0 ? (
          <li className="flex items-center gap-2.5 text-sm text-ink-2">
            <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
            Starting
          </li>
        ) : null}
      </ol>

      {writing ? (
        <p className="mt-4 text-[0.98rem] leading-relaxed text-ink-2">
          <Rich text={pending.summary} />
          <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-[3px] bg-accent [animation:caret-blink_1s_steps(1)_infinite]" />
        </p>
      ) : null}

      {pending.result ? (
        <ResultViews
          chart={pending.result.chart}
          columns={pending.result.columns}
          rows={pending.result.rows}
          sql={pending.result.sql}
          datasets={[]}
        />
      ) : null}
    </article>
  );
}
