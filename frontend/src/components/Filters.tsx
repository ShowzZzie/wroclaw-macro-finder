import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Check,
  ChevronsUpDown,
  ChevronUp,
  RotateCcw,
  Store,
  X,
} from "lucide-react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  listRestaurants,
  type SearchParams,
  type SortDir,
  type SortKey,
} from "@/api/client";
import { cn, formatInt } from "@/lib/utils";
import { RestaurantBadge } from "@/components/RestaurantBadge";
import { ThemeToggle } from "@/components/ThemeToggle";

/* Slider ceilings: a max sitting on its ceiling means "no cap". */
export const KCAL_CEIL = 2500;
export const PROTEIN_CEIL = 120;
export const FATS_CEIL = 100;
export const CARBS_CEIL = 200;

export interface FilterValues {
  /** 0 = no cap */
  maxKcal: number;
  minProtein: number;
  /** PROTEIN_CEIL = no cap */
  maxProtein: number;
  minFats: number;
  /** FATS_CEIL = no cap */
  maxFats: number;
  minCarbs: number;
  /** CARBS_CEIL = no cap */
  maxCarbs: number;
  restaurantId: number | null;
  lowKcalIncluded: boolean;
  /** Show items no longer in the chain's current nutrition source. */
  includeOutdated: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
}

export const DEFAULT_FILTERS: FilterValues = {
  maxKcal: 800,
  minProtein: 30,
  maxProtein: PROTEIN_CEIL,
  minFats: 0,
  maxFats: FATS_CEIL,
  minCarbs: 0,
  maxCarbs: CARBS_CEIL,
  restaurantId: null,
  lowKcalIncluded: false,
  includeOutdated: false,
  sortKey: "protein_ratio",
  sortDir: "desc",
};

export function toSearchParams(f: FilterValues): SearchParams {
  const cap = (v: number, ceil: number) => (v >= ceil ? null : v);
  return {
    max_kcal: f.maxKcal,
    min_protein: f.minProtein,
    max_protein: cap(f.maxProtein, PROTEIN_CEIL),
    min_fats: f.minFats,
    max_fats: cap(f.maxFats, FATS_CEIL),
    min_carbs: f.minCarbs,
    max_carbs: cap(f.maxCarbs, CARBS_CEIL),
    restaurant_id: f.restaurantId,
    low_kcal_included: f.lowKcalIncluded,
    include_outdated: f.includeOutdated,
    sort_key: f.sortKey,
    sort_dir: f.sortDir,
  };
}

/* ─────────────────────────────────────────────────────────────
 *  Macro tones — the same colours as the result tiles, so a filter
 *  and the column it acts on read as one thing.
 * ───────────────────────────────────────────────────────────── */

type Tone = "kcal" | "protein" | "fats" | "carbs";

const TONE: Record<Tone, { strip: string; fill: string; chip: string }> = {
  kcal: {
    strip: "bg-rose-500",
    fill: "bg-rose-500",
    chip: "bg-rose-500 text-white",
  },
  protein: {
    strip: "bg-primary",
    fill: "bg-primary",
    chip: "bg-primary text-primary-foreground",
  },
  fats: {
    strip: "bg-amber-400",
    fill: "bg-amber-400",
    chip: "bg-amber-400 text-neutral-900",
  },
  carbs: {
    strip: "bg-sky-400",
    fill: "bg-sky-400",
    chip: "bg-sky-400 text-neutral-900",
  },
};

/* ─────────────────────────────────────────────────────────────
 *  Macro ranges. Presets are the common targets, picked from the
 *  menu data (mains: protein median 13 g, fats 18 g, carbs 45 g).
 * ───────────────────────────────────────────────────────────── */

type Macro = "protein" | "fats" | "carbs";

interface Preset {
  label: string;
  min: number;
  /** Equal to the macro's ceil for "no cap". */
  max: number;
}

