import { Eye, FileSpreadsheet, LoaderCircle, Plus, RefreshCw, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { ConfirmDialog } from "@/components/ui/Dialog";
import { cn, formatBytes, plural, timeAgo } from "@/lib/format";
import type { AppConfig, Dataset } from "@/lib/types";

export type FilesBusy = "upload" | "sync" | "samples" | null;

interface DropzoneProps {
  config: AppConfig;
  busy: FilesBusy;
  onFiles: (files: File[]) => void;
  /** Larger version for the empty workspace. */
  large?: boolean;
}

/** Drop files here, or click to pick them. */
export function Dropzone({ config, busy, onFiles, large = false }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const types = config.limits.allowed_extensions;

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) onFiles(files);
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn(
        "rounded-2xl border border-dashed text-center transition-colors duration-200",
        large ? "px-6 py-10" : "px-4 py-5",
        over ? "border-accent bg-accent/10" : "border-line-2 bg-white/[0.025] hover:border-accent/60",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={types.join(",")}
        className="sr-only"
        aria-label="Choose data files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          if (files.length > 0) onFiles(files);
          event.target.value = ""; // so the same file can be picked again
        }}
      />
      {busy === "upload" ? (
        <LoaderCircle className={cn("mx-auto animate-spin text-accent", large ? "h-9 w-9" : "h-6 w-6")} />
      ) : (
        <UploadCloud className={cn("mx-auto text-accent", large ? "h-9 w-9" : "h-6 w-6")} />
      )}
      <p className={cn("mt-2 font-medium text-ink", large ? "text-base" : "text-sm")}>
        {busy === "upload" ? "Reading your files" : "Drop files here"}
      </p>
      <p className="mt-0.5 text-xs text-ink-3">
        {types.map((type) => type.replace(".", "").toUpperCase()).join(", ")} · up to {config.limits.max_upload_mb} MB each
      </p>
      <button
        type="button"
        className={cn("btn btn-ghost mt-3", !large && "btn-sm")}
        onClick={() => inputRef.current?.click()}
        disabled={busy !== null}
      >
        <Plus className="h-4 w-4" />
        Choose files
      </button>
    </div>
  );
}

interface FilesPanelProps {
  config: AppConfig;
  datasets: Dataset[];
  busy: FilesBusy;
  onFiles: (files: File[]) => void;
  onSync: () => void;
  onDelete: (filename: string) => void;
  onOpen: (dataset: Dataset) => void;
}

/** The list of uploaded files with add, delete and sync. */
export function FilesPanel({ config, datasets, busy, onFiles, onSync, onDelete, onOpen }: FilesPanelProps) {
  const [removing, setRemoving] = useState<Dataset | null>(null);
  const sharedTables = removing ? datasets.filter((dataset) => dataset.filename === removing.filename).length : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Dropzone config={config} busy={busy} onFiles={onFiles} />

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">{datasets.length === 0 ? "No tables yet" : plural(datasets.length, "table")}</p>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onSync}
          disabled={busy !== null}
          title="Re-read every file in the folder and rewrite all metadata"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", busy === "sync" && "animate-spin")} />
          {busy === "sync" ? "Syncing" : "Sync"}
        </button>
      </div>

      <ul className="-mr-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-2">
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
              <span className="text-[0.7rem] text-ink-3">Synced {timeAgo(dataset.synced_at)}</span>
              <span className="flex gap-1">
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpen(dataset)}>
                  <Eye className="h-3.5 w-3.5" />
                  Details
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm btn-icon hover:text-bad"
                  onClick={() => setRemoving(dataset)}
                  disabled={busy !== null}
                  aria-label={`Delete ${dataset.filename}`}
                  title="Delete this file"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Delete ${removing?.filename ?? "file"}?`}
        description={
          sharedTables > 1
            ? `This removes the file and all ${sharedTables} tables loaded from it. Earlier answers stay in your chats, but their queries will no longer run.`
            : "This removes the file and its table. Earlier answers stay in your chats, but their queries will no longer run."
        }
        confirmLabel="Delete file"
        onConfirm={() => removing && onDelete(removing.filename)}
      />
    </div>
  );
}
