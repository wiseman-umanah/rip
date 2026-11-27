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

function loadFile(c: AudioContext, url: string) {
  let buffer = fileCache.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((res) => res.arrayBuffer())
      .then((data) => c.decodeAudioData(data))
      .catch(() => null);
    fileCache.set(url, buffer);
  }
  return buffer;
}

/** Fetch and decode every one-shot recording as soon as audio wakes, so the first play is instant. */
function preloadFiles(c: AudioContext) {
  for (const [kind, list] of Object.entries(SOUND_FILES)) {
    if (kind === "hymn") continue;
    list?.forEach((url) => void loadFile(c, url));
  }
}

/** Plays a recording from SOUND_FILES if there is one. Returns false to fall back to the synth. */
function playFile(kind: keyof typeof SOUND_FILES, opts: { gain?: number; pan?: number; delay?: number } = {}) {
  const list = SOUND_FILES[kind];
  const r = ready();
  if (!list?.length || !r) return false;
  loadFile(r.c, pick(list)).then((b) => {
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

/* ------------------------------------------------------------------ hymn */

/** Loops a recording from SOUND_FILES.hymn. Returns a fade-out stop, or null to use the synth. */
function loopFile(kind: keyof typeof SOUND_FILES, level: number) {
  const list = SOUND_FILES[kind];
  const r = ready();
  if (!list?.length || !r) return null;
  const { c } = r;
  const bus = c.createGain();
  bus.gain.setValueAtTime(0, c.currentTime);
  bus.gain.linearRampToValueAtTime(level, c.currentTime + 4);
  sendTo(bus, 0.8, 0.3);
  let src: AudioBufferSourceNode | null = null;
  let stopped = false;
  fetch(pick(list))
    .then((res) => res.arrayBuffer())
    .then((data) => c.decodeAudioData(data))
    .then((b) => {
      if (stopped) return;
      src = c.createBufferSource();
      src.buffer = b;
      src.loop = true;
      src.connect(bus);
      src.start();
    })
    .catch(() => {});
  return () => {
    stopped = true;
    const now = c.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 2);
    src?.stop(now + 2.1);
  };
}

/** D minor, B♭, G minor, A: a slow, mournful turn, one chord every seven seconds. */
const HYMN_CHORDS = [
  [146.83, 174.61, 220.0, 293.66],
  [116.54, 174.61, 233.08, 293.66],
  [98.0, 146.83, 196.0, 233.08],
  [110.0, 164.81, 220.0, 277.18],
];

/**
 * A choir humming in a far-off chapel: four voices through "oo"/"ah" formants, drowned in reverb,
 * moving slowly through a minor progression under a low drone. Sits quietly under the thunder.
 * Returns a stop function that fades it out.
 */
export function startHymn() {
  const fromFile = loopFile("hymn", 0.5);
  if (fromFile) return fromFile;
  const r = ready();
  if (!r) return () => {};
  const { c } = r;
  const t0 = c.currentTime + 0.05;

  const bus = c.createGain();
  bus.gain.setValueAtTime(0, t0);
  bus.gain.linearRampToValueAtTime(0.42, t0 + 6);
  sendTo(bus, 0.35, 1.1);

  // Mouth: formants that drift between "oo" and "ah" as the choir breathes.
  const mouth = c.createGain();
  const lowCut = c.createBiquadFilter();
  lowCut.type = "lowpass";
  lowCut.frequency.value = 2400;
  lowCut.connect(bus);
  const vowelLfo = c.createOscillator();
  vowelLfo.frequency.value = 0.06;
  vowelLfo.start(t0);
  for (const [freq, q, gain, sweep] of [
    [480, 4, 1, 140],
    [880, 6, 0.45, 160],
    [2550, 9, 0.12, 0],
  ]) {
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = q;
    if (sweep) {
      const depth = c.createGain();
      depth.gain.value = sweep;
      vowelLfo.connect(depth).connect(bp.frequency);
    }
    const g = c.createGain();
    g.gain.value = gain;
    mouth.connect(bp).connect(g).connect(lowCut);
  }

  // Four voices, each two slightly detuned saws with a gentle, unsynchronised vibrato.
  const oscillators: OscillatorNode[] = [vowelLfo];
  const voices = HYMN_CHORDS[0].map((freq, v) => {
    const voiceGain = c.createGain();
    voiceGain.gain.value = v === 0 ? 0.22 : 0.16;
    voiceGain.connect(mouth);
    const vib = c.createOscillator();
    vib.frequency.value = rand(4.2, 5.4);
    const vibDepth = c.createGain();
    vibDepth.gain.value = freq * 0.004;
    vib.connect(vibDepth);
    vib.start(t0);
    oscillators.push(vib);
    const pair = [-7, 7].map((cents) => {
      const o = c.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = freq;
      o.detune.value = cents + rand(-3, 3);
      vibDepth.connect(o.frequency);
      o.connect(voiceGain);
      o.start(t0);
      oscillators.push(o);
      return o;
    });
    return { pair, voiceGain };
  });

  // The organ's pedal: a low D that never moves.
  const pedal = c.createOscillator();
  pedal.type = "sine";
  pedal.frequency.value = 73.42;
  const pedalGain = c.createGain();
  pedalGain.gain.value = 0.18;
  pedal.connect(pedalGain).connect(bus);
  pedal.start(t0);
  oscillators.push(pedal);

  let chord = 0;
  const step = () => {
    chord = (chord + 1) % HYMN_CHORDS.length;
    const now = c.currentTime;
    voices.forEach(({ pair, voiceGain }, v) => {
      const target = HYMN_CHORDS[chord][v];
      pair.forEach((o) => o.frequency.setTargetAtTime(target, now, 0.9));
      // Each new chord swells in and settles.
      voiceGain.gain.setTargetAtTime((v === 0 ? 0.22 : 0.16) * 1.25, now, 0.8);
      voiceGain.gain.setTargetAtTime(v === 0 ? 0.22 : 0.16, now + 3, 1.5);
    });
  };
  const timer = setInterval(step, 7000);

  return () => {
    clearInterval(timer);
    const now = c.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 2.5);
    oscillators.forEach((o) => o.stop(now + 2.6));
  };
}

/* ----------------------------------------------------------------- laugh */

let growlCurve: Float32Array<ArrayBuffer> | null = null;

/** A deep, gravelly man's "HA… HA… HA… HAAAA", for when a grave is opened. */
export function playLaugh() {
  if (playFile("laugh", { gain: 1.15, pan: rand(-0.25, 0.25) })) return;
  const r = ready();
  if (!r || !white) return;
  const { c } = r;

  if (!growlCurve) {
    growlCurve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      growlCurve[i] = Math.tanh(x * 2.6);
    }
  }
  const growl = c.createWaveShaper();
  growl.curve = growlCurve;

  const voice = c.createGain();
  voice.gain.value = 0.75;
  growl.connect(voice);

  // "ah", male formants.
  const formants = [
    [700, 6, 1],
    [1150, 8, 0.55],
    [2500, 10, 0.22],
  ].map(([f, q, g]) => {
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f;
    bp.Q.value = q;
    const gg = c.createGain();
    gg.gain.value = g;
    bp.connect(gg).connect(growl);
    return bp;
  });

  const syllables = Math.round(rand(4, 5));
  let t = c.currentTime + 0.08;
  let f0 = rand(118, 132);
  for (let i = 0; i <= syllables; i++) {
    const last = i === syllables;
    const dur = last ? rand(0.75, 0.95) : rand(0.15, 0.2);
    const start = last ? f0 * 1.12 : f0;

    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(start, t);
    o.frequency.exponentialRampToValueAtTime(start * (last ? 0.62 : 0.86), t + dur);
    // A sub-octave under the voice gives it the gravel.
    const sub = c.createOscillator();
    sub.type = "square";
    sub.frequency.setValueAtTime(start / 2, t);
    sub.frequency.exponentialRampToValueAtTime((start / 2) * (last ? 0.62 : 0.86), t + dur);
    const subGain = c.createGain();
    subGain.gain.value = 0.3;

    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.02);
    g.gain.setValueAtTime(0.5, t + dur * 0.5);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    sub.connect(subGain).connect(g);
    formants.forEach((f) => g.connect(f));

    // The breathy "H".
    const h = c.createBufferSource();
    h.buffer = white;
    const hf = c.createBiquadFilter();
    hf.type = "bandpass";
    hf.frequency.value = 1400;
    hf.Q.value = 0.7;
    const hg = c.createGain();
    hg.gain.setValueAtTime(0.18, t);
    hg.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    h.connect(hf).connect(hg).connect(voice);

    o.start(t);
    o.stop(t + dur + 0.02);
    sub.start(t);
    sub.stop(t + dur + 0.02);
    h.start(t, rand(0, 0.5));
    h.stop(t + 0.08);

    t += dur + rand(0.07, 0.11);
    f0 *= rand(0.95, 0.98);
  }

  sendTo(voice, 0.75, 0.9);
}

