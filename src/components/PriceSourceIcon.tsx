import type { CSSProperties } from "react";
import type { PriceSourceId } from "../../shared/pricing";
import { sourceLabel } from "../utils/priceSettings";

const ICON_SRC: Record<PriceSourceId, string> = {
  steam: "/icons/markets/steam.png",
  csfloat: "/icons/markets/csfloat.png",
  csmoney: "/icons/markets/csmoney.png",
  skinport: "/icons/markets/skinport.png",
  buff: "/icons/markets/buff.png",
  skinmonkey: "/icons/markets/skinmonkey.png",
};

interface PriceSourceIconProps {
  source: PriceSourceId;
  size?: number;
  className?: string;
  showLabel?: boolean;
}

export function PriceSourceIcon({
  source,
  size = 16,
  className = "",
  showLabel = false,
}: PriceSourceIconProps) {
  const label = sourceLabel(source);
  return (
    <span
      className={`price-source-icon ${className}`.trim()}
      style={{ "--icon-size": `${size}px` } as CSSProperties}
      title={label}
      aria-label={label}
    >
      <img
        src={ICON_SRC[source]}
        alt=""
        className="price-source-icon-img"
        draggable={false}
      />
      {showLabel && <span className="price-source-icon-label">{label}</span>}
    </span>
  );
}
