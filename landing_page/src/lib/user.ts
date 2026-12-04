/**
 * Sample progress for the signed-in soul, until the backend tracks it. Who the soul is (name, login,
 * avatar) comes from `useSoul()`, never from here.
 */
export const USER = {
  rank: "Wandering Soul",
  nextRank: "Restless Spirit",
  streak: 4,
  /** Quests finished before this session (feeds the perks and the activity grid). */
  pastQuests: 7,
  pastXp: 168,
};
