import { Check, Sparkles } from "lucide-react";

// An illustration of an answer card. The figures are examples, not live data.
const BARS = [
  { label: "Laptops", value: "$1.42M", width: 100 },
  { label: "Monitors", value: "$612K", width: 43 },
  { label: "Tablets", value: "$488K", width: 34 },
  { label: "Smart Home", value: "$371K", width: 26 },
  { label: "Audio", value: "$296K", width: 21 },
];

const STEPS = ["Reading your tables", "Writing the query", "Running the query"];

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
        Which categories earned the most revenue this year?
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
        <strong className="font-semibold">Laptops</strong> lead with <strong className="font-semibold">$1.42M</strong>,
        more than double Monitors in second place.
      </p>

      <div className="data-surface mt-4 space-y-2.5 rounded-2xl p-4">
        {BARS.map((bar) => (
          <div key={bar.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_3.2rem] items-center gap-3 text-xs">
            <span className="truncate text-ink-2">{bar.label}</span>
            <span className="h-2.5 rounded-r-[4px] bg-[#338ced]" style={{ width: `${bar.width}%` }} />
            <span className="text-right text-ink tabular-nums">{bar.value}</span>
          </div>
        ))}
      </div>

      <pre className="data-surface mt-3 overflow-hidden rounded-2xl p-4 font-mono text-[0.7rem] leading-relaxed whitespace-pre-wrap text-ink-2">
        <span className="text-accent">SELECT</span> p.category, <span className="text-accent-3">SUM</span>(o.quantity * o.unit_price)
        {"\n"}
        <span className="text-accent">FROM</span> orders o <span className="text-accent">JOIN</span> products p{" "}
        <span className="text-accent">USING</span> (product_id){"\n"}
        <span className="text-accent">GROUP BY</span> 1 <span className="text-accent">ORDER BY</span> 2{" "}
        <span className="text-accent">DESC</span>
      </pre>
    </div>
  );
}
