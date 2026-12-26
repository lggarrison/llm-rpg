import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-24 w-full resize-y rounded-xl border border-border bg-card px-3 py-2 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-primary disabled:opacity-50 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}
