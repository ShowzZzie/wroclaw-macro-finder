/*
 * Order Builder solver — pure, deterministic, no I/O.
 *
 * Enumerates combinations of 1..maxItems items from a single restaurant (an
 * item with no size variants may appear twice), keeps those whose totals sit inside the requested bounds
 * ("exact") or within a tolerance of them ("close"), ranks them and returns a
 * diversified top list. Same input (in any order) → same output.
 */

export type Category = "main" | "side" | "snack" | "dessert" | "drink" | "sauce" | "extra" | "set";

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
  /** Protein/fat are our estimates, not the chain's figures (UI badge only). */
  estimated?: boolean;
}

export type MacroKey = "protein" | "carbs" | "fats";
export type Dim = "kcal" | MacroKey;
export type BoundMode = "off" | "min" | "max" | "range";

/** How results are ordered within each tier. */
export type SortMode = "density" | "fit" | "protein" | "kcal" | "fats" | "carbs";
export type SortDir = "asc" | "desc";

/** The direction a metric starts in when picked: more protein, less of the rest. */
export const NATURAL_DIR: Record<SortMode, SortDir> = {
  density: "desc",
  fit: "asc",
  protein: "desc",
  kcal: "asc",
  fats: "asc",
  carbs: "asc",
};

export const SORT_MODES: readonly SortMode[] = [
  "density",
  "fit",
  "protein",
  "kcal",
  "fats",
  "carbs",
];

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
  maxItems: 1 | 2 | 3 | 4 | 5;
  /** Allow the same item twice (only items that come in a single size). */
  allowDoubles: boolean;
  sort: SortMode;
  /** "desc" = highest first. Ignored for "fit" (closest is always first). */
  sortDir: SortDir;
  includeDrinks: boolean;
  includeSauces: boolean;
  /** Also build orders from items dropped from the chain's current source. */
  includeOutdated: boolean;
  /** null = every restaurant (each order still comes from one). */
  restaurant: string | null;
  /** itemKey()s every order must contain (orders then come only from their restaurants). */
  pinned: string[];
  /** itemKey()s never used. */
  banned: string[];
  /** Restaurants never used. */
  bannedRestaurants: string[];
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
  allowDoubles: true,
  sort: "density",
  sortDir: "desc",
  includeDrinks: false,
  includeSauces: false,
  includeOutdated: false,
  restaurant: null,
  pinned: [],
  banned: [],
  bannedRestaurants: [],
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

