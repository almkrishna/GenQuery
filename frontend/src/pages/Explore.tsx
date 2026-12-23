import { ArrowRight, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";

import { SpreadBars, TopBars } from "@/components/charts/MiniCharts";
import { SampleDataButton } from "@/components/files/FileActions";
import { ResultTable } from "@/components/workspace/ResultTable";
import { api } from "@/lib/api";
import { useChat } from "@/lib/chat";
import { useConfig } from "@/lib/config";
import { useFiles } from "@/lib/files";
import { cn, errorMessage, formatCompact, formatNumber, formatShare, plural } from "@/lib/format";
import type { ColumnChart, ColumnKind, ColumnProfile, Dataset, QueryPreview } from "@/lib/types";

const KIND_LABELS: Record<ColumnKind, string> = { number: "Number", date: "Date", bool: "Yes / no", text: "Text" };

/** A look at one table at a time: its size, what each column holds, and its first rows. No AI involved. */
export default function Explore() {
  const { table } = useParams();
  const { ready, datasets } = useFiles();
  const dataset = datasets.find((item) => item.table_name === table) ?? datasets[0];

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-1 py-4">
        {!ready ? (
          <p className="flex items-center justify-center gap-2 py-16 text-sm text-ink-2">
            <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
            Opening your tables
          </p>
        ) : dataset ? (
          <>
            {datasets.length > 1 ? (
              <nav aria-label="Tables" className="flex flex-wrap gap-1.5">
                {datasets.map((item) => (
                  <NavLink
                    key={item.id}
                    to={`/explore/${item.table_name}`}
                    aria-current={item.id === dataset.id ? "page" : undefined}
                    className={cn(
                      "flex min-h-9 items-center rounded-xl border px-3 font-mono text-xs transition-colors duration-200",
                      item.id === dataset.id
                        ? "border-accent/50 bg-accent/15 text-ink"
                        : "border-line bg-white/[0.04] text-ink-2 hover:border-line-2 hover:text-ink",
                    )}
                  >
                    {item.table_name}
                  </NavLink>
                ))}
              </nav>
            ) : null}
            <Table key={dataset.id} dataset={dataset} />
          </>
        ) : (
          <section className="glass mx-auto my-10 w-full max-w-lg rounded-3xl p-8 text-center">
            <h1 className="text-2xl font-semibold text-ink">Nothing to explore yet</h1>
            <p className="mt-2 text-sm text-ink-2">Add a file and its columns, charts and first rows show up here.</p>
            <Link to="/data" className="btn btn-primary mt-6">
              Add a file
              <ArrowRight className="h-4 w-4" />
            </Link>
            <SampleDataButton />
          </section>
        )}
      </div>
    </main>
  );
}

function Table({ dataset }: { dataset: Dataset }) {
  const [charts, setCharts] = useState<Record<string, ColumnChart> | null>(null);
  const [preview, setPreview] = useState<QueryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asNumbers, setAsNumbers] = useState(false);

  // synced_at changes when the file was read again. What is on screen stays until the new figures are in.
  useEffect(() => {
    let cancelled = false;
    const load = <T,>(request: Promise<T>, show: (value: T) => void) =>
      request
        .then((value) => !cancelled && show(value))
        .catch((reason) => !cancelled && setError(errorMessage(reason)));
    setError(null);
    load(api.charts(dataset.id), setCharts);
    load(api.preview(dataset.id), setPreview);
    return () => {
      cancelled = true;
    };
  }, [dataset.id, dataset.synced_at]);

  const cells = dataset.row_count * dataset.column_count;
  const empty = dataset.columns.reduce((sum, column) => sum + column.null_count, 0);
  const figures = [
    { label: "Rows", value: formatCompact(dataset.row_count), title: formatNumber(dataset.row_count) },
    { label: "Columns", value: formatNumber(dataset.column_count) },
    { label: "Empty cells", value: formatShare(empty, cells), title: formatNumber(empty) },
    { label: "Duplicate rows", value: formatCompact(dataset.duplicate_rows), title: formatNumber(dataset.duplicate_rows) },
  ];

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold break-words text-ink">
          {dataset.filename}
          {dataset.sheet ? <span className="text-ink-3"> · {dataset.sheet}</span> : null}
        </h1>
        {dataset.description ? <p className="mt-2 max-w-3xl text-sm text-ink-2">{dataset.description}</p> : null}
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {figures.map((figure) => (
          <div key={figure.label} className="glass rounded-2xl px-5 py-4">
            <dt className="text-sm text-ink-2">{figure.label}</dt>
            <dd className="mt-0.5 text-3xl font-semibold text-ink" title={figure.title}>
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>

      <Questions dataset={dataset} />

      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="columns-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="columns-heading" className="text-lg font-semibold text-ink">
            Columns
          </h2>
          <div role="group" aria-label="Show columns as" className="glass-soft inline-flex rounded-xl p-1">
            {[false, true].map((numbers) => (
              <button
                key={String(numbers)}
                type="button"
                aria-pressed={asNumbers === numbers}
                onClick={() => setAsNumbers(numbers)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                  asNumbers === numbers ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:text-ink",
                )}
              >
                {numbers ? "Numbers" : "Charts"}
              </button>
            ))}
          </div>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {dataset.columns.map((column) => (
            <ColumnCard
              key={column.name}
              column={column}
              rows={dataset.row_count}
              chart={charts?.[column.name]}
              loading={charts === null && error === null}
              asNumbers={asNumbers}
            />
          ))}
        </ul>
      </section>

      {preview ? (
        <section aria-labelledby="rows-heading">
          <h2 id="rows-heading" className="mb-3 text-lg font-semibold text-ink">
            {dataset.row_count > preview.rows.length ? `First ${preview.rows.length} rows` : "All rows"}
          </h2>
          <div className="data-surface overflow-hidden rounded-2xl">
            <ResultTable columns={preview.columns} rows={preview.rows} />
          </div>
        </section>
      ) : null}
    </>
  );
}

