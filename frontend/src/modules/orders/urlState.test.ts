import { describe, expect, it } from "vitest";

import { DEFAULT_CONSTRAINTS, type OrderConstraints } from "./solver";
import { decodeState, encodeState } from "./urlState";

describe("urlState", () => {
  it("keeps the default search link bare", () => {
    expect(encodeState(DEFAULT_CONSTRAINTS)).toBe("#/orders");
    expect(decodeState("#/orders")).toBeNull();
  });

  it("round-trips constraints and a picked order", () => {
    const c: OrderConstraints = {
      ...DEFAULT_CONSTRAINTS,
      kcal: { min: 500, max: 650 },
      protein: { mode: "range", min: 40, max: 55 },
      fats: { mode: "max", min: 0, max: 20 },
      allowClose: false,
      maxItems: 5,
      allowDoubles: false,
      sort: "fats",
      sortDir: "desc",
      includeSauces: true,
      restaurant: "McDonald's",
      pinned: ["McDonald's::Big Mac®|"],
      banned: ["McDonald's::Frytki Małe|", "McDonald's::Sałatka|"],
      bannedRestaurants: ["KFC"],
    };
    const order = { restaurant: "McDonald's", ids: ["Hamburger|", "Hamburger|", "Frytki Małe|"] };
    const hash = encodeState(c, order);
    expect(hash).toMatch(/^#\/orders\?/);
    const back = decodeState(hash)!;
    expect(back.constraints).toEqual(c);
    expect(back.order).toEqual(order);
  });

  it("ignores junk values", () => {
    const back = decodeState("#/orders?kcal=abc&p=range:x&n=7&sort=nope&r=")!;
    expect(back.constraints).toEqual(DEFAULT_CONSTRAINTS);
    expect(back.order).toBeNull();
  });
});
