import { useSyncExternalStore } from "react";

import spriteUrl from "@/assets/restaurant-logos.webp";

/**
 * All restaurant logos ship as one self-hosted sprite (64px tiles, ~27 KB
 * WebP) instead of one Google favicon request per chain. A single same-origin
 * file can't half-fail, is cached with the app's hashed assets, and is
 * fetched once after first paint so it never competes with the data load.
 *
 * Tile order must match the sprite. To add a chain: append its favicon as a
 * 64×64 tile at the right end of the image and its key here.
 */
const TILES = [
  "kfc",
  "burger king",
  "mcdonald's",
  "popeyes",
  "pasibus",
  "shrimp house",
  "hulthai",
  "luca",
  "max burgers",
  "pan precel",
  "starbucks",
  "costa coffee",
  "sushi corner",
  "wrap me!",
  "zahir kebab",
  "taco bell",
  "pizza hut",
] as const;

const ALIASES: Record<string, (typeof TILES)[number]> = {
  mcdonalds: "mcdonald's",
  "popeye's": "popeyes",
};

export const LOGO_SPRITE_URL = spriteUrl;

export interface LogoTile {
  /** CSS background-size for the tile inside a square box. */
  size: string;
  /** CSS background-position for the tile. */
  position: string;
}

export function getLogoTile(name: string): LogoTile | null {
  const key = name.trim().toLowerCase();
  const idx = TILES.indexOf((ALIASES[key] ?? key) as (typeof TILES)[number]);
  if (idx < 0) return null;
  return {
    size: `${TILES.length * 100}% 100%`,
    position: `${(idx / (TILES.length - 1)) * 100}% 0`,
  };
}

// ── Load state (shared by every badge) ────────────────────────────
let loaded = false;
let started = false;
const listeners = new Set<() => void>();

function start() {
  if (started) return;
  started = true;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    // decode() keeps the first paint of every badge off the main thread.
    const done = () => {
      loaded = true;
      listeners.forEach((l) => l());
    };
    img.decode().then(done, done);
  };
  img.src = spriteUrl;
}

/**
 * Start fetching the sprite right after first paint, in idle time, so it
 * never delays the first render or the data load. Safe to call many times.
 */
export function prefetchLogos() {
  if (started || typeof window === "undefined") return;
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void;
    }
  ).requestIdleCallback;
  // Two frames: the first paint has been committed before we ask for idle.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (ric) ric(start, { timeout: 500 });
      else setTimeout(start, 50);
    }),
  );
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** True once the sprite is decoded and ready to paint. */
export function useLogosReady(): boolean {
  return useSyncExternalStore(subscribe, () => loaded, () => false);
}