interface MacroSpec {
  key: Macro;
  label: string;
  letter: string;
  ceil: number;
  min: (v: FilterValues) => number;
  max: (v: FilterValues) => number;
  set: (lo: number, hi: number) => Partial<FilterValues>;
  presets: Preset[];
}

const MACROS: ReadonlyArray<MacroSpec> = [
  {
    key: "protein",
    label: "Protein",
    letter: "P",
    ceil: PROTEIN_CEIL,
    min: (v) => v.minProtein,
    max: (v) => v.maxProtein,
    set: (lo, hi) => ({ minProtein: lo, maxProtein: hi }),
    presets: [
      { label: "Any", min: 0, max: PROTEIN_CEIL },
      { label: "20+", min: 20, max: PROTEIN_CEIL },
      { label: "30+", min: 30, max: PROTEIN_CEIL },
      { label: "40+", min: 40, max: PROTEIN_CEIL },
      { label: "50+", min: 50, max: PROTEIN_CEIL },
    ],
  },
  {
    key: "fats",
    label: "Fats",
    letter: "F",
    ceil: FATS_CEIL,
    min: (v) => v.minFats,
    max: (v) => v.maxFats,
    set: (lo, hi) => ({ minFats: lo, maxFats: hi }),
    presets: [
      { label: "Any", min: 0, max: FATS_CEIL },
      { label: "≤10", min: 0, max: 10 },
      { label: "≤20", min: 0, max: 20 },
      { label: "≤30", min: 0, max: 30 },
    ],
  },
  {
    key: "carbs",
    label: "Carbs",
    letter: "C",
    ceil: CARBS_CEIL,
    min: (v) => v.minCarbs,
    max: (v) => v.maxCarbs,
    set: (lo, hi) => ({ minCarbs: lo, maxCarbs: hi }),
    presets: [
      { label: "Any", min: 0, max: CARBS_CEIL },
      { label: "≤20", min: 0, max: 20 },
      { label: "≤40", min: 0, max: 40 },
      { label: "≤60", min: 0, max: 60 },
    ],
  },
];

const KCAL_PRESETS: ReadonlyArray<{ label: string; value: number }> = [
  { label: "Any", value: 0 },
  { label: "≤400", value: 400 },
  { label: "≤600", value: 600 },
  { label: "≤800", value: 800 },
  { label: "≤1000", value: 1000 },
];

/* ─────────────────────────────────────────────────────────────
 *  Sort metrics
 * ───────────────────────────────────────────────────────────── */

interface SortMetric {
  key: SortKey;
  short: string;
  label: string;
  /** Direction a metric starts in when picked. */
  defaultDir: SortDir;
  describe: Record<SortDir, string>;
}

const SORT_METRICS: ReadonlyArray<SortMetric> = [
  {
    key: "protein_ratio",
    short: "P/100kcal",
    label: "Protein per 100 kcal",
    defaultDir: "desc",
    describe: {
      desc: "Most protein-dense first",
      asc: "Least protein-dense first",
    },
  },
  {
    key: "protein",
    short: "Protein",
    label: "Protein in portion",
    defaultDir: "desc",
    describe: { desc: "Most protein first", asc: "Least protein first" },
  },
  {
    key: "fats",
    short: "Fats",
    label: "Fats in portion",
    defaultDir: "asc",
    describe: { asc: "Least fat first", desc: "Most fat first" },
  },
  {
    key: "carbs",
    short: "Carbs",
    label: "Carbs in portion",
    defaultDir: "asc",
    describe: { asc: "Fewest carbs first", desc: "Most carbs first" },
  },
  {
    key: "kcal",
    short: "Kcal",
    label: "Kcal in portion",
    defaultDir: "asc",
    describe: { asc: "Lowest calorie first", desc: "Highest calorie first" },
  },
];

