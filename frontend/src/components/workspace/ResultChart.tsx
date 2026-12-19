import { useReducedMotion } from "motion/react";
import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { dateGrain, formatCompact, formatDate, formatNumber, humanize } from "@/lib/format";
import type { Cell, ChartSpec, ChartType, ColumnKind, ResultColumn } from "@/lib/types";

/**
 * Series colours, used in this fixed order and never cycled. The set is checked
 * for colour-blind separation and contrast against the chart surface below.
 */
export const SERIES_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];

const CHROME = {
  surface: "#10131c",
  grid: "#222838",
  axis: "#3d4458",
  ink: "#eef1f8",
  ink2: "#a9b2c7",
};

const TICK = { fill: CHROME.ink2, fontSize: 11 };
const MAX_SHARE_PARTS = 6;
const MAX_HORIZONTAL_BARS = 25;
const MAX_VERTICAL_BARS = 40;
const MAX_POINTS = 600;
const MAX_SCATTER_POINTS = 1500;

export const CHART_LABELS: Record<ChartType, string> = {
  bar: "Bars",
  line: "Line",
  area: "Area",
  share: "Share",
  scatter: "Scatter",
  kpi: "Figures",
  none: "Table",
};

function kindOf(columns: ResultColumn[], name: string | null): ColumnKind {
  return columns.find((column) => column.name === name)?.kind ?? "text";
}