/** Starter questions for this table. One click asks it in a new chat. */
function Questions({ dataset }: { dataset: Dataset }) {
  const { config } = useConfig();
  const { pending, ask } = useChat();
  const navigate = useNavigate();
  if (dataset.suggested_questions.length === 0 || !config.llm.configured) return null;
  return (
    <section aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="mb-3 text-lg font-semibold text-ink">
        Ask about this table
      </h2>
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {dataset.suggested_questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              className="glass flex h-full w-full items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left text-sm text-ink-2 transition-colors duration-200 hover:border-accent/50 hover:text-ink disabled:opacity-50"
              disabled={pending !== null}
              title={pending ? "Another question is being answered" : undefined}
              onClick={() => {
                ask(question, { newChat: true });
                navigate("/app");
              }}
            >
              {question}
              <ArrowRight className="h-4 w-4 shrink-0 text-accent" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ColumnCardProps {
  column: ColumnProfile;
  rows: number;
  chart: ColumnChart | undefined;
  loading: boolean;
  asNumbers: boolean;
}

function ColumnCard({ column, rows, chart, loading, asNumbers }: ColumnCardProps) {
  const facts = [
    plural(column.distinct_count, "different value"),
    column.null_count > 0 ? `${formatShare(column.null_count, rows)} empty` : "no empty cells",
    ...(column.avg !== null ? [`average ${formatNumber(column.avg)}`] : []),
  ];
  return (
    <li className="data-surface flex flex-col rounded-2xl p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 truncate font-mono text-sm leading-6 font-medium tracking-normal text-ink" title={column.name}>
          {column.name}
        </h3>
        <span className="chip shrink-0" title={column.type}>
          {KIND_LABELS[column.kind]}
        </span>
      </div>
      {column.description ? (
        <p className="mt-1 line-clamp-2 text-xs text-ink-3" title={column.description}>
          {column.description}
        </p>
      ) : null}
      <div className="my-3 flex min-h-[7rem] flex-1 flex-col justify-end">
        {chart === undefined ? (
          loading ? <span className="h-20 animate-pulse rounded-xl bg-white/[0.05]" /> : null
        ) : chart.form === "none" ? (
          <p className="my-auto text-center text-xs text-ink-3">{chart.note}</p>
        ) : asNumbers ? (
          <BarNumbers chart={chart} />
        ) : chart.form === "top" ? (
          <TopBars bars={chart.bars} />
        ) : (
          <SpreadBars bars={chart.bars} name={`Rows by ${column.name}`} />
        )}
        {chart?.others ? (
          <p className="mt-2 text-xs text-ink-3">
            and {plural(chart.others.values, "other value")} in {plural(chart.others.count, "row")}
          </p>
        ) : null}
      </div>
      <p className="border-t border-line pt-2.5 text-xs text-ink-3">{facts.join(" · ")}</p>
    </li>
  );
}

/** The same figures as the chart, as a small table. */
function BarNumbers({ chart }: { chart: ColumnChart }) {
  return (
    <div className="max-h-[9rem] overflow-y-auto">
      <table className="w-full text-xs">
        <thead className="sr-only">
          <tr>
            <th scope="col">Value</th>
            <th scope="col">Rows</th>
          </tr>
        </thead>
        <tbody>
          {chart.bars.map((bar) => (
            <tr key={bar.label}>
              <td className="max-w-0 truncate py-0.5 pr-3 text-ink-2" title={bar.label}>
                {bar.label || "(blank)"}
              </td>
              <td className="w-20 py-0.5 pr-1 text-right text-ink tabular-nums">{formatNumber(bar.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