/* --------------------------------------------------------- stone & whoosh */

/** Stone grinding on stone: the slab of a grave being pushed aside. */
export function playGraveRumble() {
  const r = ready();
  if (!r || !brown) return;
  const { c } = r;
  const t0 = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = brown;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 260;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(0.7, t0 + 0.08);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.3);
  // Judder: the stone catches and slips.
  const judder = c.createOscillator();
  judder.type = "square";
  judder.frequency.value = 17;
  const jd = c.createGain();
  jd.gain.value = 0.25;
  judder.connect(jd).connect(g.gain);
  src.connect(lp).connect(g);
  sendTo(g, 0.9, 0.4);
  src.start(t0, rand(0, 4));
  src.stop(t0 + 1.4);
  judder.start(t0);
  judder.stop(t0 + 1.4);
}

/** Air rushing past: a ghost darting away. `pan` -1..1. */
export function playWhoosh(pan = 0) {
  const r = ready();
  if (!r || !brown) return;
  const { c } = r;
  const t0 = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = brown;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(300, t0);
  bp.frequency.exponentialRampToValueAtTime(1600, t0 + 0.3);
  bp.frequency.exponentialRampToValueAtTime(400, t0 + 0.75);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(0.45, t0 + 0.25);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.8);
  const p = c.createStereoPanner();
  p.pan.setValueAtTime(pan, t0);
  p.pan.linearRampToValueAtTime(-pan * 0.3, t0 + 0.8);
  src.connect(bp).connect(g).connect(p);
  sendTo(p, 0.8, 0.5);
  src.start(t0, rand(0, 4));
  src.stop(t0 + 0.85);
}

