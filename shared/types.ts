export interface Rarity {
  id: string;
  name: string;
  color: string;
}

export interface Wear {
  id: string;
  name: string;
}

export interface CollectionRef {
  id: string;
  name: string;
  image?: string;
}

export interface Skin {
  id: string;
  name: string;
  weapon?: { id: string; name: string };
  category?: { id: string; name: string };
  pattern?: { id: string; name: string };
  min_float: number;
  max_float: number;
  rarity: Rarity;
  stattrak: boolean;
  souvenir: boolean;
  wears: Wear[];
  collections: CollectionRef[];
  image: string;
}

export interface CollectionSkin {
  id: string;
  name: string;
  rarity: Rarity;
  image: string;
}

export interface Collection {
  id: string;
  name: string;
  contains: CollectionSkin[];
  crates?: { id: string; name: string; image?: string }[];
  image?: string;
}

export interface CrateRareItem {
  id: string;
  name: string;
  rarity: Rarity;
  image?: string;
}

export interface Crate {
  id: string;
  name: string;
  contains_rare?: CrateRareItem[];
}

export interface TradeUpInput {
  skinId: string;
  wear: string;
  float: number;
  stattrak?: boolean;
}

export interface InputSlotResult {
  index: number;
  skinId: string;
  name: string;
  image: string;
  rarity: Rarity;
  collectionName: string;
  wear: string;
  float: number;
  normalizedFloat: number;
  normalizedPercent: number;
  min_float: number;
  max_float: number;
  marketHashName: string;
  price: number | null;
  priceSource?: string | null;
  stattrak: boolean;
}

export interface OutcomeResult {
  skinId: string;
  name: string;
  collectionId: string;
  collectionName: string;
  rarity: Rarity;
  probability: number;
  predictedFloat: number;
  predictedWear: string;
  normalizedFloat: number;
  normalizedPercent: number;
  marketHashName: string;
  image: string;
  price: number | null;
  priceSource?: string | null;
  profitable: boolean;
  min_float: number;
  max_float: number;
}

export interface TradeUpResult {
  contractSize: number;
  contractType: "standard" | "gold";
  inputRarity: string;
  outputRarity: string;
  stattrak: boolean;
  averageNormalizedFloat: number;
  averageNormalizedPercent: number;
  inputCost: number;
  expectedValue: number;
  profit: number;
  roi: number;
  /** Probability that the rolled outcome sells for more than input cost */
  profitChance: number;
  profitChancePercent: number;
  inputs: InputSlotResult[];
  outcomes: OutcomeResult[];
  collectionBreakdown: { collectionId: string; collectionName: string; count: number; chance: number }[];
}

export interface SteamPrice {
  success: boolean;
  lowest_price?: string;
  median_price?: string;
  volume?: string;
}
