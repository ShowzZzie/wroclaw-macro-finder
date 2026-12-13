import { cn } from "@/lib/utils";

/** Marks an item whose protein/fat are our estimate, not the chain's figures. */
export function EstimatedTag({ className }: { className?: string }) {
  return (
    <span
      title="Protein and fat are estimates: the chain publishes only kcal and carbs"
      className={cn(
        "shrink-0 border-2 border-dashed border-border bg-card px-1.5 py-px font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground",
        className,
      )}
    >
      ~ Est.
    </span>
  );
}
