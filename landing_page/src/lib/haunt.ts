/**
 * Things that happen around the graveyard between lightning strikes: a flock of bats, a ghost's moan,
 * a witch's cackle. components/haunting.tsx schedules them; anything can listen and react.
 */
export type Haunt = { type: "bats"; direction: 1 | -1 } | { type: "ghost" } | { type: "witch" };

type Listener = (haunt: Haunt) => void;
const listeners = new Set<Listener>();

export function onHaunt(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitHaunt(haunt: Haunt) {
  for (const fn of listeners) fn(haunt);
}
