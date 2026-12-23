const KEYWORDS =
  /\b(SELECT|FROM|JOIN|USING|WHERE|FILTER|GROUP BY|ORDER BY|DESC|LIMIT|AS|DISTINCT|COUNT|SUM|YEAR|DATE_TRUNC)\b/;

/** A query with its keywords coloured. The full editor would be too heavy for the landing page. */
export function SqlText({ sql }: { sql: string }) {
  return (
    <code>
      {sql.split(KEYWORDS).map((part, index) =>
        index % 2 === 1 ? (
          <span key={index} className="text-accent">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </code>
  );
}
