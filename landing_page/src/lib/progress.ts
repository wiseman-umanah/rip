/**
 * Quest progress for this visit: which quests are fixed, which graves have risen, and the perks
 * they earn. Kept in memory (it resets on reload) until the backend owns it.
 */
import { useSyncExternalStore } from "react";

import { USER } from "@/lib/user";

export type PerkId = "first-candle" | "grave-digger" | "first-light" | "banshee-hushed" | "midnight-shift" | "spirit-guide";

type State = {
  /** graveId → which of its four quests are fixed */
  quests: Record<string, boolean[]>;
  risen: string[];
  /** graveIds of risen graves that were banshees */
  hushed: string[];
  midnight: boolean;
  /** Fixed-quest timestamps this session, for the activity grid. */
  log: number[];
};

let state: State = { quests: {}, risen: [], hushed: [], midnight: false, log: [] };
const subs = new Set<() => void>();
const set = (next: State) => {
  state = next;
  subs.forEach((f) => f());
};

export function questsFor(graveId: string) {
  return state.quests[graveId] ?? [false, false, false, false];
}

/** Fix (or un-fix) a quest. Returns any perks this newly earned. */
export function toggleQuest(graveId: string, index: number): PerkId[] {
  const before = earnedPerks();
  const q = [...questsFor(graveId)];
  q[index] = !q[index];
  const hour = new Date().getHours();
  set({
    ...state,
    quests: { ...state.quests, [graveId]: q },
    midnight: state.midnight || (q[index] && hour < 5),
    log: q[index] ? [...state.log, Date.now()] : state.log,
  });
  return earnedPerks().filter((p) => !before.includes(p));
}

/** Push & merge: the grave rises. Returns any perks this newly earned. */
export function resurrect(graveId: string, wasBanshee: boolean): PerkId[] {
  if (state.risen.includes(graveId)) return [];
  const before = earnedPerks();
  set({
    ...state,
    risen: [...state.risen, graveId],
    hushed: wasBanshee ? [...state.hushed, graveId] : state.hushed,
  });
  return earnedPerks().filter((p) => !before.includes(p));
}

export function questsFixed() {
  return USER.pastQuests + Object.values(state.quests).reduce((n, q) => n + q.filter(Boolean).length, 0);
}

export function earnedPerks(): PerkId[] {
  const fixed = questsFixed();
  const risen = state.risen.length;
  const out: PerkId[] = [];
  if (fixed >= 1) out.push("first-candle");
  if (fixed >= 3) out.push("grave-digger");
  if (risen >= 1) out.push("first-light");
  if (state.hushed.length >= 1) out.push("banshee-hushed");
  if (state.midnight) out.push("midnight-shift");
  if (risen >= 3) out.push("spirit-guide");
  return out;
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

/** Re-renders when progress changes. Returns the raw state; use the helpers above to read it. */
export function useProgress() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