function numberAt(row: Cell[], index: number): number | null {
  const value = row[index];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** True when the rows are a few positive parts of one measure, which a share bar can show. */
function splitsOneWhole(chart: ChartSpec, columns: ResultColumn[], rows: Cell[][]): boolean {
  if (chart.y.length !== 1 || rows.length < 2 || rows.length > MAX_SHARE_PARTS) return false;
  const index = columns.findIndex((column) => column.name === chart.y[0]);
  const values = rows.map((row) => numberAt(row, index));
  return values.every((value) => value !== null && value >= 0) && values.reduce<number>((sum, value) => sum + (value ?? 0), 0) > 0;
}

/** The chart forms that make sense for this result, best first. Empty when only a table fits. */
export function chartOptions(chart: ChartSpec | null, columns: ResultColumn[], rows: Cell[][]): ChartType[] {
  if (!chart) return [];
  if (chart.type === "kpi") return ["kpi"];
  if (!chart.x || chart.y.length === 0 || rows.length === 0) return [];
  const kind = kindOf(columns, chart.x);
  const options: ChartType[] = kind === "date" ? ["line", "area", "bar"] : kind === "number" ? ["scatter", "line", "bar"] : ["bar"];
  if (splitsOneWhole(chart, columns, rows)) options.push("share");
  return options;
}

interface ResultChartProps {
  chart: ChartSpec;
  type: ChartType;
  columns: ResultColumn[];
  rows: Cell[][];
}

export function ResultChart({ chart, type, columns, rows }: ResultChartProps) {
  if (type === "kpi") return <Figures chart={chart} columns={columns} row={rows[0] ?? []} />;
  if (type === "share") return <ShareBar chart={chart} columns={columns} rows={rows} />;
  return <Plot chart={chart} type={type} columns={columns} rows={rows} />;
}

// ----- figures: a single row of numbers ---------------------------------------------

function Figures({ chart, columns, row }: { chart: ChartSpec; columns: ResultColumn[]; row: Cell[] }) {
  const figures = chart.y
    .map((name) => ({ name, value: numberAt(row, columns.findIndex((column) => column.name === name)) }))
    .filter((figure): figure is { name: string; value: number } => figure.value !== null);
  const context = columns
    .map((column, index) => ({ column, value: row[index] }))
    .filter(({ column, value }) => !chart.y.includes(column.name) && value !== null);
  const single = figures.length === 1;

  return (
    <div className="p-5">
      {context.length > 0 ? (
        <p className="mb-4 flex flex-wrap gap-2">
          {context.map(({ column, value }) => (
            <span key={column.name} className="chip">
              {humanize(column.name)}:{" "}
              <span className="text-ink">
                {column.kind === "date" && typeof value === "string" ? formatDate(value) : String(value)}
              </span>
            </span>
          ))}
        </p>
      ) : null}
      <dl className={single ? "" : "grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4"}>
        {figures.map((figure) => (
          <div key={figure.name}>
            <dt className="text-sm text-ink-2">{humanize(figure.name)}</dt>
            <dd
              className={single ? "mt-1 text-5xl leading-tight font-semibold text-ink" : "mt-1 text-3xl font-semibold text-ink"}
              title={formatNumber(figure.value)}
            >
              {formatCompact(figure.value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ----- share: one whole split into a few parts --------------------------------------

function ShareBar({ chart, columns, rows }: { chart: ChartSpec; columns: ResultColumn[]; rows: Cell[][] }) {
  const xIndex = columns.findIndex((column) => column.name === chart.x);
  const yIndex = columns.findIndex((column) => column.name === chart.y[0]);
  const parts = rows.map((row, index) => ({
    name: row[xIndex] === null ? "(empty)" : String(row[xIndex]),
    value: numberAt(row, yIndex) ?? 0,
    color: SERIES_COLORS[index % SERIES_COLORS.length],
  }));
  const total = parts.reduce((sum, part) => sum + part.value, 0) || 1;
  const percent = (value: number) => `${Math.round((value / total) * 100)}%`;
  const summary = parts.map((part) => `${part.name} ${percent(part.value)}`).join(", ");

  return (
    <figure className="p-5">
      <figcaption className="mb-4 text-sm font-medium text-ink">
        {chart.title || `${humanize(chart.y[0])} by ${humanize(chart.x ?? "")}`}
      </figcaption>
      <div className="flex h-7 w-full gap-[2px]" role="img" aria-label={`Share of ${humanize(chart.y[0])}: ${summary}`}>
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <div
              key={part.name}
              title={`${part.name}: ${formatNumber(part.value)} (${percent(part.value)})`}
              style={{ flexGrow: part.value, flexBasis: 0, backgroundColor: part.color }}
              className="flex min-w-0 items-center overflow-hidden rounded-[4px] px-2 text-xs font-medium text-white"
            >
              {/* A share is printed only on blocks wide enough to hold it. */}
              {part.value / total >= 0.08 ? percent(part.value) : null}
            </div>
          ))}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-ink-2">
        {parts.map((part) => (
          <li key={part.name} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: part.color }} />
            {part.name}
            <span className="text-ink tabular-nums">{formatCompact(part.value)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

// ----- bars, lines, areas and scatter ------------------------------------------------

interface Series {
  key: string;
  name: string;
  color: string;
}

interface TooltipItem {
  name?: string | number;
  value?: unknown;
  color?: string;
}

interface PlotTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: readonly TooltipItem[];
  mark: "line" | "bar";
}

/** One readout for every series at the hovered position: the value leads, the name follows. */
function PlotTooltip({ active, label, payload, mark }: PlotTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-xl border border-line-2 bg-[#0b0e16]/95 px-3 py-2 text-xs shadow-xl">
      <p className="mb-1.5 text-ink-2">{label}</p>
      {payload.map((item) => (
        <p key={String(item.name)} className="flex items-center gap-2 leading-6">
          <span
            className={mark === "line" ? "h-0.5 w-3 rounded-full" : "h-2.5 w-2.5 rounded-[3px]"}
            style={{ backgroundColor: item.color }}
          />
          <strong className="font-semibold text-ink tabular-nums">
            {typeof item.value === "number" ? formatNumber(item.value) : "–"}
          </strong>
          <span className="text-ink-2">{humanize(String(item.name ?? ""))}</span>
        </p>
      ))}
    </div>
  );
}

function shorten(text: string, limit = 18): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

interface Scale {
  domain: [number, number];
  ticks: number[];
}

/** An axis range that ends on round numbers, with ticks at steps of 1, 2, 2.5 or 5 times a power of ten. */
function niceScale(low: number, high: number, steps = 4): Scale {
  if (!Number.isFinite(low) || !Number.isFinite(high)) return { domain: [0, 1], ticks: [0, 1] };
  if (low === high) {
    if (high === 0) high = 1;
    else if (high > 0) low = 0;
    else high = 0;
  }
  const rough = (high - low) / steps;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? 10 * magnitude;
  const start = Math.floor(low / step) * step;
  const end = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= end + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return { domain: [start, end], ticks };
}

function extent(values: (number | null)[]): [number, number] {
  const numbers = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return numbers.length > 0 ? [Math.min(...numbers), Math.max(...numbers)] : [0, 1];
}

function Plot({ chart, type, columns, rows }: ResultChartProps) {
  const reduced = useReducedMotion() ?? false;
  const xKind = kindOf(columns, chart.x);
  const xIndex = columns.findIndex((column) => column.name === chart.x);

  const series: Series[] = useMemo(
    () => chart.y.map((name, index) => ({ key: `y${index}`, name, color: SERIES_COLORS[index % SERIES_COLORS.length] })),
    [chart.y],
  );
  const plotted = type === "scatter" ? series.slice(0, 1) : series;

  const categorical = xKind === "text" || xKind === "bool";
  const longestLabel = useMemo(
    () => rows.reduce((longest, row) => Math.max(longest, String(row[xIndex] ?? "").length), 0),
    [rows, xIndex],
  );
  // Many or long category names read better as a ranked list of horizontal bars.
  const horizontal = type === "bar" && categorical && (rows.length > 6 || longestLabel > 9);
  const limit =
    type === "scatter" ? MAX_SCATTER_POINTS : type === "bar" ? (horizontal ? MAX_HORIZONTAL_BARS : MAX_VERTICAL_BARS) : MAX_POINTS;

  const data = useMemo(() => {
    const visible = rows.slice(0, limit);
    const grain = xKind === "date" ? dateGrain(visible.map((row) => String(row[xIndex] ?? ""))) : "day";
    return visible.map((row) => {
      const raw = row[xIndex];
      let x: string | number;
      if (type === "scatter") x = typeof raw === "number" ? raw : Number.NaN;
      else if (raw === null) x = "(empty)";
      else if (xKind === "date" && typeof raw === "string") x = formatDate(raw, grain);
      else if (typeof raw === "number") x = formatNumber(raw);
      else x = String(raw);
      const point: Record<string, string | number | null> = { x };
      chart.y.forEach((name, index) => {
        point[`y${index}`] = numberAt(row, columns.findIndex((column) => column.name === name));
      });
      return point;
    });
  }, [rows, limit, xKind, xIndex, type, chart.y, columns]);

  const title = chart.title || `${series.map((item) => humanize(item.name)).join(", ")} by ${humanize(chart.x ?? "")}`;
  const mark = type === "line" || type === "area" ? "line" : "bar";
  const tooltip = (props: unknown) => <PlotTooltip {...(props as Omit<PlotTooltipProps, "mark">)} mark={mark} />;

  // Bars and areas are measured from zero. A line may start higher when its values sit far from zero.
  const [lowest, highest] = extent(data.flatMap((point) => plotted.map((item) => point[item.key] as number | null)));
  const fromZero = type !== "line" || lowest < 0 || lowest < highest * 0.6;
  const valueScale = niceScale(fromZero ? Math.min(0, lowest) : lowest, fromZero ? Math.max(0, highest) : highest);

  const yAxis = (
    <YAxis
      domain={valueScale.domain}
      ticks={valueScale.ticks}
      tickFormatter={formatCompact}
      tick={TICK}
      axisLine={false}
      tickLine={false}
      width={52}
    />
  );
  const xAxis = (
    <XAxis
      dataKey="x"
      tick={TICK}
      tickFormatter={(value: string) => shorten(String(value), 14)}
      axisLine={{ stroke: CHROME.axis }}
      tickLine={false}
      minTickGap={28}
      interval="preserveStartEnd"
    />
  );
  const margin = { top: 8, right: 16, bottom: 4, left: 0 };

  let plot;
  let height = 300;

  if (type === "scatter") {
    const xScale = niceScale(...extent(data.map((point) => (typeof point.x === "number" ? point.x : null))));
    plot = (
      <ScatterChart margin={{ top: 8, right: 16, bottom: 22, left: 8 }}>
        <CartesianGrid stroke={CHROME.grid} />
        <XAxis
          type="number"
          dataKey="x"
          name={chart.x ?? ""}
          domain={xScale.domain}
          ticks={xScale.ticks}
          tickFormatter={formatCompact}
          tick={TICK}
          axisLine={{ stroke: CHROME.axis }}
          tickLine={false}
          label={{ value: humanize(chart.x ?? ""), position: "insideBottom", offset: -14, fill: CHROME.ink2, fontSize: 11 }}
        />
        <YAxis
          type="number"
          dataKey="y0"
          name={plotted[0]?.name}
          domain={valueScale.domain}
          ticks={valueScale.ticks}
          tickFormatter={formatCompact}
          tick={TICK}
          axisLine={false}
          tickLine={false}
          width={56}
          label={{ value: humanize(plotted[0]?.name ?? ""), angle: -90, position: "insideLeft", fill: CHROME.ink2, fontSize: 11 }}
        />
        <Tooltip
          cursor={{ stroke: CHROME.axis }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as Record<string, number> | undefined;
            if (!active || !point) return null;
            return (
              <div className="rounded-xl border border-line-2 bg-[#0b0e16]/95 px-3 py-2 text-xs leading-6 shadow-xl">
                <p>
                  <strong className="font-semibold text-ink tabular-nums">{formatNumber(point.x)}</strong>{" "}
                  <span className="text-ink-2">{humanize(chart.x ?? "")}</span>
                </p>
                <p>
                  <strong className="font-semibold text-ink tabular-nums">{formatNumber(point.y0)}</strong>{" "}
                  <span className="text-ink-2">{humanize(plotted[0]?.name ?? "")}</span>
                </p>
              </div>
            );
          }}
        />
        <Scatter
          data={data.filter((point) => typeof point.x === "number" && Number.isFinite(point.x) && point.y0 !== null)}
          fill={SERIES_COLORS[0]}
          isAnimationActive={!reduced}
          shape={(props: { cx?: number; cy?: number }) => (
            <g>
              {/* a generous invisible target, so the pointer only has to be close */}
              <circle cx={props.cx} cy={props.cy} r={12} fill="transparent" />
              <circle cx={props.cx} cy={props.cy} r={4.5} fill={SERIES_COLORS[0]} stroke={CHROME.surface} strokeWidth={2} />
            </g>
          )}
        />
      </ScatterChart>
    );
  } else if (type === "bar" && horizontal) {
    const labelled = plotted.length === 1 && data.length <= 15;
    height = Math.max(150, data.length * (plotted.length * 18 + 14) + 36);
    plot = (
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: labelled ? 56 : 16, bottom: 0, left: 4 }} barGap={2}>
        <CartesianGrid horizontal={false} stroke={CHROME.grid} />
        <XAxis
          type="number"
          domain={valueScale.domain}
          ticks={valueScale.ticks}
          tickFormatter={formatCompact}
          tick={TICK}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="x"
          width={Math.min(170, Math.max(64, Math.min(longestLabel, 22) * 7 + 12))}
          tick={TICK}
          tickFormatter={(value: string) => shorten(String(value), 22)}
          axisLine={{ stroke: CHROME.axis }}
          tickLine={false}
          interval={0}
        />
        <Tooltip cursor={{ fill: "rgb(255 255 255 / 0.05)" }} content={tooltip} />
        {plotted.map((item) => (
          <Bar key={item.key} dataKey={item.key} name={item.name} fill={item.color} radius={[0, 4, 4, 0]} maxBarSize={16} isAnimationActive={!reduced} animationDuration={500}>
            {labelled ? (
              <LabelList
                dataKey={item.key}
                position="right"
                fill={CHROME.ink2}
                fontSize={11}
                formatter={(value: unknown) => (typeof value === "number" ? formatCompact(value) : "")}
              />
            ) : null}
          </Bar>
        ))}
      </BarChart>
    );
  } else if (type === "bar") {
    plot = (
      <BarChart data={data} margin={margin} barGap={2}>
        <CartesianGrid vertical={false} stroke={CHROME.grid} />
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ fill: "rgb(255 255 255 / 0.05)" }} content={tooltip} />
        {plotted.map((item) => (
          <Bar key={item.key} dataKey={item.key} name={item.name} fill={item.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={!reduced} animationDuration={500} />
        ))}
      </BarChart>
    );
  } else if (type === "area") {
    plot = (
      <AreaChart data={data} margin={margin}>
        <CartesianGrid vertical={false} stroke={CHROME.grid} />
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ stroke: CHROME.axis }} content={tooltip} />
        {plotted.map((item) => (
          <Area
            key={item.key}
            type="linear"
            dataKey={item.key}
            name={item.name}
            stroke={item.color}
            strokeWidth={2}
            fill={item.color}
            fillOpacity={0.1}
            activeDot={{ r: 5, stroke: CHROME.surface, strokeWidth: 2 }}
            isAnimationActive={!reduced}
            animationDuration={600}
          />
        ))}
      </AreaChart>
    );
  } else {
    const dots = data.length <= 24;
    plot = (
      <LineChart data={data} margin={margin}>
        <CartesianGrid vertical={false} stroke={CHROME.grid} />
        {xAxis}
        {yAxis}
        <Tooltip cursor={{ stroke: CHROME.axis }} content={tooltip} />
        {plotted.map((item) => (
          <Line
            key={item.key}
            type="linear"
            dataKey={item.key}
            name={item.name}
            stroke={item.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            dot={dots ? { r: 4, fill: item.color, stroke: CHROME.surface, strokeWidth: 2 } : false}
            activeDot={{ r: 5, stroke: CHROME.surface, strokeWidth: 2 }}
            isAnimationActive={!reduced}
            animationDuration={600}
          />
        ))}
      </LineChart>
    );
  }

  const hidden = rows.length - data.length;

  return (
    <figure className="p-5">
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <span className="text-sm font-medium text-ink">{title}</span>
        {plotted.length > 1 ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
            {plotted.map((item) => (
              <li key={item.key} className="flex items-center gap-1.5">
                <span
                  className={mark === "line" ? "h-0.5 w-3.5 rounded-full" : "h-2.5 w-2.5 rounded-[3px]"}
                  style={{ backgroundColor: item.color }}
                />
                {humanize(item.name)}
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>
      <div style={{ height }} role="img" aria-label={`${CHART_LABELS[type]} chart: ${title}. The Table tab has the same data.`}>
        <ResponsiveContainer width="100%" height="100%">
          {plot}
        </ResponsiveContainer>
      </div>
      {hidden > 0 ? (
        <p className="mt-3 text-xs text-ink-3">
          The chart shows the first {formatNumber(data.length)} of {formatNumber(rows.length)} rows. The Table tab has all of them.
        </p>
      ) : null}
      {type === "scatter" && series.length > 1 ? (
        <p className="mt-3 text-xs text-ink-3">
          Plotting {humanize(plotted[0].name)} only. The other measures are in the Table tab.
        </p>
      ) : null}
    </figure>
  );
}
