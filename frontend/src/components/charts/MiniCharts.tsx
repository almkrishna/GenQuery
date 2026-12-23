import { useState, type KeyboardEvent } from "react";

import { cn, formatCompact, plural } from "@/lib/format";

export interface MiniBar {
  label: string;
  count: number;
}

const BAR = "bg-[#338ced]"; // the first series colour of the big charts

interface TopBarsProps {
  bars: MiniBar[];
  format?: (count: number) => string;
}

/** Ranked horizontal bars with the value at the end of each row. */
export function TopBars({ bars, format = formatCompact }: TopBarsProps) {
  const highest = Math.max(...bars.map((bar) => bar.count), 1);
  return (
    <ul className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 text-xs">
      {bars.map((bar) => (
        <li key={bar.label} className="col-span-3 grid grid-cols-subgrid items-center">
          <span className="truncate text-ink-2" title={bar.label}>
            {bar.label || "(blank)"}
          </span>
          <span className={cn("h-2.5 rounded-r-[4px]", BAR)} style={{ width: `${(bar.count / highest) * 100}%`, minWidth: 2 }} />
          <span className="text-right text-ink tabular-nums">{format(bar.count)}</span>
        </li>
      ))}
    </ul>
  );
}

interface SpreadBarsProps {
  bars: MiniBar[];
  /** What the bars show, for people who use a screen reader. */
  name: string;
  /** The readout for one bar. */
  read?: (count: number) => string;
  className?: string;
}

/**
 * Columns for numbers or dates in order. The line underneath names both ends, and
 * reads out a bar while it is pointed at, tapped, or reached with the arrow keys.
 */
export function SpreadBars({ bars, name, read = (count) => plural(count, "row"), className = "h-16" }: SpreadBarsProps) {
  const [active, setActive] = useState<number | null>(null);
  const highest = Math.max(...bars.map((bar) => bar.count), 1);
  const shown = active === null ? undefined : bars[active];

  const onKeyDown = (event: KeyboardEvent) => {
    const last = bars.length - 1;
    const next = {
      ArrowRight: active === null ? 0 : Math.min(last, active + 1),
      ArrowLeft: active === null ? last : Math.max(0, active - 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={`${name}. Use the arrow keys to read each bar.`}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={() => setActive(null)}
    >
      <div className={cn("flex items-end border-b border-line-2", className)}>
        {bars.map((bar, index) => (
          // The whole height reacts to the pointer, so a short bar is as easy to reach as a tall one.
          <span
            key={bar.label}
            className="flex h-full min-w-0 flex-1 items-end justify-center px-px"
            onPointerEnter={() => setActive(index)}
            onClick={() => setActive(index)}
          >
            {bar.count > 0 ? (
              <span
                className={cn("w-full max-w-6 rounded-t-[3px] transition-[filter] duration-150", BAR, active === index && "brightness-150")}
                style={{ height: `${(bar.count / highest) * 100}%`, minHeight: 2 }}
              />
            ) : null}
          </span>
        ))}
      </div>
      <p className="mt-1.5 flex h-5 justify-between gap-3 text-xs text-ink-3" aria-live="polite">
        {shown ? (
          <span className="mx-auto truncate text-ink-2">
            <strong className="font-semibold text-ink">{read(shown.count)}</strong> · {shown.label}
          </span>
        ) : (
          <>
            <span className="truncate">{bars[0]?.label}</span>
            <span className="truncate text-right">{bars[bars.length - 1]?.label}</span>
          </>
        )}
      </p>
    </div>
  );
}
