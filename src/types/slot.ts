import type { Skin } from "../../shared/types";

export interface SlotState {
  skinId: string;
  wear: string;
  float: number;
  stattrak?: boolean;
  skin?: Skin;
}
