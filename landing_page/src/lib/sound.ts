/**
 * The graveyard's sounds — thunder, wind, ghost moans, a witch's cackle, bats, and the loader's
 * heartbeat — synthesised with the Web Audio API, so there is nothing to download. Any of them can be
 * swapped for a recording in lib/sound-files.ts.
 *
 * Sound is ON by default. Browsers refuse to play audio until the visitor clicks, taps or presses a
 * key, so until then the sound button pulses and the first gesture anywhere wakes the audio. Muting
 * is remembered in localStorage.
 */
import { useSyncExternalStore } from "react";

import { SOUND_FILES } from "@/lib/sound-files";

const STORAGE_KEY = "revenant:sound";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let reverb: ConvolverNode | null = null;
let brown: AudioBuffer | null = null;
let white: AudioBuffer | null = null;
let wind: { stop: () => void } | null = null;
const fileCache = new Map<string, Promise<AudioBuffer | null>>();

/** What the visitor wants: on unless they muted. */
let wanted = true;
/** Whether the browser is actually letting us play. */
let running = false;
let prefLoaded = false;
const subscribers = new Set<() => void>();

export type SoundState = "on" | "waiting" | "off";

function loadPreference() {
  if (prefLoaded) return;
  prefLoaded = true;
  try {
    wanted = localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    wanted = true;
  }
}

function savePreference() {
  try {
    localStorage.setItem(STORAGE_KEY, wanted ? "on" : "off");
  } catch {
    /* private mode: preference just isn't remembered */
  }
}

function notify() {
  for (const fn of subscribers) fn();
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

function noiseBuffer(context: AudioContext, seconds: number, kind: "brown" | "white") {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") data[i] = w;
      else {
        last = (last + 0.02 * w) / 1.02;
        data[i] = last * 3.5;
      }
    }
  }
  return buffer;
}

/** A long, dark, decaying impulse: the "stone crypt" every voice is sent through. */
function impulse(context: AudioContext, seconds: number, decay: number) {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
  }
  return buffer;
}

function ensureContext() {
  if (ctx) return ctx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  master = ctx.createGain();
  master.gain.value = 0.85;

  // A gentle compressor keeps a close strike from clipping when sounds overlap.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);

  reverb = ctx.createConvolver();
  reverb.buffer = impulse(ctx, 3.2, 2.6);
  const wet = ctx.createGain();
  wet.gain.value = 0.55;
  reverb.connect(wet).connect(master);

  brown = noiseBuffer(ctx, 9, "brown");
  white = noiseBuffer(ctx, 1, "white");
  return ctx;
}

function ready() {
  return wanted && running && ctx && master && reverb && brown && white ? { c: ctx, out: master, verb: reverb } : null;
}

/** Route a voice to the dry mix and the crypt reverb. */
function sendTo(node: AudioNode, dry: number, wetAmount: number) {
  const r = ready();
  if (!r) return;
  const d = r.c.createGain();
  d.gain.value = dry;
  const w = r.c.createGain();
  w.gain.value = wetAmount;
  node.connect(d).connect(r.out);
  node.connect(w).connect(r.verb);
}

/** Plays a recording from SOUND_FILES if there is one. Returns false to fall back to the synth. */
function playFile(kind: keyof typeof SOUND_FILES, opts: { gain?: number; pan?: number; delay?: number } = {}) {
  const list = SOUND_FILES[kind];
  const r = ready();
  if (!list?.length || !r) return false;
  const url = pick(list);
  let buffer = fileCache.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((res) => res.arrayBuffer())
      .then((data) => r.c.decodeAudioData(data))
      .catch(() => null);
    fileCache.set(url, buffer);
  }
  buffer.then((b) => {
    const now = ready();
    if (!b || !now) return;
    const src = now.c.createBufferSource();
    src.buffer = b;
    const g = now.c.createGain();
    g.gain.value = opts.gain ?? 1;
    const p = now.c.createStereoPanner();
    p.pan.value = opts.pan ?? 0;
    src.connect(g).connect(p);
    sendTo(p, 0.9, 0.25);
    src.start(now.c.currentTime + (opts.delay ?? 0));
  });
  return true;
}

