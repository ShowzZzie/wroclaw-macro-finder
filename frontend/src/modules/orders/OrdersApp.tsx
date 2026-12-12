import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronUp, X } from "lucide-react";

import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn, formatInt } from "@/lib/utils";

import { listOrderRestaurants, suggestOrders } from "./data";
import { OrderFilters } from "./OrderFilters";
import { OrderResults } from "./OrderResults";
import { DEFAULT_CONSTRAINTS, type MacroBound, type OrderConstraints } from "./solver";

const LS_KEY = "wmf-order-constraints";

function loadConstraints(): OrderConstraints {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { ...DEFAULT_CONSTRAINTS, ...(JSON.parse(raw) as Partial<OrderConstraints>) };
  } catch {
    // ignore
  }
  return DEFAULT_CONSTRAINTS;
}

export default function OrdersApp() {
  const [constraints, setConstraints] = useState<OrderConstraints>(loadConstraints);
  const debounced = useDebouncedValue(constraints, 250);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(constraints));
    } catch {
      // ignore
    }
  }, [constraints]);

  useEffect(() => {
    document.title = "Order Builder · Wroclaw Macro Finder";
  }, []);

  const orders = useQuery({
    queryKey: ["orders", debounced],
    queryFn: ({ signal }) => suggestOrders(debounced, signal),
    placeholderData: (prev) => prev,
    staleTime: Infinity,
  });

  const restaurants = useQuery({
    queryKey: ["order-restaurants"],
    queryFn: ({ signal }) => listOrderRestaurants(signal),
    staleTime: Infinity,
  });

  const count = orders.data ? orders.data.exact.length + orders.data.close.length : 0;

  const filters = (
    <OrderFilters
      values={constraints}
      onChange={setConstraints}
      restaurants={restaurants.data ?? []}
      restaurantsLoading={restaurants.isLoading}
    />
  );

  return (
    <div className="relative min-h-screen bg-background text-foreground">
      <div className="container pb-[calc(env(safe-area-inset-bottom)+5rem)] pt-4 md:py-8 md:pb-8">
        <header className="brutal-border brutal-shadow mb-4 bg-primary px-4 py-3 text-primary-foreground md:mb-6 md:px-7 md:py-6">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <a
                href="#/"
                className="mb-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-widest opacity-80 hover:opacity-100"
              >
                <ArrowLeft className="h-3 w-3" /> Item finder
              </a>
              <h1 className="truncate text-xl font-bold uppercase tracking-tight md:text-[32px]">
                Order Builder
              </h1>
              <p className="mt-0.5 hidden text-sm font-medium opacity-80 md:block md:text-base">
                1–3 items from one restaurant that hit your targets.
              </p>
            </div>
            <div className="hidden md:block">
              <ThemeToggle />
            </div>
          </div>
        </header>

        <section aria-label="Order constraints" className="mb-6 hidden md:block">
          {filters}
        </section>

        <MobileDock
          summary={summarise(constraints)}
          count={count}
          loading={orders.isLoading}
        >
          {filters}
        </MobileDock>

        <section className="min-w-0">
          <OrderResults
            result={orders.data}
            isLoading={orders.isLoading}
            isFetching={orders.isFetching}
            error={orders.error as Error | null}
          />
        </section>

        <footer className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground">
          Nutrition only, no prices &middot; Check combos with the restaurant before ordering
        </footer>
      </div>
    </div>
  );
}

function summarise(c: OrderConstraints): string {
  const bits = [`${c.kcal.min}–${c.kcal.max}`];
  const macro = (letter: string, b: MacroBound) => {
    if (b.mode === "min") bits.push(`${letter}≥${b.min}`);
    else if (b.mode === "max") bits.push(`${letter}≤${b.max}`);
    else if (b.mode === "range") bits.push(`${letter} ${b.min}–${b.max}`);
  };
  macro("P", c.protein);
  macro("C", c.carbs);
  macro("F", c.fats);
  bits.push(c.restaurant ?? "all");
  return bits.join(" · ");
}

function MobileDock({
  summary,
  count,
  loading,
  children,
}: {
  summary: string;
  count: number;
  loading: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          aria-label="Open order constraints"
          className={cn(
            "md:hidden",
            "fixed inset-x-0 bottom-0 z-40 flex w-full items-center gap-2.5",
            "border-t-[3px] border-border bg-foreground px-4 py-3",
            "pb-[calc(env(safe-area-inset-bottom)+0.75rem)] text-primary",
            "shadow-[0_-4px_0_0_hsl(var(--accent))]",
          )}
        >
          <ChevronUp className="h-5 w-5 shrink-0" />
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-left">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em]">Targets</span>
            <span className="truncate font-mono text-xs font-semibold text-primary/70" aria-hidden>
              {summary}
            </span>
          </span>
          <span className="brutal-border ml-auto bg-accent px-2 py-0.5 font-mono text-sm font-bold tabular-nums text-accent-foreground">
            {loading ? "…" : formatInt(count)}
          </span>
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className={cn(
          "border-t-[3px] border-border bg-card p-0",
          "max-h-[92vh] overflow-y-auto rounded-t-none [&>button]:hidden",
        )}
      >
        <SheetTitle className="sr-only">Order targets</SheetTitle>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-border bg-card px-5 py-2.5">
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Targets
          </span>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="brutal-border flex h-7 w-7 items-center justify-center bg-card hover:bg-muted"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="px-4 pb-5 pt-4">{children}</div>
        <div className="sticky bottom-0 z-10 border-t-[3px] border-border bg-card px-4 py-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <button
            onClick={() => setOpen(false)}
            className="brutal-border w-full bg-foreground py-3.5 text-sm font-bold uppercase tracking-[0.18em] text-primary shadow-[4px_4px_0_hsl(var(--accent))]"
          >
            {loading ? "Building…" : `Show ${formatInt(count)} orders`}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
