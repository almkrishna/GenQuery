import { LoaderCircle, Plus, UploadCloud } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { useConfig } from "@/lib/config";
import { useFiles } from "@/lib/files";
import { cn } from "@/lib/format";

/** Drop files here, or click to pick them. The large version is for an empty workspace. */
export function Dropzone({ large = false }: { large?: boolean }) {
  const { config } = useConfig();
  const { busy, addFiles } = useFiles();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const types = config.limits.allowed_extensions;

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) addFiles(files);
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
          if (files.length > 0) addFiles(files);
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
