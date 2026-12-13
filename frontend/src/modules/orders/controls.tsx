/*
 * Form controls for the Order Builder. Copied/adapted from the item finder's
 * Filters.tsx on purpose: the module must not depend on (or risk breaking)
 * that file. Consolidate once both have settled.
 */
import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Store } from "lucide-react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { cn } from "@/lib/utils";

export type Tone = "kcal" | "protein" | "fats" | "carbs";

export const TONE: Record<Tone, { strip: string; fill: string; chip: string }> = {
  kcal: { strip: "bg-rose-500", fill: "bg-rose-500", chip: "bg-rose-500 text-white" },
  protein: {
    strip: "bg-primary",
    fill: "bg-primary",
    chip: "bg-primary text-primary-foreground",
  },
  fats: { strip: "bg-amber-400", fill: "bg-amber-400", chip: "bg-amber-400 text-neutral-900" },
  carbs: { strip: "bg-sky-400", fill: "bg-sky-400", chip: "bg-sky-400 text-neutral-900" },
};

export function FilterBox({
  tone,
  children,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "brutal-border brutal-shadow relative bg-card p-3",
        tone && "pl-[18px]",
        className,
      )}
    >
      {tone ? (
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 left-0 w-1.5 border-r-2 border-border",
            TONE[tone].strip,
          )}
        />
      ) : null}
      {children}
    </div>
  );
}

export function BoxLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
      {children}
    </span>
  );
}

export function Unit({ children, off = false }: { children: React.ReactNode; off?: boolean }) {
  return (
    <span
      className={cn(
        "text-[10px] font-bold uppercase tracking-wider",
        off ? "text-accent" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** Text input that edits a number on blur/Enter. */
export function NumberField({
  value,
  onCommit,
  muted = false,
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: {
  value: number;
  onCommit: (next: number) => void;
  muted?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-label": string;
}) {
  const shown = String(value);
  const [draft, setDraft] = useState(shown);

  useEffect(() => {
    setDraft(shown);
  }, [shown]);

  const commit = (raw: string) => {
    const parsed = Number(raw.trim());
    if (raw.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(shown);
      return;
    }
    onCommit(Math.round(parsed));
  };

  return (
    <input
      value={draft}
      aria-label={ariaLabel}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      inputMode="numeric"
      pattern="[0-9]*"
      enterKeyHint="done"
      className={cn(
        "brutal-border h-7 w-14 bg-background px-1.5 text-right font-mono text-sm font-bold outline-none focus:border-primary",
        "disabled:opacity-40",
        muted && "text-muted-foreground",
        className,
      )}
    />
  );
}

/** Small segmented radio group in the app's brutalist style. */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("flex overflow-hidden border-2 border-border", className)}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-w-0 flex-1 border-r-2 border-border px-2 py-1 text-[10px] font-bold uppercase tracking-wide last:border-r-0",
            value === o.value
              ? "bg-ink text-ink-foreground"
              : "bg-card text-muted-foreground hover:bg-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function RestaurantPicker({
  restaurants,
  loading,
  selected,
  onSelect,
}: {
  restaurants: string[];
  loading: boolean;
  selected: string | null;
  onSelect: (name: string | null) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="brutal-border w-full justify-between font-normal"
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            {selected ? (
              <RestaurantBadge name={selected} size="sm" />
            ) : (
              <>
                <Store className="h-4 w-4 text-muted-foreground" />
                <span className="text-muted-foreground">All restaurants</span>
              </>
            )}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
        align="start"
      >
        <Command>
          <CommandInput placeholder={loading ? "Loading…" : "Search…"} />
          {/* See Filters.tsx: keeps the list scrollable inside the mobile Sheet. */}
          <CommandList
            className="overscroll-contain"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <CommandEmpty>No restaurant found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__all__"
                onSelect={() => {
                  onSelect(null);
                  setOpen(false);
                }}
              >
                <Check
                  className={cn("mr-2 h-4 w-4", selected === null ? "opacity-100" : "opacity-0")}
                />
                <span className="text-muted-foreground">All restaurants</span>
              </CommandItem>
              {restaurants.map((name) => (
                <CommandItem
                  key={name}
                  value={name}
                  onSelect={() => {
                    onSelect(name);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check
                    className={cn("h-4 w-4", selected === name ? "opacity-100" : "opacity-0")}
                  />
                  <RestaurantBadge name={name} size="sm" />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
