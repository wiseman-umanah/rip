/**
 * A tiny event bus for lightning. The sky (components/lightning.tsx) fires a strike; anything on the
 * page can react to it (the hand twitches, the ghost's eyes flare, the thunder rolls).
 */
export type Strike = {
  /** 0..1, how bright and how close. Close strikes crack louder and sooner. */
  intensity: number;
  /** Horizontal position of the bolt, 0..1 across the viewport. */
  x: number;
};

type Listener = (strike: Strike) => void;

const listeners = new Set<Listener>();
let requestHandler: ((intensity: number) => void) | null = null;

export function onStrike(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitStrike(strike: Strike) {
  for (const fn of listeners) fn(strike);
}

/** Called by the sky to accept strike requests from elsewhere (e.g. the CTA). */
export function setStrikeHandler(fn: typeof requestHandler) {
  requestHandler = fn;
}

/** Ask the sky for a strike right now. Falls back to just emitting when no sky is mounted. */
export function requestStrike(intensity = 1) {
  if (requestHandler) requestHandler(intensity);
  else emitStrike({ intensity, x: 0.5 });
}
