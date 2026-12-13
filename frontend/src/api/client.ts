export type SortKey = "protein_ratio" | "protein" | "fats" | "carbs" | "kcal";
export type SortDir = "asc" | "desc";

export interface FoodSearchResult {
  restaurant_name: string;
  food_name: string;
  size: string | null;
  kcal: number;
  protein: number;
  fats: number;
  carbs: number;
  protein_per_100_kcal: number;
  /** No longer in the chain's current nutrition source (likely off the menu). */
  outdated: boolean;
  /** Protein/fat are our estimates (chain publishes only kcal + carbs). */
  estimated: boolean;
}

export interface Restaurant {
  id: number;
  name: string;
}

export interface SearchParams {
  /** 0 = no cap */
  max_kcal: number;
  min_protein: number;
  /** null = no cap */
  max_protein?: number | null;
  min_fats?: number;
  /** null = no cap */
  max_fats?: number | null;
  min_carbs?: number;
  /** null = no cap */
  max_carbs?: number | null;
  restaurant_id?: number | null;
  low_kcal_included?: boolean;
  /** Also return items dropped from the chain's current source. */
  include_outdated?: boolean;
  sort_key?: SortKey;
  sort_dir?: SortDir;
}

// ── Raw shape coming from the static JSON ──────────────────────
interface RawFood {
  restaurant_name: string;
  food_name: string;
  size: string | null;
  kcal: number;
  protein: number;
  fats: number;
  carbs: number;
  /** Absent in exports made before the flag existed. */
  outdated?: boolean;
  estimated?: boolean;
}

// ── Singleton data cache (stale-while-revalidate) ─────────────
const LS_KEY = "wmf-foods-cache";
let _cache: RawFood[] | null = null;

async function fetchFresh(): Promise<RawFood[]> {
  const res = await fetch("/data/foods.json");
  if (!res.ok) throw new Error(`Failed to load data (${res.status})`);
  const data = (await res.json()) as RawFood[];
  _cache = data;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    // quota exceeded — silently ignore
  }
  return data;
}

async function loadFoods(signal?: AbortSignal): Promise<RawFood[]> {
  if (_cache) return _cache;

  // Try localStorage for instant reload
  try {
    const stored = localStorage.getItem(LS_KEY);
    if (stored) {
      _cache = JSON.parse(stored) as RawFood[];
      // Background refresh for next visit
      fetchFresh();
      return _cache;
    }
  } catch {
    // parse error — fall through to network
  }

  // No cache at all — fetch from network (skeleton will show)
  const res = await fetch("/data/foods.json", { signal });
  if (!res.ok) throw new Error(`Failed to load data (${res.status})`);
  const data = (await res.json()) as RawFood[];
  _cache = data;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    // quota exceeded
  }
  return data;
}

function proteinPer100(kcal: number, protein: number): number {
  return kcal > 0 ? (protein / kcal) * 100 : 0;
}

// ── Public API (same signatures the UI already calls) ──────────

export async function searchFoods(
  params: SearchParams,
  signal?: AbortSignal,
): Promise<FoodSearchResult[]> {
  const foods = await loadFoods(signal);

  // Filter — 0 means "off" for the kcal cap, null means "off" for the
  // protein/fat/carb caps; lower bounds of 0 are naturally a no-op.
  const kcalCap = params.max_kcal > 0 ? params.max_kcal : Infinity;
  const proteinCap = params.max_protein ?? Infinity;
  const fatsFloor = params.min_fats ?? 0;
  const fatsCap = params.max_fats ?? Infinity;
  const carbsFloor = params.min_carbs ?? 0;
  const carbsCap = params.max_carbs ?? Infinity;
  let filtered = foods.filter(
    (f) =>
      (params.include_outdated || !f.outdated) &&
      f.kcal <= kcalCap &&
      f.protein >= params.min_protein &&
      f.protein <= proteinCap &&
      f.fats >= fatsFloor &&
      f.fats <= fatsCap &&
      f.carbs >= carbsFloor &&
      f.carbs <= carbsCap,
  );

  if (!params.low_kcal_included) {
    filtered = filtered.filter((f) => f.kcal > 150);
  }

  if (params.restaurant_id != null) {
    // restaurant_id in the new model is index-based from the
    // unique sorted restaurant list the UI builds.
    const restaurants = uniqueRestaurants(foods);
    const name = restaurants[params.restaurant_id - 1]?.name;
    if (name) {
      filtered = filtered.filter((f) => f.restaurant_name === name);
    }
  }

  // Sort
  const key = params.sort_key ?? "protein_ratio";
  const sign = (params.sort_dir ?? "desc") === "asc" ? 1 : -1;
  const metric: (f: RawFood) => number =
    key === "protein_ratio"
      ? (f) => proteinPer100(f.kcal, f.protein)
      : (f) => f[key];
  filtered.sort((a, b) => sign * (metric(a) - metric(b)));

  return filtered.map((f) => ({
    ...f,
    outdated: f.outdated === true,
    estimated: f.estimated === true,
    protein_per_100_kcal: Math.round(proteinPer100(f.kcal, f.protein) * 100) / 100,
  }));
}

function uniqueRestaurants(foods: RawFood[]): Restaurant[] {
  const names = [...new Set(foods.map((f) => f.restaurant_name))].sort();
  return names.map((name, i) => ({ id: i + 1, name }));
}

export async function countAllFoods(
  includeOutdated: boolean,
  signal?: AbortSignal,
): Promise<number> {
  const foods = await loadFoods(signal);
  return includeOutdated ? foods.length : foods.filter((f) => !f.outdated).length;
}

export async function listRestaurants(
  signal?: AbortSignal,
): Promise<Restaurant[]> {
  const foods = await loadFoods(signal);
  return uniqueRestaurants(foods);
}
