import { Check, Sparkles } from "lucide-react";

import { TopBars } from "@/components/charts/MiniCharts";
import { Rich } from "@/components/ui/Rich";

import { exampleBars, FORMATS, HERO } from "./examples";
import { SqlText } from "./SqlText";

const STEPS = ["Reading your tables", "Writing the query", "Running the query"];

/** An illustration of an answer card, filled with figures from the sample data. */
export function HeroPreview() {
  return (
    <div aria-hidden="true" className="glass w-full max-w-md rounded-3xl p-5 text-left select-none">
      <div className="mb-4 flex items-center justify-between">
        <span className="chip">
          <Sparkles className="h-3 w-3 text-accent" />
          Example answer
        </span>
        <span className="flex gap-1.5">
          <span className="h-2 w-2 rounded-full bg-white/15" />
          <span className="h-2 w-2 rounded-full bg-white/15" />
          <span className="h-2 w-2 rounded-full bg-white/15" />
        </span>
      </div>

      <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-accent/20 px-3.5 py-2 text-sm text-ink">
        {HERO.question}
      </p>

      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {STEPS.map((step) => (
          <li key={step} className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-good" />
            {step}
          </li>
        ))}
      </ul>

      <p className="mt-4 text-sm leading-relaxed text-ink">
        <Rich text={HERO.answer} />
      </p>

      <div className="data-surface mt-4 rounded-2xl p-4">
        <TopBars bars={exampleBars(HERO)} format={FORMATS[HERO.unit]} />
      </div>

      <pre className="data-surface mt-3 overflow-hidden rounded-2xl p-4 font-mono text-[0.7rem] leading-relaxed whitespace-pre-wrap text-ink-2">
        <SqlText sql={HERO.sql} />
      </pre>
    </div>
  );
}