/* ------------------------------------------------------------------ wind */

function startWind() {
  const r = ready();
  if (!r || wind) return;
  const { c } = r;
  const src = c.createBufferSource();
  src.buffer = brown;
  src.loop = true;

  const band = c.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 420;
  band.Q.value = 0.9;

  // A slow LFO sweeps the filter so the wind howls and settles.
  const lfo = c.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoDepth = c.createGain();
  lfoDepth.gain.value = 260;
  lfo.connect(lfoDepth).connect(band.frequency);

  const gain = c.createGain();
  gain.gain.setValueAtTime(0, c.currentTime);
  gain.gain.linearRampToValueAtTime(0.09, c.currentTime + 3);

  src.connect(band).connect(gain).connect(r.out);
  src.start();
  lfo.start();

  wind = {
    stop() {
      gain.gain.cancelScheduledValues(c.currentTime);
      gain.gain.setTargetAtTime(0, c.currentTime, 0.3);
      src.stop(c.currentTime + 1.5);
      lfo.stop(c.currentTime + 1.5);
    },
  };
}

function stopWind() {
  wind?.stop();
  wind = null;
}

/* --------------------------------------------------------------- thunder */

/** One roll of thunder. `intensity` 1 is a strike right overhead; 0.2 is a storm far off. */
export function playThunder(intensity = 0.7) {
  const close = Math.max(0, Math.min(1, intensity));
  // Sound travels slower than light: distant strikes arrive later.
  const delay = rand(0.05, 0.25) + (1 - close) * rand(0.6, 1.6);
  if (playFile("thunder", { gain: 0.4 + close * 0.6, delay })) return;
  const r = ready();
  if (!r || !brown || !white) return;
  const { c, out } = r;

  const t0 = c.currentTime + delay;
  const duration = rand(3.5, 6) + close * 1.5;

  // The crack: a short high burst, only for nearby strikes.
  if (close > 0.45) {
    const crack = c.createBufferSource();
    crack.buffer = white;
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = rand(700, 1400);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.55 * close, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + rand(0.25, 0.45));
    crack.connect(hp).connect(g).connect(out);
    crack.start(t0);
    crack.stop(t0 + 0.6);
  }

  // The rumble: brown noise through a falling low-pass, with a few uneven swells.
  const rumble = c.createBufferSource();
  rumble.buffer = brown;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.8;
  lp.frequency.setValueAtTime(500 + close * 900, t0);
  lp.frequency.exponentialRampToValueAtTime(90, t0 + duration);

  const g = c.createGain();
  const peak = 0.5 + close * 0.6;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + rand(0.05, 0.2));
  let t = t0 + 0.3;
  for (let i = 0; i < 4; i++) {
    t += rand(0.3, 0.9);
    g.gain.linearRampToValueAtTime(peak * rand(0.35, 1), t);
  }
  g.gain.exponentialRampToValueAtTime(0.0005, t0 + duration);

  // Pan the rumble a little so it feels like it rolls across the sky.
  const pan = c.createStereoPanner();
  pan.pan.setValueAtTime(rand(-0.6, 0.6), t0);
  pan.pan.linearRampToValueAtTime(rand(-0.6, 0.6), t0 + duration);

  rumble.connect(lp).connect(g).connect(pan).connect(out);
  rumble.start(t0, rand(0, 2));
  rumble.stop(t0 + duration + 0.1);
}

/* ----------------------------------------------------------------- ghost */

