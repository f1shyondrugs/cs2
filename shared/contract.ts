export const STANDARD_CONTRACT_SIZE = 10;
export const GOLD_CONTRACT_SIZE = 5;
export const COVERT_RARITY_ID = "rarity_ancient_weapon";

export function isGoldContract(rarityId: string | null | undefined): boolean {
  return rarityId === COVERT_RARITY_ID;
}

export function getContractSize(rarityId: string | null | undefined): number {
  return isGoldContract(rarityId) ? GOLD_CONTRACT_SIZE : STANDARD_CONTRACT_SIZE;
}
