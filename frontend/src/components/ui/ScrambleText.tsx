import { useEffect, useMemo, useState } from "react";

import { cn, prefersReducedMotion } from "@/lib/format";

// Stand-in characters are drawn from the same case as the letter they replace and leave out
// the widest shapes, so a cycling letter stays close to the width of the final one.
const LOWER = "abcdefghknopqrstuvxyz";
const UPPER = "ABCDEFGHJKLNOPQRSTUVXYZ";
const DIGITS = "0123456789";

function standIn(letter: string): string {
  const pool = /[a-z]/.test(letter) ? LOWER : /[A-Z]/.test(letter) ? UPPER : /[0-9]/.test(letter) ? DIGITS : LOWER;
  return pool[Math.floor(Math.random() * pool.length)];
}

const FRAME_MS = 38;

interface ScrambleTextProps {
  text: string;
  /** Start (or restart) the effect. While false the final text is shown. */
  play?: boolean;
  /** How long until the last letter locks in. */
  duration?: number;
  /** Class for letters that are still cycling. */
  scrambleClassName?: string;
  className?: string;
}

/**
 * Letters cycle through random characters, then lock in from left to right.
 *
 * Every letter keeps the width of its final character while it cycles, so the
 * surrounding layout never shifts. Screen readers get the final text only.
 */
export function ScrambleText({
  text,
  play = true,
  duration = 900,
  scrambleClassName = "text-accent",
  className,
}: ScrambleTextProps) {
  const [shown, setShown] = useState<string[] | null>(null);

  useEffect(() => {
    if (!play || prefersReducedMotion()) {
      setShown(null);
      return;
    }
    const letters = [...text];
    // Each letter locks a little later than the one before it, with some jitter.
    const lockAt = letters.map((_, index) => (index / letters.length) * duration * 0.75 + Math.random() * duration * 0.25);
    const started = performance.now();

    const tick = () => {
      const elapsed = performance.now() - started;
      if (elapsed >= duration) {
        setShown(null);
        window.clearInterval(timer);
        return;
      }
      setShown(
        letters.map((letter, index) =>
          letter === " " || elapsed >= lockAt[index] ? letter : standIn(letter),
        ),
      );
    };
    const timer = window.setInterval(tick, FRAME_MS);
    tick();
    return () => window.clearInterval(timer);
  }, [text, play, duration]);

  const words = useMemo(() => {
    let offset = 0;
    return text.split(" ").map((word) => {
      const start = offset;
      offset += word.length + 1;
      return { word, start };
    });
  }, [text]);

  if (shown === null) return <span className={className}>{text}</span>;

  return (
    <span className={className} aria-label={text}>
      {words.map(({ word, start }, wordIndex) => (
        <span key={start} aria-hidden="true">
          <span className="inline-block whitespace-nowrap">
            {[...word].map((letter, index) => {
              const current = shown[start + index] ?? letter;
              if (current === letter) return <span key={index}>{letter}</span>;
              return (
                <span key={index} className="relative inline-block">
                  <span className="invisible">{letter}</span>
                  <span className={cn("absolute inset-0 text-center", scrambleClassName)}>{current}</span>
                </span>
              );
            })}
          </span>
          {wordIndex < words.length - 1 ? " " : null}
        </span>
      ))}
    </span>
  );
}