/** A long, hollow "ooooOOOooo" that swells and sinks, drenched in reverb. */
export function playGhostMoan() {
  const pan = rand(-0.7, 0.7);
  if (playFile("ghost", { gain: 0.8, pan })) return;
  const r = ready();
  if (!r || !brown) return;
  const { c } = r;
  const t0 = c.currentTime + 0.05;
  const dur = rand(3.2, 4.5);
  const base = rand(170, 230);

  const voice = c.createGain();
  voice.gain.setValueAtTime(0, t0);
  voice.gain.linearRampToValueAtTime(0.32, t0 + dur * 0.3);
  voice.gain.linearRampToValueAtTime(0.22, t0 + dur * 0.6);
  voice.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

  // "oo" vowel: two formant bands.
  const f1 = c.createBiquadFilter();
  f1.type = "bandpass";
  f1.frequency.value = 360;
  f1.Q.value = 3;
  const f2 = c.createBiquadFilter();
  f2.type = "bandpass";
  f2.frequency.value = 820;
  f2.Q.value = 5;
  const f2g = c.createGain();
  f2g.gain.value = 0.45;

  const vib = c.createOscillator();
  vib.frequency.value = 5.2;
  const vibDepth = c.createGain();
  vibDepth.gain.value = base * 0.025;
  vib.connect(vibDepth);

  // Two voices an octave apart, the upper one slightly sour.
  for (const [mult, level, type] of [
    [1, 1, "triangle"],
    [2.015, 0.25, "sine"],
  ] as const) {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(base * mult, t0);
    o.frequency.linearRampToValueAtTime(base * 1.35 * mult, t0 + dur * 0.35);
    o.frequency.linearRampToValueAtTime(base * 1.1 * mult, t0 + dur * 0.65);
    o.frequency.linearRampToValueAtTime(base * 0.8 * mult, t0 + dur);
    vibDepth.connect(o.frequency);
    const lg = c.createGain();
    lg.gain.value = level;
    o.connect(lg);
    lg.connect(f1);
    lg.connect(f2).connect(f2g);
    o.start(t0);
    o.stop(t0 + dur + 0.1);
  }
  vib.start(t0);
  vib.stop(t0 + dur + 0.1);

  // Breath.
  const breath = c.createBufferSource();
  breath.buffer = brown;
  const bf = c.createBiquadFilter();
  bf.type = "bandpass";
  bf.frequency.value = 700;
  bf.Q.value = 1.2;
  const bg = c.createGain();
  bg.gain.value = 0.35;
  breath.connect(bf).connect(bg).connect(voice);
  breath.start(t0, rand(0, 3));
  breath.stop(t0 + dur + 0.1);

  f1.connect(voice);
  f2g.connect(voice);
  const p = c.createStereoPanner();
  p.pan.setValueAtTime(pan, t0);
  p.pan.linearRampToValueAtTime(-pan * 0.5, t0 + dur);
  voice.connect(p);
  sendTo(p, 0.55, 1);
}

/* ----------------------------------------------------------------- witch */