/** Globally unique item key: restaurant + itemId. */
export function itemKey(f: OrderItem): string {
  return `${f.restaurant_name}::${itemId(f)}`;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareItems(a: OrderItem, b: OrderItem): number {
  return a.kcal - b.kcal || compareStr(itemId(a), itemId(b));
}

/**
 * Below this an item can't change an order's macros, only pad it: "Big Mac +
 * jalapeños" would crowd out real alternatives. Still pinnable by hand.
 */
export const NEGLIGIBLE_KCAL = 15;

/** Per-order caps: one drink, two sauces / add-ons. */
const MAX_DRINKS = 1;
const MAX_CONDIMENTS = 2;

function isEligible(f: OrderItem, c: OrderConstraints): boolean {
  if (f.macro_suspect || !(f.kcal >= NEGLIGIBLE_KCAL)) return false;
  if (f.outdated && !c.includeOutdated) return false;
  if (f.category === "drink" && !c.includeDrinks) return false;
  if ((f.category === "sauce" || f.category === "extra") && !c.includeSauces) return false;
  return true;
}

/** Drinks, sauces and add-ons can ride along, but never make an order alone. */
function isSubstantial(f: OrderItem): boolean {
  return f.category !== "drink" && f.category !== "sauce" && f.category !== "extra";
}

const DOUBLE_OK: ReadonlySet<Category> = new Set<Category>([
  "main",
  "side",
  "snack",
  "dessert",
  "extra",
]);

/* ── Shortlist for big orders ───────────────────────────────── */

/**
 * 4–5 item orders explode combinatorially (100M+ combos with drinks and
 * sauces on). Above 3 items, each restaurant's search runs over its most
 * promising items only: the best by the sort's per-kcal measure, with
 * separate small quotas for drinks and sauces / add-ons. Pins always stay.
 */
const SHORTLIST = { food: 36, drink: 6, condiment: 8 } as const;

function shortlist(
  items: readonly OrderItem[],
  c: OrderConstraints,
  pinned: ReadonlySet<string>,
): OrderItem[] {
  // Per-kcal share of the sorted macro, in the sorted direction; kcal and
  // "closest" sorts fall back to protein density.
  const dir = (c.sortDir ?? NATURAL_DIR[c.sort]) === "desc" ? 1 : -1;
  const macro: MacroKey =
    c.sort === "fats" || c.sort === "carbs" || c.sort === "protein" ? c.sort : "protein";
  const sign = c.sort === "fats" || c.sort === "carbs" || c.sort === "protein" ? dir : 1;
  const score = (f: OrderItem): number => (sign * f[macro]) / f.kcal;
  const bucketOf = (f: OrderItem): keyof typeof SHORTLIST =>
    f.category === "drink"
      ? "drink"
      : f.category === "sauce" || f.category === "extra"
        ? "condiment"
        : "food";
  const buckets: Record<keyof typeof SHORTLIST, OrderItem[]> = {
    food: [],
    drink: [],
    condiment: [],
  };
  const keep: OrderItem[] = [];
  for (const f of items) {
    if (pinned.has(itemKey(f))) keep.push(f);
    else buckets[bucketOf(f)].push(f);
  }
  for (const b of Object.keys(buckets) as (keyof typeof SHORTLIST)[]) {
    const ranked = buckets[b].sort(
      (x, y) => score(y) - score(x) || compareStr(itemKey(x), itemKey(y)),
    );
    keep.push(...ranked.slice(0, SHORTLIST[b]));
  }
  return keep;
}

/* ── Ranking ────────────────────────────────────────────────── */

interface Candidate {
  /** Items in pick order (kcal ascending; the anchor is last). */
  picked: OrderItem[];
  totals: OrderTotals;
  p100: number;
  /** Distance from the targets: 0 = dead centre of every range. */
  fit: number;
  key: string;
}

type Ranker = (a: Candidate, b: Candidate) => number;

/** Primary key per sort mode; ties fall back to fewer items, fit, density. */
function makeRanker(sort: SortMode, dir: SortDir): Ranker {
  const value: Record<Exclude<SortMode, "fit">, (x: Candidate) => number> = {
    density: (x) => x.p100,
    protein: (x) => x.totals.protein,
    kcal: (x) => x.totals.kcal,
    fats: (x) => x.totals.fats,
    carbs: (x) => x.totals.carbs,
  };
  const sign = dir === "desc" ? -1 : 1;
  const primary: (a: Candidate, b: Candidate) => number =
    sort === "fit"
      ? // Coarse buckets: 698 vs 700 kcal is a tie, so a 2 kcal jalapeño
        // padding an order towards the centre never beats the cleaner order.
        (a, b) => Math.round(a.fit * 20) - Math.round(b.fit * 20)
      : (a, b) => sign * (value[sort](a) - value[sort](b));
  return (a, b) =>
    primary(a, b) ||
    a.picked.length - b.picked.length ||
    a.fit - b.fit ||
    b.p100 - a.p100 ||
    compareStr(a.key, b.key);
}

/** Keep `arr` sorted by rank, at most `cap` long. */
function insertCapped(arr: Candidate[], cand: Candidate, cap: number, rank: Ranker): void {
  if (arr.length >= cap && rank(cand, arr[arr.length - 1]!) >= 0) return;
  let i = arr.length;
  while (i > 0 && rank(cand, arr[i - 1]!) < 0) i--;
  arr.splice(i, 0, cand);
  if (arr.length > cap) arr.pop();
}

/* ── Solver ─────────────────────────────────────────────────── */

export function solveOrders(foods: readonly OrderItem[], c: OrderConstraints): SolveResult {
  const sort = c.sort ?? "density";
  const rank = makeRanker(sort, c.sortDir ?? NATURAL_DIR[sort]);
  const infeasible = infeasibilityReason(c);
  if (infeasible) {
    return { exact: [], close: [], scanned: 0, infeasibleReason: infeasible };
  }

  const bounds = makeBounds(c);
  const kcalCeiling = bounds.kcal.hi + bounds.kcal.tol;
  const macroCeil = {
    protein: bounds.protein.hi + bounds.protein.tol,
    carbs: bounds.carbs.hi + bounds.carbs.tol,
    fats: bounds.fats.hi + bounds.fats.tol,
  };

  const pinned = new Set(c.pinned ?? []);
  const banned = new Set(c.banned ?? []);
  const bannedRestaurants = new Set(c.bannedRestaurants ?? []);
  // With pins, only the pinned items' restaurants can build orders.
  const pinnedRestaurants = new Set<string>();
  for (const f of foods) if (pinned.has(itemKey(f))) pinnedRestaurants.add(f.restaurant_name);
  // Banning one size bans the dish: "never fries" means no fries of any size.
  const bannedGroups = new Set<string>();
  for (const f of foods) {
    if (banned.has(itemKey(f))) bannedGroups.add(`${f.restaurant_name}::${f.variant_group}`);
  }

  // Group eligible items by restaurant.
  const byRestaurant = new Map<string, OrderItem[]>();
  for (const f of foods) {
    if (c.restaurant != null && f.restaurant_name !== c.restaurant) continue;
    if (bannedRestaurants.has(f.restaurant_name)) continue;
    if (pinned.size > 0 && !pinnedRestaurants.has(f.restaurant_name)) continue;
    const key = itemKey(f);
    if (bannedGroups.has(`${f.restaurant_name}::${f.variant_group}`) && !pinned.has(key)) continue;
    // A pinned item was picked by hand: the drink / outdated toggles don't apply.
    if (!pinned.has(key) && !isEligible(f, c)) continue;
    let list = byRestaurant.get(f.restaurant_name);
    if (!list) byRestaurant.set(f.restaurant_name, (list = []));
    list.push(f);
  }

  const restaurants = [...byRestaurant.keys()].sort(compareStr);
  type Ranked = { cand: Candidate; restaurant: string };
  const allExact: Ranked[] = [];
  const allClose: Ranked[] = [];
  let scanned = 0;

  for (const restaurant of restaurants) {
    // An item may be doubled only if it has no size variants on the menu
    // (2× small fries is really a large fries; 2× 4 strips is the 8 strips).
    const groupSize = new Map<string, number>();
    for (const f of foods) {
      if (f.restaurant_name !== restaurant) continue;
      groupSize.set(f.variant_group, (groupSize.get(f.variant_group) ?? 0) + 1);
    }
    // Per anchor (the highest-kcal item), the best few per tier.
    const exactByAnchor = new Map<string, Candidate[]>();
    const closeByAnchor = new Map<string, Candidate[]>();

    /** Every combination of minLen..maxLen picks from `items`. */
    const search = (pool: readonly OrderItem[], minLen: number, maxLen: number) => {
      const items = pool.slice().sort(compareItems);
      const ids = items.map(itemId);
      const n = items.length;
      const isPinned = items.map((f) => pinned.has(itemKey(f)));
      const pinsHere = isPinned.filter(Boolean).length;
      const canDouble = items.map(
        (f) => c.allowDoubles && DOUBLE_OK.has(f.category) && groupSize.get(f.variant_group) === 1,
      );
      const path: number[] = [];
      const groups: string[] = [];
      let sets = 0;
      let mains = 0;
      let extras = 0;
      let substantial = 0;
      let pinsIn = 0;
      let drinks = 0;
      let condiments = 0;

      const evaluate = (k: number, p: number, cb: number, fa: number) => {
        scanned++;
        if (path.length < minLen) return;
        if (pinsIn < pinsHere) return;
        if (substantial === 0) return;
        // An add-on (extra patty, bacon) goes on a burger, not next to fries.
        if (extras > 0 && mains === 0) return;
        const totals: OrderTotals = { kcal: k, protein: p, carbs: cb, fats: fa };
        let close = false;
        for (const d of DIMS) {
          const dev = deviation(totals[d], bounds[d]);
          if (dev === 0) continue;
          if (Math.abs(dev) > bounds[d].tol) return;
          close = true;
        }
        const cand: Candidate = {
          picked: path.map((i) => items[i]!),
          totals,
          p100: Math.round((p / k) * 100 * 1e6) / 1e6,
          fit: fitScore(totals, bounds),
          key: `${restaurant}::${path
            .map((i) => ids[i])
            .sort(compareStr)
            .join(" + ")}`,
        };
        const anchor = ids[path[path.length - 1]!]!;
        const bucket = close ? closeByAnchor : exactByAnchor;
        let arr = bucket.get(anchor);
        if (!arr) bucket.set(anchor, (arr = []));
        insertCapped(arr, cand, c.perAnchor, rank);
      };

      // Fractional-knapsack bound for macro minimums: with `budget` kcal left,
      // the best a dim can still gain is budget × the densest remaining item
      // (and no more than slots × the richest one). Suffix maxima over the
      // kcal-sorted items make that O(1) per node.
      const MACROS: readonly MacroKey[] = ["protein", "carbs", "fats"];
      const need = MACROS.filter((d) => Number.isFinite(bounds[d].lo)).map((d) => {
        const dens = new Float64Array(n + 1);
        const most = new Float64Array(n + 1);
        for (let i = n - 1; i >= 0; i--) {
          const v = items[i]![d];
          dens[i] = Math.max(dens[i + 1]!, v / items[i]!.kcal);
          most[i] = Math.max(most[i + 1]!, v);
        }
        return { d, floor: bounds[d].lo - bounds[d].tol, dens, most };
      });
      const hopeless = (start: number, k: number, totals: Record<MacroKey, number>) => {
        const slots = maxLen - path.length;
        const budget = kcalCeiling - k;
        for (const { d, floor, dens, most } of need) {
          const gain = Math.min(budget * dens[start]!, slots * most[start]!);
          if (totals[d] + gain < floor) return true;
        }
        return false;
      };

      const dfs = (start: number, k: number, p: number, cb: number, fa: number) => {
        if (need.length > 0 && hopeless(start, k, { protein: p, carbs: cb, fats: fa })) return;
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
          if (groups.includes(it.variant_group)) {
            // Only a straight repeat of the previous pick (path is non-decreasing),
            // and at most twice.
            const last = path.length - 1;
            const repeat = path[last] === i && path[last - 1] !== i;
            if (!repeat || !canDouble[i]) continue;
          }
          const isSet = it.category === "set";
          const isMain = it.category === "main";
          const isExtra = it.category === "extra";
          // A set meal stands alone: no second set, no extra main alongside it.
          if (isSet && (sets > 0 || mains > 0)) continue;
          if (isMain && sets > 0) continue;
          // Real orders carry one drink and a couple of dips at most; this also
          // keeps 4–5 item searches fast (807 drinks would multiply everything).
          const isDrink = it.category === "drink";
          const isCondiment = it.category === "sauce" || it.category === "extra";
          if (isDrink && drinks >= MAX_DRINKS) continue;
          if (isCondiment && condiments >= MAX_CONDIMENTS) continue;

          path.push(i);
          groups.push(it.variant_group);
          if (isSet) sets++;
          if (isMain) mains++;
          if (isExtra) extras++;
          if (isDrink) drinks++;
          if (isCondiment) condiments++;
          if (isSubstantial(it)) substantial++;
          // Count each pinned item once (a doubled pin is still one pin).
          const newPin = isPinned[i] && path[path.length - 2] !== i;
          if (newPin) pinsIn++;

          evaluate(nk, np, ncb, nfa);
          if (path.length < maxLen) dfs(canDouble[i] ? i : i + 1, nk, np, ncb, nfa);

          path.pop();
          groups.pop();
          if (isSet) sets--;
          if (isMain) mains--;
          if (isExtra) extras--;
          if (isDrink) drinks--;
          if (isCondiment) condiments--;
          if (isSubstantial(it)) substantial--;
          if (newPin) pinsIn--;
        }
      };
      dfs(0, 0, 0, 0, 0);
    };

    const all = byRestaurant.get(restaurant)!;
    // Up to 3 items: the whole menu. 4–5 items: a shortlist (see shortlist()).
    search(all, 1, Math.min(c.maxItems, 3));
    if (c.maxItems >= 4) search(shortlist(all, c, pinned), 4, c.maxItems);

    const finish = (bucket: Map<string, Candidate[]>): Ranked[] => {
      const flat = [...bucket.values()].flat().sort(rank);
      const capped = c.restaurant == null ? flat.slice(0, c.perRestaurant) : flat;
      return capped.map((cand) => ({ cand, restaurant }));
    };
    allExact.push(...finish(exactByAnchor));
    allClose.push(...finish(closeByAnchor));
  }

  const top = (list: Ranked[], tier: Tier): Order[] =>
    list
      .sort((a, b) => rank(a.cand, b.cand))
      .slice(0, c.limit)
      .map((r) => toOrder(r.cand, r.restaurant, tier, bounds));

  return {
    exact: top(allExact, "exact"),
    close: top(allClose, "close"),
    scanned,
    infeasibleReason: null,
  };
}

