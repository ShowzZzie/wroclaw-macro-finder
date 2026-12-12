import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { getBrand, getLogoUrl } from "@/lib/restaurantBrand";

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

/*
 * Google's S2 endpoint answers unknown domains with a 16×16 generic globe
 * instead of an error, and a 16px favicon upscaled into the tile is a blur
 * anyway, so anything that small counts as "no logo" and keeps the monogram.
 */
const MIN_LOGO_PX = 17;

type LogoState = "loading" | "loaded" | "failed";

export function RestaurantBadge(props: RestaurantBadgeProps) {
  // Keyed by name so the logo load state resets when one badge (e.g. the
  // picker trigger) switches restaurants.
  return <Badge key={props.name} {...props} />;
}

function Badge({
  name,
  size = "md",
  showName = true,
  className,
}: RestaurantBadgeProps) {
  const brand = getBrand(name);
  const sizes = sizeMap[size];
  const logoUrl = getLogoUrl(name);
  const [logo, setLogo] = useState<LogoState>(logoUrl ? "loading" : "failed");
  const imgRef = useRef<HTMLImageElement>(null);

  const settle = (img: HTMLImageElement) =>
    setLogo(img.naturalWidth >= MIN_LOGO_PX ? "loaded" : "failed");

  // A cached image can finish before React attaches onLoad.
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) settle(img);
  }, []);

  const showLogo = logo === "loaded";

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span
        aria-hidden
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center overflow-hidden border-2 border-foreground",
          sizes.box,
        )}
        // Many favicons are transparent and drawn for light browser tabs, so
        // a loaded logo sits on a plate (white unless the brand overrides it)
        // rather than the brand colour, which can swallow a same-colour logo.
        style={{
          background: showLogo ? (brand.logoPlate ?? "#ffffff") : brand.bg,
        }}
      >
        {/* Monogram only when there is no usable logo — never underneath one. */}
        {logo === "failed" ? (
          <span
            className={cn(
              "flex items-center justify-center font-bold uppercase leading-none tracking-wide",
              sizes.text,
            )}
            style={{ color: brand.fg }}
          >
            {brand.monogram}
          </span>
        ) : null}

        {logoUrl && logo !== "failed" ? (
          <img
            ref={imgRef}
            src={logoUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => settle(e.currentTarget)}
            onError={() => setLogo("failed")}
            className={cn(
              "h-full w-full object-contain p-[2px] transition-opacity duration-150",
              showLogo ? "opacity-100" : "opacity-0",
            )}
          />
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
