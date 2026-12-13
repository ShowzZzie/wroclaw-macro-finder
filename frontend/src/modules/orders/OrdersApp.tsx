import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { DataSources } from "@/components/DataSources";
import { ArrowLeft, ChevronUp, Link2, X } from "lucide-react";
import { toast } from "sonner";

import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn, formatInt } from "@/lib/utils";

import { Segmented } from "./controls";
import { listOrderRestaurants, loadOrderItems, suggestOrders } from "./data";
import { OrderFilters } from "./OrderFilters";
import { OrderCard, OrderResults, type CardActions } from "./OrderResults";
import { PinsBar } from "./PinsBar";
import { useBookmarks } from "./bookmarks";
import { SavedOrders, useBookmarkActions } from "./SavedOrders";
import {
  DEFAULT_CONSTRAINTS,
  NATURAL_DIR,
  itemId,
  itemKey,
  orderFromItems,
  type MacroBound,
  type Order,
  type OrderConstraints,
  type OrderItem,
  type SortDir,
  type SortMode,
} from "./solver";
import { decodeState, encodeState, type SharedOrder } from "./urlState";

const SORT_OPTIONS: ReadonlyArray<{ value: SortMode; label: string }> = [
  { value: "density", label: "P / kcal" },
  { value: "fit", label: "Closest" },
  { value: "protein", label: "Protein" },
  { value: "kcal", label: "Kcal" },
  { value: "fats", label: "Fat" },
  { value: "carbs", label: "Carbs" },
];

const DIR_OPTIONS: ReadonlyArray<{ value: SortDir; label: string }> = [
  { value: "desc", label: "↓ High first" },
  { value: "asc", label: "↑ Low first" },
];

const SORT_NOUN: Record<SortMode, string> = {
  density: "protein per kcal",
  fit: "",
  protein: "protein",
  kcal: "kcal",
  fats: "fat",
  carbs: "carbs",
};

function sortCaption(sort: SortMode, dir: SortDir): string {
  if (sort === "fit") return "Closest to your targets first";
  return `${dir === "desc" ? "Most" : "Least"} ${SORT_NOUN[sort]} first`;
}

