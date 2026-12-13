import { describe, expect, it } from "vitest";

import { bookmarkKey, idLabel, parseBookmarks, resolveBookmark, type Bookmark } from "./bookmarks";
import type { OrderItem } from "./solver";

const item = (food_name: string, size: string | null, extra: Partial<OrderItem> = {}): OrderItem => ({
  restaurant_name: "KFC",
  food_name,
  size,
  kcal: 300,
  protein: 20,
  carbs: 30,
  fats: 10,
  category: "main",
  variant_group: food_name.toLowerCase(),
  macro_suspect: false,
  outdated: false,
  estimated: false,
  ...extra,
});

const saved = (ids: string[]): Bookmark => ({
  restaurant: "KFC",
  ids,
  savedAt: 1,
  totals: { kcal: 600, protein: 40, carbs: 60, fats: 20 },
});

describe("bookmarks", () => {
  it("keys an order the same whatever its item order", () => {
    expect(bookmarkKey("KFC", ["B|", "A|x"])).toBe(bookmarkKey("KFC", ["A|x", "B|"]));
    expect(bookmarkKey("KFC", ["A|"])).not.toBe(bookmarkKey("KFC", ["A|", "A|"]));
  });

  it("parses tolerantly and drops junk and duplicates", () => {
    expect(parseBookmarks(null)).toEqual([]);
    expect(parseBookmarks("not json")).toEqual([]);
    expect(parseBookmarks('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([
      { restaurant: "KFC", ids: ["A|", "B|"], savedAt: 5, totals: { kcal: 1 } },
      { restaurant: "KFC", ids: ["B|", "A|"] },
      { restaurant: "KFC", ids: [] },
      { ids: ["A|"] },
      null,
    ]);
    const out = parseBookmarks(raw);
    expect(out).toHaveLength(1);
    expect(out[0]!.totals).toEqual({ kcal: 1, protein: 0, carbs: 0, fats: 0 });
  });

  it("rebuilds from current data and counts outdated items", () => {
    const menu = [item("A", null, { kcal: 410 }), item("B", "Duże", { outdated: true })];
    const r = resolveBookmark(saved(["A|", "B|Duże"]), menu);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.items[0]!.kcal).toBe(410);
    expect(r.outdated).toBe(1);
  });

  it("marks items that left the data instead of hiding the order", () => {
    const r = resolveBookmark(saved(["A|", "Gone|"]), [item("A", null)]);
    expect(r.status).toBe("missing");
    if (r.status !== "missing") return;
    expect(r.lines.map((l) => l.item === null)).toEqual([false, true]);
  });

  it("ignores same-named items at other restaurants", () => {
    const r = resolveBookmark(saved(["A|"]), [item("A", null, { restaurant_name: "Burger King" })]);
    expect(r.status).toBe("missing");
  });

  it("labels ids for display", () => {
    expect(idLabel("Frytki|Małe")).toBe("Frytki · Małe");
    expect(idLabel("Big Mac®|")).toBe("Big Mac®");
  });
});