function makeBounds(c: OrderConstraints): Record<Dim, Bound> {
  const kcalTol = c.allowClose ? c.kcalTol : 0;
  const macroTol = c.allowClose ? c.macroTol : 0;
  return {
    kcal: {
      lo: Math.min(c.kcal.min, c.kcal.max),
      hi: Math.max(c.kcal.min, c.kcal.max),
      tol: kcalTol,
    },
    protein: macroBound(c.protein, macroTol),
    carbs: macroBound(c.carbs, macroTol),
    fats: macroBound(c.fats, macroTol),
  };
}

/**
 * How far an order sits from the targets. Inside a range: distance from its
 * centre as a fraction of its width. A one-sided bound (min / max) costs
 * nothing once met. Outside any bound: 1 + the miss as a fraction of the
 * tolerance, so every near miss ranks behind every exact match.
 */
function fitScore(t: OrderTotals, bounds: Record<Dim, Bound>): number {
  let s = 0;
  for (const d of DIMS) {
    const b = bounds[d];
    const dev = deviation(t[d], b);
    if (dev !== 0) {
      s += 1 + Math.abs(dev) / Math.max(b.tol, 1);
    } else if (Number.isFinite(b.lo) && Number.isFinite(b.hi)) {
      s += Math.abs(t[d] - (b.lo + b.hi) / 2) / Math.max(b.hi - b.lo, 1);
    }
  }
  return Math.round(s * 1e6) / 1e6;
}