async function copyLink(hash: string, what: string) {
  const url = `${window.location.origin}${window.location.pathname}${hash}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success(`Link to this ${what} copied`);
  } catch {
    toast.error("Couldn't copy. The address bar has the link to this search.");
  }
}

/** Resolve a shared order's item ids against the loaded menu. */
function resolveShared(shared: SharedOrder, items: OrderItem[]): OrderItem[] | null {
  const menu = new Map(
    items.filter((i) => i.restaurant_name === shared.restaurant).map((i) => [itemId(i), i]),
  );
  const picked = shared.ids.map((id) => menu.get(id));
  return picked.every(Boolean) ? (picked as OrderItem[]) : null;
}

const LS_KEY = "wmf-order-constraints";

function loadConstraints(): OrderConstraints {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<OrderConstraints>;
      const c = { ...DEFAULT_CONSTRAINTS, ...saved };
      // Saved before sort directions existed: "kcal" etc. meant lowest first.
      if (!saved.sortDir) c.sortDir = NATURAL_DIR[c.sort];
      return c;
    }
  } catch {
    // ignore
  }
  return DEFAULT_CONSTRAINTS;
}

export default function OrdersApp() {
  // A link's params win over this browser's last search.
  const [initial] = useState(() => decodeState(window.location.hash));
  const [constraints, setConstraints] = useState<OrderConstraints>(
    () => initial?.constraints ?? loadConstraints(),
  );
  const [shared, setShared] = useState<SharedOrder | null>(initial?.order ?? null);
  const debounced = useDebouncedValue(constraints, 250);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(constraints));
    } catch {
      // ignore
    }
    // Keep the address bar a shareable link to this search.
    const hash = encodeState(constraints, shared);
    if (window.location.hash !== hash) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${hash}`);
    }
  }, [constraints, shared]);

  // A link pasted while the page is open.
  useEffect(() => {
    const onHash = () => {
      const next = decodeState(window.location.hash);
      if (!next) return;
      setConstraints(next.constraints);
      setShared(next.order);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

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

  const menu = useQuery({
    queryKey: ["order-items"],
    queryFn: ({ signal }) => loadOrderItems(signal),
    staleTime: Infinity,
  });
  const sharedItems = useMemo(
    () => (shared && menu.data ? resolveShared(shared, menu.data) : null),
    [shared, menu.data],
  );
  const sharedOrder = useMemo(
    () => (sharedItems ? orderFromItems(sharedItems, constraints) : null),
    [sharedItems, constraints],
  );

  const shareOrder = (o: Order) =>
    copyLink(
      encodeState(constraints, { restaurant: o.restaurant_name, ids: o.items.map(itemId) }),
      "order",
    );

  const savedList = useBookmarks();
  const bookmarkActions = useBookmarkActions(savedList);

  const pinnedSet = useMemo(() => new Set(constraints.pinned), [constraints.pinned]);
  const actions: CardActions = {
    pinned: pinnedSet,
    onTogglePin: (f) => {
      const k = itemKey(f);
      setConstraints((c) => ({
        ...c,
        pinned: c.pinned.includes(k) ? c.pinned.filter((x) => x !== k) : [...c.pinned, k],
      }));
    },
    onBan: (f) => {
      const k = itemKey(f);
      setConstraints((c) => ({
        ...c,
        banned: c.banned.includes(k) ? c.banned : [...c.banned, k],
        pinned: c.pinned.filter((x) => x !== k),
      }));
      toast(`${f.food_name} hidden`, {
        action: {
          label: "Undo",
          onClick: () => setConstraints((c) => ({ ...c, banned: c.banned.filter((x) => x !== k) })),
        },
      });
    },
    swapConstraints: (o, replace) => {
      const gone = new Set(replace.map(itemKey));
      return {
        ...constraints,
        restaurant: o.restaurant_name,
        pinned: [...new Set(o.items.map(itemKey).filter((k) => !gone.has(k)))],
        banned: [...new Set([...constraints.banned, ...gone])],
        bannedRestaurants: [],
        allowClose: true,
        limit: 10,
        perAnchor: 2,
      };
    },
    onBanRestaurant: (r) => {
      setConstraints((c) => ({
        ...c,
        bannedRestaurants: c.bannedRestaurants.includes(r)
          ? c.bannedRestaurants
          : [...c.bannedRestaurants, r],
        pinned: c.pinned.filter((k) => !k.startsWith(`${r}::`)),
        restaurant: c.restaurant === r ? null : c.restaurant,
      }));
      toast(`${r} hidden`, {
        action: {
          label: "Undo",
          onClick: () =>
            setConstraints((c) => ({
              ...c,
              bannedRestaurants: c.bannedRestaurants.filter((x) => x !== r),
            })),
        },
      });
    },
  };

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
        <header className="brutal-border brutal-shadow mb-4 bg-hero px-4 py-3 text-hero-foreground md:mb-6 md:px-7 md:py-6">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <a
                href="#/"
                className="mb-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-widest opacity-80 hover:opacity-100"
              >
                <ArrowLeft className="h-3 w-3" /> Item finder
              </a>
              <h1 className="truncate text-hero-title text-xl font-bold uppercase tracking-tight md:text-[32px]">
                Order Builder
              </h1>
              <p className="mt-0.5 hidden text-sm font-medium opacity-80 md:block md:text-base">
                1–5 items from one restaurant that hit your targets.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SavedOrders
                bookmarks={savedList}
                menu={menu.data}
                menuLoading={menu.isLoading}
                onShare={(restaurant, ids) =>
                  copyLink(encodeState(constraints, { restaurant, ids }), "order")
                }
              />
              <div className="hidden md:block">
                <ThemeToggle />
              </div>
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

        {shared ? (
          <section aria-label="Shared order" className="mb-6 space-y-2">
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                Shared order
              </span>
              <span className="h-[2px] flex-1 bg-border" aria-hidden />
              <button
                type="button"
                onClick={() => setShared(null)}
                className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" /> Dismiss
              </button>
            </div>
            {sharedOrder ? (
              <OrderCard
                order={sharedOrder}
                rank={null}
                as="div"
                onShare={shareOrder}
                bookmarks={bookmarkActions}
              />
            ) : (
              <p className="brutal-border bg-card px-4 py-3 text-sm font-semibold">
                {menu.isLoading
                  ? "Loading the shared order…"
                  : "This order's items are no longer on the menu data."}
              </p>
            )}
          </section>
        ) : null}

        <PinsBar values={constraints} onChange={setConstraints} items={menu.data ?? []} />

        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="shrink-0 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Sort
          </span>
          <div className="min-w-0 flex-1 overflow-x-auto">
            <Segmented
              label="Sort orders by"
              options={SORT_OPTIONS}
              value={constraints.sort}
              onChange={(v) =>
                setConstraints({
                  ...constraints,
                  sort: v,
                  // Re-picking the active metric flips it; a new one starts
                  // in its natural direction (more protein, less of the rest).
                  sortDir:
                    v === constraints.sort
                      ? constraints.sortDir === "desc"
                        ? "asc"
                        : "desc"
                      : NATURAL_DIR[v],
                })
              }
              className="h-8 min-w-[24rem] bg-card"
            />
          </div>
          <Segmented
            label="Sort direction"
            options={DIR_OPTIONS}
            value={constraints.sort === "fit" ? ("asc" as SortDir) : constraints.sortDir}
            onChange={(v) => setConstraints({ ...constraints, sortDir: v })}
            className={cn(
              "h-8 w-52 shrink-0 bg-card",
              constraints.sort === "fit" && "pointer-events-none opacity-40",
            )}
          />
          <button
            type="button"
            onClick={() => copyLink(encodeState(constraints), "search")}
            aria-label="Copy link to this search"
            title="Copy link to this search"
            className="brutal-border flex h-8 shrink-0 items-center gap-1.5 bg-card px-2.5 text-[11px] font-bold uppercase tracking-wide hover:bg-muted"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          {sortCaption(constraints.sort, constraints.sortDir)}
        </p>

        <section className="min-w-0">
          <OrderResults
            result={orders.data}
            isLoading={orders.isLoading}
            isFetching={orders.isFetching}
            error={orders.error as Error | null}
            onShare={shareOrder}
            actions={actions}
            bookmarks={bookmarkActions}
            sort={{
              mode: constraints.sort,
              dir: constraints.sortDir,
              // Tile clicks: a new metric starts high-first, the active one flips.
              onSort: (mode) =>
                setConstraints({
                  ...constraints,
                  sort: mode,
                  sortDir:
                    mode === constraints.sort && constraints.sortDir === "desc" ? "asc" : "desc",
                }),
            }}
          />
        </section>

        <footer className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground">
          Nutrition only, no prices &middot; Check combos with the restaurant before ordering
          <DataSources className="mt-3" />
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
            "border-t-[3px] border-border bg-rank px-4 py-3",
            "pb-[calc(env(safe-area-inset-bottom)+0.75rem)] text-rank-foreground",
            "shadow-[0_-4px_0_0_hsl(var(--accent))]",
          )}
        >
          <ChevronUp className="h-5 w-5 shrink-0" />
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-left">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em]">Targets</span>
            <span className="truncate font-mono text-xs font-semibold text-rank-foreground/70" aria-hidden>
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
            className="brutal-border w-full bg-ink py-3.5 text-sm font-bold uppercase tracking-[0.18em] text-ink-foreground shadow-[4px_4px_0_hsl(var(--accent))]"
          >
            {loading ? "Building…" : `Show ${formatInt(count)} orders`}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
