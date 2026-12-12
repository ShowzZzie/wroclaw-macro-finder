import { AlertTriangle, Inbox, Ban } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/Stat";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { OutdatedTag } from "@/components/OutdatedTag";
import { cn, formatInt, formatNumber } from "@/lib/utils";

import type { Dim, Order, SolveResult } from "./solver";

interface Props {
  result: SolveResult | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
}

export function OrderResults({ result, isLoading, isFetching, error }: Props) {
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
        description="Widen the kcal range, relax a macro, allow close matches or more items per order."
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
        <OrderList orders={result.exact} />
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
          <OrderList orders={result.close} offset={result.exact.length} />
        </section>
      ) : null}
    </div>
  );
}

function OrderList({ orders, offset = 0 }: { orders: Order[]; offset?: number }) {
  return (
    <ul className="space-y-2 md:space-y-2.5">
      {orders.map((o, i) => (
        <OrderCard key={o.key} order={o} rank={offset + i + 1} />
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

function OrderCard({ order, rank }: { order: Order; rank: number }) {
  const { totals } = order;
  const close = order.tier === "close";
  const devs = Object.entries(order.deviations) as [Dim, number][];
  const missed = (d: Dim) => order.deviations[d] !== undefined;

  return (
    <li className={cn("brutal-border brutal-shadow-hover bg-card", close && "border-dashed")}>
      <div className="flex flex-col md:flex-row md:items-stretch">
        <div className="hidden w-12 shrink-0 items-center justify-center border-r border-border bg-foreground font-mono text-lg font-bold text-primary dark:bg-primary/15 md:flex">
          {String(rank).padStart(2, "0")}
        </div>

        <div className="min-w-0 flex-1 border-b border-border p-3 md:border-b-0 md:border-r md:px-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <RestaurantBadge name={order.restaurant_name} size="sm" />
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
          <ol className="space-y-1">
            {order.items.map((it) => (
              <li
                key={`${it.food_name}|${it.size ?? ""}`}
                className="flex items-baseline justify-between gap-3 text-sm"
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="min-w-0 truncate">
                    <span className="font-bold">{it.food_name}</span>
                    {it.size ? (
                      <span className="text-xs text-muted-foreground"> · {it.size}</span>
                    ) : null}
                  </span>
                  {it.outdated ? <OutdatedTag /> : null}
                </span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {formatInt(it.kcal)} kcal · {formatNumber(it.protein)} g P
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex items-stretch">
          <Stat
            label="Kcal"
            value={formatInt(totals.kcal)}
            tone="neutral"
            className={cn(missed("kcal") && "underline decoration-2")}
          />
          <Stat
            label="Protein"
            value={formatNumber(totals.protein)}
            unit="g"
            tone="protein"
            className={cn(missed("protein") && "underline decoration-2")}
          />
          <Stat
            label="Fats"
            value={formatNumber(totals.fats)}
            unit="g"
            tone="fats"
            className={cn(missed("fats") && "underline decoration-2")}
          />
          <Stat
            label="Carbs"
            value={formatNumber(totals.carbs)}
            unit="g"
            tone="carbs"
            className={cn(missed("carbs") && "underline decoration-2")}
          />
          <Stat
            label="P/100"
            value={formatNumber(order.proteinPer100)}
            tone="primary"
            size="lg"
            title={`${order.proteinPer100.toFixed(2)} g protein per 100 kcal`}
          />
        </div>
      </div>
    </li>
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