const DIRECTIONS: ReadonlyArray<{
  dir: SortDir;
  label: string;
  Icon: typeof ArrowDownWideNarrow;
}> = [
  { dir: "desc", label: "High first", Icon: ArrowDownWideNarrow },
  { dir: "asc", label: "Low first", Icon: ArrowUpNarrowWide },
];

function metricFor(key: SortKey): SortMetric {
  return SORT_METRICS.find((m) => m.key === key) ?? SORT_METRICS[0]!;
}

/** "≥30g", "≤40g", "20–60g", or null when the range is wide open. */
function rangeSummary(min: number, max: number, ceil: number) {
  const hasMin = min > 0;
  const hasMax = max < ceil;
  if (hasMin && hasMax) return `${min}–${max}g`;
  if (hasMin) return `≥${min}g`;
  if (hasMax) return `≤${max}g`;
  return null;
}

/* ─────────────────────────────────────────────────────────────
 *  Public component
 * ───────────────────────────────────────────────────────────── */

interface FiltersProps {
  values: FilterValues;
  onChange: (next: FilterValues) => void;
  totalShown: number;
  totalAll: number;
  isLoading: boolean;
  className?: string;
}

export function Filters({
  values,
  onChange,
  totalShown,
  totalAll,
  isLoading,
  className,
}: FiltersProps) {
  const restaurantsQuery = useQuery({
    queryKey: ["restaurants"],
    queryFn: ({ signal }) => listRestaurants(signal),
    staleTime: 5 * 60_000,
  });

  const restaurants = restaurantsQuery.data ?? [];
  const selectedRestaurant = useMemo(
    () => restaurants.find((r) => r.id === values.restaurantId) ?? null,
    [restaurants, values.restaurantId],
  );

  const shared = {
    values,
    onChange,
    restaurants,
    restaurantsLoading: restaurantsQuery.isLoading,
    selectedRestaurant,
  };

  return (
    <>
      {/* ── Desktop / tablet inline ── */}
      <div className={cn("hidden md:block", className)}>
        <FilterControls {...shared} variant="inline" />
      </div>

      {/* ── Mobile bottom-sheet pill ── */}
      <MobileFilterDock
        {...shared}
        totalShown={totalShown}
        totalAll={totalAll}
        isLoading={isLoading}
      />
    </>
  );
}

/* ─────────────────────────────────────────────────────────────
 *  Mobile bottom-sheet dock
 * ───────────────────────────────────────────────────────────── */

interface SharedProps {
  values: FilterValues;
  onChange: (next: FilterValues) => void;
  restaurants: { id: number; name: string }[];
  restaurantsLoading: boolean;
  selectedRestaurant: { id: number; name: string } | null;
}

interface DockProps extends SharedProps {
  totalShown: number;
  totalAll: number;
  isLoading: boolean;
}

