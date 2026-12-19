import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { api } from "./api";
import type { AppConfig } from "./types";

// Shown until the backend answers, and if it cannot be reached.
const FALLBACK: AppConfig = {
  name: "GenQuery",
  tagline: "Ask your data anything",
  llm: { provider: "gemini", model: "", configured: false },
  limits: { max_upload_mb: 100, allowed_extensions: [".csv", ".tsv", ".xlsx", ".parquet"], max_result_rows: 1000 },
  has_samples: false,
};

interface ConfigState {
  config: AppConfig;
  /** False until the first answer from the backend. */
  loaded: boolean;
  /** Set when the backend could not be reached. */
  error: string | null;
  reload: () => void;
}

const ConfigContext = createContext<ConfigState>({ config: FALLBACK, loaded: false, error: null, reload: () => {} });

/** Loads the app name, tagline and limits from config/settings.yaml (through the backend). */
export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig>(FALLBACK);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    api
      .config()
      .then((value) => {
        setConfig(value);
        setError(null);
        document.title = `${value.name} · ${value.tagline}`;
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(reload, [reload]);

  return <ConfigContext.Provider value={{ config, loaded, error, reload }}>{children}</ConfigContext.Provider>;
}

export function useConfig(): ConfigState {
  return useContext(ConfigContext);
}
