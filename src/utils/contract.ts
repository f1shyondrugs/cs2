import { getContractSize, isGoldContract } from "../../shared/contract";
import { getRarityStyle } from "../../shared/rarities";
import type { Skin } from "../../shared/types";
import type { SlotState } from "../types/slot";

export { getContractSize, isGoldContract };

export function getContractRarityId(slots: SlotState[]): string | null {
  const first = slots.find((s) => s.skin);
  return first?.skin?.rarity.id ?? null;
}

export function getContractRarityName(slots: SlotState[]): string | null {
  const id = getContractRarityId(slots);
  return id ? getRarityStyle(id).name : null;
}

export function canAddSkinToContract(slots: SlotState[], skin: Skin): string | null {
  const contractId = getContractRarityId(slots);
  if (!contractId) return null;
  if (skin.rarity.id === contractId) return null;
  const expected = getRarityStyle(contractId).name;
  return `This contract is ${expected} only — "${skin.name}" is ${skin.rarity.name}.`;
}

export function getMismatchedSlotIndices(slots: SlotState[]): number[] {
  const contractId = getContractRarityId(slots);
  if (!contractId) return [];
  return slots
    .map((s, i) => (s.skin && s.skin.rarity.id !== contractId ? i : -1))
    .filter((i) => i >= 0);
}

export function hasUniformRarity(slots: SlotState[]): boolean {
  return getMismatchedSlotIndices(slots).length === 0;
}

export function createEmptySlot(): SlotState {
  return {
    skinId: "",
    wear: "Field-Tested",
    float: 0.15,
    stattrak: false,
  };
}

export function createEmptySlots(count: number): SlotState[] {
  return Array.from({ length: count }, () => createEmptySlot());
}

export function resizeSlots(slots: SlotState[], targetSize: number): SlotState[] {
  if (slots.length === targetSize) return slots;
  if (slots.length > targetSize) return slots.slice(0, targetSize);
  return [...slots, ...createEmptySlots(targetSize - slots.length)];
}
