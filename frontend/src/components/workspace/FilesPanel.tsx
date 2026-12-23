import { Eye, FileSpreadsheet, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";

import { Dropzone } from "@/components/files/Dropzone";
import { DeleteFileDialog, SyncButton } from "@/components/files/FileActions";
import { FileStatus } from "@/components/files/FileStatus";
import { useFiles } from "@/lib/files";
import { formatBytes, plural, timeAgo } from "@/lib/format";
import type { Dataset } from "@/lib/types";

/** Your tables in a compact list, for adding and checking files without leaving the chat. */
export function FilesPanel({ onOpen }: { onOpen: (dataset: Dataset) => void }) {
  const { folder, datasets, busy } = useFiles();
  const [deleting, setDeleting] = useState<string | null>(null);
  const withoutTables = folder.files.filter((file) => file.tables.length === 0 && file.status !== "ready");

  const deleteButton = (filename: string) => (
    <button
      type="button"
      className="btn btn-quiet btn-sm btn-icon hover:text-bad"
      onClick={() => setDeleting(filename)}
      disabled={busy !== null}
      aria-label={`Delete ${filename}`}
      title="Delete this file"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Dropzone />

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">{datasets.length === 0 ? "No tables yet" : plural(datasets.length, "table")}</p>
        <SyncButton />
      </div>

      <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-2">
        {withoutTables.map((file) => (
          <li key={file.filename} className="glass-soft rounded-2xl p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-medium text-ink" title={file.filename}>
                {file.filename}
              </p>
              {file.status === "error" ? deleteButton(file.filename) : null}
            </div>
            <div className="text-xs">
              <FileStatus status={file.status} />
              {file.error ? (
                <p className="mt-1 line-clamp-3 break-words text-ink-3" title={file.error}>
                  {file.error}
                </p>
              ) : null}
            </div>
          </li>
        ))}

        {datasets.map((dataset) => (
          <li key={dataset.id} className="glass-soft rounded-2xl p-3">
            <div className="flex items-start gap-2.5">
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink" title={dataset.filename}>
                  {dataset.filename}
                  {dataset.sheet ? <span className="text-ink-3"> · {dataset.sheet}</span> : null}
                </p>
                <p className="mt-0.5 text-xs text-ink-3">
                  {plural(dataset.row_count, "row")} · {plural(dataset.column_count, "column")} · {formatBytes(dataset.file_size)}
                </p>
              </div>
            </div>

            {dataset.description ? (
              <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-2">{dataset.description}</p>
            ) : null}

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="chip font-mono" title="Table name used in queries">
                {dataset.table_name}
              </span>
              {dataset.ai_described ? null : (
                <span className="chip" title="Press Sync once an AI key is set to add descriptions">
                  <Sparkles className="h-3 w-3" />
                  No AI description
                </span>
              )}
              {dataset.duplicate_rows > 0 ? <span className="chip">{plural(dataset.duplicate_rows, "duplicate row")}</span> : null}
            </div>

            <div className="mt-2.5 flex items-center justify-between">
              <span className="text-[0.7rem] text-ink-3">Updated {timeAgo(dataset.synced_at)}</span>
              <span className="flex gap-1">
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpen(dataset)}>
                  <Eye className="h-3.5 w-3.5" />
                  Details
                </button>
                {deleteButton(dataset.filename)}
              </span>
            </div>
          </li>
        ))}
      </ul>

      <DeleteFileDialog filename={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
