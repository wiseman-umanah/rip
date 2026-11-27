import type { StaticImageData } from "next/image";

import { AVATARS } from "@/lib/avatars";

/**
 * The signed-in soul. Sample data until the backend exists; then the avatar will be bound to the
 * account. For now every page load draws a new avatar from the 25 in the sheet.
 */
export const USER = {
  title: "Grave Digger",
  handle: "ada-demo",
  rank: "Wandering Soul",
  nextRank: "Restless Spirit",
  streak: 4,
  /** Quests finished before this session (feeds the perks and the activity grid). */
  pastQuests: 7,
  pastXp: 168,
};

let avatar: StaticImageData | null = null;

/** This page load's avatar. Chosen once, on the client, the first time anything asks. */
export function userAvatar() {
  if (!avatar) avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  return avatar;
}
