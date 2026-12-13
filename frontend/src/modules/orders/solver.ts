/*
 * Order Builder solver — pure, deterministic, no I/O.
 *
 * Enumerates combinations of 1..maxItems distinct items from a single
 * restaurant, keeps those whose totals sit inside the requested bounds
 * ("exact") or within a tolerance of them ("close"), ranks them and returns a
 * diversified top list. Same input (in any order) → same output.
 */

export type Category =
  | "main"
  | "side"
  | "snack"
  | "dessert"
  | "drink"
  | "sauce"
  | "set";

export interface OrderItem {
  restaurant_name: string;
  food_name: string;
  size: string | null;
  kcal: number;
  protein: number;
  fats: number;
  carbs: number;
  category: Category;
  variant_group: string;
  macro_suspect: boolean;
  /** No longer in the chain's current nutrition source (likely off the menu). */
  outdated: boolean;
}

export type MacroKey = "protein" | "carbs" | "fats";
export type Dim = "kcal" | MacroKey;
export type BoundMode = "off" | "min" | "max" | "range";

export interface MacroBound {
  mode: BoundMode;
  min: number;
  max: number;
}

export interface OrderConstraints {
  kcal: { min: number; max: number };
  protein: MacroBound;
  carbs: MacroBound;
  fats: MacroBound;
  /** Also return near misses within the tolerances below. */
  allowClose: boolean;
  kcalTol: number;
  macroTol: number;
  maxItems: 1 | 2 | 3;
  includeDrinks: boolean;
  includeSauces: boolean;
  /** Also build orders from items dropped from the chain's current source. */
  includeOutdated: boolean;
  /** null = every restaurant (each order still comes from one). */
  restaurant: string | null;
  /** Max orders returned per tier. */
  limit: number;
  /** Max orders sharing the same anchor (highest-kcal) item. */
  perAnchor: number;
  /** Max orders per restaurant when restaurant = null. */
  perRestaurant: number;
}

export const DEFAULT_CONSTRAINTS: OrderConstraints = {
  kcal: { min: 600, max: 800 },
  protein: { mode: "min", min: 40, max: 80 },
  carbs: { mode: "off", min: 0, max: 100 },
  fats: { mode: "off", min: 0, max: 40 },
  allowClose: true,
  kcalTol: 75,
  macroTol: 5,
  maxItems: 3,
  includeDrinks: false,
  includeSauces: false,
  includeOutdated: false,
  restaurant: null,
  limit: 30,
  perAnchor: 2,
  perRestaurant: 6,
};

export interface OrderTotals {
  kcal: number;
  protein: number;
  carbs: number;
  fats: number;
}

export type Tier = "exact" | "close";

export interface Order {
  key: string;
  restaurant_name: string;
  items: OrderItem[];
  totals: OrderTotals;
  proteinPer100: number;
  tier: Tier;
  /** Signed distance outside the bound, only for dimensions that miss it. */
  deviations: Partial<Record<Dim, number>>;
}

export interface SolveResult {
  exact: Order[];
  close: Order[];
  /** Combinations evaluated (for diagnostics). */
  scanned: number;
  /** Set when the constraints cannot be met by any order at all. */
  infeasibleReason: string | null;
}

/* ── Bounds ─────────────────────────────────────────────────── */

interface Bound {
  lo: number;
  hi: number;
  tol: number;
}

function macroBound(b: MacroBound, tol: number): Bound {
  switch (b.mode) {
    case "off":
      return { lo: -Infinity, hi: Infinity, tol: 0 };
    case "min":
      return { lo: b.min, hi: Infinity, tol };
    case "max":
      return { lo: -Infinity, hi: b.max, tol };
    case "range":
      return { lo: Math.min(b.min, b.max), hi: Math.max(b.min, b.max), tol };
  }
}

/** Signed amount outside [lo, hi]; 0 when inside. */
function deviation(v: number, b: Bound): number {
  if (v < b.lo) return v - b.lo;
  if (v > b.hi) return v - b.hi;
  return 0;
}

const DIMS: readonly Dim[] = ["kcal", "protein", "carbs", "fats"];

/**
 * The cheapest possible kcal for the macro minimums alone (Atwater factors).
 * If that already exceeds the kcal ceiling, nothing can ever match.
 */
