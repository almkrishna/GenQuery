import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { useToast } from "@/components/ui/Toasts";

import { api } from "./api";
import { errorMessage, plural } from "./format";
import type { CatalogReport, Dataset, FolderState } from "./types";

export type FilesBusy = "upload" | "sync" | "samples" | null;

interface FilesState {
  /** False until the folder and its tables have been read once. */
  ready: boolean;
  folder: FolderState;
  datasets: Dataset[];
  busy: FilesBusy;
  addFiles: (files: File[]) => void;
  loadSamples: () => void;
  sync: () => void;
  deleteFile: (filename: string) => void;
}

const NO_FOLDER: FolderState = { folder: "", revision: "", files: [] };

// How often to look at the folder: rarely while nothing happens, often while a file is loading.
const IDLE_MS = 3000;
const LOADING_MS = 1200;

const FilesContext = createContext<FilesState | null>(null);

/** Keeps the file list in step with the data folder while the page is visible. */
export function FilesProvider({ children }: { children: ReactNode }) {
  const notify = useToast();
  const [folder, setFolder] = useState<FolderState>(NO_FOLDER);
  const [datasets, setDatasets] = useState<Dataset[] | null>(null);
  const [busy, setBusy] = useState<FilesBusy>(null);
  const lookRef = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let looking = false;
    let failed = false;
    let timer = 0;
    let revision = "";

    const look = async () => {
      window.clearTimeout(timer);
      if (stopped || looking || document.hidden) return;
      looking = true;
      let pause = IDLE_MS;
      try {
        const next = await api.files();
        if (next.revision !== revision) {
          const tables = await api.datasets();
          revision = next.revision;
          if (!stopped) setDatasets(tables);
        }
        if (!stopped) setFolder((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
        if (next.files.some((file) => file.status === "loading")) pause = LOADING_MS;
        failed = false;
      } catch (reason) {
        if (!stopped && !failed) notify("error", errorMessage(reason)); // once, not on every try
        failed = true;
      } finally {
        looking = false;
        if (!stopped) timer = window.setTimeout(look, pause);
      }
    };

    lookRef.current = look;
    look();
    // Coming back from the file manager is when something new is likely to be there.
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [notify]);

  const change = useCallback(
    async (kind: Exclude<FilesBusy, null>, action: () => Promise<CatalogReport>, done: (report: CatalogReport) => string | null) => {
      setBusy(kind);
      try {
        const report = await action();
        setDatasets(report.datasets);
        for (const failure of report.errors) notify("error", `${failure.filename}: ${failure.error}`);
        const text = done(report);
        if (text) notify("success", text);
        if (report.ai.message) notify("info", report.ai.message);
      } catch (reason) {
        notify("error", errorMessage(reason));
      } finally {
        setBusy(null);
        lookRef.current();
      }
    },
    [notify],
  );

  const addFiles = (files: File[]) =>
    change(
      "upload",
      () => api.upload(files),
      (report) => (report.loaded.length > 0 ? `Added ${report.loaded.join(", ")}` : null),
    );

  const loadSamples = () =>
    change(
      "samples",
      () => api.loadSamples(),
      (report) => (report.loaded.length > 0 ? `Sample data loaded: ${report.loaded.join(", ")}` : null),
    );

  const sync = () =>
    change(
      "sync",
      () => api.sync(),
      (report) => {
        const parts = [`Read ${plural(report.loaded.length, "file")} again`];
        if (report.removed.length > 0) parts.push(`removed ${report.removed.join(", ")}`);
        return parts.join("; ");
      },
    );

  const deleteFile = async (filename: string) => {
    try {
      const result = await api.deleteFile(filename);
      setDatasets(result.datasets);
      setFolder((current) => ({ ...current, files: current.files.filter((file) => file.filename !== filename) }));
      notify("success", `Deleted ${filename}`);
    } catch (reason) {
      notify("error", errorMessage(reason));
    }
  };

  return (
    <FilesContext.Provider
      value={{ ready: datasets !== null, folder, datasets: datasets ?? [], busy, addFiles, loadSamples, sync, deleteFile }}
    >
      {children}
    </FilesContext.Provider>
  );
}

export function useFiles(): FilesState {
  const state = useContext(FilesContext);
  if (!state) throw new Error("useFiles needs a FilesProvider around it.");
  return state;
}
