import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

import type { Cell, ColumnKind } from "./types";

/** Joins class names, letting later Tailwind classes win over earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const small = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 });

/** 1,284 / 12.9K / 4.2M: short form for axis ticks, tiles and chart labels. */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "–";
  if (Math.abs(value) < 10_000) return formatNumber(value);
  return compact.format(value);
}

/** Full form with thousands separators and at most two decimals. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "–";
  if (Number.isInteger(value)) return whole.format(value);
  if (Math.abs(value) < 1) return small.format(value);
  return decimal.format(value);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface DateParts {
  year: number;
  month: number;
  day: number;
  time: string;
}

/** Reads an ISO date or timestamp without shifting it into the local time zone. */
function parseDate(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?/.exec(value);
  if (!match) return null;
  return { year: +match[1], month: +match[2], day: +match[3], time: match[4] ?? "00:00" };
}

export type DateGrain = "year" | "month" | "day";

/** The coarsest unit that still tells a set of dates apart. */
export function dateGrain(values: string[]): DateGrain {
  const parts = values.map(parseDate).filter((part): part is DateParts => part !== null);
  if (parts.length === 0) return "day";
  if (parts.every((part) => part.day === 1 && part.month === 1)) return "year";
  if (parts.every((part) => part.day === 1)) return "month";
  return "day";
}

export function formatDate(value: string, grain: DateGrain = "day"): string {
  const parts = parseDate(value);
  if (!parts) return value;
  const month = MONTHS[parts.month - 1];
  if (grain === "year") return String(parts.year);
  if (grain === "month") return `${month} ${parts.year}`;
  const date = `${parts.day} ${month} ${parts.year}`;
  return parts.time === "00:00" ? date : `${date}, ${parts.time}`;
}

/** Text for one table cell. Integers under 10,000 stay ungrouped so years and ids read naturally. */
export function formatCell(value: Cell, kind: ColumnKind): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (Number.isInteger(value) && Math.abs(value) < 10_000) return String(value);
    return formatNumber(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return kind === "date" ? formatDate(value) : value;
  return JSON.stringify(value);
}

/** total_revenue -> Total revenue */
export function humanize(name: string): string {
  const text = name.replace(/[_\s]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : name;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 0%, <0.1%, 2.4%, 37% */
export function formatShare(part: number, whole: number): string {
  if (part <= 0 || whole <= 0) return "0%";
  const percent = (part / whole) * 100;
  if (percent < 0.1) return "<0.1%";
  return `${percent < 10 ? Number(percent.toFixed(1)) : Math.round(percent)}%`;
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : "Something went wrong.";
}

export function plural(count: number, word: string): string {
  return `${formatNumber(count)} ${word}${count === 1 ? "" : "s"}`;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** "just now", "5 min ago", "3 h ago", then the date. */
export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const date = new Date(then);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
