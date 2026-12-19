import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { Dialog } from "@/components/ui/Dialog";
import { api } from "@/lib/api";
import { cn, formatNumber, plural } from "@/lib/format";
import type { Dataset, QueryPreview } from "@/lib/types";

import { ResultTable } from "./ResultTable";

type Tab = "columns" | "preview";

/** Everything known about one table: its column profile and its first rows. */
export function DatasetDialog({ dataset, onClose }: { dataset: Dataset | null; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("columns");
  const [preview, setPreview] = useState<QueryPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab("columns");
    setPreview(null);
    setError(null);
    if (!dataset) return;
    let cancelled = false;
    api
      .preview(dataset.id)
      .then((value) => !cancelled && setPreview(value))
      .catch((reason: Error) => !cancelled && setError(reason.message));
    return () => {
      cancelled = true;
    };
  }, [dataset]);

  if (!dataset) return null;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={dataset.filename + (dataset.sheet ? ` · ${dataset.sheet}` : "")}
      description={
        dataset.description ||
        "No description yet. Press Sync once an AI key is set and descriptions will be written for this table."
      }
      size="max-w-5xl"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Table details" className="glass-soft inline-flex rounded-xl p-1">
          {(["columns", "preview"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                tab === id ? "bg-white/[0.12] text-ink" : "text-ink-2 hover:text-ink",
              )}
            >
              {id === "columns" ? "Columns" : "First rows"}
            </button>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
          <span className="chip font-mono">{dataset.table_name}</span>
          <span className="chip">{plural(dataset.row_count, "row")}</span>
          <span className="chip">{plural(dataset.column_count, "column")}</span>
          {dataset.duplicate_rows > 0 ? <span className="chip">{plural(dataset.duplicate_rows, "duplicate row")}</span> : null}
        </p>
      </div>

      <div className="data-surface min-h-0 flex-1 overflow-hidden rounded-2xl">
        {tab === "columns" ? (
          <div className="max-h-[60dvh] overflow-auto">
            <table className="w-full border-collapse text-left text-[0.82rem]">
              <thead className="sticky top-0 z-10 bg-[#141826] text-ink-2">
                <tr>
                  {["Column", "Type", "What it holds", "Empty", "Distinct", "Examples"].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className={cn(
                        "border-b border-line-2 px-3 py-2.5 font-medium whitespace-nowrap",
                        (heading === "Empty" || heading === "Distinct") && "text-right",
                      )}
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataset.columns.map((column) => (
                  <tr key={column.name} className="border-b border-line align-top">
                    <td className="px-3 py-2 font-mono text-[0.78rem] text-ink">{column.name}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap text-ink-3">{column.type}</td>
                    <td className="max-w-[18rem] px-3 py-2 text-ink-2">
                      {column.description || <span className="text-ink-3">–</span>}
                      {column.min !== null && column.max !== null ? (
                        <span className="mt-0.5 block text-xs text-ink-3">
                          {column.min} to {column.max}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right text-ink-2 tabular-nums">
                      {column.null_count === 0 ? "0%" : `${column.null_pct}%`}
                    </td>
                    <td className="px-3 py-2 text-right text-ink-2 tabular-nums">{formatNumber(column.distinct_count)}</td>
                    <td className="max-w-[16rem] px-3 py-2 text-xs text-ink-3">
                      <span className="line-clamp-2" title={column.samples.join(", ")}>
                        {column.samples.join(", ") || "–"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : error ? (
          <p role="alert" className="p-6 text-sm text-bad">
            {error}
          </p>
        ) : preview ? (
          <ResultTable columns={preview.columns} rows={preview.rows} maxHeight="max-h-[60dvh]" />
        ) : (
          <p className="flex items-center justify-center gap-2 p-10 text-sm text-ink-2">
            <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
            Loading rows
          </p>
        )}
      </div>
    </Dialog>
  );
}
