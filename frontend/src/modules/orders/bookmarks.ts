/*
 * Saved (bookmarked) orders, kept in this browser's localStorage. A bookmark
 * stores only the restaurant and the item ids (the same ids shared links use),
 * so totals are always recomputed from the current menu data. A snapshot of
 * the totals at save time is kept only to describe an order whose items have
 * since dropped out of the data.
 */
import { useSyncExternalStore } from "react";

import { itemId, type OrderItem, type OrderTotals } from "./solver";

export interface Bookmark {
  restaurant: string;
  /** itemId()s, a doubled item listed twice. */
  ids: string[];
  /** Epoch ms. */
  savedAt: number;
  /** Totals when saved; shown only when items have since disappeared. */
  totals: OrderTotals;
}

export const BOOKMARKS_KEY = "wmf-saved-orders";

/** Same order whatever the item order: restaurant + sorted ids. */
export function bookmarkKey(restaurant: string, ids: readonly string[]): string {
  return `${restaurant}::${ids.slice().sort().join(" + ")}`;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Tolerant parse: drop malformed entries and duplicates, never throw. */
export function parseBookmarks(raw: string | null): Bookmark[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: Bookmark[] = [];
  for (const r of data as Record<string, unknown>[]) {
    if (!r || typeof r.restaurant !== "string" || !Array.isArray(r.ids)) continue;
    const ids = r.ids.filter((x): x is string => typeof x === "string" && x.length > 0);
    if (ids.length === 0) continue;
    const k = bookmarkKey(r.restaurant, ids);
    if (seen.has(k)) continue;
    seen.add(k);
    const t = (r.totals ?? {}) as Record<string, unknown>;
    out.push({
      restaurant: r.restaurant,
      ids,
      savedAt: num(r.savedAt),
      totals: { kcal: num(t.kcal), protein: num(t.protein), carbs: num(t.carbs), fats: num(t.fats) },
    });
  }
  return out;
}

/* ── Store (one snapshot shared by every component, synced across tabs) ── */

let cache: Bookmark[] | null = null;
const listeners = new Set<() => void>();

function read(): Bookmark[] {
  if (cache === null) {
    try {
      cache = parseBookmarks(localStorage.getItem(BOOKMARKS_KEY));
    } catch {
      cache = [];
    }
  }
  return cache;
}

function write(next: Bookmark[]) {
  cache = next;
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
  } catch {
    // quota or private mode: keep the in-memory list for this visit
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== BOOKMARKS_KEY) return;
    cache = null;
    l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useBookmarks(): Bookmark[] {
  return useSyncExternalStore(subscribe, read, read);
}

export function isBookmarked(list: readonly Bookmark[], restaurant: string, ids: readonly string[]) {
  const k = bookmarkKey(restaurant, ids);
  return list.some((b) => bookmarkKey(b.restaurant, b.ids) === k);
}

/** Add (newest first) or remove; returns true when it is now saved. */
export function toggleBookmark(
  restaurant: string,
  items: readonly OrderItem[],
  totals: OrderTotals,
): boolean {
  const ids = items.map(itemId);
  const k = bookmarkKey(restaurant, ids);
  const cur = read();
  if (cur.some((b) => bookmarkKey(b.restaurant, b.ids) === k)) {
    write(cur.filter((b) => bookmarkKey(b.restaurant, b.ids) !== k));
    return false;
  }
  write([{ restaurant, ids, savedAt: Date.now(), totals: { ...totals } }, ...cur]);
  return true;
}

export function removeBookmark(b: Bookmark) {
  const k = bookmarkKey(b.restaurant, b.ids);
  write(read().filter((x) => bookmarkKey(x.restaurant, x.ids) !== k));
}

/** Put a removed bookmark back where it was (undo). */
export function restoreBookmark(b: Bookmark, index: number) {
  const cur = read();
  if (isBookmarked(cur, b.restaurant, b.ids)) return;
  const next = cur.slice();
  next.splice(Math.min(index, next.length), 0, b);
  write(next);
}

/* ── Resolving against the current menu ── */

export type ResolvedBookmark =
  | { status: "ok"; bookmark: Bookmark; items: OrderItem[]; outdated: number }
  | { status: "missing"; bookmark: Bookmark; lines: { id: string; item: OrderItem | null }[] };

/**
 * "ok" when every id is still in the data (outdated items included and
 * counted, so the card can flag them), else "missing" with each line marked.
 */
export function resolveBookmark(b: Bookmark, menu: readonly OrderItem[]): ResolvedBookmark {
  const byId = new Map<string, OrderItem>();
  for (const it of menu) if (it.restaurant_name === b.restaurant) byId.set(itemId(it), it);
  const lines = b.ids.map((id) => ({ id, item: byId.get(id) ?? null }));
  if (lines.every((l) => l.item)) {
    const items = lines.map((l) => l.item!);
    return { status: "ok", bookmark: b, items, outdated: items.filter((i) => i.outdated).length };
  }
  return { status: "missing", bookmark: b, lines };
}

/** "Big Mac®|" → "Big Mac®", "Frytki|Małe" → "Frytki · Małe". */
export function idLabel(id: string): string {
  const [food = "", size = ""] = id.split("|");
  return size ? `${food} · ${size}` : food;
}