export function infeasibilityReason(c: OrderConstraints): string | null {
  const minOf = (b: MacroBound) =>
    b.mode === "min" ? b.min : b.mode === "range" ? Math.min(b.min, b.max) : 0;
  const minP = minOf(c.protein);
  const minC = minOf(c.carbs);
  const minF = minOf(c.fats);
  const implied = 4 * minP + 4 * minC + 9 * minF;
  const ceiling = c.kcal.max + (c.allowClose ? c.kcalTol : 0);
  if (implied > ceiling) {
    return (
      `The macro minimums alone need at least ${Math.round(implied)} kcal ` +
      `(4×protein + 4×carbs + 9×fat), above the ${Math.round(ceiling)} kcal ceiling.`
    );
  }
  return null;
}

/* ── Item preparation ───────────────────────────────────────── */

export function itemId(f: OrderItem): string {
  return `${f.food_name}|${f.size ?? ""}`;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareItems(a: OrderItem, b: OrderItem): number {
  return a.kcal - b.kcal || compareStr(itemId(a), itemId(b));
}

function isEligible(f: OrderItem, c: OrderConstraints): boolean {
  if (f.macro_suspect || !(f.kcal > 0)) return false;
  if (f.outdated && !c.includeOutdated) return false;
  if (f.category === "drink" && !c.includeDrinks) return false;
  if (f.category === "sauce" && !c.includeSauces) return false;
  return true;
}

/** Drinks and sauces can ride along, but never make an order on their own. */
function isSubstantial(f: OrderItem): boolean {
  return f.category !== "drink" && f.category !== "sauce";
}

/* ── Ranking ────────────────────────────────────────────────── */

interface Candidate {
  idx: number[];
  totals: OrderTotals;
  p100: number;
  centre: number;
  key: string;
}

function rank(a: Candidate, b: Candidate): number {
  return (
    b.p100 - a.p100 ||
    a.idx.length - b.idx.length ||
    a.centre - b.centre ||
    compareStr(a.key, b.key)
  );
}

/** Keep `arr` sorted by rank, at most `cap` long. */
function insertCapped(arr: Candidate[], cand: Candidate, cap: number): void {
  if (arr.length >= cap && rank(cand, arr[arr.length - 1]!) >= 0) return;
  let i = arr.length;
  while (i > 0 && rank(cand, arr[i - 1]!) < 0) i--;
  arr.splice(i, 0, cand);
  if (arr.length > cap) arr.pop();
}

/* ── Solver ─────────────────────────────────────────────────── */

export function solveOrders(
  foods: readonly OrderItem[],
  c: OrderConstraints,
): SolveResult {
  const infeasible = infeasibilityReason(c);
  if (infeasible) {
    return { exact: [], close: [], scanned: 0, infeasibleReason: infeasible };
  }

  const kcalTol = c.allowClose ? c.kcalTol : 0;
  const macroTol = c.allowClose ? c.macroTol : 0;
  const bounds: Record<Dim, Bound> = {
    kcal: {
      lo: Math.min(c.kcal.min, c.kcal.max),
      hi: Math.max(c.kcal.min, c.kcal.max),
      tol: kcalTol,
    },
    protein: macroBound(c.protein, macroTol),
    carbs: macroBound(c.carbs, macroTol),
    fats: macroBound(c.fats, macroTol),
  };
  const kcalCeiling = bounds.kcal.hi + bounds.kcal.tol;
  const macroCeil = {
    protein: bounds.protein.hi + bounds.protein.tol,
    carbs: bounds.carbs.hi + bounds.carbs.tol,
    fats: bounds.fats.hi + bounds.fats.tol,
  };

  // Group eligible items by restaurant.
  const byRestaurant = new Map<string, OrderItem[]>();
  for (const f of foods) {
    if (c.restaurant != null && f.restaurant_name !== c.restaurant) continue;
    if (!isEligible(f, c)) continue;
    let list = byRestaurant.get(f.restaurant_name);
    if (!list) byRestaurant.set(f.restaurant_name, (list = []));
    list.push(f);
  }

  const restaurants = [...byRestaurant.keys()].sort(compareStr);
  type Ranked = { cand: Candidate; items: OrderItem[]; restaurant: string };
  const allExact: Ranked[] = [];
  const allClose: Ranked[] = [];
  let scanned = 0;

  for (const restaurant of restaurants) {
    const items = byRestaurant.get(restaurant)!.slice().sort(compareItems);
    const ids = items.map(itemId);
    const n = items.length;
    // Per anchor (last = highest-kcal index), the best few per tier.
    const exactByAnchor = new Map<number, Candidate[]>();
    const closeByAnchor = new Map<number, Candidate[]>();

    const path: number[] = [];
    const groups: string[] = [];
    let sets = 0;
    let mains = 0;
    let substantial = 0;

    const evaluate = (k: number, p: number, cb: number, fa: number) => {
      scanned++;
      if (substantial === 0) return;
      const totals: OrderTotals = { kcal: k, protein: p, carbs: cb, fats: fa };
      let close = false;
      for (const d of DIMS) {
        const dev = deviation(totals[d], bounds[d]);
        if (dev === 0) continue;
        if (Math.abs(dev) > bounds[d].tol) return;
        close = true;
      }
      let centre = 0;
      for (const d of DIMS) {
        const b = bounds[d];
        if (Number.isFinite(b.lo) && Number.isFinite(b.hi)) {
          centre += Math.abs(totals[d] - (b.lo + b.hi) / 2) / Math.max(b.hi - b.lo, 1);
        }
      }
      const idx = path.slice();
      const cand: Candidate = {
        idx,
        totals,
        p100: Math.round((p / k) * 100 * 1e6) / 1e6,
        centre: Math.round(centre * 1e6) / 1e6,
        key: `${restaurant}::${idx.map((i) => ids[i]).sort(compareStr).join(" + ")}`,
      };
      const anchor = idx[idx.length - 1]!;
      const bucket = close ? closeByAnchor : exactByAnchor;
      let arr = bucket.get(anchor);
      if (!arr) bucket.set(anchor, (arr = []));
      insertCapped(arr, cand, c.perAnchor);
    };

    const dfs = (start: number, k: number, p: number, cb: number, fa: number) => {
      for (let i = start; i < n; i++) {
        const it = items[i]!;
        const nk = k + it.kcal;
        // Items are sorted by kcal: every later one overshoots as well.
        if (nk > kcalCeiling) break;
        const np = p + it.protein;
        const ncb = cb + it.carbs;
        const nfa = fa + it.fats;
        if (np > macroCeil.protein || ncb > macroCeil.carbs || nfa > macroCeil.fats) {
          continue;
        }
        if (groups.includes(it.variant_group)) continue;
        const isSet = it.category === "set";
        const isMain = it.category === "main";
        // A set meal stands alone: no second set, no extra main alongside it.
        if (isSet && (sets > 0 || mains > 0)) continue;
        if (isMain && sets > 0) continue;

        path.push(i);
        groups.push(it.variant_group);
        if (isSet) sets++;
        if (isMain) mains++;
        if (isSubstantial(it)) substantial++;

        evaluate(nk, np, ncb, nfa);
        if (path.length < c.maxItems) dfs(i + 1, nk, np, ncb, nfa);

        path.pop();
        groups.pop();
        if (isSet) sets--;
        if (isMain) mains--;
        if (isSubstantial(it)) substantial--;
      }
    };
    dfs(0, 0, 0, 0, 0);

    const finish = (bucket: Map<number, Candidate[]>): Ranked[] => {
      const flat = [...bucket.values()].flat().sort(rank);
      const capped = c.restaurant == null ? flat.slice(0, c.perRestaurant) : flat;
      return capped.map((cand) => ({ cand, items, restaurant }));
    };
    allExact.push(...finish(exactByAnchor));
    allClose.push(...finish(closeByAnchor));
  }

  const top = (list: Ranked[], tier: Tier): Order[] =>
    list
      .sort((a, b) => rank(a.cand, b.cand))
      .slice(0, c.limit)
      .map((r) => toOrder(r.cand, r.items, r.restaurant, tier, bounds));

  return {
    exact: top(allExact, "exact"),
    close: top(allClose, "close"),
    scanned,
    infeasibleReason: null,
  };
}

function toOrder(
  cand: Candidate,
  items: OrderItem[],
  restaurant: string,
  tier: Tier,
  bounds: Record<Dim, Bound>,
): Order {
  const deviations: Partial<Record<Dim, number>> = {};
  for (const d of DIMS) {
    const dev = deviation(cand.totals[d], bounds[d]);
    if (dev !== 0) deviations[d] = Math.round(dev * 10) / 10;
  }
  // Present items biggest-first (the anchor leads).
  const orderItems = cand.idx.map((i) => items[i]!).reverse();
  return {
    key: cand.key,
    restaurant_name: restaurant,
    items: orderItems,
    totals: roundTotals(cand.totals),
    proteinPer100: Math.round(cand.p100 * 100) / 100,
    tier,
    deviations,
  };
}

function roundTotals(t: OrderTotals): OrderTotals {
  const r = (v: number) => Math.round(v * 10) / 10;
  return { kcal: r(t.kcal), protein: r(t.protein), carbs: r(t.carbs), fats: r(t.fats) };
}
