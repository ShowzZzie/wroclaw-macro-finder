import { cn } from "@/lib/utils";
import { getBrand } from "@/lib/restaurantBrand";
import { LOGO_SPRITE_URL, getLogoTile, useLogosReady } from "@/lib/logoSprite";

interface RestaurantBadgeProps {
  name: string;
  size?: "sm" | "md" | "lg";
  showName?: boolean;
  className?: string;
}

const sizeMap = {
  sm: { box: "h-7 w-7", text: "text-[10px]", name: "text-sm" },
  md: { box: "h-9 w-9", text: "text-[11px]", name: "text-sm" },
  lg: { box: "h-12 w-12", text: "text-sm", name: "text-base" },
} as const;

export function RestaurantBadge({
  name,
  size = "md",
  showName = true,
  className,
}: RestaurantBadgeProps) {
  const brand = getBrand(name);
  const sizes = sizeMap[size];
  const tile = getLogoTile(name);
  const ready = useLogosReady();

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span
        aria-hidden
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center overflow-hidden border-2 border-foreground",
          sizes.box,
        )}
        style={{ background: brand.bg }}
      >
        <span
          className={cn(
            "flex items-center justify-center font-bold uppercase leading-none tracking-wide",
            sizes.text,
          )}
          style={{ color: brand.fg }}
        >
          {brand.monogram}
        </span>

        {/*
         * The logo sits on its own opaque plate over the monogram, so a
         * transparent favicon never shows the monogram through it. Until the
         * sprite is decoded the plate is invisible; badges mounted after that
         * (filter changes, shared links on a warm cache) paint the logo
         * immediately, with no transition.
         */}
        {tile ? (
          <span
            className={cn(
              "absolute inset-0 transition-opacity duration-200",
              ready ? "opacity-100" : "opacity-0",
            )}
            style={{ background: brand.logoPlate ?? "#ffffff" }}
          >
            {ready ? (
              <span
                className="absolute inset-[2px] bg-no-repeat"
                style={{
                  backgroundImage: `url(${LOGO_SPRITE_URL})`,
                  backgroundSize: tile.size,
                  backgroundPosition: tile.position,
                }}
              />
            ) : null}
          </span>
        ) : null}
      </span>

      {showName ? (
        <span
          className={cn("truncate font-semibold text-foreground", sizes.name)}
        >
          {name}
        </span>
      ) : null}
    </div>
  );
}
