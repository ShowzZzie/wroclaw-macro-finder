import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  Inbox,
  Ban,
  Bookmark,
  BookmarkCheck,
  Check,
  EyeOff,
  Link2,
  Loader2,
  Pin,
  PinOff,
  Repeat,
} from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/Stat";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { OutdatedTag } from "@/components/OutdatedTag";
import { EstimatedTag } from "@/components/EstimatedTag";
import { cn, formatInt, formatNumber } from "@/lib/utils";

import { suggestOrders } from "./data";
import { NameTip } from "./NameTip";
import {
  itemId,
  itemKey,
  type Dim,
  type Order,
  type OrderConstraints,
  type OrderItem,
  type SolveResult,
  type SortDir,
  type SortMode,
} from "./solver";

export interface SortInfo {
  mode: SortMode;
  dir: SortDir;
  /** Clicking a total tile sorts by it (high first, then flips). */
  onSort?: (mode: SortMode) => void;
}

/** The bookmark toggle on each card. */
export interface BookmarkActions {
  isSaved: (order: Order) => boolean;
  onToggle: (order: Order) => void;
}

/** Per-item and per-restaurant actions shown on each card. */
export interface CardActions {
  pinned: ReadonlySet<string>;
  onTogglePin: (item: OrderItem) => void;
  onBan: (item: OrderItem) => void;
  onBanRestaurant: (restaurant: string) => void;
  /** Search constraints for "replace these items, keep the rest". */
  swapConstraints: (order: Order, replace: OrderItem[]) => OrderConstraints;
}

interface Props {
  result: SolveResult | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  onShare?: (order: Order) => void;
  actions?: CardActions;
  bookmarks?: BookmarkActions;
  sort?: SortInfo;
}

export function OrderResults({
  result,
  isLoading,
  isFetching,
  error,
  onShare,
  actions,
  bookmarks,
  sort,
}: Props) {
  if (error) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-5 w-5 text-destructive" />}
        title="Couldn't build orders"
        description={error.message}
      />
    );
  }
  if (isLoading || !result) return <SkeletonCards />;

  if (result.infeasibleReason) {
    return (
      <EmptyState
        icon={<Ban className="h-5 w-5 text-destructive" />}
        title="No order can meet these targets"
        description={result.infeasibleReason}
      />
    );
  }

  if (result.exact.length === 0 && result.close.length === 0) {
    return (
      <EmptyState
        icon={<Inbox className="h-5 w-5 text-muted-foreground" />}
        title="No orders match"
        description={
          actions && actions.pinned.size > 0
            ? "Nothing fits around your pinned items. Unpin one, widen the kcal range or allow more items per order."
            : "Widen the kcal range, relax a macro, allow close matches or more items per order."
        }
      />
    );
  }

  return (
    <div className="relative space-y-6">
      {isFetching ? (
        <div className="pointer-events-none absolute inset-x-0 -top-2 h-1 overflow-hidden bg-primary/30">
          <div className="h-full w-1/3 animate-[shimmer_1.6s_linear_infinite] bg-gradient-to-r from-transparent via-primary to-transparent" />
        </div>
      ) : null}

      {result.exact.length > 0 ? (
        <OrderList
          orders={result.exact}
          onShare={onShare}
          actions={actions}
          bookmarks={bookmarks}
          sort={sort}
        />
      ) : (
        <p className="brutal-border bg-card px-4 py-3 text-sm font-semibold">
          No exact matches. The closest orders are below.
        </p>
      )}

      {result.close.length > 0 ? (
        <section aria-label="Close matches" className="space-y-2">
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Close matches
            </span>
            <span className="h-[2px] flex-1 bg-border" aria-hidden />
            <span className="font-mono text-xs font-bold text-muted-foreground">
              {result.close.length}
            </span>
          </div>
          <OrderList
            orders={result.close}
            offset={result.exact.length}
            onShare={onShare}
            actions={actions}
            bookmarks={bookmarks}
            sort={sort}
          />
        </section>
      ) : null}
    </div>
  );
}

