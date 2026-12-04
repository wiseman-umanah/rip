import { z } from "zod";
import type { GraveSignals } from "./scorer";

// What is stored in graves.signals: the scorer's inputs plus the bits the API and the next rescan need.
export const StoredSignalsSchema = z.object({
  silentDays: z.number(),
  unansweredCount: z.number(),
  ciState: z.enum(["failing", "none", "passing"]),
  dependenciesInspected: z.number(),
  outdatedOrDeprecatedCount: z.number(),
  vulnerableCount: z.number(),
  ecosystem: z.enum(["npm", "pypi", "none", "unsupported"]),
  deprecatedCount: z.number().default(0),
  outdatedCount: z.number().default(0),
  /** The one manifest file that was read, for the file tree's needsFix marker. */
  manifestPath: z.string().nullable().default(null),
  /** Latest default-branch commit, so a rescan with no new push can re-read CI without a commits call. */
  headSha: z.string().nullable().default(null),
});

export type StoredSignals = z.infer<typeof StoredSignalsSchema> & GraveSignals;

export function parseStoredSignals(text: string | null): StoredSignals | null {
  if (!text) return null;
  try {
    const parsed = StoredSignalsSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
