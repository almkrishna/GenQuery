import { useId } from "react";

import { cn } from "@/lib/format";

interface LogoProps {
  name: string;
  className?: string;
  nameClassName?: string;
}

/** The bar-chart mark next to the app name. */
export function Logo({ name, className, nameClassName }: LogoProps) {
  const gradientId = useId();
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-display text-[1.05rem] font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#7fb2ff" />
            <stop offset="1" stopColor="#a99cff" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="rgb(255 255 255 / 0.07)" stroke="rgb(255 255 255 / 0.12)" />
        <path
          d="M9 21v-5m5 5V11m5 10v-7m5 7v-3"
          stroke={`url(#${gradientId})`}
          strokeWidth="2.6"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      <span className={nameClassName}>{name}</span>
    </span>
  );
}