function OrderList({
  orders,
  offset = 0,
  onShare,
  actions,
  bookmarks,
  sort,
}: {
  orders: Order[];
  offset?: number;
  onShare?: (order: Order) => void;
  actions?: CardActions;
  bookmarks?: BookmarkActions;
  sort?: SortInfo;
}) {
  return (
    <ul className="space-y-2 md:space-y-2.5">
      {orders.map((o, i) => (
        <OrderCard
          key={o.key}
          order={o}
          rank={offset + i + 1}
          onShare={onShare}
          actions={actions}
          bookmarks={bookmarks}
          sort={sort}
        />
      ))}
    </ul>
  );
}

const DIM_LABEL: Record<Dim, { label: string; unit: string }> = {
  kcal: { label: "kcal", unit: "" },
  protein: { label: "protein", unit: "g" },
  carbs: { label: "carbs", unit: "g" },
  fats: { label: "fats", unit: "g" },
};

/** "2× 9 McNuggets® · 150 g": the whole name, for tooltips. */
function fullName(it: OrderItem, qty = 1): string {
  // Non-breaking spaces keep "· 222 g" together when the tooltip wraps.
  const size = it.size ? `\u00a0· ${it.size.replace(/ /g, "\u00a0")}` : "";
  return `${qty > 1 ? `${qty}× ` : ""}${it.food_name}${size}`;
}

/** The tile's sort arrow, when results are sorted by its metric. */
function sortedOn(sort: SortInfo | undefined, mode: SortMode): SortDir | undefined {
  return sort && sort.mode === mode ? sort.dir : undefined;
}

const SORT_LABEL: Partial<Record<SortMode, string>> = {
  kcal: "kcal",
  protein: "protein",
  fats: "fat",
  carbs: "carbs",
  density: "protein per 100 kcal",
};

/** Props that turn a total tile into a sort button. */
function sortTile(sort: SortInfo | undefined, mode: SortMode) {
  const onSort = sort?.onSort;
  if (!onSort) return { sorted: sortedOn(sort, mode) };
  const active = sort.mode === mode;
  const next: SortDir = active && sort.dir === "desc" ? "asc" : "desc";
  return {
    sorted: sortedOn(sort, mode),
    onClick: () => onSort(mode),
    actionLabel: `Sort by ${SORT_LABEL[mode]}, ${next === "desc" ? "high" : "low"} first`,
  };
}

/** Collapse a doubled item into one line with a quantity. */
function groupItems(items: OrderItem[]): { item: OrderItem; qty: number }[] {
  const out: { item: OrderItem; qty: number }[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    if (prev && itemId(prev.item) === itemId(it)) prev.qty++;
    else out.push({ item: it, qty: 1 });
  }
  return out;
}

