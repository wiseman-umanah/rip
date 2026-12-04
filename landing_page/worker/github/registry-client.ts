import { z } from "zod";
import type { Charge } from "./result";
import { readJson } from "./result";

// Registry lookups never leak a body: a failure is only one of these reasons.
export type RegistryFailure = { ok: false; reason: "network" | "http" | "invalid_shape" | "budget" };
export type RegistryResult<T> = { ok: true; value: T } | RegistryFailure;

export type LatestRelease = { version: string; deprecated: boolean };
export type OsvQuery = { name: string; ecosystem: "npm" | "PyPI"; version: string };

export const OSV_BATCH_LIMIT = 100;

/** The scanner only needs to know whether a query has any advisory. */
export const hasAdvisory = (ids: string[]): boolean => ids.length > 0;

const NpmLatestSchema = z.object({ version: z.string().min(1), deprecated: z.string().optional() });
const PyPiSchema = z.object({
  info: z.object({ version: z.string().min(1), classifiers: z.array(z.string()).optional() }),
});
const OsvSchema = z.object({ results: z.array(z.object({ vulns: z.array(z.object({ id: z.string() })).optional() })) });

const INACTIVE = "Development Status :: 7 - Inactive";

export type RegistryClient = {
  /** null when the package does not exist (404): neither outdated nor deprecated. */
  getNpmLatest(pkg: string): Promise<RegistryResult<LatestRelease | null>>;
  getPyPiLatest(pkg: string): Promise<RegistryResult<LatestRelease | null>>;
  /** One batch call. Result i lists the advisory ids of query i, in OSV's order (empty: none). */
  queryOsvBatch(queries: OsvQuery[]): Promise<RegistryResult<string[][]>>;
};

/** `@scope/name` must go out as `@scope%2fname`. */
export function npmPath(pkg: string): string {
  return pkg.startsWith("@") ? `@${encodeURIComponent(pkg.slice(1))}` : encodeURIComponent(pkg);
}

/** PyPI's canonical form, which avoids a redirect (each redirect hop is another subrequest). */
export const pypiCanonical = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, "-");

export function createRegistryClient(options: { fetch?: typeof fetch; charge?: Charge } = {}): RegistryClient {
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const charge = options.charge ?? (() => true);

  async function call(url: string, init?: RequestInit): Promise<RegistryResult<{ status: number; body: unknown }>> {
    if (!charge()) return { ok: false, reason: "budget" };
    let res: Response;
    try {
      res = await send(url, { ...init, headers: { "User-Agent": "revenant", Accept: "application/json", ...init?.headers } });
    } catch {
      return { ok: false, reason: "network" };
    }
    if (res.status === 404) return { ok: true, value: { status: 404, body: null } };
    if (res.status !== 200) return { ok: false, reason: "http" };
    return { ok: true, value: { status: 200, body: await readJson(res) } };
  }

  return {
    async getNpmLatest(pkg) {
      const got = await call(`https://registry.npmjs.org/${npmPath(pkg)}/latest`);
      if (!got.ok) return got;
      if (got.value.status === 404) return { ok: true, value: null };
      const parsed = NpmLatestSchema.safeParse(got.value.body);
      if (!parsed.success) return { ok: false, reason: "invalid_shape" };
      return { ok: true, value: { version: parsed.data.version, deprecated: !!parsed.data.deprecated } };
    },

    async getPyPiLatest(pkg) {
      const got = await call(`https://pypi.org/pypi/${encodeURIComponent(pypiCanonical(pkg))}/json`);
      if (!got.ok) return got;
      if (got.value.status === 404) return { ok: true, value: null };
      const parsed = PyPiSchema.safeParse(got.value.body);
      if (!parsed.success) return { ok: false, reason: "invalid_shape" };
      const { version, classifiers } = parsed.data.info;
      return { ok: true, value: { version, deprecated: classifiers?.includes(INACTIVE) ?? false } };
    },

    async queryOsvBatch(queries) {
      if (queries.length === 0) return { ok: true, value: [] };
      const batch = queries.slice(0, OSV_BATCH_LIMIT);
      const got = await call("https://api.osv.dev/v1/querybatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queries: batch.map((q) => ({ package: { name: q.name, ecosystem: q.ecosystem }, version: q.version })),
        }),
      });
      if (!got.ok) return got;
      const parsed = OsvSchema.safeParse(got.value.body);
      if (!parsed.success || parsed.data.results.length !== batch.length) return { ok: false, reason: "invalid_shape" };
      return { ok: true, value: parsed.data.results.map((r) => (r.vulns ?? []).map((v) => v.id)) };
    },
  };
}
