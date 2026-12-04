import { monthsBefore } from "./criteria";
import { WEIGHTS } from "./weights";

// A Search_Slice is a pushed-date window crossed with a star window. Its id sorts so that the
// highest-star band comes first; discovery then takes the newest date first: `<band>|<from>|<to>|<minStars>-<maxStars or *>`.
export type SliceSpec = { band: number; from: string; to: string; minStars: number; maxStars: number | null };

const DAY = 86_400_000;
const FIRST_YEAR = 2008;
// Most to least visible; the band digit is the sort key, so 0 runs first.
const STAR_BANDS: Array<[number, number | null]> = [
  [1000, null],
  [200, 999],
  [50, 199],
  [WEIGHTS.abandonment.minStars, 49],
];

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function sliceId(s: SliceSpec): string {
  return `${s.band}|${s.from}|${s.to}|${s.minStars}-${s.maxStars ?? "*"}`;
}

export function parseSliceId(id: string): SliceSpec | null {
  const m = /^(\d)\|(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2})\|(\d+)-(\d+|\*)$/.exec(id);
  if (!m) return null;
  return {
    band: Number(m[1]),
    from: m[2]!,
    to: m[3]!,
    minStars: Number(m[4]),
    maxStars: m[5] === "*" ? null : Number(m[5]),
  };
}

/** The literal GitHub `q`: excludes archived, mirrors and templates (forks are left out of search by default), and only repos pushed before the cutoff. */
export function sliceQuery(s: SliceSpec): string {
  const stars = `${s.minStars}..${s.maxStars ?? "*"}`;
  return `stars:${stars} pushed:${s.from}..${s.to} archived:false mirror:false template:false is:public`;
}

/** Yearly windows from 2008 up to the 12-month cutoff, one slice per star band. */
export function buildInitialSlices(now: Date): SliceSpec[] {
  const cutoff = iso(monthsBefore(now, WEIGHTS.abandonment.silentMonthsCutoff).getTime() - DAY);
  const lastYear = Number(cutoff.slice(0, 4));
  const slices: SliceSpec[] = [];
  for (let year = FIRST_YEAR; year <= lastYear; year++) {
    const to = year === lastYear ? cutoff : `${year}-12-31`;
    STAR_BANDS.forEach(([minStars, maxStars], band) => {
      slices.push({ band, from: `${year}-01-01`, to, minStars, maxStars });
    });
  }
  // Same order discovery reads them in: band first, then the newest window first.
  return slices.sort((a, b) => a.band - b.band || (a.from < b.from ? 1 : a.from > b.from ? -1 : 0) || (sliceId(a) < sliceId(b) ? -1 : 1));
}

/** True for one day and one star value, the end of the line (R5.8). */
export function isAtomic(s: SliceSpec): boolean {
  return s.from === s.to && s.maxStars !== null && s.minStars === s.maxStars;
}

/** Halves the date window first, then the star window. Null when it cannot be narrowed. */
export function splitSlice(s: SliceSpec): SliceSpec[] | null {
  if (s.from < s.to) {
    const days = Math.round((dayMs(s.to) - dayMs(s.from)) / DAY);
    const mid = iso(dayMs(s.from) + Math.floor(days / 2) * DAY);
    const next = iso(dayMs(mid) + DAY);
    return [
      { ...s, to: mid },
      { ...s, from: next },
    ];
  }
  if (s.maxStars === null) {
    const mid = s.minStars * 2 - 1;
    return [
      { ...s, maxStars: mid },
      { ...s, minStars: mid + 1 },
    ];
  }
  if (s.minStars < s.maxStars) {
    const mid = Math.floor((s.minStars + s.maxStars) / 2);
    return [
      { ...s, maxStars: mid },
      { ...s, minStars: mid + 1 },
    ];
  }
  return null;
}
