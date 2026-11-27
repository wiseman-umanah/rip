/**
 * Optional recorded sounds. Every effect is synthesised in lib/sound.ts, so the page works with this
 * list empty. To use a real recording instead, drop the file in /public/sounds and list it here; when
 * a list has files, one is picked at random each time and the synthesised version is skipped.
 *
 * "hymn" loops for as long as the graveyard is open; everything else plays once.
 *
 * Example:
 *   witch: ["/sounds/witch-cackle-1.mp3", "/sounds/witch-cackle-2.mp3"],
 */
export const SOUND_FILES: Partial<
  Record<"thunder" | "ghost" | "witch" | "bats" | "loader" | "laugh" | "hymn", string[]>
> = {
  // A man's evil laughter, public domain ("Evil laughter" by stilgar, via Wikimedia Commons / pdsounds.org),
  // cut into four takes and made ghostlier: pitched down, doubled, and echoing. See public/sounds/CREDITS.md.
  laugh: ["/sounds/laugh-1.mp3", "/sounds/laugh-2.mp3", "/sounds/laugh-3.mp3", "/sounds/laugh-4.mp3"],
};
