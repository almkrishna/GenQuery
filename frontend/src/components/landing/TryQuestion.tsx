import { useState } from "react";

import { SpreadBars, TopBars } from "@/components/charts/MiniCharts";
import { Rich } from "@/components/ui/Rich";
import { cn } from "@/lib/format";

import { exampleBars, FORMATS, QUESTIONS } from "./examples";
import { SqlText } from "./SqlText";

/** Pick a question, see the answer: written from the sample data, without a sign-in or an AI call. */
export function TryQuestion() {
  const [picked, setPicked] = useState(0);
  const example = QUESTIONS[picked];
  const format = FORMATS[example.unit];

  return (
    <div className="grid gap-5 lg:grid-cols-[2fr_3fr]">
      <ul className="flex flex-col gap-2.5">
        {QUESTIONS.map((item, index) => (
          <li key={item.question}>
            <button
              type="button"
              aria-pressed={index === picked}
              onClick={() => setPicked(index)}
              className={cn(
                "w-full rounded-2xl border px-4 py-3.5 text-left text-sm transition-colors duration-200",
                index === picked
                  ? "border-accent/50 bg-accent/15 text-ink"
                  : "border-line bg-white/[0.04] text-ink-2 hover:border-line-2 hover:text-ink",
              )}
            >
              {item.question}
            </button>
          </li>
        ))}
      </ul>

      <article className="glass min-w-0 rounded-3xl p-5 sm:p-6" aria-live="polite">
        <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md border border-accent/25 bg-accent/15 px-4 py-2.5 text-sm text-ink">
          {example.question}
        </p>
        <p className="mt-4 text-[0.95rem] leading-relaxed text-ink-2 lg:min-h-[4.6rem]">
          <Rich text={example.answer} />
        </p>
        <div className="data-surface mt-4 flex min-h-[14rem] flex-col justify-center rounded-2xl p-5">
          {example.form === "top" ? (
            <TopBars bars={exampleBars(example)} format={format} />
          ) : (
            <SpreadBars bars={exampleBars(example)} name="Bar chart" read={format} className="h-36" />
          )}
        </div>
        <details key={example.question} className="mt-4 text-sm">
          <summary className="w-fit text-ink-2 transition-colors duration-200 hover:text-ink">Show the query behind it</summary>
          <p className="mt-3 text-ink-3">How this was read: {example.reading}</p>
          <pre className="data-surface mt-3 overflow-x-auto rounded-2xl p-4 font-mono text-xs leading-relaxed text-ink-2">
            <SqlText sql={example.sql} />
          </pre>
        </details>
      </article>
    </div>
  );
}
