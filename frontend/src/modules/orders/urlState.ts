/*
 * Shareable links: the constraints (only what differs from the defaults) and,
 * optionally, one picked order live in the hash query, e.g.
 *   #/orders?kcal=500-700&p=min:45&r=McDonald%27s&sort=fit
 *   #/orders?...&at=KFC&o=Grander|&o=Frytki|Małe
 * Pins / bans: &pin=<itemKey>&ban=<itemKey>&xr=<restaurant>, each repeatable.
 */
import {
  DEFAULT_CONSTRAINTS,
  NATURAL_DIR,
  SORT_MODES,
  type BoundMode,
  type MacroBound,
  type OrderConstraints,
  type SortMode,
} from "./solver";

const MACRO_KEYS = [
  ["p", "protein"],
  ["c", "carbs"],
  ["f", "fats"],
] as const;

export interface SharedOrder {
  restaurant: string;
  /** itemId()s, a doubled item listed twice. */
  ids: string[];
}

function encodeBound(b: MacroBound): string {
  if (b.mode === "off") return "off";
  if (b.mode === "min") return `min:${b.min}`;
  if (b.mode === "max") return `max:${b.max}`;
  return `range:${b.min}-${b.max}`;
}

function decodeBound(raw: string, base: MacroBound): MacroBound {
  const [mode, val = ""] = raw.split(":");
  const nums = val.split("-").map(Number);
  const ok = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n >= 0;
  switch (mode as BoundMode) {
    case "off":
      return { ...base, mode: "off" };
    case "min":
      return ok(nums[0]) ? { ...base, mode: "min", min: nums[0] } : base;
    case "max":
      return ok(nums[0]) ? { ...base, mode: "max", max: nums[0] } : base;
    case "range":
      return ok(nums[0]) && ok(nums[1]) ? { mode: "range", min: nums[0], max: nums[1] } : base;
    default:
      return base;
  }
}

const sameBound = (a: MacroBound, b: MacroBound) => encodeBound(a) === encodeBound(b);

export function encodeState(c: OrderConstraints, order?: SharedOrder | null): string {
  const d = DEFAULT_CONSTRAINTS;
  const q = new URLSearchParams();
  if (c.kcal.min !== d.kcal.min || c.kcal.max !== d.kcal.max) q.set("kcal", `${c.kcal.min}-${c.kcal.max}`);
  for (const [short, key] of MACRO_KEYS) {
    if (!sameBound(c[key], d[key])) q.set(short, encodeBound(c[key]));
  }
  if (c.allowClose !== d.allowClose || c.kcalTol !== d.kcalTol || c.macroTol !== d.macroTol) {
    q.set("close", c.allowClose ? `${c.kcalTol},${c.macroTol}` : "off");
  }
  if (c.maxItems !== d.maxItems) q.set("n", String(c.maxItems));
  if (c.allowDoubles !== d.allowDoubles) q.set("dbl", c.allowDoubles ? "1" : "0");
  if (c.sort !== d.sort) q.set("sort", c.sort);
  if (c.sort !== "fit" && c.sortDir !== NATURAL_DIR[c.sort]) q.set("dir", c.sortDir);
  if (c.includeDrinks !== d.includeDrinks) q.set("drinks", c.includeDrinks ? "1" : "0");
  if (c.includeSauces !== d.includeSauces) q.set("extras", c.includeSauces ? "1" : "0");
  if (c.includeOutdated !== d.includeOutdated) q.set("old", c.includeOutdated ? "1" : "0");
  if (c.restaurant) q.set("r", c.restaurant);
  for (const k of c.pinned) q.append("pin", k);
  for (const k of c.banned) q.append("ban", k);
  for (const r of c.bannedRestaurants) q.append("xr", r);
  if (order) {
    q.set("at", order.restaurant);
    for (const id of order.ids) q.append("o", id);
  }
  const s = q.toString();
  return s ? `#/orders?${s}` : "#/orders";
}

/** Read a link's hash query; null when it carries no params. */
export function decodeState(
  hash: string,
): { constraints: OrderConstraints; order: SharedOrder | null } | null {
  const i = hash.indexOf("?");
  if (i < 0) return null;
  const q = new URLSearchParams(hash.slice(i + 1));
  if ([...q.keys()].length === 0) return null;

  // A link describes a whole search: start from the defaults, not from
  // whatever this browser last used.
  const c: OrderConstraints = { ...DEFAULT_CONSTRAINTS };
  const kcal = q.get("kcal")?.split("-").map(Number);
  if (kcal && kcal.length === 2 && kcal.every((n) => Number.isFinite(n) && n >= 0)) {
    c.kcal = { min: kcal[0]!, max: kcal[1]! };
  }
  for (const [short, key] of MACRO_KEYS) {
    const raw = q.get(short);
    if (raw) c[key] = decodeBound(raw, DEFAULT_CONSTRAINTS[key]);
  }
  const close = q.get("close");
  if (close === "off") c.allowClose = false;
  else if (close) {
    const [k, m] = close.split(",").map(Number);
    c.allowClose = true;
    if (Number.isFinite(k)) c.kcalTol = k!;
    if (Number.isFinite(m)) c.macroTol = m!;
  }
  const n = Number(q.get("n"));
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) c.maxItems = n;
  const flag = (k: string, cur: boolean) => (q.has(k) ? q.get(k) === "1" : cur);
  c.allowDoubles = flag("dbl", c.allowDoubles);
  c.includeDrinks = flag("drinks", c.includeDrinks);
  c.includeSauces = flag("extras", c.includeSauces);
  c.includeOutdated = flag("old", c.includeOutdated);
  const sort = q.get("sort");
  if (sort && (SORT_MODES as readonly string[]).includes(sort)) c.sort = sort as SortMode;
  const dir = q.get("dir");
  c.sortDir = dir === "asc" || dir === "desc" ? dir : NATURAL_DIR[c.sort];
  c.restaurant = q.get("r") || null;
  c.pinned = q.getAll("pin").filter(Boolean);
  c.banned = q.getAll("ban").filter(Boolean);
  c.bannedRestaurants = q.getAll("xr").filter(Boolean);

  const at = q.get("at");
  const ids = q.getAll("o");
  const order = at && ids.length > 0 ? { restaurant: at, ids } : null;
  return { constraints: c, order };
}
