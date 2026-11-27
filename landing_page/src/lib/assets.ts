import candleImg from "@/assets/candle.webp";
import ghostImg from "@/assets/ghost.webp";
import ghost1Img from "@/assets/ghost1.webp";
import ghost2Img from "@/assets/ghost2.webp";
import graveCoverImg from "@/assets/grave-cover.webp";
import graveyardImg from "@/assets/graveyard.webp";
import handImg from "@/assets/hand.webp";
import profileCoverImg from "@/assets/profile-cover.webp";
import tombstone1Img from "@/assets/tombstone1.webp";
import tombstone2Img from "@/assets/tombstone2.webp";
import treeImg from "@/assets/tree.webp";
import webImg from "@/assets/web.webp";

/** What the landing scene paints. The loader waits for these when the visit starts at "/". */
export const LANDING_ASSETS = [graveyardImg.src, treeImg.src, handImg.src, ghostImg.src];

/** What The Public Graveyard paints. Waited for on a direct visit, prefetched otherwise. */
export const GRAVEYARD_ASSETS = [
  ghostImg.src,
  ghost1Img.src,
  ghost2Img.src,
  tombstone1Img.src,
  tombstone2Img.src,
  candleImg.src,
  webImg.src,
  graveCoverImg.src,
];

/** What the profile paints (plus the perk art from lib/perks.ts, which loads with the page). */
export const PROFILE_ASSETS = [ghostImg.src, ghost1Img.src, ghost2Img.src, webImg.src, profileCoverImg.src];

export function loadImage(src: string) {
  return new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      img.decode().then(resolve, resolve);
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}
