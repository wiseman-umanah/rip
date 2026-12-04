// The one definition of the spirit tiers. The Worker and src/lib/repos.ts both read the band size from here.
export const TIER_BANDS = ["whisper", "restless", "poltergeist", "banshee"] as const;

export type Tier = (typeof TIER_BANDS)[number];

/** Haunt score points per tier: 0-24, 25-49, 50-74, 75-100 (100 stays in the last band). */
export const TIER_BAND_SIZE = 25;

/** 0 to 3, the integer part of score / 25 limited to the last band. */
export function tierIndexFor(score: number): number {
  return Math.min(TIER_BANDS.length - 1, Math.max(0, Math.floor(score / TIER_BAND_SIZE)));
}

export function tierFor(score: number): Tier {
  return TIER_BANDS[tierIndexFor(score)];
}
