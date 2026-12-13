import { RotateCcw } from "lucide-react";

import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  BoxLabel,
  FilterBox,
  NumberField,
  RestaurantPicker,
  Segmented,
  TONE,
  Unit,
} from "./controls";
import {
  DEFAULT_CONSTRAINTS,
  type BoundMode,
  type MacroBound,
  type MacroKey,
  type OrderConstraints,
} from "./solver";

export const KCAL_CEIL = 2500;

const MACROS: ReadonlyArray<{ key: MacroKey; label: string; ceil: number }> = [
  { key: "protein", label: "Protein", ceil: 150 },
  { key: "carbs", label: "Carbs", ceil: 250 },
  { key: "fats", label: "Fats", ceil: 120 },
];

const MODES: ReadonlyArray<{ value: BoundMode; label: string }> = [
  { value: "off", label: "Off" },
  { value: "min", label: "Min" },
  { value: "max", label: "Max" },
  { value: "range", label: "Range" },
];

const ITEM_COUNTS: ReadonlyArray<{ value: OrderConstraints["maxItems"]; label: string }> = [
  { value: 1, label: "1" },
  { value: 2, label: "≤2" },
  { value: 3, label: "≤3" },
  { value: 4, label: "≤4" },
  { value: 5, label: "≤5" },
];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface Props {
  values: OrderConstraints;
  onChange: (next: OrderConstraints) => void;
  restaurants: string[];
  restaurantsLoading: boolean;
}

