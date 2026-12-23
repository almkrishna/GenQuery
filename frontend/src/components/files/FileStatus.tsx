import { CircleCheck, LoaderCircle, TriangleAlert } from "lucide-react";

import type { FileStatus as Status } from "@/lib/types";

const LOOKS = {
  ready: { icon: CircleCheck, tone: "text-good", label: "Ready" },
  loading: { icon: LoaderCircle, tone: "animate-spin text-accent", label: "Loading" },
  error: { icon: TriangleAlert, tone: "text-bad", label: "Could not load" },
};

export function FileStatus({ status }: { status: Status }) {
  const look = LOOKS[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
      <look.icon className={`h-3.5 w-3.5 ${look.tone}`} />
      {look.label}
    </span>
  );
}