/** A cracked, high "heh-heh-heh-HAAA": a run of falling syllables through "ah" formants. */
export function playWitchCackle() {
  const pan = rand(-0.8, 0.8);
  if (playFile("witch", { gain: 0.8, pan })) return;
  const r = ready();
  if (!r || !white) return;
  const { c } = r;

  const voice = c.createGain();
  voice.gain.value = 0.9;
  const formants = [
    [880, 7, 1],
    [1350, 9, 0.6],
    [2800, 11, 0.35],
  ].map(([f, q, g]) => {
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f;
    bp.Q.value = q;
    const gg = c.createGain();
    gg.gain.value = g;
    bp.connect(gg).connect(voice);
    return bp;
  });

  const syllables = Math.round(rand(7, 10));
  let t = c.currentTime + 0.05;
  let f0 = rand(560, 680);
  for (let i = 0; i <= syllables; i++) {
    const last = i === syllables;
    const dur = last ? rand(0.5, 0.75) : rand(0.075, 0.11);
    const o = c.createOscillator();
    o.type = "sawtooth";
    const start = f0 * (last ? 1.15 : 1);
    o.frequency.setValueAtTime(start, t);
    o.frequency.exponentialRampToValueAtTime(start * (last ? 0.6 : 0.84), t + dur);

    // A fast warble: the crackle in an old voice.
    const trem = c.createOscillator();
    trem.frequency.value = rand(26, 34);
    const tremDepth = c.createGain();
    tremDepth.gain.value = start * 0.04;
    trem.connect(tremDepth).connect(o.frequency);

    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(last ? 0.32 : 0.4, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    formants.forEach((f) => g.connect(f));

    // The "h" at the start of each syllable.
    const h = c.createBufferSource();
    h.buffer = white;
    const hf = c.createBiquadFilter();
    hf.type = "highpass";
    hf.frequency.value = 1800;
    const hg = c.createGain();
    hg.gain.setValueAtTime(0.12, t);
    hg.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    h.connect(hf).connect(hg).connect(voice);

    o.start(t);
    o.stop(t + dur + 0.02);
    trem.start(t);
    trem.stop(t + dur + 0.02);
    h.start(t, rand(0, 0.5));
    h.stop(t + 0.05);

    t += dur + rand(0.035, 0.06);
    f0 *= rand(0.96, 0.985);
  }

  const p = c.createStereoPanner();
  p.pan.value = pan;
  voice.connect(p);
  sendTo(p, 0.6, 0.9);
}

/* ------------------------------------------------------------------ bats */

/** Wing flutter and high squeaks that cross the stereo field with the flock. */
export function playBats(direction: 1 | -1, seconds: number) {
  if (playFile("bats", { gain: 0.6, pan: -direction * 0.6 })) return;
  const r = ready();
  if (!r || !brown) return;
  const { c } = r;
  const t0 = c.currentTime + 0.05;

  const pan = c.createStereoPanner();
  pan.pan.setValueAtTime(-direction * 0.9, t0);
  pan.pan.linearRampToValueAtTime(direction * 0.9, t0 + seconds);
  const bus = c.createGain();
  bus.gain.setValueAtTime(0, t0);
  bus.gain.linearRampToValueAtTime(1, t0 + seconds * 0.3);
  bus.gain.linearRampToValueAtTime(1, t0 + seconds * 0.6);
  bus.gain.linearRampToValueAtTime(0, t0 + seconds);
  bus.connect(pan);
  sendTo(pan, 0.9, 0.2);

  // Flutter: band-passed noise chopped by a fast square LFO.
  const flutter = c.createBufferSource();
  flutter.buffer = brown;
  const ff = c.createBiquadFilter();
  ff.type = "bandpass";
  ff.frequency.value = 1400;
  ff.Q.value = 0.8;
  const fg = c.createGain();
  fg.gain.value = 0.14;
  const chop = c.createOscillator();
  chop.type = "square";
  chop.frequency.value = rand(12, 16);
  const chopDepth = c.createGain();
  chopDepth.gain.value = 0.14;
  chop.connect(chopDepth).connect(fg.gain);
  flutter.connect(ff).connect(fg).connect(bus);
  flutter.start(t0, rand(0, 4));
  flutter.stop(t0 + seconds);
  chop.start(t0);
  chop.stop(t0 + seconds);

  // Squeaks: quick downward chirps scattered through the pass.
  const squeaks = Math.round(rand(6, 12));
  for (let i = 0; i < squeaks; i++) {
    const t = t0 + rand(0.1, seconds - 0.3);
    const o = c.createOscillator();
    o.type = "sine";
    const f = rand(5200, 7800);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.045);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + 0.06);
    // Some chirps come in doubles.
    if (Math.random() < 0.4) {
      const o2 = c.createOscillator();
      o2.frequency.setValueAtTime(f * 1.05, t + 0.08);
      o2.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.12);
      const g2 = c.createGain();
      g2.gain.setValueAtTime(0, t + 0.08);
      g2.gain.linearRampToValueAtTime(0.05, t + 0.085);
      g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.13);
      o2.connect(g2).connect(bus);
      o2.start(t + 0.08);
      o2.stop(t + 0.14);
    }
  }
}

