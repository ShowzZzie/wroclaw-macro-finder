import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONSTRAINTS,
  infeasibilityReason,
  solveOrders,
  type Category,
  type OrderConstraints,
  type OrderItem,
} from "./solver";

function item(
  restaurant_name: string,
  food_name: string,
  kcal: number,
  protein: number,
  opts: Partial<OrderItem> & { category?: Category } = {},
): OrderItem {
  return {
    restaurant_name,
    food_name,
    size: null,
    kcal,
    protein,
    carbs: opts.carbs ?? Math.max(0, (kcal - protein * 4) / 8),
    fats: opts.fats ?? Math.max(0, (kcal - protein * 4) / 18),
    category: opts.category ?? "main",
    variant_group: opts.variant_group ?? food_name.toLowerCase(),
    macro_suspect: opts.macro_suspect ?? false,
    outdated: opts.outdated ?? false,
    ...opts,
  };
}

const FOODS: OrderItem[] = [
  item("A", "Chicken Bowl", 450, 40),
  item("A", "Chicken Bowl Large", 650, 58, { variant_group: "chicken bowl" }),
  item("A", "Fries", 300, 4, { category: "side" }),
  item("A", "Protein Pudding", 200, 20, { category: "dessert" }),
  item("A", "Cola", 210, 0, { category: "drink" }),
  item("A", "Garlic Dip", 150, 1, { category: "sauce" }),
  item("A", "Lunch Set", 700, 45, { category: "set" }),
  item("A", "Broken Row", 450, 0, { macro_suspect: true }),
  item("B", "Turkey Sub", 400, 30),
  item("B", "Steak Sub", 500, 35),
  item("B", "Cookie", 220, 2, { category: "dessert" }),
];

const C = (over: Partial<OrderConstraints> = {}): OrderConstraints => ({
  ...DEFAULT_CONSTRAINTS,
  ...over,
});

function keys(r: ReturnType<typeof solveOrders>) {
  return { exact: r.exact.map((o) => o.key), close: r.close.map((o) => o.key) };
}

