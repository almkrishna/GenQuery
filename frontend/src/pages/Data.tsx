import { Check, Compass, Copy, FileSpreadsheet, FolderOpen, LoaderCircle, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { Dropzone } from "@/components/files/Dropzone";
import { DeleteFileDialog, SampleDataButton, SyncButton } from "@/components/files/FileActions";
import { FileStatus } from "@/components/files/FileStatus";
import { useToast } from "@/components/ui/Toasts";
import { useFiles } from "@/lib/files";
import { formatBytes, formatNumber, plural, timeAgo } from "@/lib/format";
import type { DataFile } from "@/lib/types";

/** Everything in the person's data folder, kept in step with the folder itself. */
export default function Data() {
  const { ready, folder, busy } = useFiles();
  const [deleting, setDeleting] = useState<string | null>(null);
  const { files } = folder;
  const rows = files.reduce((sum, file) => sum + file.tables.reduce((all, table) => all + table.row_count, 0), 0);
  const size = files.reduce((sum, file) => sum + file.size, 0);

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-5xl flex-col gap-5 px-1 py-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="text-2xl font-semibold text-ink">Your data folder</h1>
            <p className="mt-1.5 text-sm text-ink-2">
              Add files here, or copy them into the folder yourself. Either way they load on their own.
            </p>
          </div>
          <SyncButton />
        </div>

        <FolderPath path={folder.folder} />
        <Dropzone />

        {!ready ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-ink-2">
            <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
            Looking in the folder
          </p>
        ) : files.length === 0 ? (
          <div className="py-6 text-center">
            <p className="text-sm text-ink-2">The folder is empty.</p>
            <SampleDataButton />
          </div>
        ) : (
          <section aria-label="Files">
            <p className="mb-2 px-1 text-xs text-ink-3">
              {plural(files.length, "file")} · {plural(rows, "row")} · {formatBytes(size)}
            </p>
            <div className="data-surface overflow-x-auto rounded-2xl">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="text-xs text-ink-2">
                  <tr className="border-b border-line-2">
                    <th scope="col" className="px-4 py-2.5 font-medium">File</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Rows</th>
                    <th scope="col" className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">Size</th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">Updated</th>
                    <th scope="col" className="px-3 py-2.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {files.map((file) => (
                    <FileRow key={file.filename} file={file} locked={busy !== null} onDelete={() => setDeleting(file.filename)} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
      <DeleteFileDialog filename={deleting} onClose={() => setDeleting(null)} />
    </main>
  );
}

/** Where the folder is, ready to paste into the file manager. */
function FolderPath({ path }: { path: string }) {
  const notify = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify("error", "Copying is blocked by the browser. Select the path and copy it by hand.");
    }
  };

  return (
    <div className="glass-soft flex items-center gap-3 rounded-2xl py-2 pr-2 pl-4">
      <FolderOpen className="h-4 w-4 shrink-0 text-accent" />
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={path}>
        {path || "…"}
      </code>
      <button type="button" className="btn btn-quiet btn-sm shrink-0" onClick={copy} disabled={!path}>
        {copied ? <Check className="h-3.5 w-3.5 text-good" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy path"}
      </button>
    </div>
  );
}

function FileRow({ file, locked, onDelete }: { file: DataFile; locked: boolean; onDelete: () => void }) {
  const rows = file.tables.reduce((sum, table) => sum + table.row_count, 0);
  const first = file.tables[0];
  return (
    <tr className="border-b border-line align-top last:border-b-0">
      <td className="px-4 py-3">
        <div className="flex items-start gap-2.5">
          <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="min-w-0">
            <p className="font-medium break-all text-ink">{file.filename}</p>
            {file.error ? <p className="mt-1 max-w-prose text-xs break-words text-ink-2">{file.error}</p> : null}
            {file.tables.length > 1 ? (
              <p className="mt-1.5 flex flex-wrap gap-1.5">
                {file.tables.map((table) => (
                  <Link
                    key={table.table_name}
                    to={`/explore/${table.table_name}`}
                    className="chip transition-colors duration-200 hover:border-accent/50 hover:text-ink"
                    title={`Explore sheet ${table.sheet}`}
                  >
                    {table.sheet}
                  </Link>
                ))}
              </p>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-3 py-3 whitespace-nowrap">
        <FileStatus status={file.status} />
      </td>
      <td className="hidden px-3 py-3 text-right text-ink-2 tabular-nums sm:table-cell">{first ? formatNumber(rows) : "–"}</td>
      <td className="hidden px-3 py-3 text-right whitespace-nowrap text-ink-2 tabular-nums sm:table-cell">{formatBytes(file.size)}</td>
      <td className="hidden px-3 py-3 whitespace-nowrap text-ink-2 md:table-cell">
        {file.loaded_at ? timeAgo(file.loaded_at) : "–"}
      </td>
      <td className="px-3 pt-1 pb-2">
        <div className="flex justify-end gap-1">
          {first ? (
            <Link to={`/explore/${first.table_name}`} className="btn btn-quiet btn-sm" aria-label={`Explore ${file.filename}`}>
              <Compass className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Explore</span>
            </Link>
          ) : null}
          <button
            type="button"
            className="btn btn-quiet btn-sm btn-icon hover:text-bad"
            onClick={onDelete}
            disabled={locked}
            aria-label={`Delete ${file.filename}`}
            title="Delete this file"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
}