/**
 * Build an order from a hand-picked list of items (a shared link), scored
 * against the constraints: "exact" when every bound is met, else "close" with
 * the misses in `deviations`. Null for an empty list.
 */
export function orderFromItems(items: readonly OrderItem[], c: OrderConstraints): Order | null {
  if (items.length === 0) return null;
  const restaurant = items[0]!.restaurant_name;
  const totals: OrderTotals = { kcal: 0, protein: 0, carbs: 0, fats: 0 };
  for (const it of items) {
    totals.kcal += it.kcal;
    totals.protein += it.protein;
    totals.carbs += it.carbs;
    totals.fats += it.fats;
  }
  const bounds = makeBounds({ ...c, allowClose: false });
  const sorted = items.slice().sort(compareItems);
  const ids = sorted.map(itemId);
  const cand: Candidate = {
    picked: sorted,
    totals,
    p100: totals.kcal > 0 ? (totals.protein / totals.kcal) * 100 : 0,
    fit: fitScore(totals, bounds),
    key: `${restaurant}::${ids.slice().sort(compareStr).join(" + ")}`,
  };
  const exact = DIMS.every((d) => deviation(totals[d], bounds[d]) === 0);
  return toOrder(cand, restaurant, exact ? "exact" : "close", bounds);
}

function toOrder(
  cand: Candidate,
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
  const orderItems = cand.picked.slice().reverse();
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
