import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FloatPriceInfo, PriceSourceId } from "../../shared/pricing";
import { formatPrice } from "../../shared/currency";
import { PriceSourceIcon } from "./PriceSourceIcon";
import { sourceLabel } from "../utils/priceSettings";
import { getMarketListingUrl } from "../utils/marketLinks";

export type PricePickMode = "lowest" | "highest";

const TOOLTIP_MARGIN = 12;
const TOOLTIP_OVERLAP = 10;
const HIDE_DELAY_MS = 400;

interface PriceWithSourceProps {
  price: number | null | undefined;
  source?: PriceSourceId | null;
  marketHashName?: string;
  bySource?: Partial<Record<PriceSourceId, number | null>>;
  enabledSources?: PriceSourceId[];
  pickMode?: PricePickMode;
  iconSize?: number;
  className?: string;
  floatPrice?: FloatPriceInfo;
}

function clampTooltipPosition(
  anchorRect: DOMRect,
  tooltipEl: HTMLElement
): { top: number; left: number; placement: "above" | "below" } {
  const tw = tooltipEl.offsetWidth;
  const th = tooltipEl.offsetHeight;
  const centerX = anchorRect.left + anchorRect.width / 2;

  let placement: "above" | "below" = "above";
  let top = anchorRect.top - th + TOOLTIP_OVERLAP;
  if (top < TOOLTIP_MARGIN) {
    placement = "below";
    top = anchorRect.bottom - TOOLTIP_OVERLAP;
  }
  if (top + th > window.innerHeight - TOOLTIP_MARGIN) {
    top = Math.max(TOOLTIP_MARGIN, window.innerHeight - TOOLTIP_MARGIN - th);
  }

  const half = tw / 2;
  const left = Math.min(
    window.innerWidth - TOOLTIP_MARGIN - half,
    Math.max(TOOLTIP_MARGIN + half, centerX)
  );

  return { top, left, placement };
}

export function PriceWithSource({
  price,
  source,
  marketHashName = "",
  bySource,
  enabledSources = [],
  pickMode = "lowest",
  iconSize = 16,
  className = "",
  floatPrice,
}: PriceWithSourceProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [tooltipPos, setTooltipPos] = useState<{ top: number; left: number } | null>(null);
  const [tooltipPlacement, setTooltipPlacement] = useState<"above" | "below">("above");
  const showBreakdown = enabledSources.length > 0 && Boolean(marketHashName);

  const cancelHide = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const isPointerOverTooltipZone = useCallback(() => {
    return Boolean(
      anchorRef.current?.matches(":hover") || tooltipRef.current?.matches(":hover")
    );
  }, []);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const tip = tooltipRef.current;
    if (!anchor || !tip) return;
    const next = clampTooltipPosition(anchor.getBoundingClientRect(), tip);
    setTooltipPos({ top: next.top, left: next.left });
    setTooltipPlacement(next.placement);
  }, []);

  const showTooltip = useCallback(() => {
    if (!showBreakdown) return;
    cancelHide();
    setTooltipOpen(true);
  }, [showBreakdown, cancelHide]);

  const scheduleHide = useCallback(() => {
    cancelHide();
    hideTimerRef.current = setTimeout(() => {
      if (isPointerOverTooltipZone()) return;
      setTooltipOpen(false);
      setTooltipPos(null);
    }, HIDE_DELAY_MS);
  }, [cancelHide, isPointerOverTooltipZone]);

  const onAnchorLeave = useCallback(() => {
    scheduleHide();
  }, [scheduleHide]);

  const onTooltipLeave = useCallback(() => {
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => () => cancelHide(), [cancelHide]);

  useLayoutEffect(() => {
    if (!tooltipOpen) return;
    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [tooltipOpen, updatePosition, enabledSources, bySource, price]);

  const highlightSource = source;
  const showFloatWarn = floatPrice?.kind === "fallback";
  const tooltipTitle = floatPrice
    ? floatPrice.note
    : pickMode === "lowest"
      ? "Lowest price per marketplace (CSFloat uses min_float / max_float for your wear)"
      : "Highest price per marketplace (CSFloat filtered to outcome wear float)";

  return (
    <>
      <span
        ref={anchorRef}
        className={`price-with-source ${className}`.trim()}
        onMouseEnter={showTooltip}
        onMouseLeave={onAnchorLeave}
        onFocus={showTooltip}
        onBlur={(e) => {
          const next = e.relatedTarget;
          if (next instanceof Node && tooltipRef.current?.contains(next)) return;
          scheduleHide();
        }}
      >
        <span className="price-with-source-value">{formatPrice(price)}</span>
        {showFloatWarn && (
          <span className="price-float-warn" title={floatPrice?.note} aria-label={floatPrice?.note}>
            !
          </span>
        )}
        {source && price != null && (
          <PriceSourceIcon
            source={source}
            size={iconSize}
            className="price-with-source-badge"
          />
        )}
      </span>
      {tooltipOpen &&
        showBreakdown &&
        createPortal(
          <div
            ref={tooltipRef}
            className={`price-breakdown-tooltip price-breakdown-tooltip-fixed price-breakdown-tooltip-${tooltipPlacement}`}
            role="tooltip"
            style={
              tooltipPos
                ? { top: tooltipPos.top, left: tooltipPos.left, visibility: "visible" }
                : { top: -9999, left: 0, visibility: "hidden" }
            }
            onMouseEnter={showTooltip}
            onMouseLeave={onTooltipLeave}
          >
            <span className="price-breakdown-title">{tooltipTitle}</span>
            {enabledSources.map((id) => {
              const url = getMarketListingUrl(id, marketHashName);
              const row = (
                <>
                  <PriceSourceIcon source={id} size={16} className="price-breakdown-icon" />
                  <span className="price-breakdown-label">{sourceLabel(id)}</span>
                  <span className="price-breakdown-value">{formatPrice(bySource?.[id] ?? null)}</span>
                </>
              );
              return url ? (
                <a
                  key={id}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`price-breakdown-row price-breakdown-row-link${
                    id === highlightSource ? " price-breakdown-row-best" : ""
                  }`}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {row}
                  <span className="price-breakdown-external" aria-hidden>
                    ↗
                  </span>
                </a>
              ) : (
                <span
                  key={id}
                  className={`price-breakdown-row${
                    id === highlightSource ? " price-breakdown-row-best" : ""
                  }`}
                >
                  {row}
                </span>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}