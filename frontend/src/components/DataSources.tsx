import { useQuery } from "@tanstack/react-query";

import { cn } from "@/lib/utils";

interface Chain {
  name: string;
  /** ISO date or YYYY-MM: when the chain published the data (or we last read it). */
  data_as_of: string;
  source: string;
}

async function loadChains(signal?: AbortSignal): Promise<Chain[]> {
  const res = await fetch("/data/chains.json", { signal });
  if (!res.ok) throw new Error(`Failed to load sources (${res.status})`);
  return (await res.json()) as Chain[];
}

/** Older than this, a chain's sheet is flagged as possibly stale. */
const STALE_MONTHS = 12;

function monthsSince(asOf: string, now: Date): number | null {
  const m = /^(\d{4})-(\d{2})/.exec(asOf);
  if (!m) return null;
  return (
    (now.getFullYear() - Number(m[1])) * 12 +
    (now.getMonth() + 1 - Number(m[2]))
  );
}

/** Per-chain "data as of" dates, collapsed in the page footer. */
export function DataSources({ className }: { className?: string }) {
  const chains = useQuery({
    queryKey: ["chains"],
    queryFn: ({ signal }) => loadChains(signal),
    staleTime: Infinity,
  });
  if (!chains.data?.length) return null;
  const now = new Date();
  return (
    <details
      className={cn(
        "brutal-border mx-auto max-w-xl bg-card text-left",
        className,
      )}
    >
      <summary className="cursor-pointer px-3 py-2 text-[11px] font-bold uppercase tracking-widest">
        Data sources &amp; dates
      </summary>
      <ul className="divide-y divide-border border-t border-border text-xs normal-case tracking-normal">
        {chains.data.map((c) => {
          const age = monthsSince(c.data_as_of, now);
          const stale = age !== null && age >= STALE_MONTHS;
          const link = /^https?:\/\//.test(c.source) ? c.source : null;
          return (
            <li
              key={c.name}
              className="flex items-baseline justify-between gap-3 px-3 py-1.5"
            >
              {link ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline-offset-2 hover:underline"
                >
                  {c.name}
                </a>
              ) : (
                <span className="font-semibold">{c.name}</span>
              )}
              <span
                className={cn(
                  "shrink-0 font-mono tabular-nums",
                  stale
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground",
                )}
                title={
                  stale
                    ? `Over ${STALE_MONTHS} months old: the menu may have changed`
                    : undefined
                }
              >
                {c.data_as_of || "unknown"}
                {stale ? " · old" : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-border px-3 py-1.5 text-[10px] normal-case tracking-normal text-muted-foreground">
        Date the chain published its nutrition sheet, or when we last read its
        site if the sheet carries none.
      </p>
    </details>
  );
}
