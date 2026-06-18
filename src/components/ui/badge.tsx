import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide",
  {
    variants: {
      variant: {
        default: "border-border bg-secondary text-secondary-foreground",
        machine: "border-sky-500/30 bg-sky-500/12 text-sky-200",
        user: "border-amber-500/30 bg-amber-500/12 text-amber-200",
        both: "border-fuchsia-500/30 bg-fuchsia-500/12 text-fuchsia-200",
        muted: "border-border/80 bg-background/40 text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
