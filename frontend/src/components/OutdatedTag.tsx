import { cn } from "@/lib/utils";

/** Marks an item that dropped out of its chain's latest nutrition sheet. */
export function OutdatedTag({ className }: { className?: string }) {
  return (
    <span
      title="Not in the chain's latest nutrition sheet: most likely off the menu"
      className={cn(
        "shrink-0 border-2 border-border bg-muted px-1.5 py-px font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground",
        className,
      )}
    >
      Outdated
    </span>
  );
}
