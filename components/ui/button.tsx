import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const styles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl font-medium text-sm transition-colors disabled:opacity-50 disabled:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        outline: "border border-border bg-card hover:bg-muted",
        ghost: "text-muted-foreground hover:text-foreground hover:bg-muted",
      },
      size: { default: "min-h-11 px-4", icon: "size-10", sm: "min-h-9 px-3" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({
  asChild,
  variant,
  size,
  className,
  type,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof styles> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button";
  return (
    <Tag
      data-slot="button"
      {...(!asChild && { type: type ?? "button" })}
      className={cn(styles({ variant, size, className }))}
      {...props}
    />
  );
}