function MobileFilterDock({
  totalShown,
  totalAll,
  isLoading,
  ...shared
}: DockProps) {
  const { values, selectedRestaurant } = shared;
  const [open, setOpen] = useState(false);

  const summaryBits = useMemo(() => {
    const bits: string[] = [];
    bits.push(values.maxKcal === 0 ? "no kcal cap" : `≤${values.maxKcal}`);
    const protein = rangeSummary(
      values.minProtein,
      values.maxProtein,
      PROTEIN_CEIL,
    );
    bits.push(protein ? `P ${protein}` : "any protein");
    for (const spec of MACROS) {
      if (spec.key === "protein") continue;
      const r = rangeSummary(spec.min(values), spec.max(values), spec.ceil);
      if (r) bits.push(`${spec.letter} ${r}`);
    }
    bits.push(selectedRestaurant?.name ?? "all");
    if (values.includeOutdated) bits.push("+outdated");
    return bits;
  }, [values, selectedRestaurant]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          aria-label="Open filters"
          className={cn(
            "md:hidden",
            "fixed inset-x-0 bottom-0 z-40",
            "flex w-full items-center gap-2.5",
            "border-t-[3px] border-border bg-rank px-4 py-3",
            "pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
            "text-rank-foreground",
            "shadow-[0_-4px_0_0_hsl(var(--accent))]",
          )}
        >
          <ChevronUp className="h-5 w-5 shrink-0" />
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-left">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-rank-foreground">
              Filters
            </span>
            <span
              className="truncate font-mono text-xs font-semibold text-rank-foreground/70"
              aria-hidden
            >
              {summaryBits.join(" · ")}
            </span>
          </span>
          <span
            className={cn(
              "brutal-border ml-auto bg-accent px-2 py-0.5",
              "font-mono text-sm font-bold tabular-nums text-accent-foreground",
            )}
          >
            {isLoading ? "…" : formatInt(totalShown)}
          </span>
        </button>
      </SheetTrigger>

      <SheetContent
        side="bottom"
        className={cn(
          "border-t-[3px] border-border bg-card p-0",
          "rounded-t-none",
          "shadow-[0_-6px_0_0_hsl(var(--primary)),0_-9px_0_0_hsl(var(--border))]",
          "max-h-[92vh] overflow-y-auto",
          "[&>button]:hidden", // hide default close, we render our own
        )}
      >
        <SheetTitle className="sr-only">Filters and sort</SheetTitle>

        {/* drag handle */}
        <div className="sticky top-0 z-10 flex flex-col bg-card pt-2">
          <div
            aria-hidden
            className="mx-auto h-1 w-12 rounded-full bg-foreground/80"
          />
          <div className="mt-2 flex items-center justify-between border-b-2 border-border px-5 pb-2.5">
            <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Filters
            </span>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close filters"
              className="brutal-border flex h-7 w-7 items-center justify-center bg-card hover:bg-muted"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="px-4 pb-5 pt-4">
          <FilterControls {...shared} variant="sheet" />
        </div>

        {/* Sticky footer apply */}
        <div
          className={cn(
            "sticky bottom-0 z-10",
            "border-t-[3px] border-border bg-card",
            "px-4 py-3",
            "pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
          )}
        >
          <button
            onClick={() => setOpen(false)}
            className={cn(
              "brutal-border w-full bg-ink py-3.5 text-ink-foreground",
              "text-sm font-bold uppercase tracking-[0.18em]",
              "shadow-[4px_4px_0_hsl(var(--accent))]",
              "active:translate-x-0.5 active:translate-y-0.5",
              "active:shadow-[2px_2px_0_hsl(var(--accent))]",
              "transition-[transform,box-shadow] duration-100",
            )}
          >
            {isLoading ? (
              <>Loading…</>
            ) : (
              <>
                Show{" "}
                <span className="font-mono">{formatInt(totalShown)}</span>{" "}
                of <span className="font-mono">{formatInt(totalAll)}</span>{" "}
                results
              </>
            )}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ─────────────────────────────────────────────────────────────
 *  Shared filter controls (used inline + in sheet)
 * ───────────────────────────────────────────────────────────── */


/* ─────────────────────────────────────────────────────────────
 *  Shared filter controls (used inline + in sheet)
 *
 *  Desktop drags sliders; the phone sheet swaps them for preset chips,
 *  because a thumb on a 300px track can't land on an exact gram value
 *  and fights the sheet's own swipe. Both keep typed min/max fields.
 * ───────────────────────────────────────────────────────────── */

interface FilterControlsProps extends SharedProps {
  variant: "inline" | "sheet";
}

function FilterControls({
  values,
  onChange,
  restaurants,
  restaurantsLoading,
  selectedRestaurant,
  variant,
}: FilterControlsProps) {
  const patch = (p: Partial<FilterValues>) => onChange({ ...values, ...p });
  const activeMetric = metricFor(values.sortKey);

  const pickMetric = (key: SortKey) =>
    key === values.sortKey
      ? // Re-picking the active metric flips it, like a table header.
        patch({ sortDir: values.sortDir === "asc" ? "desc" : "asc" })
      : patch({ sortKey: key, sortDir: metricFor(key).defaultDir });

  const macroBoxes = (
    <>
      <FilterBox tone="kcal">
        <KcalControl
          value={values.maxKcal}
          onChange={(v) => patch({ maxKcal: v })}
          variant={variant}
        />
      </FilterBox>
      {MACROS.map((spec) => (
        <FilterBox key={spec.key} tone={spec.key}>
          <MacroControl
            spec={spec}
            min={spec.min(values)}
            max={spec.max(values)}
            onChange={(lo, hi) => patch(spec.set(lo, hi))}
            variant={variant}
          />
        </FilterBox>
      ))}
    </>
  );

  const restaurantPicker = (
    <RestaurantPicker
      restaurants={restaurants}
      loading={restaurantsLoading}
      selected={selectedRestaurant}
      onSelect={(id) => patch({ restaurantId: id })}
      className={variant === "inline" ? "brutal-shadow w-60" : undefined}
    />
  );

  const sortExplainer = (
    <div
      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground"
      aria-live="polite"
    >
      <span className="font-bold uppercase tracking-wider">Sorted by</span>
      <span className="font-bold text-foreground">{activeMetric.label}</span>
      <span aria-hidden>&middot;</span>
      <span>{activeMetric.describe[values.sortDir]}</span>
    </div>
  );

  if (variant === "sheet") {
    return (
      <div className="space-y-5">
        <div className="space-y-3">
          {macroBoxes}
          <FilterBox>
            <div className="space-y-2">
              <BoxLabel>Restaurant</BoxLabel>
              {restaurantPicker}
            </div>
          </FilterBox>
        </div>

        {/* Sort — metric chips, then direction */}
        <div className="space-y-2">
          <BoxLabel>Sort by</BoxLabel>
          <SortChips
            value={values.sortKey}
            dir={values.sortDir}
            onPick={pickMetric}
          />
          <DirectionToggle
            value={values.sortDir}
            onChange={(d) => patch({ sortDir: d })}
            className="w-full"
            size="lg"
          />
          {sortExplainer}
        </div>

        {/* Add-ons + Reset + Theme */}
        <div className="space-y-2">
          <label className="brutal-border flex cursor-pointer items-center justify-between gap-3 bg-card px-3 py-3 select-none">
            <span className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-wide">
                Include add-ons
              </span>
              <span className="text-[11px] text-muted-foreground">
                items &le; 150 kcal
              </span>
            </span>
            <Switch
              checked={values.lowKcalIncluded}
              onCheckedChange={(v) => patch({ lowKcalIncluded: v })}
              aria-label="Include low-kcal add-ons"
            />
          </label>

          <label className="brutal-border flex cursor-pointer items-center justify-between gap-3 bg-card px-3 py-3 select-none">
            <span className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-wide">
                Show outdated
              </span>
              <span className="text-[11px] text-muted-foreground">
                items gone from the latest nutrition sheet
              </span>
            </span>
            <Switch
              checked={values.includeOutdated}
              onCheckedChange={(v) => patch({ includeOutdated: v })}
              aria-label="Show outdated items"
            />
          </label>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onChange(DEFAULT_FILTERS)}
              className={cn(
                "brutal-border flex flex-1 items-center justify-center gap-2",
                "bg-card px-3 py-2.5 text-xs font-bold uppercase tracking-wide",
                "hover:bg-muted",
              )}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset filters
            </button>
            <ThemeToggle />
          </div>
        </div>
      </div>
    );
  }

  /* ── Inline (desktop) variant ── */
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{macroBoxes}</div>

      {/* Where + order */}
      <div className="flex flex-wrap items-center gap-3">
        {restaurantPicker}
        <SortPickerSegmented
          value={values.sortKey}
          dir={values.sortDir}
          onPick={pickMetric}
        />
        <DirectionToggle
          value={values.sortDir}
          onChange={(d) => patch({ sortDir: d })}
        />
      </div>

      {/* Explainer + housekeeping */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">{sortExplainer}</div>

        <label className="flex cursor-pointer items-center gap-2 select-none">
          <Switch
            checked={values.lowKcalIncluded}
            onCheckedChange={(v) => patch({ lowKcalIncluded: v })}
            aria-label="Include low-kcal add-ons"
          />
          <span className="text-xs font-semibold">
            Add-ons{" "}
            <span className="text-muted-foreground">&le;150 kcal</span>
          </span>
        </label>

        <label
          className="flex cursor-pointer items-center gap-2 select-none"
          title="Items no longer in the chain's latest nutrition sheet, most likely off the menu"
        >
          <Switch
            checked={values.includeOutdated}
            onCheckedChange={(v) => patch({ includeOutdated: v })}
            aria-label="Show outdated items"
          />
          <span className="text-xs font-semibold">Outdated</span>
        </label>

        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onChange(DEFAULT_FILTERS)}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </Button>

        <ThemeToggle />
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 *  Sort pickers
 * ───────────────────────────────────────────────────────────── */

interface SortPickerProps {
  value: SortKey;
  dir: SortDir;
  onPick: (key: SortKey) => void;
}

function DirIcon({ dir, className }: { dir: SortDir; className?: string }) {
  const Icon = dir === "desc" ? ArrowDownWideNarrow : ArrowUpNarrowWide;
  return <Icon className={className} aria-hidden />;
}

function SortPickerSegmented({ value, dir, onPick }: SortPickerProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Sort by"
      className="brutal-border brutal-shadow flex flex-wrap overflow-hidden"
    >
      {SORT_METRICS.map((m) => {
        const active = value === m.key;
        return (
          <button
            key={m.key}
            role="radio"
            aria-checked={active}
            onClick={() => onPick(m.key)}
            title={
              active
                ? `${m.label}: ${m.describe[dir]}. Click again to reverse.`
                : `${m.label}: ${m.describe[m.defaultDir]}`
            }
            className={cn(
              "flex items-center gap-1.5 border-r border-border px-3 py-2 text-[11px] font-bold uppercase tracking-wide transition-colors last:border-r-0 md:px-4 md:text-xs",
              active
                ? "bg-ink text-ink-foreground"
                : "bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            {m.short}
            {active ? <DirIcon dir={dir} className="h-3.5 w-3.5" /> : null}
          </button>
        );
      })}
    </div>
  );
}

function DirectionToggle({
  value,
  onChange,
  className,
  size = "md",
}: {
  value: SortDir;
  onChange: (d: SortDir) => void;
  className?: string;
  size?: "md" | "lg";
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Sort direction"
      className={cn("brutal-border brutal-shadow flex overflow-hidden", className)}
    >
      {DIRECTIONS.map(({ dir, label, Icon }) => {
        const active = value === dir;
        return (
          <button
            key={dir}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(dir)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap border-r border-border font-bold uppercase tracking-wide transition-colors last:border-r-0",
              size === "lg"
                ? "px-3 py-2.5 text-xs"
                : "px-3 py-2 text-[11px] md:text-xs",
              active
                ? "bg-ink text-ink-foreground"
                : "bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        );
      })}
    </div>
  );
}


function SortChips({ value, dir, onPick }: SortPickerProps) {
  return (
    // Five metrics → a balanced 3 + 2 on a six-column grid.
    <div role="radiogroup" aria-label="Sort by" className="grid grid-cols-6 gap-1.5">
      {SORT_METRICS.map((m, i) => {
        const active = value === m.key;
        return (
          <button
            key={m.key}
            role="radio"
            aria-checked={active}
            onClick={() => onPick(m.key)}
            className={cn(
              "flex h-10 items-center justify-center gap-1.5 border-2 border-border px-2",
              i < 3 ? "col-span-2" : "col-span-3",
              "text-xs font-bold uppercase tracking-wide transition-colors",
              active
                ? "bg-ink text-ink-foreground"
                : "bg-card text-foreground active:bg-muted",
            )}
          >
            {m.short}
            {active ? <DirIcon dir={dir} className="h-3.5 w-3.5" /> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
 *  Filter boxes and value controls
 * ───────────────────────────────────────────────────────────── */

function FilterBox({
  tone,
  children,
}: {
  tone?: Tone;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "brutal-border brutal-shadow relative bg-card p-3",
        tone && "pl-[18px]",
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

function BoxLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
      {children}
    </span>
  );
}

/** Label on the left, typed values on the right; slider or chips below. */
function ValueLayout({
  label,
  inputs,
  control,
  variant,
}: {
  label: string;
  inputs: React.ReactNode;
  control: React.ReactNode;
  variant: "inline" | "sheet";
}) {
  return (
    <div className={variant === "sheet" ? "space-y-2.5" : "space-y-2"}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <BoxLabel>{label}</BoxLabel>
        <div className="flex items-baseline gap-1">{inputs}</div>
      </div>
      {control}
    </div>
  );
}

function KcalControl({
  value,
  onChange,
  variant,
}: {
  value: number;
  onChange: (next: number) => void;
  variant: "inline" | "sheet";
}) {
  const size = variant === "sheet" ? "lg" : "md";
  return (
    <ValueLayout
      label="Max kcal"
      variant={variant}
      inputs={
        <>
          <NumberField
            aria-label="Max kcal (0 for no limit)"
            value={value}
            size={size}
            muted={value === 0}
            className={size === "lg" ? "w-20" : "w-14"}
            onCommit={(n) => onChange(Math.max(0, Math.min(KCAL_CEIL, n ?? 0)))}
          />
          <Unit size={size} off={value === 0}>
            {value === 0 ? "off" : "kcal"}
          </Unit>
        </>
      }
      control={
        variant === "sheet" ? (
          <PresetChips
            label="Max kcal presets"
            tone="kcal"
            options={KCAL_PRESETS.map((p) => ({
              label: p.label,
              active: value === p.value,
              onPick: () => onChange(p.value),
            }))}
          />
        ) : (
          <Slider
            min={0}
            max={KCAL_CEIL}
            step={25}
            value={[value]}
            onValueChange={([v]) => v !== undefined && onChange(v)}
            rangeClassName={TONE.kcal.fill}
            thumbLabels={["Max kcal"]}
          />
        )
      }
    />
  );
}

function MacroControl({
  spec,
  min,
  max,
  onChange,
  variant,
}: {
  spec: MacroSpec;
  min: number;
  max: number;
  onChange: (lo: number, hi: number) => void;
  variant: "inline" | "sheet";
}) {
  const size = variant === "sheet" ? "lg" : "md";
  const name = spec.label.toLowerCase();
  const { ceil } = spec;
  return (
    <ValueLayout
      label={spec.label}
      variant={variant}
      inputs={
        <>
          <NumberField
            aria-label={`Minimum ${name} in grams`}
            value={min}
            size={size}
            muted={min === 0}
            onCommit={(n) => onChange(Math.max(0, Math.min(max, n ?? 0)), max)}
          />
          <span
            aria-hidden
            className="font-mono text-xs font-bold text-muted-foreground"
          >
            –
          </span>
          <NumberField
            aria-label={`Maximum ${name} in grams (empty for no limit)`}
            value={max >= ceil ? null : max}
            placeholder="any"
            size={size}
            onCommit={(n) =>
              onChange(min, n === null ? ceil : Math.max(min, Math.min(ceil, n)))
            }
          />
          <Unit size={size}>g</Unit>
        </>
      }
      control={
        variant === "sheet" ? (
          <PresetChips
            label={`${spec.label} presets`}
            tone={spec.key}
            options={spec.presets.map((p) => ({
              label: p.label,
              active: min === p.min && max === p.max,
              onPick: () => onChange(p.min, p.max),
            }))}
          />
        ) : (
          <Slider
            min={0}
            max={ceil}
            step={1}
            minStepsBetweenThumbs={0}
            value={[min, max]}
            onValueChange={([lo, hi]) =>
              lo !== undefined && hi !== undefined && onChange(lo, hi)
            }
            rangeClassName={TONE[spec.key].fill}
            thumbLabels={[`Minimum ${name}`, `Maximum ${name}`]}
          />
        )
      }
    />
  );
}

/**
 * One-tap common targets. None is lit when the typed values don't match
 * a preset — the fields above then show the custom range.
 */
function PresetChips({
  label,
  tone,
  options,
}: {
  label: string;
  tone: Tone;
  options: { label: string; active: boolean; onPick: () => void }[];
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5">
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          aria-pressed={o.active}
          onClick={o.onPick}
          className={cn(
            "h-10 min-w-0 flex-1 border-2 border-border px-1",
            "font-mono text-[13px] font-bold tabular-nums transition-colors",
            o.active ? TONE[tone].chip : "bg-card text-foreground active:bg-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Unit({
  children,
  size,
  off = false,
}: {
  children: React.ReactNode;
  size: "md" | "lg";
  off?: boolean;
}) {
  return (
    <span
      className={cn(
        "font-bold uppercase tracking-wider",
        size === "lg" ? "text-xs" : "text-[10px]",
        off ? "text-accent" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** Text input that edits a number on blur/Enter; `null` = empty. */
function NumberField({
  value,
  onCommit,
  placeholder,
  size,
  muted = false,
  className,
  "aria-label": ariaLabel,
}: {
  value: number | null;
  onCommit: (next: number | null) => void;
  placeholder?: string;
  size: "md" | "lg";
  muted?: boolean;
  className?: string;
  "aria-label": string;
}) {
  const shown = value === null ? "" : String(value);
  const [draft, setDraft] = useState(shown);

  useEffect(() => {
    setDraft(shown);
  }, [shown]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onCommit(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(shown);
      return;
    }
    onCommit(Math.round(parsed));
  };

  return (
    <input
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      inputMode="numeric"
      pattern="[0-9]*"
      enterKeyHint="done"
      className={cn(
        "brutal-border bg-background text-right font-mono font-bold outline-none focus:border-primary",
        "placeholder:font-sans placeholder:text-[10px] placeholder:font-semibold placeholder:uppercase placeholder:tracking-wider placeholder:text-muted-foreground",
        size === "lg" ? "h-9 w-16 px-2 text-base" : "h-7 w-12 px-1.5 text-sm",
        muted && "text-muted-foreground",
        className,
      )}
    />
  );
}


function RestaurantPicker({
  restaurants,
  loading,
  selected,
  onSelect,
  className,
}: {
  restaurants: { id: number; name: string }[];
  loading: boolean;
  selected: { id: number; name: string } | null;
  onSelect: (id: number | null) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn(
            "brutal-border w-full justify-between font-normal",
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            {selected ? (
              <RestaurantBadge name={selected.name} size="sm" />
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
          {/* Inside the mobile filter Sheet (a Radix Dialog), the Sheet's scroll
              lock cancels wheel/touchmove events at the document level unless
              they come from the Sheet's own DOM. This popover is portaled to
              <body>, so on phones the list could not scroll. Stopping the
              events here keeps them away from that listener; the list then
              scrolls natively, and overscroll-contain stops scroll chaining. */}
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
                  className={cn(
                    "mr-2 h-4 w-4",
                    selected === null ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="text-muted-foreground">All restaurants</span>
              </CommandItem>
              {restaurants.map((r) => (
                <CommandItem
                  key={r.id}
                  value={r.name}
                  onSelect={() => {
                    onSelect(r.id);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <Check
                    className={cn(
                      "h-4 w-4",
                      selected?.id === r.id ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <RestaurantBadge name={r.name} size="sm" />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
