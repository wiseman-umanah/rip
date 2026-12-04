// XP a quest or a rising is worth. The Worker and the panel both read these, and phase 4 builds
// the ledger on them, so a number changes in exactly one place.
export const QUEST_XP = 24;
/** A pull request from the soul's resurrect branch was merged upstream. */
export const RISING_XP_MERGED = 100;
/** A revived fork (all quests verified, CI green, a release tagged) with nobody left to merge. */
export const RISING_XP_FORK = 50;

export const risingXp = (kind: "merged" | "fork"): number =>
  kind === "merged" ? RISING_XP_MERGED : RISING_XP_FORK;
