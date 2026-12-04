import type { StaticImageData } from "next/image";

import asteroidImg from "@/assets/perks/asteroid.webp";
import axeImg from "@/assets/perks/axe.webp";
import candleImg from "@/assets/perks/candle.webp";
import ravenImg from "@/assets/perks/raven.webp";
import skullImg from "@/assets/perks/skull.webp";
import witchHatImg from "@/assets/perks/witch_hat.webp";
import type { PerkId } from "../../shared/progression";

/** The six perks, as in perk_row.png. Rules live in lib/progress.ts (`earnedPerks`). */
export const PERKS: Array<{ id: PerkId; name: string; how: string; image: StaticImageData; glow: string }> = [
  { id: "first-candle", name: "First Candle", how: "Complete your first quest", image: candleImg, glow: "rgba(255,170,60,0.45)" },
  { id: "grave-digger", name: "Grave Digger", how: "Complete 3 quests", image: axeImg, glow: "rgba(170,140,255,0.35)" },
  { id: "first-light", name: "First Light", how: "Resurrect your first project", image: skullImg, glow: "rgba(80,240,140,0.5)" },
  { id: "banshee-hushed", name: "Banshee Hushed", how: "Resurrect a Banshee-level ghost", image: witchHatImg, glow: "rgba(190,90,255,0.45)" },
  { id: "midnight-shift", name: "Midnight Shift", how: "Finish a quest between 12–5 AM", image: asteroidImg, glow: "rgba(220,140,255,0.45)" },
  { id: "spirit-guide", name: "Spirit Guide", how: "Resurrect 3 projects", image: ravenImg, glow: "rgba(255,80,80,0.35)" },
];

export const perkById = (id: PerkId) => PERKS.find((p) => p.id === id)!;
