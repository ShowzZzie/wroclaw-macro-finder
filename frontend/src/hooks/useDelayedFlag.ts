import { useEffect, useState } from "react";

/**
 * Turns true only after `flag` has stayed true for `delayMs`, and drops back
 * to false at once. Loading UI gated on this never flashes for work that
 * finishes faster than the eye can register it.
 */
export function useDelayedFlag(flag: boolean, delayMs: number): boolean {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!flag) {
      setShown(false);
      return;
    }
    const id = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(id);
  }, [flag, delayMs]);

  return flag && shown;
}
