import { useAuth } from "@/context/AuthContext";
import type { TierFeature } from "@shared/tiers";

/**
 * Whether the workspace's tier includes a feature, as the server resolved it
 * (so a self-hosted install reads its own column, whatever tier its row
 * stores). Unknown reads as included: the server is the gate, this only
 * spares a call it would refuse and picks what the screen offers.
 */
export function useFeature(feature: TierFeature): boolean {
  return useAuth().currentWorkspace?.features?.[feature] !== false;
}