/* ---------------------------------------------------------------- loader */

/**
 * The loading screen's bed: a slow heartbeat over a low, dissonant drone that creeps upward.
 * Returns a stop function that fades it out (the reveal's thunder takes over from there).
 */
export function startLoaderAmbience() {
  const r = ready();
  if (!r) return () => {};
  if (SOUND_FILES.loader?.length) {
    playFile("loader", { gain: 0.7 });
    return () => {};
  }
  const { c, out } = r;
  const t0 = c.currentTime + 0.05;
  const bed = c.createGain();
  bed.gain.setValueAtTime(0, t0);
  bed.gain.linearRampToValueAtTime(1, t0 + 1.2);
  bed.connect(out);

  // Drone: two detuned saws a quarter-tone apart under a slowly opening filter.
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(180, t0);
  lp.frequency.linearRampToValueAtTime(700, t0 + 10);
  const dg = c.createGain();
  dg.gain.value = 0.07;
  lp.connect(dg).connect(bed);
  const drones = [55, 56.6, 82.4].map((f) => {
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f, t0);
    o.frequency.linearRampToValueAtTime(f * 1.06, t0 + 10);
    o.connect(lp);
    o.start(t0);
    return o;
  });

  // Heartbeat: lub-dub, every 0.85s.
  let beatTime = t0 + 0.2;
  const scheduleBeats = () => {
    const now = r.c.currentTime;
    while (beatTime < now + 1.5) {
      for (const [offset, level] of [
        [0, 0.9],
        [0.2, 0.55],
      ]) {
        const t = beatTime + offset;
        const o = c.createOscillator();
        o.frequency.setValueAtTime(70, t);
        o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
        const g = c.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(level, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        o.connect(g).connect(bed);
        o.start(t);
        o.stop(t + 0.25);
      }
      beatTime += 0.85;
    }
  };
  scheduleBeats();
  const timer = setInterval(scheduleBeats, 500);

  return () => {
    clearInterval(timer);
    const now = c.currentTime;
    bed.gain.cancelScheduledValues(now);
    bed.gain.setValueAtTime(bed.gain.value, now);
    bed.gain.linearRampToValueAtTime(0, now + 0.8);
    drones.forEach((o) => o.stop(now + 0.9));
  };
}

/* ---------------------------------------------------------------- control */

async function wake() {
  const c = ensureContext();
  if (!c) return;
  if (c.state !== "running") await c.resume().catch(() => {});
  running = c.state === "running";
  if (running && wanted) startWind();
  notify();
}

/** The sound button. Remembers the choice. */
export function toggleSound() {
  loadPreference();
  // Pulsing (on, but the browser hasn't allowed audio yet): a click means "play", not "mute".
  if (wanted && !running) {
    void wake();
    return;
  }
  wanted = !wanted;
  savePreference();
  if (wanted) void wake();
  else stopWind();
  notify();
}

/** Called once on mount: the first gesture anywhere wakes the audio (if the visitor hasn't muted). */
export function armSoundOnFirstGesture() {
  loadPreference();
  notify();
  const events = ["pointerdown", "keydown", "touchstart"] as const;
  const onGesture = () => {
    remove();
    if (wanted) void wake();
  };
  const remove = () => events.forEach((e) => window.removeEventListener(e, onGesture, true));
  events.forEach((e) => window.addEventListener(e, onGesture, { capture: true, passive: true }));
  return remove;
}

/** Make sure audio is awake (the CTA calls this before its strike), unless the visitor muted. */
export async function ensureSound() {
  loadPreference();
  if (!wanted || running) return;
  await wake();
}

function subscribe(cb: () => void) {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

function getState(): SoundState {
  if (!prefLoaded) return "on";
  if (!wanted) return "off";
  return running ? "on" : "waiting";
}

export function useSoundState() {
  return useSyncExternalStore(subscribe, getState, () => "on" as SoundState);
}
