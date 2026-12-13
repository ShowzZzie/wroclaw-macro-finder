/*
 * The "Saved" button in the header and the panel it opens: bookmarked orders
 * with totals recomputed from today's data. Orders whose items left the data
 * stay listed, marked, instead of vanishing.
 */
import { useMemo, useState } from "react";
import { Bookmark, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { cn, formatInt, formatNumber } from "@/lib/utils";

import {
  bookmarkKey,
  idLabel,
  removeBookmark,
  resolveBookmark,
  restoreBookmark,
  toggleBookmark,
  type Bookmark as Saved,
  type ResolvedBookmark,
} from "./bookmarks";
import { OrderCard, type BookmarkActions } from "./OrderResults";
import {
  DEFAULT_CONSTRAINTS,
  itemId,
  orderFromItems,
  type Order, type OrderConstraints,
  type OrderItem,
} from "./solver";

/** No targets: a saved card shows its totals without "+40 kcal" misses. */
const NO_TARGETS: OrderConstraints = {
  ...DEFAULT_CONSTRAINTS,
  kcal: { min: 0, max: Number.MAX_SAFE_INTEGER },
  protein: { ...DEFAULT_CONSTRAINTS.protein, mode: "off" },
  carbs: { ...DEFAULT_CONSTRAINTS.carbs, mode: "off" },
  fats: { ...DEFAULT_CONSTRAINTS.fats, mode: "off" },
};

interface Props {
  bookmarks: Saved[];
  menu: OrderItem[] | undefined;
  menuLoading: boolean;
  onShare: (restaurant: string, ids: string[]) => void;
}

export function SavedOrders({ bookmarks, menu, menuLoading, onShare }: Props) {
  const [open, setOpen] = useState(false);
  const resolved = useMemo(
    () => (menu ? bookmarks.map((b) => resolveBookmark(b, menu)) : null),
    [bookmarks, menu],
  );

  const remove = (b: Saved) => {
    const index = bookmarks.indexOf(b);
    removeBookmark(b);
    toast("Order removed from saved", {
      action: { label: "Undo", onClick: () => restoreBookmark(b, index) },
    });
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label={`Saved orders (${bookmarks.length})`}
          title="Saved orders"
          className="brutal-border flex h-8 shrink-0 items-center gap-1.5 bg-card px-2.5 text-[11px] font-bold uppercase tracking-wide text-foreground hover:bg-muted"
        >
          <Bookmark className="h-3.5 w-3.5" />
          Saved
          <span className="min-w-[1.25rem] bg-ink px-1 text-center font-mono text-[11px] tabular-nums text-ink-foreground">
            {bookmarks.length}
          </span>
        </button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 rounded-none border-l-[3px] border-border bg-background p-0 sm:max-w-none md:w-[52rem] md:max-w-[92vw] [&>button]:hidden"
      >
        <div className="flex items-center justify-between gap-3 border-b-2 border-border bg-card px-4 py-3 md:px-5">
          <div className="min-w-0">
            <SheetTitle className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.18em]">
              <Bookmark className="h-4 w-4" /> Saved orders
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Kept in this browser. Totals use today's data.
            </SheetDescription>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="brutal-border flex h-8 w-8 shrink-0 items-center justify-center bg-card hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] md:px-5">
          {bookmarks.length === 0 ? (
            <div className="brutal-border flex flex-col items-center gap-3 bg-card px-6 py-12 text-center">
              <div className="brutal-border flex h-10 w-10 items-center justify-center bg-muted">
                <Bookmark className="h-5 w-5 text-muted-foreground" />
              </div>
              <p className="font-bold">No saved orders yet</p>
              <p className="max-w-xs text-sm text-muted-foreground">
                Tap the bookmark next to a restaurant's name on any order to keep it here.
              </p>
            </div>
          ) : !resolved ? (
            <p className="brutal-border bg-card px-4 py-3 text-sm font-semibold">
              {menuLoading ? "Loading menu data…" : "Couldn't load the menu data."}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {resolved.map((r) => (
                <li key={`${r.bookmark.restaurant}::${r.bookmark.ids.join("+")}`}>
                  <SavedCard r={r} onRemove={remove} onShare={onShare} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SavedCard({
  r,
  onRemove,
  onShare,
}: {
  r: ResolvedBookmark;
  onRemove: (b: Saved) => void;
  onShare: (restaurant: string, ids: string[]) => void;
}) {
  const b = r.bookmark;
  const order = useMemo(
    () => (r.status === "ok" ? orderFromItems(r.items, NO_TARGETS) : null),
    [r],
  );

  if (r.status === "ok" && order) {
    const bookmarks: BookmarkActions = { isSaved: () => true, onToggle: () => onRemove(b) };
    return (
      <OrderCard
        order={order}
        rank={null}
        as="div"
        bookmarks={bookmarks}
        onShare={(o: Order) => onShare(o.restaurant_name, b.ids)}
        note={
          r.outdated > 0 ? (
            <p className="mt-2 border-l-[3px] border-border pl-2 text-xs font-semibold text-muted-foreground">
              {r.outdated === 1 ? "1 item is" : `${r.outdated} items are`} no longer in the chain's
              latest nutrition sheet. Check it is still sold.
            </p>
          ) : null
        }
      />
    );
  }

  const lines = r.status === "missing" ? r.lines : [];
  const gone = lines.filter((l) => !l.item).length;
  return (
    <div className="brutal-border border-dashed bg-card">
      <div className="p-3 md:px-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <RestaurantBadge name={b.restaurant} size="sm" />
            <button
              type="button"
              onClick={() => onRemove(b)}
              aria-label="Remove from saved orders"
              title="Remove from saved orders"
              className="flex h-6 w-6 items-center justify-center text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </span>
          <span className="border-2 border-border bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-accent-foreground">
            {gone === 1 ? "1 item gone" : `${gone} items gone`}
          </span>
        </div>
        <ol className="space-y-1">
          {lines.map((l, i) => (
            <li key={`${l.id}-${i}`} className="flex items-baseline justify-between gap-3 text-sm">
              <span
                className={cn(
                  "min-w-0 truncate font-bold",
                  !l.item && "text-muted-foreground line-through",
                )}
              >
                {idLabel(l.id)}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                {l.item
                  ? `${formatInt(l.item.kcal)} kcal · ${formatNumber(l.item.protein)} g P`
                  : "not in the data"}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-2 border-l-[3px] border-border pl-2 text-xs font-semibold text-muted-foreground">
          This order can't be rebuilt from today's data. When saved it was{" "}
          <span className="font-mono">
            {formatInt(b.totals.kcal)} kcal · {formatNumber(b.totals.protein)} P ·{" "}
            {formatNumber(b.totals.fats)} F · {formatNumber(b.totals.carbs)} C
          </span>
          .
        </p>
      </div>
    </div>
  );
}

/** Card bookmark actions for the results list and the shared order. */
export function useBookmarkActions(bookmarks: Saved[]): BookmarkActions {
  return useMemo(() => {
    const keys = new Set(bookmarks.map((b) => bookmarkKey(b.restaurant, b.ids)));
    return {
      isSaved: (o) => keys.has(bookmarkKey(o.restaurant_name, o.items.map(itemId))),
      onToggle: (o) => {
        const saved = toggleBookmark(o.restaurant_name, o.items, o.totals);
        toast(saved ? "Order saved" : "Order removed from saved");
      },
    };
  }, [bookmarks]);
}
