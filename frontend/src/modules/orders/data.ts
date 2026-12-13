/*
 * Data access for the Order Builder module. Deliberately independent of
 * `@/api/client` (the item finder): own JSON file, own cache key.
 */
import type { Category, OrderConstraints, OrderItem, SolveResult } from "./solver";
import type { WorkerRequest, WorkerResponse } from "./protocol";

const URL_PATH = "/data/order_items.json";
const LS_KEY = "wmf-order-items-cache";

const CATEGORIES: ReadonlySet<string> = new Set<Category>([
  "main",
  "side",
  "snack",
  "dessert",
  "drink",
  "sauce",
  "extra",
  "set",
]);

type RawRow = Partial<OrderItem> & Record<string, unknown>;

/** Tolerate missing/odd fields so a stale export never crashes the page. */
function normalise(rows: RawRow[]): OrderItem[] {
  return rows
    .filter((r) => typeof r.food_name === "string" && typeof r.restaurant_name === "string")
    .map((r) => {
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      const food_name = r.food_name as string;
      return {
        restaurant_name: r.restaurant_name as string,
        food_name,
        size: typeof r.size === "string" ? r.size : null,
        kcal: num(r.kcal),
        protein: num(r.protein),
        carbs: num(r.carbs),
        fats: num(r.fats),
        category: CATEGORIES.has(r.category as string) ? (r.category as Category) : "main",
        variant_group:
          typeof r.variant_group === "string" && r.variant_group
            ? r.variant_group
            : food_name.toLowerCase(),
        macro_suspect: r.macro_suspect === true,
        outdated: r.outdated === true,
        estimated: r.estimated === true,
      };
    });
}

let pending: Promise<OrderItem[]> | null = null;

/**
 * Network first (revalidated, so usually a cheap 304), localStorage only when
 * offline. Cache-first used to show a previous deploy's numbers for a whole
 * visit after a data update.
 */
async function fetchItems(): Promise<OrderItem[]> {
  try {
    const res = await fetch(URL_PATH, { cache: "no-cache" });
    if (!res.ok) throw new Error(`Failed to load order data (${res.status})`);
    const data = normalise((await res.json()) as RawRow[]);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } catch {
      // quota exceeded — ignore
    }
    return data;
  } catch (err) {
    try {
      const stored = localStorage.getItem(LS_KEY);
      if (stored) return normalise(JSON.parse(stored) as RawRow[]);
    } catch {
      // unreadable cache
    }
    throw err;
  }
}

export function loadOrderItems(_signal?: AbortSignal): Promise<OrderItem[]> {
  // One shared load per page; a failure lets the next caller retry.
  pending ??= fetchItems().catch((err) => {
    pending = null;
    throw err;
  });
  return pending;
}

export async function listOrderRestaurants(signal?: AbortSignal): Promise<string[]> {
  const items = await loadOrderItems(signal);
  return [...new Set(items.map((i) => i.restaurant_name))].sort();
}

/* ── Worker plumbing ────────────────────────────────────────── */

let worker: Worker | null = null;
let nextId = 1;
/** Rejecters of requests in flight on the current worker. */
const inFlight = new Map<number, (err: Error) => void>();

async function getWorker(signal?: AbortSignal): Promise<Worker> {
  if (worker) return worker;
  const items = await loadOrderItems(signal);
  const w = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
  w.postMessage({ type: "init", items } satisfies WorkerRequest);
  worker = w;
  return w;
}

/** Kill a busy worker; the next request spins up a fresh one. */
function resetWorker() {
  worker?.terminate();
  worker = null;
  // Other requests on that worker would never answer: fail them so callers retry.
  for (const reject of inFlight.values()) reject(new Error("Solver restarted"));
  inFlight.clear();
}

export async function suggestOrders(
  constraints: OrderConstraints,
  signal?: AbortSignal,
): Promise<SolveResult> {
  const w = await getWorker(signal);
  const id = nextId++;
  return new Promise<SolveResult>((resolve, reject) => {
    const onMessage = (e: MessageEvent<WorkerResponse>) => {
      if (e.data.id !== id) return;
      cleanup();
      if (e.data.type === "result") resolve(e.data.result);
      else reject(new Error(e.data.message));
    };
    const onAbort = () => {
      cleanup();
      resetWorker();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const cleanup = () => {
      inFlight.delete(id);
      w.removeEventListener("message", onMessage);
      signal?.removeEventListener("abort", onAbort);
    };
    w.addEventListener("message", onMessage);
    signal?.addEventListener("abort", onAbort);
    inFlight.set(id, (err) => {
      cleanup();
      reject(err);
    });
    w.postMessage({ type: "solve", id, constraints } satisfies WorkerRequest);
  });
}