export function OrderFilters({ values, onChange, restaurants, restaurantsLoading }: Props) {
  const set = <K extends keyof OrderConstraints>(key: K, v: OrderConstraints[K]) =>
    onChange({ ...values, [key]: v });

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 md:gap-3 lg:grid-cols-4">
        <KcalControl value={values.kcal} onChange={(v) => set("kcal", v)} />
        {MACROS.map((m) => (
          <MacroControl
            key={m.key}
            label={m.label}
            tone={m.key}
            ceil={m.ceil}
            value={values[m.key]}
            onChange={(v) => set(m.key, v)}
          />
        ))}
      </div>

      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:gap-3">
        <FilterBox>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center md:flex-col md:items-stretch">
            <div className="min-w-0 flex-1 space-y-1.5">
              <BoxLabel>Restaurant</BoxLabel>
              <RestaurantPicker
                restaurants={restaurants}
                loading={restaurantsLoading}
                selected={values.restaurant}
                onSelect={(r) => set("restaurant", r)}
              />
            </div>
            <div className="space-y-1.5 sm:w-44 md:w-full">
              <BoxLabel>Items per order</BoxLabel>
              <Segmented
                label="Items per order"
                options={ITEM_COUNTS}
                value={values.maxItems}
                onChange={(v) => set("maxItems", v)}
                className="h-9"
              />
            </div>
          </div>
        </FilterBox>

        <FilterBox>
          <div className="flex h-full flex-col justify-center gap-2">
            <ToggleRow
              label="Close matches"
              hint={
                <span className="flex items-center gap-1">
                  ±
                  <NumberField
                    aria-label="Kcal tolerance"
                    value={values.kcalTol}
                    disabled={!values.allowClose}
                    className="h-6 w-11 text-xs"
                    onCommit={(n) => set("kcalTol", clamp(n, 0, 500))}
                  />
                  kcal ±
                  <NumberField
                    aria-label="Macro tolerance in grams"
                    value={values.macroTol}
                    disabled={!values.allowClose}
                    className="h-6 w-9 text-xs"
                    onCommit={(n) => set("macroTol", clamp(n, 0, 50))}
                  />
                  g
                </span>
              }
              checked={values.allowClose}
              onChange={(v) => set("allowClose", v)}
            />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <ToggleRow
                label="2× same item"
                title="Allow an item twice in one order (only items that come in a single size)"
                checked={values.allowDoubles}
                onChange={(v) => set("allowDoubles", v)}
              />
              <ToggleRow
                label="Drinks"
                checked={values.includeDrinks}
                onChange={(v) => set("includeDrinks", v)}
              />
              <ToggleRow
                label="Sauces & extras"
                checked={values.includeSauces}
                onChange={(v) => set("includeSauces", v)}
              />
              <ToggleRow
                label="Outdated"
                title="Items no longer in the chain's latest nutrition sheet, most likely off the menu"
                checked={values.includeOutdated}
                onChange={(v) => set("includeOutdated", v)}
              />
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-muted-foreground hover:text-foreground"
                onClick={() => onChange(DEFAULT_CONSTRAINTS)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </Button>
            </div>
          </div>
        </FilterBox>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  title,
  checked,
  onChange,
}: {
  label: string;
  hint?: React.ReactNode;
  title?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2 select-none" title={title}>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
      <span className="text-xs font-semibold">{label}</span>
      {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

function KcalControl({
  value,
  onChange,
}: {
  value: OrderConstraints["kcal"];
  onChange: (v: OrderConstraints["kcal"]) => void;
}) {
  return (
    <FilterBox tone="kcal">
      <div className="space-y-2">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <BoxLabel>Kcal</BoxLabel>
          <div className="flex items-baseline gap-1">
            <NumberField
              aria-label="Minimum kcal"
              value={value.min}
              onCommit={(n) => onChange({ min: clamp(n, 0, value.max), max: value.max })}
            />
            <span aria-hidden className="font-mono text-xs font-bold text-muted-foreground">
              –
            </span>
            <NumberField
              aria-label="Maximum kcal"
              value={value.max}
              onCommit={(n) => onChange({ min: value.min, max: clamp(n, value.min, KCAL_CEIL) })}
            />
            <Unit>kcal</Unit>
          </div>
        </div>
        <Slider
          min={0}
          max={KCAL_CEIL}
          step={25}
          minStepsBetweenThumbs={0}
          value={[value.min, value.max]}
          onValueChange={([lo, hi]) =>
            lo !== undefined && hi !== undefined && onChange({ min: lo, max: hi })
          }
          rangeClassName={TONE.kcal.fill}
          thumbLabels={["Minimum kcal", "Maximum kcal"]}
        />
      </div>
    </FilterBox>
  );
}

function MacroControl({
  label,
  tone,
  ceil,
  value,
  onChange,
}: {
  label: string;
  tone: MacroKey;
  ceil: number;
  value: MacroBound;
  onChange: (v: MacroBound) => void;
}) {
  const name = label.toLowerCase();
  const off = value.mode === "off";
  const showMin = value.mode === "min" || value.mode === "range";
  const showMax = value.mode === "max" || value.mode === "range";

  const sliderValue =
    value.mode === "range"
      ? [value.min, value.max]
      : value.mode === "max"
        ? [value.max]
        : [value.min];

  const onSlide = (vals: number[]) => {
    const [a, b] = vals;
    if (a === undefined) return;
    if (value.mode === "range" && b !== undefined) onChange({ ...value, min: a, max: b });
    else if (value.mode === "max") onChange({ ...value, max: a });
    else onChange({ ...value, min: a });
  };

  return (
    <FilterBox tone={tone}>
      <div className="space-y-2">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <BoxLabel>{label}</BoxLabel>
          <div className="flex items-baseline gap-1">
            {off ? <Unit off>any</Unit> : null}
            {showMin ? (
              <NumberField
                aria-label={`Minimum ${name} in grams`}
                value={value.min}
                onCommit={(n) =>
                  onChange({
                    ...value,
                    min: clamp(n, 0, value.mode === "range" ? value.max : ceil),
                  })
                }
              />
            ) : null}
            {showMin && showMax ? (
              <span aria-hidden className="font-mono text-xs font-bold text-muted-foreground">
                –
              </span>
            ) : null}
            {showMax ? (
              <NumberField
                aria-label={`Maximum ${name} in grams`}
                value={value.max}
                onCommit={(n) =>
                  onChange({
                    ...value,
                    max: clamp(n, value.mode === "range" ? value.min : 0, ceil),
                  })
                }
              />
            ) : null}
            {!off ? <Unit>g</Unit> : null}
          </div>
        </div>
        <Segmented
          label={`${label} constraint`}
          options={MODES}
          value={value.mode}
          onChange={(mode) => {
            // Keep the pair ordered when switching into range mode.
            const lo = Math.min(value.min, value.max);
            const hi = Math.max(value.min, value.max);
            onChange(mode === "range" ? { mode, min: lo, max: hi } : { ...value, mode });
          }}
        />
        <Slider
          min={0}
          max={ceil}
          step={1}
          minStepsBetweenThumbs={0}
          disabled={off}
          value={sliderValue}
          onValueChange={onSlide}
          rangeClassName={cn(TONE[tone].fill, off && "opacity-30")}
          thumbLabels={
            value.mode === "range"
              ? [`Minimum ${name}`, `Maximum ${name}`]
              : [`${value.mode === "max" ? "Maximum" : "Minimum"} ${name}`]
          }
          className={cn(off && "opacity-40")}
        />
      </div>
    </FilterBox>
  );
}
