import { Inbox, AlertTriangle } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { useDelayedFlag } from "@/hooks/useDelayedFlag";
import { Stat } from "@/components/Stat";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { OutdatedTag } from "@/components/OutdatedTag";
import { EstimatedTag } from "@/components/EstimatedTag";
import { cn, formatInt, formatNumber } from "@/lib/utils";
import type { FoodSearchResult, SortDir, SortKey } from "@/api/client";

interface ResultsTableProps {
  rows: FoodSearchResult[] | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  sortKey: SortKey;
  sortDir: SortDir;
}

export function ResultsTable({
  rows,
  isLoading,
  isFetching,
  error,
  sortKey,
  sortDir,
}: ResultsTableProps) {
  const sortedBy = (key: SortKey) => (key === sortKey ? sortDir : undefined);
  const slowFetch = useDelayedFlag(isFetching && !isLoading, 300);

  if (error) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-5 w-5 text-destructive" />}
        title="Couldn't load results"
        description={error.message}
      />
    );
  }

  if (isLoading || !rows) {
    return <SkeletonRows />;
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Inbox className="h-5 w-5 text-muted-foreground" />}
        title="No items match"
        description="Loosen a filter to see more: raise the kcal cap, widen a macro range, or include add-ons."
      />
    );
  }

  return (
    <div aria-busy={isFetching}>
      {/*
       * Filter changes resolve locally in a few ms, so there is no progress
       * bar: it only ever flashed. If a refresh is ever slow enough to see,
       * the stale list dims in place, which can't move anything.
       */}
      <ul
        className={cn(
          "space-y-2 transition-opacity duration-200 md:space-y-2.5",
          slowFetch && "opacity-60",
        )}
      >
        {rows.map((row, idx) => (
          <li
            key={`${row.restaurant_name}-${row.food_name}-${row.size ?? ""}-${idx}`}
            className={cn(
              "brutal-border brutal-shadow-hover bg-card",
              row.outdated && "opacity-60",
            )}
          >
            {/* Mobile: stacked. Desktop: single row */}
            <div className="flex flex-col md:flex-row md:items-stretch">
              {/* Rank */}
              <div className="hidden w-12 shrink-0 items-center justify-center border-r border-border bg-foreground font-mono text-lg font-bold text-primary dark:bg-primary/15 dark:text-primary md:flex">
                {String(idx + 1).padStart(2, "0")}
              </div>

              {/* Food info */}
              <div className="flex min-w-0 flex-1 items-center gap-3 border-b border-border p-3 md:border-b-0 md:border-r md:px-4 md:py-3">
                <RestaurantBadge
                  name={row.restaurant_name}
                  size="md"
                  showName={false}
                />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="truncate text-sm font-bold md:text-base"
                      title={row.food_name}
                    >
                      {row.food_name}
                    </span>
                    {row.estimated ? <EstimatedTag /> : null}
                    {row.outdated ? <OutdatedTag /> : null}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground md:text-xs">
                    {row.restaurant_name}
                    {row.size ? <> &middot; {row.size}</> : null}
                  </div>
                </div>
              </div>

              {/* Macro blocks */}
              <div className="flex items-stretch">
                <Stat
                  label="Kcal"
                  sorted={sortedBy("kcal")}
                  value={formatInt(row.kcal)}
                  tone="neutral"
                  title={`${row.kcal} kcal`}
                />
                <Stat
                  label="Protein"
                  sorted={sortedBy("protein")}
                  value={`${row.estimated ? "~" : ""}${formatNumber(row.protein)}`}
                  unit="g"
                  tone="protein"
                  title={`${row.estimated ? "≈ " : ""}${row.protein.toFixed(1)} g protein${row.estimated ? " (estimated)" : ""}`}
                />
                <Stat
                  label="Fats"
                  sorted={sortedBy("fats")}
                  value={`${row.estimated ? "~" : ""}${formatNumber(row.fats)}`}
                  unit="g"
                  tone="fats"
                  title={`${row.estimated ? "≈ " : ""}${row.fats.toFixed(1)} g fats${row.estimated ? " (estimated)" : ""}`}
                />
                <Stat
                  label="Carbs"
                  sorted={sortedBy("carbs")}
                  value={formatNumber(row.carbs)}
                  unit="g"
                  tone="carbs"
                  title={`${row.carbs.toFixed(1)} g carbs`}
                />
                <Stat
                  label="P/100"
                  sorted={sortedBy("protein_ratio")}
                  value={formatNumber(row.protein_per_100_kcal)}
                  tone="primary"
                  size="lg"
                  title={`${row.protein_per_100_kcal.toFixed(2)} g protein per 100 kcal`}
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SkeletonRows() {
  return (
    <ul className="space-y-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <li
          key={i}
          className="brutal-border bg-card"
          aria-hidden
        >
          <div className="flex items-center gap-3 p-3">
            <Skeleton className="h-9 w-9 rounded-none" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-2/5 rounded-none" />
              <Skeleton className="h-3 w-24 rounded-none" />
            </div>
            <div className="hidden gap-0 md:flex">
              {Array.from({ length: 5 }).map((__, j) => (
                <Skeleton key={j} className="h-12 w-14 rounded-none" />
              ))}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="brutal-border brutal-shadow flex flex-col items-center justify-center gap-3 bg-card px-6 py-16 text-center">
      <div className="brutal-border flex h-10 w-10 items-center justify-center bg-muted">
        {icon}
      </div>
      <div className="space-y-1">
        <p className="font-bold text-foreground">{title}</p>
        <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}