export function OrderCard({
  order,
  rank,
  onShare,
  actions,
  bookmarks,
  sort,
  note,
  as: Tag = "li",
}: {
  order: Order;
  /** Null hides the rank column. */
  rank: number | null;
  onShare?: (order: Order) => void;
  actions?: CardActions;
  bookmarks?: BookmarkActions;
  /** A line under the item list (saved orders: outdated items). */
  note?: React.ReactNode;
  sort?: SortInfo;
  as?: "li" | "div";
}) {
  const { totals } = order;
  const close = order.tier === "close";
  const devs = Object.entries(order.deviations) as [Dim, number][];
  const missed = (d: Dim) => order.deviations[d] !== undefined;
  const [swapping, setSwapping] = useState(false);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const toggleMark = (it: OrderItem) =>
    setMarked((m) => {
      const next = new Set(m);
      if (next.has(itemId(it))) next.delete(itemId(it));
      else next.add(itemId(it));
      return next;
    });

  return (
    <Tag className={cn("brutal-border brutal-shadow-hover bg-card", close && "border-dashed")}>
      <div className="flex flex-col md:flex-row md:items-stretch">
        {rank != null ? (
          <div className="hidden w-12 shrink-0 items-center justify-center border-r border-border bg-rank font-mono text-lg font-bold text-rank-foreground md:flex">
            {String(rank).padStart(2, "0")}
          </div>
        ) : null}

        <div className="min-w-0 flex-1 border-b border-border p-3 md:border-b-0 md:border-r md:px-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <RestaurantBadge name={order.restaurant_name} size="sm" />
              {bookmarks ? <SaveButton order={order} bookmarks={bookmarks} /> : null}
              {onShare ? (
                <button
                  type="button"
                  onClick={() => onShare(order)}
                  aria-label="Copy link to this order"
                  title="Copy link to this order"
                  className="flex h-6 w-6 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  <Link2 className="h-3.5 w-3.5" />
                </button>
              ) : null}
              {actions ? (
                <IconButton
                  label={`Hide ${order.restaurant_name}`}
                  onClick={() => actions.onBanRestaurant(order.restaurant_name)}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                </IconButton>
              ) : null}
              {actions ? (
                <button
                  type="button"
                  onClick={() => {
                    setSwapping((v) => !v);
                    setMarked(new Set());
                  }}
                  aria-pressed={swapping}
                  title="Pick items you don't want and see alternatives"
                  className={cn(
                    "ml-1 flex h-6 items-center gap-1 border-2 border-border px-1.5 text-[10px] font-bold uppercase tracking-wide",
                    swapping ? "bg-ink text-ink-foreground" : "bg-card hover:bg-muted",
                  )}
                >
                  <Repeat className="h-3 w-3" /> {swapping ? "Done" : "Swap"}
                </button>
              ) : null}
            </span>
            {devs.length > 0 ? (
              <span className="flex flex-wrap justify-end gap-1">
                {devs.map(([d, v]) => (
                  <span
                    key={d}
                    className="border-2 border-border bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent-foreground"
                  >
                    {v > 0 ? "+" : "−"}
                    {formatNumber(Math.abs(v))}
                    {DIM_LABEL[d].unit} {DIM_LABEL[d].label}
                  </span>
                ))}
              </span>
            ) : null}
          </div>
          {swapping ? (
            <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
              Tick what you don't want. The rest stays.
            </p>
          ) : null}
          <ol className="space-y-1">
            {groupItems(order.items).map(({ item: it, qty }) => (
              <li
                key={itemId(it)}
                className="flex items-baseline justify-between gap-3 text-sm"
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  {swapping ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={marked.has(itemId(it))}
                      aria-label={`Replace ${it.food_name}`}
                      onClick={() => toggleMark(it)}
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center self-center border-2 border-border",
                        marked.has(itemId(it)) ? "bg-ink text-ink-foreground" : "bg-card",
                      )}
                    >
                      {marked.has(itemId(it)) ? <Check className="h-3 w-3" /> : null}
                    </button>
                  ) : null}
                  <NameTip
                    label={fullName(it, qty)}
                    className={cn(
                      "flex min-w-0 items-baseline",
                      swapping && marked.has(itemId(it)) && "text-muted-foreground line-through",
                    )}
                  >
                    {qty > 1 ? (
                      <span className="mr-1.5 inline-block shrink-0 bg-ink px-1 font-mono text-xs font-bold text-ink-foreground">
                        {qty}×
                      </span>
                    ) : null}
                    <span className="truncate font-bold">{it.food_name}</span>
                    {it.size ? (
                      <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                        {"\u00a0· "}
                        {it.size}
                      </span>
                    ) : null}
                  </NameTip>
                  {it.estimated ? <EstimatedTag /> : null}
                  {it.outdated ? <OutdatedTag /> : null}
                  {actions && !swapping ? <ItemActions item={it} actions={actions} /> : null}
                </span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {formatInt(it.kcal * qty)} kcal · {formatNumber(it.protein * qty)} g P
                </span>
              </li>
            ))}
          </ol>
          {note}
        </div>

        <div className="flex items-stretch">
          <Stat
            label="Kcal"
            {...sortTile(sort, "kcal")}
            value={formatInt(totals.kcal)}
            tone="neutral"
            className={cn(missed("kcal") && "underline decoration-2")}
          />
          <Stat
            label="Protein"
            {...sortTile(sort, "protein")}
            value={formatNumber(totals.protein)}
            unit="g"
            tone="protein"
            className={cn(missed("protein") && "underline decoration-2")}
          />
          <Stat
            label="Fats"
            {...sortTile(sort, "fats")}
            value={formatNumber(totals.fats)}
            unit="g"
            tone="fats"
            className={cn(missed("fats") && "underline decoration-2")}
          />
          <Stat
            label="Carbs"
            {...sortTile(sort, "carbs")}
            value={formatNumber(totals.carbs)}
            unit="g"
            tone="carbs"
            className={cn(missed("carbs") && "underline decoration-2")}
          />
          <Stat
            label="P/100"
            {...sortTile(sort, "density")}
            value={formatNumber(order.proteinPer100)}
            tone="primary"
            size="lg"
            title={`${order.proteinPer100.toFixed(2)} g protein per 100 kcal`}
          />
        </div>
      </div>
      {swapping && actions && marked.size > 0 ? (
        <SwapPanel
          order={order}
          replace={order.items.filter((i) => marked.has(itemId(i)))}
          actions={actions}
        />
      ) : null}
    </Tag>
  );
}

