export type Density = "compact" | "comfortable" | "spacious";

export interface DensityTokens {
  /** Vertical gap between sibling rows in a list/table (px). */
  rowGap: number;
  /** Inner vertical padding on a list row or table cell (px). */
  rowPadY: number;
  /** Inner padding on a card body (px, applied symmetrically). */
  cardPad: number;
  /** Vertical gap between stacked cards in a section (px). */
  cardStackGap: number;
}

// Values follow the vertical card rhythm (12/16/24) per
// design review decision 1 (2026-05-03). All values on the 4px Tailwind grid.
export const densityTokens: Record<Density, DensityTokens> = {
  compact:     { rowGap: 2, rowPadY: 8,  cardPad: 12, cardStackGap: 12 },
  comfortable: { rowGap: 4, rowPadY: 12, cardPad: 16, cardStackGap: 16 },
  spacious:    { rowGap: 8, rowPadY: 16, cardPad: 24, cardStackGap: 24 },
};

export function resolveDensity(value: Density | string | null | undefined): DensityTokens {
  if (value && value in densityTokens) return densityTokens[value as Density];
  return densityTokens.comfortable;
}
