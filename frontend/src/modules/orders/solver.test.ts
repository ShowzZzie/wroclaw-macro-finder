import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONSTRAINTS,
  NATURAL_DIR,
  infeasibilityReason,
  orderFromItems,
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
      // A group may repeat only as a double of one item, never as two sizes.
      const byGroup = new Map<string, Set<string>>();
      for (const i of o.items) {
        const ids = byGroup.get(i.variant_group) ?? new Set<string>();
        ids.add(i.food_name);
        byGroup.set(i.variant_group, ids);
      }
      for (const ids of byGroup.values()) expect(ids.size).toBe(1);
      expect(o.items.filter((i) => i.variant_group === "chicken bowl")).toHaveLength(
        o.items.some((i) => i.variant_group === "chicken bowl") ? 1 : 0,
      );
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

  it("allows a single-size item twice, never a sized one or a set", () => {
    const base = C({
      kcal: { min: 0, max: 2000 },
      protein: { mode: "off", min: 0, max: 0 },
      allowClose: false,
      restaurant: "B",
      perAnchor: 100,
      limit: 1000,
    });
    const doubles = (r: ReturnType<typeof solveOrders>) =>
      r.exact.filter((o) => new Set(o.items.map((i) => i.food_name)).size < o.items.length);
    const on = doubles(solveOrders(FOODS, base));
    expect(on.some((o) => o.items.filter((i) => i.food_name === "Turkey Sub").length === 2)).toBe(true);
    for (const o of on) {
      const counts = new Map<string, number>();
      for (const i of o.items) counts.set(i.food_name, (counts.get(i.food_name) ?? 0) + 1);
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
    }
    expect(doubles(solveOrders(FOODS, { ...base, allowDoubles: false }))).toHaveLength(0);

    const a = doubles(solveOrders(FOODS, { ...base, restaurant: "A" }));
    for (const o of a) {
      const dup = o.items.find((i, k) => o.items.findIndex((j) => j.food_name === i.food_name) !== k)!;
      expect(dup.variant_group).not.toBe("chicken bowl");
      expect(dup.category).not.toBe("set");
    }
  });

  it("only adds an extra (bare patty) on top of a main", () => {
    const foods = [
      item("M", "Side Salad", 40, 2, { category: "side" }),
      item("M", "Beef Patty", 250, 21, { category: "extra" }),
      item("M", "Cheeseburger", 300, 16),
    ];
    const r = solveOrders(
      foods,
      C({
        kcal: { min: 0, max: 2000 },
        protein: { mode: "off", min: 0, max: 0 },
        includeSauces: true,
        allowDoubles: false,
        perAnchor: 100,
        limit: 1000,
      }),
    );
    const sets = r.exact.map((o) => o.items.map((i) => i.food_name).sort().join("+"));
    expect(sets).not.toContain("Beef Patty+Side Salad");
    expect(sets).not.toContain("Beef Patty");
    expect(sets).toContain("Beef Patty+Cheeseburger");
  });

  it("sorts by the chosen mode", () => {
    const base = C({
      kcal: { min: 300, max: 900 },
      protein: { mode: "off", min: 0, max: 0 },
      allowClose: false,
      restaurant: "B",
      perAnchor: 100,
      limit: 1000,
    });
    const by = (sort: OrderConstraints["sort"], sortDir = NATURAL_DIR[sort]) =>
      solveOrders(FOODS, { ...base, sort, sortDir }).exact;
    const kc = by("kcal").map((o) => o.totals.kcal);
    expect(kc).toEqual([...kc].sort((a, b) => a - b));
    const pr = by("protein").map((o) => o.totals.protein);
    expect(pr).toEqual([...pr].sort((a, b) => b - a));
    const fa = by("fats").map((o) => o.totals.fats);
    expect(fa).toEqual([...fa].sort((a, b) => a - b));
    // Any metric either way round.
    const faDesc = by("fats", "desc").map((o) => o.totals.fats);
    expect(faDesc).toEqual([...faDesc].sort((a, b) => b - a));
    const caDesc = by("carbs", "desc").map((o) => o.totals.carbs);
    expect(caDesc).toEqual([...caDesc].sort((a, b) => b - a));
    const prAsc = by("protein", "asc").map((o) => o.totals.protein);
    expect(prAsc).toEqual([...prAsc].sort((a, b) => a - b));
    // Closest to goal: the 600 kcal centre of 300–900 wins.
    const fit = by("fit");
    const dist = fit.map((o) => Math.abs(o.totals.kcal - 600));
    expect(dist).toEqual([...dist].sort((a, b) => a - b));
  });

  it("scores a hand-picked order", () => {
    const c = C({ kcal: { min: 600, max: 800 }, protein: { mode: "min", min: 40, max: 0 } });
    const steak = FOODS.find((f) => f.food_name === "Steak Sub")!;
    const cookie = FOODS.find((f) => f.food_name === "Cookie")!;
    const o = orderFromItems([cookie, steak], c)!;
    expect(o.totals.kcal).toBe(720);
    expect(o.tier).toBe("close");
    expect(o.deviations.protein).toBe(-3);
    expect(o.items[0]!.food_name).toBe("Steak Sub");
    expect(orderFromItems([], c)).toBeNull();
  });

  it("pins: every order holds the pinned items, from their restaurant only", () => {
    const base = C({
      kcal: { min: 0, max: 2000 },
      protein: { mode: "off", min: 0, max: 0 },
      allowClose: false,
      perAnchor: 100,
      limit: 1000,
    });
    const r = solveOrders(FOODS, { ...base, pinned: ["A::Fries|", "A::Cola|"] });
    expect(r.exact.length).toBeGreaterThan(0);
    for (const o of r.exact) {
      expect(o.restaurant_name).toBe("A");
      const names = o.items.map((i) => i.food_name);
      expect(names).toContain("Fries");
      // Pinned drink comes along even with drinks switched off.
      expect(names).toContain("Cola");
    }
  });

  it("bans items and restaurants", () => {
    const base = C({
      kcal: { min: 0, max: 2000 },
      protein: { mode: "off", min: 0, max: 0 },
      perAnchor: 100,
      limit: 1000,
    });
    const all = (r: ReturnType<typeof solveOrders>) => [...r.exact, ...r.close];
    const noFries = all(solveOrders(FOODS, { ...base, banned: ["A::Fries|"] }));
    expect(noFries.length).toBeGreaterThan(0);
    expect(noFries.some((o) => o.items.some((i) => i.food_name === "Fries"))).toBe(false);
    // Every size of a banned dish goes.
    const noBowl = all(solveOrders(FOODS, { ...base, banned: ["A::Chicken Bowl|"] }));
    expect(noBowl.some((o) => o.items.some((i) => i.variant_group === "chicken bowl"))).toBe(false);
    const noB = all(solveOrders(FOODS, { ...base, bannedRestaurants: ["B"] }));
    expect(noB.length).toBeGreaterThan(0);
    expect(noB.some((o) => o.restaurant_name === "B")).toBe(false);
  });

  it("never pads an order with negligible items", () => {
    const foods = [...FOODS, item("B", "Jalapenos", 2, 0, { category: "side" })];
    const r = solveOrders(
      foods,
      C({ kcal: { min: 0, max: 2000 }, protein: { mode: "off", min: 0, max: 0 }, perAnchor: 100, limit: 1000 }),
    );
    expect([...r.exact, ...r.close].some((o) => o.items.some((i) => i.food_name === "Jalapenos"))).toBe(false);
  });

  it("builds 4–5 item orders and still finds every ≤3 item order", () => {
    const foods: OrderItem[] = [];
    for (let i = 0; i < 60; i++) foods.push(item("Z", `Bite ${i}`, 100 + i * 3, 6 + (i % 7)));
    const base = C({
      kcal: { min: 500, max: 700 },
      protein: { mode: "off", min: 0, max: 0 },
      allowClose: false,
      allowDoubles: false,
      perAnchor: 1e6,
      perRestaurant: 1e6,
      limit: 1e6,
    });
    const three = solveOrders(foods, { ...base, maxItems: 3 }).exact.map((o) => o.key);
    const five = solveOrders(foods, { ...base, maxItems: 5 });
    const keys = new Set(five.exact.map((o) => o.key));
    for (const k of three) expect(keys.has(k)).toBe(true);
    const sizes = new Set(five.exact.map((o) => o.items.length));
    expect(sizes.has(4)).toBe(true);
    expect(sizes.has(5)).toBe(true);
    for (const o of five.exact) expect(o.items.length).toBeLessThanOrEqual(5);
  });

  it("caps drinks at one and sauces / add-ons at two per order", () => {
    const foods = [
      item("D", "Burger", 400, 25),
      ...[1, 2, 3].map((i) => item("D", `Cola ${i}`, 60, 0, { category: "drink" })),
      ...[1, 2, 3].map((i) => item("D", `Dip ${i}`, 40, 0, { category: "sauce" })),
    ];
    const r = solveOrders(
      foods,
      C({
        kcal: { min: 0, max: 2000 },
        protein: { mode: "off", min: 0, max: 0 },
        maxItems: 5,
        includeDrinks: true,
        includeSauces: true,
        allowDoubles: false,
        perAnchor: 1000,
        perRestaurant: 1000,
        limit: 1000,
      }),
    );
    for (const o of [...r.exact, ...r.close]) {
      expect(o.items.filter((i) => i.category === "drink").length).toBeLessThanOrEqual(1);
      expect(o.items.filter((i) => i.category === "sauce").length).toBeLessThanOrEqual(2);
    }
    expect(r.exact.some((o) => o.items.length === 4)).toBe(true);
  });
});
