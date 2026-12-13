/*
 * Pins ("always include") and bans ("never use" items, hidden restaurants),
 * shown as removable chips, plus a search to pin any item by name.
 */
import { useMemo, useState } from "react";
import { EyeOff, Ban, Pin, Plus, X } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { cn, formatInt } from "@/lib/utils";

import { itemKey, type OrderConstraints, type OrderItem } from "./solver";

const MAX_HITS = 40;

/** "McDonald's::Big Mac®|" → { restaurant, name } without needing the menu. */
function parseKey(key: string): { restaurant: string; name: string } {
  const [restaurant = "", rest = ""] = key.split("::");
  const [food = "", size = ""] = rest.split("|");
  return { restaurant, name: size ? `${food} · ${size}` : food };
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");

interface Props {
  values: OrderConstraints;
  onChange: (next: OrderConstraints) => void;
  items: OrderItem[];
}

export function PinsBar({ values, onChange, items }: Props) {
  const { pinned, banned, bannedRestaurants } = values;
  const remove = (field: "pinned" | "banned" | "bannedRestaurants", v: string) =>
    onChange({ ...values, [field]: values[field].filter((x) => x !== v) });
  const hasBans = banned.length > 0 || bannedRestaurants.length > 0;

  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
          <Pin className="h-3 w-3" /> Must include
        </span>
        {pinned.map((k) => (
          <Chip key={k} k={k} tone="pin" onRemove={() => remove("pinned", k)} />
        ))}
        <ItemPicker
          items={items}
          values={values}
          onPick={(f) => {
            const k = itemKey(f);
            onChange({
              ...values,
              pinned: pinned.includes(k) ? pinned : [...pinned, k],
              banned: banned.filter((x) => x !== k),
              bannedRestaurants: bannedRestaurants.filter((r) => r !== f.restaurant_name),
            });
          }}
        />
      </div>
      {hasBans ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            <Ban className="h-3 w-3" /> Hidden
          </span>
          {bannedRestaurants.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => remove("bannedRestaurants", r)}
              title={`Show ${r} again`}
              className="flex items-center gap-1 border-2 border-dashed border-border bg-card py-0.5 pl-1 pr-1.5 text-xs hover:bg-muted"
            >
              <EyeOff className="h-3 w-3 text-muted-foreground" />
              <RestaurantBadge name={r} size="sm" />
              <X className="h-3 w-3" />
            </button>
          ))}
          {banned.map((k) => (
            <Chip key={k} k={k} tone="ban" onRemove={() => remove("banned", k)} />
          ))}
          <button
            type="button"
            onClick={() => onChange({ ...values, banned: [], bannedRestaurants: [] })}
            className="ml-1 text-[11px] font-bold uppercase tracking-widest text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Clear
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Chip({ k, tone, onRemove }: { k: string; tone: "pin" | "ban"; onRemove: () => void }) {
  const { restaurant, name } = parseKey(k);
  return (
    <button
      type="button"
      onClick={onRemove}
      title={`${name} · ${restaurant}: ${tone === "pin" ? "unpin" : "allow again (all sizes)"}`}
      className={cn(
        "flex max-w-full items-center gap-1.5 border-2 border-border py-0.5 pl-2 pr-1.5 text-xs font-semibold",
        tone === "pin"
          ? "bg-ink text-ink-foreground hover:opacity-90"
          : "border-dashed bg-card text-muted-foreground line-through hover:bg-muted",
      )}
    >
      <span className="truncate">{name}</span>
      <span className="shrink-0 font-normal no-underline opacity-70">{restaurant}</span>
      <X className="h-3 w-3 shrink-0" />
    </button>
  );
}

function ItemPicker({
  items,
  values,
  onPick,
}: {
  items: OrderItem[];
  values: OrderConstraints;
  onPick: (f: OrderItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  // Searchable menu: the chosen restaurant only, if one is set.
  const pool = useMemo(
    () =>
      items
        .filter((f) => !f.macro_suspect && f.kcal > 0)
        .filter((f) => values.includeOutdated || !f.outdated)
        .filter((f) => values.restaurant == null || f.restaurant_name === values.restaurant)
        .map((f) => ({ f, hay: fold(`${f.food_name} ${f.size ?? ""} ${f.restaurant_name}`) })),
    [items, values.includeOutdated, values.restaurant],
  );

  const hits = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const out: OrderItem[] = [];
    for (const { f, hay } of pool) {
      if (words.every((w) => hay.includes(w))) out.push(f);
      if (out.length >= MAX_HITS) break;
    }
    return out;
  }, [pool, q]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 border-2 border-border bg-card px-2 py-0.5 text-xs font-bold uppercase tracking-wide hover:bg-muted"
        >
          <Plus className="h-3 w-3" /> Add item
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(92vw,380px)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={q}
            onValueChange={setQ}
            placeholder={
              values.restaurant ? `Search ${values.restaurant}…` : "Search any item, e.g. big mac"
            }
          />
          <CommandList
            className="overscroll-contain"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            {q.trim() ? <CommandEmpty>No item found.</CommandEmpty> : null}
            <CommandGroup>
              {hits.map((f) => (
                <CommandItem
                  key={itemKey(f)}
                  value={itemKey(f)}
                  onSelect={() => {
                    onPick(f);
                    setOpen(false);
                    setQ("");
                  }}
                  className="flex items-baseline justify-between gap-2"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{f.food_name}</span>
                    {f.size ? <span className="text-muted-foreground"> · {f.size}</span> : null}
                    <span className="text-xs text-muted-foreground"> · {f.restaurant_name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {formatInt(f.kcal)} kcal
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
