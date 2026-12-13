import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { cn } from "@/lib/utils";

const tile = cva(
  "flex flex-col items-center justify-center border-l border-border text-center first:border-l-0",
  {
    variants: {
      tone: {
        neutral: "bg-tile-kcal",
        protein: "bg-tile-protein",
        fats: "bg-tile-fats",
        carbs: "bg-tile-carbs",
        primary: "bg-tile-score text-tile-score-fg",
      },
      size: {
        md: "min-w-0 flex-1 py-1.5 md:flex-none md:w-[68px] md:py-2",
        lg: "min-w-0 flex-1 py-2 md:flex-none md:w-[76px] md:py-2.5",
      },
    },
    defaultVariants: { tone: "neutral", size: "md" },
  },
);

const valueText = cva("font-mono font-bold leading-none tabular-nums", {
  variants: {
    size: {
      md: "text-sm md:text-base",
      lg: "text-base md:text-lg",
    },
  },
  defaultVariants: { size: "md" },
});

const valueColor = {
  neutral: "text-tile-kcal-fg",
  protein: "text-tile-protein-fg",
  fats: "text-tile-fats-fg",
  carbs: "text-tile-carbs-fg",
  primary: "text-tile-score-fg",
};

interface StatProps extends VariantProps<typeof tile> {
  label: string;
  value: string;
  unit?: string;
  icon?: ReactNode;
  className?: string;
  title?: string;
  /** Set on the tile whose metric the list is sorted by. */
  sorted?: "asc" | "desc";
  /** Makes the tile a sort button. */
  onClick?: () => void;
  /** Accessible name when the tile is a button. */
  actionLabel?: string;
}

export function Stat({
  label,
  value,
  unit,
  tone,
  size,
  icon,
  className,
  title,
  sorted,
  onClick,
  actionLabel,
}: StatProps) {
  const toneKey = tone ?? "neutral";
  const SortIcon = sorted === "asc" ? ArrowUp : ArrowDown;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick
        ? { type: "button" as const, onClick, "aria-label": actionLabel, "aria-pressed": !!sorted }
        : {})}
      className={cn(
        tile({ tone, size }),
        // A bar along the bottom ties the tile to the active sort.
        sorted && "shadow-[inset_0_-3px_0_0_currentColor]",
        onClick &&
          "cursor-pointer transition-[filter] hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:brightness-125",
        className,
      )}
      title={title ?? actionLabel}
    >
      <span className={cn("flex items-baseline gap-0.5", valueColor[toneKey])}>
        <span className={valueText({ size })}>{value}</span>
        {unit ? (
          <span className="text-[9px] font-bold opacity-70 dark:opacity-90">{unit}</span>
        ) : null}
      </span>
      <span
        className={cn(
          "flex items-center gap-px text-[7px] font-bold uppercase tracking-widest md:text-[8px]",
          sorted ? "opacity-100" : "opacity-60",
        )}
      >
        {icon}
        {label}
        {sorted ? (
          <>
            <SortIcon className="h-2 w-2 md:h-2.5 md:w-2.5" strokeWidth={3} aria-hidden />
            <span className="sr-only">
              {sorted === "asc" ? "(sorted low to high)" : "(sorted high to low)"}
            </span>
          </>
        ) : null}
      </span>
    </Tag>
  );
}
