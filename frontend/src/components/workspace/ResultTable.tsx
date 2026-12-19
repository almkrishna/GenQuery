import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { cn, formatCell, formatNumber } from "@/lib/format";
import type { Cell, ResultColumn } from "@/lib/types";

const PAGE_SIZE = 50;

interface Sort {
  index: number;
  descending: boolean;
}

function compare(a: Cell, b: Cell): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

interface ResultTableProps {
  columns: ResultColumn[];
  rows: Cell[][];
  /** Tailwind max-height class for the scrolling area. */
  maxHeight?: string;
}

/** A sortable, paged table. Numbers are right-aligned so their digits line up. */
export function ResultTable({ columns, rows, maxHeight = "max-h-[26rem]" }: ResultTableProps) {
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setSort(null);
    setPage(0);
  }, [columns, rows]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const direction = sort.descending ? -1 : 1;
    return [...rows].sort((left, right) => {
      const a = left[sort.index];
      const b = right[sort.index];
      if (a === null) return b === null ? 0 : 1; // empty cells go last either way
      if (b === null) return -1;
      return compare(a, b) * direction;
    });
  }, [rows, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const visible = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const toggleSort = (index: number) => {
    setPage(0);
    setSort((current) => {
      if (!current || current.index !== index) return { index, descending: false };
      return current.descending ? null : { index, descending: true };
    });
  };

  if (columns.length === 0) {
    return <p className="p-6 text-center text-sm text-ink-2">There is nothing to show.</p>;
  }

  return (
    <div>
      <div className={cn("overflow-auto", maxHeight)}>
        <table className="w-full border-collapse text-left text-[0.82rem]">
          <thead className="sticky top-0 z-10 bg-[#141826]">
            <tr>
              {columns.map((column, index) => {
                const active = sort?.index === index;
                return (
                  <th
                    key={column.name}
                    scope="col"
                    aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                    className="border-b border-line-2 p-0 font-medium whitespace-nowrap text-ink-2"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(index)}
                      title={`${column.type} · click to sort`}
                      className={cn(
                        "flex w-full items-center gap-1.5 px-3 py-2.5 transition-colors hover:text-ink",
                        column.kind === "number" && "justify-end",
                        active && "text-ink",
                      )}
                    >
                      {column.name}
                      {active ? (
                        sort.descending ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, rowIndex) => (
              <tr key={page * PAGE_SIZE + rowIndex} className="border-b border-line transition-colors hover:bg-white/[0.04]">
                {row.map((value, index) => {
                  const column = columns[index];
                  const text = formatCell(value, column?.kind ?? "text");
                  return (
                    <td
                      key={index}
                      title={text.length > 40 ? text : undefined}
                      className={cn(
                        "max-w-[22rem] truncate px-3 py-2 text-ink",
                        column?.kind === "number" && "text-right tabular-nums",
                        value === null && "text-ink-3",
                      )}
                    >
                      {value === null ? "–" : text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="p-6 text-center text-sm text-ink-2">No rows matched.</p> : null}
      </div>

      {pageCount > 1 ? (
        <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs text-ink-2">
          <span>
            Rows {formatNumber(page * PAGE_SIZE + 1)} to {formatNumber(Math.min((page + 1) * PAGE_SIZE, sorted.length))} of{" "}
            {formatNumber(sorted.length)}
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              className="btn btn-quiet btn-sm btn-icon"
              onClick={() => setPage((current) => Math.max(0, current - 1))}
              disabled={page === 0}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="tabular-nums">
              {page + 1} / {pageCount}
            </span>
            <button
              type="button"
              className="btn btn-quiet btn-sm btn-icon"
              onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
              disabled={page >= pageCount - 1}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
