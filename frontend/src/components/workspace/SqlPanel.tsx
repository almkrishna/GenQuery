import { PostgreSQL, sql as sqlLanguage } from "@codemirror/lang-sql";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { Check, Copy, LoaderCircle, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Dataset } from "@/lib/types";

const editorTheme = EditorView.theme(
  {
    "&": { backgroundColor: "transparent", color: "#dfe5f2", fontSize: "13px" },
    ".cm-content": { fontFamily: "var(--font-mono)", padding: "14px 0", caretColor: "#8ebcff" },
    ".cm-line": { padding: "0 16px" },
    ".cm-gutters": { backgroundColor: "transparent", color: "#58627a", border: "none" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgb(255 255 255 / 0.035)" },
    "&.cm-focused": { outline: "none" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "#8ebcff" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
      backgroundColor: "rgb(91 157 255 / 0.3) !important",
    },
    ".cm-tooltip": { backgroundColor: "#141826", border: "1px solid rgb(255 255 255 / 0.14)", borderRadius: "10px", overflow: "hidden" },
    ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "rgb(91 157 255 / 0.25)", color: "#eef1f8" },
    ".cm-scroller": { lineHeight: "1.65" },
  },
  { dark: true },
);

const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: "#8ebcff", fontWeight: "500" },
    { tag: [tags.string, tags.special(tags.string)], color: "#7fe0c6" },
    { tag: [tags.number, tags.bool, tags.null], color: "#f3b76b" },
    { tag: [tags.function(tags.variableName), tags.standard(tags.name)], color: "#c4b5fd" },
    { tag: tags.comment, color: "#6c7790", fontStyle: "italic" },
    { tag: tags.operator, color: "#a9b2c7" },
  ]),
);

interface SqlPanelProps {
  /** The query stored with the answer. */
  sql: string;
  datasets: Dataset[];
  /** Runs the edited query. Rejects with an Error whose message is shown under the editor. */
  onRun: (sql: string) => Promise<void>;
}

/** Shows the query behind an answer and lets the user change it and run it again. */
export function SqlPanel({ sql, datasets, onRun }: SqlPanelProps) {
  const [draft, setDraft] = useState(sql);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const runRef = useRef<() => void>(() => {});

  useEffect(() => {
    setDraft(sql);
    setError(null);
  }, [sql]);

  const changed = draft.trim() !== sql.trim();

  const run = async () => {
    if (running || !draft.trim()) return;
    setRunning(true);
    setError(null);
    try {
      await onRun(draft);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The query could not run.");
    } finally {
      setRunning(false);
    }
  };
  runRef.current = run;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copying is blocked by the browser. Select the query and copy it by hand.");
    }
  };

  // Table and column names are offered as completions while typing.
  const extensions = useMemo(() => {
    const schema: Record<string, string[]> = {};
    for (const dataset of datasets) schema[dataset.table_name] = dataset.columns.map((column) => column.name);
    return [
      sqlLanguage({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
      editorTheme,
      highlight,
      EditorView.lineWrapping,
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              runRef.current();
              return true;
            },
          },
        ]),
      ),
    ];
  }, [datasets]);

  return (
    <div>
      <CodeMirror
        value={draft}
        onChange={setDraft}
        extensions={extensions}
        theme="none"
        basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: true, autocompletion: true }}
        aria-label="SQL query"
        minHeight="7rem"
        maxHeight="22rem"
      />
      {error ? (
        <p role="alert" className="border-t border-line px-4 py-3 font-mono text-xs whitespace-pre-wrap text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
        <p className="text-xs text-ink-3">
          Edit the query and run it again. Only SELECT over your tables is allowed. Ctrl+Enter runs it.
        </p>
        <div className="flex items-center gap-1.5">
          <button type="button" className="btn btn-quiet btn-sm" onClick={copy}>
            {copied ? <Check className="h-3.5 w-3.5 text-good" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
          {changed ? (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setDraft(sql)} disabled={running}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={run} disabled={running || !draft.trim()}>
            {running ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
        </div>
      </div>
    </div>
  );
}
