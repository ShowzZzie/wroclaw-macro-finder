import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { searchFoods, countAllFoods } from "@/api/client";
import {
  DEFAULT_FILTERS,
  Filters,
  toSearchParams,
  type FilterValues,
} from "@/components/Filters";
import { ResultsTable } from "@/components/ResultsTable";
import { BrandedSkeleton } from "@/components/BrandedSkeleton";
import { DataSources } from "@/components/DataSources";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useDelayedFlag } from "@/hooks/useDelayedFlag";
import { cn, formatInt } from "@/lib/utils";

export default function App() {
  const [filters, setFilters] = useState<FilterValues>(DEFAULT_FILTERS);

  // Slider-driven numbers are debounced; everything else applies at once.
  const { maxKcal, minProtein, maxProtein, minFats, maxFats, minCarbs, maxCarbs } =
    filters;
  const numeric = useMemo(
    () => ({ maxKcal, minProtein, maxProtein, minFats, maxFats, minCarbs, maxCarbs }),
    [maxKcal, minProtein, maxProtein, minFats, maxFats, minCarbs, maxCarbs],
  );
  const debouncedNumeric = useDebouncedValue(numeric, 250);

  const effectiveFilters = useMemo(
    () => ({ ...filters, ...debouncedNumeric }),
    [filters, debouncedNumeric],
  );

  const search = useQuery({
    queryKey: ["search", effectiveFilters],
    queryFn: ({ signal }) =>
      searchFoods(toSearchParams(effectiveFilters), signal),
    placeholderData: (prev) => prev,
  });

  const totalCountQuery = useQuery({
    queryKey: ["totalCount", filters.includeOutdated],
    queryFn: ({ signal }) => countAllFoods(filters.includeOutdated, signal),
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (search.error) {
      toast.error("Search failed", {
        description: (search.error as Error).message,
      });
    }
  }, [search.error]);

  const totalShown = search.data?.length ?? 0;
  const totalAll = totalCountQuery.data ?? 0;

  // First load with no data yet. Data usually lands within a frame or two
  // (localStorage cache, small JSON), so the skeleton only appears if the
  // wait is long enough to notice, and fades in rather than popping.
  const firstLoad = search.isLoading && !search.data;
  const showSkeleton = useDelayedFlag(firstLoad, 200);
  // Fade the page in only if the skeleton was on screen; otherwise it simply
  // appears as the first paint.
  const [skeletonSeen, setSkeletonSeen] = useState(false);
  useEffect(() => {
    if (showSkeleton) setSkeletonSeen(true);
  }, [showSkeleton]);

  if (firstLoad) {
    return (
      <div className="relative min-h-screen bg-background text-foreground">
        {showSkeleton ? (
          <div key="skeleton" className="duration-300 animate-in fade-in">
            <BrandedSkeleton />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative min-h-screen bg-background text-foreground">
      <div
        key="app"
        className={cn(
          "container pb-[calc(env(safe-area-inset-bottom)+5rem)] pt-4 md:py-8 md:pb-8",
          skeletonSeen && "duration-200 animate-in fade-in",
        )}
      >
        {/* ── Header ── */}
        <header className="brutal-border brutal-shadow mb-4 bg-hero px-4 py-3 text-hero-foreground md:mb-6 md:px-7 md:py-6">
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-hero-title text-xl font-bold uppercase tracking-tight md:text-[32px]">
                Wroclaw Macro Finder
              </h1>
              <p className="mt-0.5 hidden text-sm font-medium opacity-80 md:block md:text-base">
                High-protein menu items, fast.
              </p>
              <a
                href="#/orders"
                className="mt-1 inline-block text-[11px] font-bold uppercase tracking-widest underline decoration-2 underline-offset-2 opacity-90 hover:opacity-100 md:text-xs"
              >
                Build an order &rarr;
              </a>
            </div>
            {/* Mobile: count moves into the header so the body starts with results. */}
            <div className="flex items-baseline gap-1.5 md:hidden">
              <span className="brutal-border bg-accent px-2 py-0.5 font-mono text-base font-bold text-accent-foreground">
                {search.isLoading ? "…" : formatInt(totalShown)}
              </span>
              <span className="text-[11px] font-semibold opacity-80">
                /{formatInt(totalAll)}
              </span>
            </div>
          </div>
        </header>

        {/* ── Filters (desktop inline + mobile pill/sheet handled inside) ── */}
        <section aria-label="Filters" className="md:mb-6">
          <Filters
            values={filters}
            onChange={setFilters}
            totalShown={totalShown}
            totalAll={totalAll}
            isLoading={search.isLoading}
          />
        </section>

        {/* ── Results count (desktop only — mobile shows it in header + pill) ── */}
        <div className="mb-3 hidden items-center gap-2 md:flex">
          <span className="brutal-border bg-accent px-3 py-1 font-mono text-2xl font-bold text-accent-foreground">
            {search.isLoading ? "…" : formatInt(totalShown)}
          </span>
          <span className="text-sm font-semibold">
            of {formatInt(totalAll)} results
          </span>
        </div>

        {/* ── Results ── */}
        <section className="min-w-0">
          <ResultsTable
            rows={search.data}
            isLoading={search.isLoading}
            isFetching={search.isFetching}
            error={search.error as Error | null}
            sortKey={effectiveFilters.sortKey}
            sortDir={effectiveFilters.sortDir}
          />
        </section>

        <footer className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground">
          Wroclaw Macro Finder &middot; Seasonal menus may not be included
          <DataSources className="mt-3" />
        </footer>
      </div>
    </div>
  );
}
