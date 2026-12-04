import { tierFor as sharedTierFor } from "../../shared/tier";
import type { GraveSummary } from "../../shared/grave";

/** The graves the API serves. The UI relies on the `Grave` shape and the helpers below. */
export type Spirit = "whisper" | "restless" | "poltergeist" | "banshee" | "risen";
export type Language = string;

export type Grave = {
  id: string;
  name: string;
  owner: string;
  language: Language;
  born: number;
  died: number;
  /** ISO date of the last commit: "silent for" counts from here. */
  lastCommit: string;
  stars: number;
  causeOfDeath: string;
  /** 0..100: how haunted the project is. Sets its spirit (see `spiritFor`). */
  score: number;
  /** Which headstone artwork to use on the card. */
  stone: "rip" | "cracked";
  /** Raised by a soul (a merged pull request or a revived fork): shows the RISEN spirit. */
  risen: boolean;
};

/** The haunt meter's four tiers, 25 points each. */
export const TIERS = [
  { spirit: "whisper", label: "Whisper", omen: "Faint footsteps. Nobody has noticed yet." },
  { spirit: "restless", label: "Restless", omen: "Doors creak. Issues pile up." },
  { spirit: "poltergeist", label: "Poltergeist", omen: "Things fly off the shelves. CI is red." },
  { spirit: "banshee", label: "Banshee", omen: "It screams at 3am. Users are leaving." },
] as const;

/** The tier entry for a score. The band edges come from the shared definition. */
export function tierFor(score: number) {
  const name = sharedTierFor(score);
  return TIERS.find((t) => t.spirit === name) ?? TIERS[0];
}

/** A stable number from text, so the same grave always gets the same stone. */
function hashId(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function stoneFor(id: string): Grave["stone"] {
  return hashId(id) % 2 === 0 ? "rip" : "cracked";
}

/** An API summary as the card and panel know it. */
export function toGrave(s: GraveSummary): Grave {
  return {
    id: s.id,
    name: s.name,
    owner: s.owner,
    language: s.language,
    born: s.born,
    died: s.died,
    lastCommit: s.lastCommit,
    stars: s.stars,
    causeOfDeath: s.causeOfDeath,
    score: s.score,
    stone: stoneFor(s.id),
    risen: s.risen,
  };
}

export function spiritFor(grave: Grave, risen: boolean): Spirit {
  return risen ? "risen" : tierFor(grave.score).spirit;
}

export function silentDays(grave: Grave) {
  return Math.max(0, Math.floor((Date.now() - new Date(grave.lastCommit).getTime()) / 86_400_000));
}

/** Chip colours per language, as in the design (JS yellow, Python/TS/Go blue, Rust pink). */
export const LANGUAGE_STYLE: Record<string, string> = {
  JavaScript: "border-[#e9c33b] text-[#e9c33b]",
  TypeScript: "border-[#6f8fe8] text-[#8fa8f0]",
  Python: "border-[#6f8fe8] text-[#8fa8f0]",
  Go: "border-[#4fa3e0] text-[#6fb7ea]",
  Rust: "border-[#e05aa0] text-[#ec7bb6]",
};

const DEFAULT_LANGUAGE_STYLE = "border-[#8a93b8] text-[#a9b4e8]";

export function languageStyle(language: string) {
  return Object.hasOwn(LANGUAGE_STYLE, language) ? LANGUAGE_STYLE[language] : DEFAULT_LANGUAGE_STYLE;
}

export const SPIRIT_STYLE: Record<Spirit, { label: string; className: string }> = {
  whisper: { label: "WHISPER", className: "bg-[#24264a] text-[#a9b4e8]" },
  restless: { label: "Restless", className: "bg-[#0e3a5c] text-[#4aa3f0]" },
  poltergeist: { label: "POLTERGEIST", className: "bg-[#4a2706] text-[#ff8904]" },
  banshee: { label: "BANSHEE", className: "bg-[#3d1236] text-[#f070c8]" },
  risen: { label: "RISEN", className: "bg-[#0d3a1f] text-[#34c768]" },
};

/* ------------------------------------------------------------ the grave's insides */

export type TreeNode = { path: string; depth: number; kind: "dir" | "file"; needsFix?: boolean };
export type Quest = { title: string; file: string; command: string; xp: number };
