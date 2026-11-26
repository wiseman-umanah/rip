/**
 * Optional recorded sounds. Every effect is synthesised in lib/sound.ts, so the page works with this
 * list empty. To use a real recording instead, drop the file in /public/sounds and list it here; when
 * a list has files, one is picked at random each time and the synthesised version is skipped.
 *
 * Example:
 *   witch: ["/sounds/witch-cackle-1.mp3", "/sounds/witch-cackle-2.mp3"],
 */
export const SOUND_FILES: Partial<Record<"thunder" | "ghost" | "witch" | "bats" | "loader", string[]>> = {};
