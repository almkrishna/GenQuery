import { formatCompact, formatDate, plural } from "@/lib/format";

import data from "./examples.json";

/**
 * Example answers for the landing page. The figures come from sample_data, and
 * backend/tests/test_examples.py runs every query to check that they still match.
 */
export interface Example {
  question: string;
  answer: string;
  /** How the question was read. */
  reading: string;
  form: "top" | "spread";
  unit: "money" | "percent" | "orders";
  sql: string;
  rows: [label: string, value: number][];
}

export const HERO = data.hero as Example;
export const QUESTIONS = data.questions as Example[];

export const FORMATS: Record<Example["unit"], (value: number) => string> = {
  money: (value) => `$${formatCompact(value)}`,
  percent: (value) => `${value}%`,
  orders: (value) => plural(value, "order"),
};

export function exampleBars(example: Example) {
  return example.rows.map(([label, count]) => ({ label: formatDate(label, "month"), count }));
}