/* ------------------------------------------------------------ stone wall */

/** A wall cracking open: sharp snaps, a heavy thump, then rubble trickling down. */
export function playStoneCrack() {
  const r = ready();
  if (!r || !white || !brown) return;
  const { c } = r;
  const t0 = c.currentTime + 0.02;

  // Snaps.
  for (let i = 0; i < 5; i++) {
    const t = t0 + i * rand(0.05, 0.11);
    const s = c.createBufferSource();
    s.buffer = white;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = rand(1800, 3800);
    bp.Q.value = 1.5;
    const g = c.createGain();
    g.gain.setValueAtTime(0.5 * (1 - i * 0.12), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    s.connect(bp).connect(g);
    sendTo(g, 0.9, 0.3);
    s.start(t, rand(0, 0.8));
    s.stop(t + 0.08);
  }

  // The break: a low thump.
  const thump = c.createOscillator();
  thump.frequency.setValueAtTime(90, t0 + 0.35);
  thump.frequency.exponentialRampToValueAtTime(35, t0 + 0.7);
  const tg = c.createGain();
  tg.gain.setValueAtTime(0, t0 + 0.35);
  tg.gain.linearRampToValueAtTime(0.9, t0 + 0.37);
  tg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.9);
  thump.connect(tg);
  sendTo(tg, 1, 0.4);
  thump.start(t0 + 0.35);
  thump.stop(t0 + 1);

  // Rubble: grains of filtered noise falling and thinning out.
  const rubble = c.createBufferSource();
  rubble.buffer = brown;
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 500;
  const rg = c.createGain();
  rg.gain.setValueAtTime(0, t0 + 0.38);
  rg.gain.linearRampToValueAtTime(0.5, t0 + 0.45);
  rg.gain.exponentialRampToValueAtTime(0.001, t0 + 1.6);
  const grain = c.createOscillator();
  grain.type = "square";
  grain.frequency.value = 23;
  const gd = c.createGain();
  gd.gain.value = 0.3;
  grain.connect(gd).connect(rg.gain);
  rubble.connect(hp).connect(rg);
  sendTo(rg, 0.8, 0.3);
  rubble.start(t0 + 0.38, rand(0, 4));
  rubble.stop(t0 + 1.7);
  grain.start(t0 + 0.38);
  grain.stop(t0 + 1.7);
}

