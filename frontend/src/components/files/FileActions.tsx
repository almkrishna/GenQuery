import { LoaderCircle, RefreshCw, Sparkles } from "lucide-react";

import { ConfirmDialog } from "@/components/ui/Dialog";
import { useConfig } from "@/lib/config";
import { useFiles } from "@/lib/files";
import { cn } from "@/lib/format";

export function SyncButton() {
  const { busy, sync } = useFiles();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={sync}
      disabled={busy !== null}
      title="Read every file again and have the AI rewrite the descriptions. New files load without this."
    >
      <RefreshCw className={cn("h-3.5 w-3.5", busy === "sync" && "animate-spin")} />
      {busy === "sync" ? "Syncing" : "Sync"}
    </button>
  );
}

/** Loads the bundled example tables. Shows nothing when they were left out of this copy of the app. */
export function SampleDataButton() {
  const { config } = useConfig();
  const { busy, loadSamples } = useFiles();
  if (!config.has_samples) return null;
  return (
    <div className="mt-5">
      <button type="button" className="btn btn-ghost" onClick={loadSamples} disabled={busy !== null}>
        {busy === "samples" ? (
          <LoaderCircle className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4 text-accent" />
        )}
        Use the sample data
      </button>
      <p className="mt-2 text-xs text-ink-3">Three small retail tables: orders, products and customers.</p>
    </div>
  );
}

/** Asks before a file is deleted. filename is null while nothing is being deleted. */
export function DeleteFileDialog({ filename, onClose }: { filename: string | null; onClose: () => void }) {
  const { datasets, deleteFile } = useFiles();
  const tables = datasets.filter((dataset) => dataset.filename === filename).length;
  const removed =
    tables > 1 ? `the file and all ${tables} tables loaded from it` : tables === 1 ? "the file and its table" : "the file";
  return (
    <ConfirmDialog
      open={filename !== null}
      onOpenChange={(open) => !open && onClose()}
      title={`Delete ${filename ?? "file"}?`}
      description={`This removes ${removed} from your data folder.${
        tables > 0 ? " Earlier answers stay in your chats, but their queries will no longer run." : ""
      }`}
      confirmLabel="Delete file"
      onConfirm={() => filename && deleteFile(filename)}
    />
  );
}