describe("solveOrders", () => {
  it("is deterministic regardless of input order", () => {
    const c = C({ kcal: { min: 500, max: 900 }, protein: { mode: "min", min: 30, max: 0 } });
    const a = solveOrders(FOODS, c);
    const shuffled = [...FOODS].reverse();
    const mid = shuffled.splice(3, 4);
    const b = solveOrders([...mid, ...shuffled], c);
    expect(keys(b)).toEqual(keys(a));
    expect(a.exact.length).toBeGreaterThan(0);
    expect(solveOrders(FOODS, c)).toEqual(a);
  });

  it("only builds single-restaurant orders", () => {
    const r = solveOrders(FOODS, C({ kcal: { min: 400, max: 1200 }, perAnchor: 10 }));
    for (const o of [...r.exact, ...r.close]) {
      expect(new Set(o.items.map((i) => i.restaurant_name)).size).toBe(1);
      expect(o.items[0]!.restaurant_name).toBe(o.restaurant_name);
    }
  });

  it("never pairs two sizes of the same dish", () => {
    const r = solveOrders(
      FOODS,
      C({
        kcal: { min: 1000, max: 1200 },
        protein: { mode: "off", min: 0, max: 0 },
        allowClose: false,
        restaurant: "A",
        perAnchor: 50,
      }),
    );
    for (const o of r.exact) {
      const groups = o.items.map((i) => i.variant_group);
      expect(new Set(groups).size).toBe(groups.length);
    }
    expect(r.exact.some((o) => o.key.includes("Chicken Bowl Large|"))).toBe(true);
  });

  it("skips suspect rows and excludes drinks/sauces unless asked", () => {
    const base = C({
      kcal: { min: 0, max: 2000 },
      protein: { mode: "off", min: 0, max: 0 },
      restaurant: "A",
      perAnchor: 100,
      limit: 1000,
    });
    const names = (r: ReturnType<typeof solveOrders>) =>
      new Set([...r.exact, ...r.close].flatMap((o) => o.items.map((i) => i.food_name)));

    const off = names(solveOrders(FOODS, base));
    expect(off.has("Broken Row")).toBe(false);
    expect(off.has("Cola")).toBe(false);
    expect(off.has("Garlic Dip")).toBe(false);

    const on = solveOrders(FOODS, { ...base, includeDrinks: true, includeSauces: true });
    expect(names(on).has("Cola")).toBe(true);
    // ...but never an order made only of drinks and sauces.
    for (const o of on.exact) {
      expect(o.items.some((i) => i.category !== "drink" && i.category !== "sauce")).toBe(true);
    }
  });

  it("leaves outdated items out unless asked", () => {
    const foods = [...FOODS, item("B", "Promo Burger", 450, 45, { outdated: true })];
    const base = C({
      kcal: { min: 0, max: 2000 },
      protein: { mode: "off", min: 0, max: 0 },
      restaurant: "B",
      perAnchor: 100,
      limit: 1000,
    });
    const uses = (r: ReturnType<typeof solveOrders>) =>
      [...r.exact, ...r.close].some((o) => o.items.some((i) => i.food_name === "Promo Burger"));
    expect(uses(solveOrders(foods, base))).toBe(false);
    expect(uses(solveOrders(foods, { ...base, includeOutdated: true }))).toBe(true);
  });

  it("does not combine a set meal with a main", () => {
    const r = solveOrders(
      FOODS,
      C({ kcal: { min: 0, max: 2000 }, protein: { mode: "off", min: 0, max: 0 }, restaurant: "A", perAnchor: 100, limit: 1000 }),
    );
    for (const o of r.exact) {
      if (o.items.some((i) => i.category === "set")) {
        expect(o.items.filter((i) => i.category === "main" || i.category === "set")).toHaveLength(1);
      }
    }
  });

  it("separates exact matches from close matches", () => {
    // Turkey Sub (400 kcal, 30 g) is 50 kcal under a 450–500 range: close only.
    const c = C({
      kcal: { min: 450, max: 500 },
      protein: { mode: "off", min: 0, max: 0 },
      restaurant: "B",
      maxItems: 1,
    });
    const r = solveOrders(FOODS, c);
    expect(r.exact.map((o) => o.items[0]!.food_name)).toEqual(["Steak Sub"]);
    const turkey = r.close.find((o) => o.items[0]!.food_name === "Turkey Sub");
    expect(turkey?.deviations.kcal).toBe(-50);

    const strict = solveOrders(FOODS, { ...c, allowClose: false });
    expect(strict.close).toHaveLength(0);
  });

  it("honours min / max / range / off macro modes", () => {
    const one = (protein: OrderConstraints["protein"]) =>
      solveOrders(
        FOODS,
        C({ kcal: { min: 0, max: 600 }, protein, restaurant: "B", maxItems: 1, allowClose: false }),
      ).exact.map((o) => o.items[0]!.food_name).sort();

    expect(one({ mode: "off", min: 0, max: 0 })).toEqual(["Cookie", "Steak Sub", "Turkey Sub"]);
    expect(one({ mode: "min", min: 31, max: 0 })).toEqual(["Steak Sub"]);
    expect(one({ mode: "max", min: 0, max: 30 })).toEqual(["Cookie", "Turkey Sub"]);
    expect(one({ mode: "range", min: 25, max: 32 })).toEqual(["Turkey Sub"]);
  });

  it("ranks by protein density, then fewer items", () => {
    const r = solveOrders(
      FOODS,
      C({ kcal: { min: 0, max: 2000 }, protein: { mode: "off", min: 0, max: 0 }, restaurant: "B", perAnchor: 10 }),
    );
    const p = r.exact.map((o) => o.proteinPer100);
    expect(p).toEqual([...p].sort((a, b) => b - a));
    expect(r.exact[0]!.items.map((i) => i.food_name)).toEqual(["Turkey Sub"]);
  });

  it("caps orders per anchor item", () => {
    const r = solveOrders(
      FOODS,
      C({ kcal: { min: 0, max: 2000 }, protein: { mode: "off", min: 0, max: 0 }, perAnchor: 1, limit: 1000 }),
    );
    const anchors = r.exact.map((o) => `${o.restaurant_name}/${o.items[0]!.food_name}`);
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("reports infeasible constraints instead of searching", () => {
    const c = C({ kcal: { min: 200, max: 300 }, protein: { mode: "min", min: 100, max: 0 } });
    expect(infeasibilityReason(c)).toMatch(/at least 400 kcal.*375 kcal ceiling/);
    const r = solveOrders(FOODS, c);
    expect(r.infeasibleReason).not.toBeNull();
    expect(r.exact).toHaveLength(0);
  });
});
