/** Official CS2 weapon skin rarity colors */
export const RARITY_STYLES: Record<
  string,
  { name: string; color: string; bg: string; border: string }
> = {
  rarity_common_weapon: {
    name: "Consumer Grade",
    color: "#b0c3d9",
    bg: "rgba(176, 195, 217, 0.12)",
    border: "rgba(176, 195, 217, 0.45)",
  },
  rarity_uncommon_weapon: {
    name: "Industrial Grade",
    color: "#5e98d9",
    bg: "rgba(94, 152, 217, 0.12)",
    border: "rgba(94, 152, 217, 0.5)",
  },
  rarity_rare_weapon: {
    name: "Mil-Spec Grade",
    color: "#4b69ff",
    bg: "rgba(75, 105, 255, 0.12)",
    border: "rgba(75, 105, 255, 0.55)",
  },
  rarity_mythical_weapon: {
    name: "Restricted",
    color: "#8847ff",
    bg: "rgba(136, 71, 255, 0.12)",
    border: "rgba(136, 71, 255, 0.55)",
  },
  rarity_legendary_weapon: {
    name: "Classified",
    color: "#d32ce6",
    bg: "rgba(211, 44, 230, 0.12)",
    border: "rgba(211, 44, 230, 0.55)",
  },
  rarity_ancient_weapon: {
    name: "Covert",
    color: "#eb4b4b",
    bg: "rgba(235, 75, 75, 0.12)",
    border: "rgba(235, 75, 75, 0.55)",
  },
  rarity_ancient: {
    name: "Extraordinary",
    color: "#e4ae39",
    bg: "rgba(228, 174, 57, 0.14)",
    border: "rgba(228, 174, 57, 0.55)",
  },
  rarity_contraband_weapon: {
    name: "Contraband",
    color: "#e4ae39",
    bg: "rgba(228, 174, 57, 0.12)",
    border: "rgba(228, 174, 57, 0.55)",
  },
};

/** Knives/gloves in CS2 UI — gold tier (API often tags them as Covert). */
export const EXTRAORDINARY_RARITY = {
  id: "rarity_ancient",
  name: "Extraordinary",
  color: "#e4ae39",
} as const;

export function isKnifeOrGloveName(name: string): boolean {
  return name.startsWith("★");
}

/** Use gold Extraordinary styling for ★ items even when API says Covert. */
export function getDisplayRarity(
  rarity: { id: string; name: string; color?: string },
  itemName: string
): { id: string; name: string; color: string } {
  if (isKnifeOrGloveName(itemName) && rarity.id === "rarity_ancient_weapon") {
    return { ...EXTRAORDINARY_RARITY };
  }
  return {
    id: rarity.id,
    name: rarity.name,
    color: rarity.color ?? getRarityStyle(rarity.id).color,
  };
}

export function getRarityStyle(rarityId: string) {
  return (
    RARITY_STYLES[rarityId] ?? {
      name: "Unknown",
      color: "#8b95a8",
      bg: "rgba(139, 149, 168, 0.1)",
      border: "rgba(139, 149, 168, 0.35)",
    }
  );
}

export const TRADEUP_INPUT_RARITIES = [
  { id: "rarity_common_weapon", name: "Consumer" },
  { id: "rarity_uncommon_weapon", name: "Industrial" },
  { id: "rarity_rare_weapon", name: "Mil-Spec" },
  { id: "rarity_mythical_weapon", name: "Restricted" },
  { id: "rarity_legendary_weapon", name: "Classified" },
  { id: "rarity_ancient_weapon", name: "Covert" },
] as const;

/** Map stored trade-up rarity label back to a style id. */
export function rarityIdFromDisplayName(name: string, contractType?: string): string {
  if (name === "Extraordinary" || contractType === "gold") return "rarity_ancient";
  const exact = Object.entries(RARITY_STYLES).find(([, s]) => s.name === name);
  if (exact) return exact[0];
  const lower = name.toLowerCase();
  if (lower.includes("consumer")) return "rarity_common_weapon";
  if (lower.includes("industrial")) return "rarity_uncommon_weapon";
  if (lower.includes("mil-spec") || lower.includes("milspec")) return "rarity_rare_weapon";
  if (lower.includes("restricted")) return "rarity_mythical_weapon";
  if (lower.includes("classified")) return "rarity_legendary_weapon";
  if (lower.includes("covert")) return "rarity_ancient_weapon";
  return "rarity_common_weapon";
}