/* ------------------------------------------------------------------ bell */

/** A single funeral bell toll: inharmonic partials, a long ring. For the notification bell. */
export function playBellToll() {
  const r = ready();
  if (!r) return;
  const { c } = r;
  const t0 = c.currentTime + 0.02;
  const base = 196;
  const bus = c.createGain();
  bus.gain.value = 0.32;
  sendTo(bus, 0.7, 0.8);
  for (const [ratio, level, decay] of [
    [0.5, 0.5, 4],
    [1, 1, 3.2],
    [1.19, 0.5, 2.4],
    [1.5, 0.35, 2],
    [2, 0.4, 1.6],
    [2.74, 0.22, 1.1],
    [3.76, 0.14, 0.8],
  ]) {
    const o = c.createOscillator();
    o.frequency.value = base * ratio;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0005, t0 + decay);
    o.connect(g).connect(bus);
    o.start(t0);
    o.stop(t0 + decay + 0.1);
  }
}

/* ------------------------------------------------------- quests and rising */

/** A small, eerie chime when a quest is fixed (a minor arpeggio on a music box). */
export function playQuestChime() {
  const r = ready();
  if (!r) return;
  const { c } = r;
  const t0 = c.currentTime + 0.02;
  [587.33, 698.46, 880].forEach((f, i) => {
    const t = t0 + i * 0.09;
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 1.2);
    o.connect(g);
    sendTo(g, 0.7, 0.7);
    o.start(t);
    o.stop(t + 1.3);
  });
}

/** The dead rise: a rising choir chord blooming into a major key, with a low boom. */
export function playResurrection() {
  const r = ready();
  if (!r) return;
  const { c } = r;
  const t0 = c.currentTime + 0.05;
  const bus = c.createGain();
  bus.gain.setValueAtTime(0, t0);
  bus.gain.linearRampToValueAtTime(0.3, t0 + 1.2);
  bus.gain.linearRampToValueAtTime(0.3, t0 + 3);
  bus.gain.exponentialRampToValueAtTime(0.001, t0 + 6);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(400, t0);
  lp.frequency.exponentialRampToValueAtTime(3200, t0 + 2.5);
  lp.connect(bus);
  sendTo(bus, 0.5, 1.2);
  // D minor → D major: the F rises to F♯ as the grave opens.
  [146.83, 220, 293.66, 440].forEach((f) => {
    for (const cents of [-8, 8]) {
      const o = c.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(lp);
      o.start(t0);
      o.stop(t0 + 6.1);
    }
  });
  const third = c.createOscillator();
  third.type = "sawtooth";
  third.frequency.setValueAtTime(349.23, t0);
  third.frequency.setTargetAtTime(369.99, t0 + 1.4, 0.25);
  third.connect(lp);
  third.start(t0);
  third.stop(t0 + 6.1);
  const boom = c.createOscillator();
  boom.frequency.setValueAtTime(60, t0);
  boom.frequency.exponentialRampToValueAtTime(30, t0 + 1.5);
  const bg = c.createGain();
  bg.gain.setValueAtTime(0.9, t0);
  bg.gain.exponentialRampToValueAtTime(0.001, t0 + 2);
  boom.connect(bg);
  sendTo(bg, 1, 0.5);
  boom.start(t0);
  boom.stop(t0 + 2.1);
}

/* ---------------------------------------------------------------- control */

async function wake() {
  const c = ensureContext();
  if (!c) return;
  if (c.state !== "running") await c.resume().catch(() => {});
  running = c.state === "running";
  if (running && wanted) {
    startWind();
    preloadFiles(c);
  }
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

/** Whether audio is actually playing right now (not just wanted). */
export function isSoundRunning() {
  return wanted && running;
}

function getState(): SoundState {
  if (!prefLoaded) return "on";
  if (!wanted) return "off";
  return running ? "on" : "waiting";
}

export function useSoundState() {
  return useSyncExternalStore(subscribe, getState, () => "on" as SoundState);
}
