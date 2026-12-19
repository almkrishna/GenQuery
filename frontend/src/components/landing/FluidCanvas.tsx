import { useEffect, useRef } from "react";

import { cn, prefersReducedMotion } from "@/lib/format";

import { startFluid } from "./fluid";

/**
 * The cursor-stirred fluid behind the hero. Purely decorative: it is hidden
 * from assistive technology and never receives pointer events, and when the
 * browser cannot run it (or the visitor prefers reduced motion) the static
 * gradient behind it simply stays visible.
 */
export function FluidCanvas({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion()) return;
    const stop = startFluid(canvas);
    if (stop) canvas.style.opacity = "1";
    return () => stop?.();
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn("pointer-events-none opacity-0 transition-opacity duration-700", className)}
    />
  );
}