const SWAP_SHOWN = 5;

function SwapPanel({
  order,
  replace,
  actions,
}: {
  order: Order;
  replace: OrderItem[];
  actions: CardActions;
}) {
  const c = actions.swapConstraints(order, replace);
  const q = useQuery({
    queryKey: ["swap", c],
    // No abort signal: aborting would restart the worker the main list uses.
    queryFn: () => suggestOrders(c),
    staleTime: Infinity,
    retry: 3,
    retryDelay: 50,
  });
  const kept = new Set(order.items.filter((i) => !replace.includes(i)).map(itemId));
  const alts = q.data ? [...q.data.exact, ...q.data.close].slice(0, SWAP_SHOWN) : [];

  return (
    <div className="border-t-2 border-dashed border-border bg-muted/40 px-3 py-2.5 md:pl-16">
      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        Alternatives
      </p>
      {q.isLoading ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Searching…
        </p>
      ) : alts.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Nothing at {order.restaurant_name} fits your targets without those. Allow more items or
          widen the targets.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {alts.map((o) => (
            <li
              key={o.key}
              className={cn(
                "flex flex-col gap-0.5 border-2 border-border bg-card px-2.5 py-1.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3",
                o.tier === "close" && "border-dashed",
              )}
            >
              <span className="min-w-0">
                {groupItems(o.items).map(({ item: it, qty }, i) => (
                  <span key={itemId(it)} title={fullName(it, qty)}>
                    {i > 0 ? <span className="text-muted-foreground"> + </span> : null}
                    <span className={cn(kept.has(itemId(it)) ? "text-muted-foreground" : "font-bold")}>
                      {qty > 1 ? `${qty}× ` : ""}
                      {it.food_name}
                      {it.size ? <span className="whitespace-nowrap">{` · ${it.size}`}</span> : null}
                    </span>
                  </span>
                ))}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatInt(o.totals.kcal)} kcal · {formatNumber(o.totals.protein)} P ·{" "}
                {formatNumber(o.totals.fats)} F · {formatNumber(o.totals.carbs)} C
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  active = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        "flex h-6 w-6 shrink-0 items-center justify-center hover:text-foreground",
        active ? "bg-ink text-ink-foreground hover:text-ink-foreground" : "text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}

function SaveButton({ order, bookmarks }: { order: Order; bookmarks: BookmarkActions }) {
  const saved = bookmarks.isSaved(order);
  return (
    <button
      type="button"
      onClick={() => bookmarks.onToggle(order)}
      aria-pressed={saved}
      aria-label={saved ? "Remove from saved orders" : "Save this order"}
      title={saved ? "Remove from saved orders" : "Save this order"}
      className={cn(
        "flex h-6 w-6 shrink-0 items-center justify-center",
        saved ? "bg-ink text-ink-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {saved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
    </button>
  );
}

function ItemActions({ item, actions }: { item: OrderItem; actions: CardActions }) {
  const pinned = actions.pinned.has(itemKey(item));
  return (
    <span className="flex shrink-0 items-center self-center">
      <IconButton
        label={pinned ? `Unpin ${item.food_name}` : `Always include ${item.food_name}`}
        active={pinned}
        onClick={() => actions.onTogglePin(item)}
      >
        {pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
      </IconButton>
      {pinned ? null : (
        <IconButton label={`Never use ${item.food_name} (any size)`} onClick={() => actions.onBan(item)}>
          <Ban className="h-3 w-3" />
        </IconButton>
      )}
    </span>
  );
}

function SkeletonCards() {
  return (
    <ul className="space-y-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <li key={i} className="brutal-border bg-card p-3" aria-hidden>
          <Skeleton className="mb-2 h-6 w-28 rounded-none" />
          <Skeleton className="mb-1 h-4 w-3/5 rounded-none" />
          <Skeleton className="h-4 w-2/5 rounded-none" />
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
