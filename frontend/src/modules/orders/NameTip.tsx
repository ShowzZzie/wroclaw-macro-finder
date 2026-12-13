import { useEffect, useRef, useState, type ReactNode } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const HOVER_DELAY_MS = 250;

/**
 * A one-line item name that shows its full text in a tooltip: on hover with
 * a mouse, on tap on touch screens. The tooltip is portalled, so opening it
 * never moves the row (zero layout shift).
 */
export function NameTip({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const pointer = useRef<string>("");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), HOVER_DELAY_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label={label}
          className={cn("cursor-help outline-none focus-visible:underline", className)}
          onPointerDown={(e) => {
            pointer.current = e.pointerType;
          }}
          onPointerEnter={(e) => e.pointerType === "mouse" && show()}
          onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
          onClick={(e) => {
            // Mouse users already get it on hover; a click shouldn't toggle it shut.
            if (pointer.current === "mouse") e.preventDefault();
          }}
        >
          {children}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="pointer-events-none w-auto max-w-[min(24rem,calc(100vw-2rem))] px-2.5 py-1.5 text-sm font-bold leading-snug"
      >
        {label}
      </PopoverContent>
    </Popover>
  );
}
