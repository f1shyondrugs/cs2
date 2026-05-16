/** Steam Community Market currency ID (EUR). See Steam wallet currency codes. */
export const STEAM_CURRENCY_ID = 3;

export const CURRENCY_CODE = "EUR";
export const CURRENCY_SYMBOL = "€";

export function formatPrice(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: CURRENCY_CODE,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
