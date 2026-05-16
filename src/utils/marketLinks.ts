import type { PriceSourceId } from "../../shared/pricing";

/** Open listing / search on a marketplace for this market hash name. */
export function getMarketListingUrl(
  source: PriceSourceId,
  marketHashName: string
): string | null {
  if (!marketHashName.trim()) return null;
  const enc = encodeURIComponent(marketHashName);

  switch (source) {
    case "steam":
      return `https://steamcommunity.com/market/listings/730/${enc}`;
    case "csfloat":
      return `https://csfloat.com/search?type=buy_now&market_hash_name=${enc}`;
    case "skinport":
      return `https://skinport.com/market?search=${enc}`;
    case "buff":
      return `https://buff.163.com/market/csgo#game=csgo&page_num=1&search=${enc}`;
    case "csmoney":
      return `https://cs.money/en/market/buy/?search=${enc}`;
    case "skinmonkey":
      return `https://skinmonkey.com/trade?q=${enc}`;
    default:
      return null;
  }
}

/** Prefer Steam, then first enabled source with a URL. */
export function getPrimaryMarketUrl(
  marketHashName: string,
  preferred?: PriceSourceId | null,
  enabled: PriceSourceId[] = ["steam", "csfloat"]
): string | null {
  if (preferred) {
    const url = getMarketListingUrl(preferred, marketHashName);
    if (url) return url;
  }
  for (const id of enabled) {
    const url = getMarketListingUrl(id, marketHashName);
    if (url) return url;
  }
  return getMarketListingUrl("steam", marketHashName);
}
