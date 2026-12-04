import { z } from "zod";
import { canSpend, spend, type Budget } from "../jobs/budget";
import type { CiState } from "../jobs/scorer";
import type { CommitSummary } from "../jobs/revival";
import { failure, readJson, type ScanFailure, type ScanResult } from "./result";

const API = "https://api.github.com";
const ETAG_TTL_SECONDS = 7 * 24 * 60 * 60;
const RATE_KEY = "gh:ratelimit";
const RATE_RESERVE_SHARE = 0.1;
// Used when GitHub gives no Retry-After and no reset time for a 403 that names a rate limit.
const DEFAULT_BACKOFF_MS = 60_000;

// ---- Lean schemas (R1 of the review): only the fields the scanner uses are named, so the
// validation walk stays small. Outputs stay JSON-safe (strings, no Dates) so a cached body can be
// validated again on a 304. Dates are built afterwards by the mapping functions.

const RepoFields = {
  id: z.number().int().positive(),
  name: z.string().min(1),
  owner: z.object({ login: z.string().min(1) }),
  language: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  license: z.object({ spdx_id: z.string().nullable().optional() }).nullable().optional(),
  default_branch: z.string().min(1),
  stargazers_count: z.number().int().nonnegative(),
  created_at: z.string().min(1),
  pushed_at: z.string().nullable(),
  open_issues_count: z.number().int().nonnegative(),
  archived: z.boolean(),
  fork: z.boolean(),
  is_template: z.boolean().optional(),
  private: z.boolean().optional(),
  parent: z.object({ full_name: z.string().min(1) }).nullish(),
};
const RepoSchema = z.object(RepoFields);
const SearchSchema = z.object({
  total_count: z.number().int().nonnegative(),
  items: z.array(z.object(RepoFields)),
});
const CommitsSchema = z.array(
  z.object({
    sha: z.string().min(1),
    commit: z.object({
      committer: z.object({ date: z.string() }).nullish(),
      author: z.object({ date: z.string() }).nullish(),
    }),
    author: z.object({ login: z.string(), type: z.string().optional() }).nullish(),
  }),
);
const IssuesSchema = z.array(z.object({ created_at: z.string(), comments: z.number().int().nonnegative() }));
const CheckRunsSchema = z.object({
  total_count: z.number().int().nonnegative(),
  check_runs: z.array(z.object({ conclusion: z.string().nullable() })),
});
const StatusSchema = z.object({ state: z.string(), total_count: z.number().int().nonnegative().optional() });
const TreeSchema = z.object({
  tree: z.array(z.object({ path: z.string(), type: z.string() })),
  truncated: z.boolean().optional(),
});
// Phase 3 reads. Same rule as above: name only the fields that are used.
const StaleIssuesSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    created_at: z.string(),
    comments: z.number().int().nonnegative(),
    pull_request: z.unknown().optional(),
  }),
);
const CheckEntriesRunsSchema = z.object({
  total_count: z.number().int().nonnegative(),
  check_runs: z.array(z.object({ name: z.string(), status: z.string().nullish(), conclusion: z.string().nullable() })),
});
const CheckEntriesStatusSchema = z.object({
  statuses: z.array(z.object({ context: z.string(), state: z.string() })),
});
const CompareSchema = z.object({
  status: z.string(),
  ahead_by: z.number().int().nonnegative(),
  commits: z.array(z.object({ sha: z.string().min(1), commit: z.object({ message: z.string() }) })),
});
const PullsSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    html_url: z.string(),
    state: z.string(),
    merged_at: z.string().nullable(),
    created_at: z.string(),
    body: z.string().nullable(),
    head: z.object({ repo: z.object({ full_name: z.string() }).nullable() }),
    base: z.object({ ref: z.string() }),
  }),
);
const ReleasesSchema = z.array(z.object({ created_at: z.string().nullable(), draft: z.boolean().optional() }));
const TagsSchema = z.array(z.object({ commit: z.object({ sha: z.string().min(1) }) }));
const CommitDateSchema = z.object({
  commit: z.object({
    committer: z.object({ date: z.string() }).nullish(),
    author: z.object({ date: z.string() }).nullish(),
  }),
});
const EtagEntrySchema = z.object({ etag: z.string().min(1), body: z.unknown() });
const RateStateSchema = z.record(
  z.string(),
  z.object({ limit: z.number(), remaining: z.number(), resetAt: z.number() }),
);

// ---- Public shapes ----

export type RepoRef = { owner: string; name: string };

export type RepoInfo = {
  githubRepoId: number;
  owner: string;
  name: string;
  language: string;
  description: string | null;
  /** SPDX id, "other" when GitHub detects a license it cannot name, null when none is declared. */
  license: string | null;
  defaultBranch: string;
  stars: number;
  createdYear: number;
  pushedAt: Date;
  openIssuesCount: number;
  archived: boolean;
  fork: boolean;
  isTemplate: boolean;
  isPrivate: boolean;
  /** `owner/name` of the repository this one was forked from, null for a source repository. */
  parentFullName: string | null;
};

export type CommitEntry = CommitSummary & { sha: string };
export type OpenItem = { createdAt: Date; comments: number };
export type TreeEntry = { path: string; type: "blob" | "tree" };
export type OpenIssue = { number: number; createdAt: Date; comments: number };
export type CheckEntries = {
  checkRuns: { name: string; status: string | null; conclusion: string | null }[];
  statuses: { context: string; state: string }[];
};
export type Comparison = {
  status: string;
  aheadBy: number;
  /** Tip of the compared branch. Null when there are more commits than one page holds. */
  headSha: string | null;
  /** Messages of the commits the branch has and the base does not (oldest first, one page). */
  commitMessages: string[];
};
export type PullRequestInfo = {
  number: number;
  url: string;
  state: "open" | "closed" | "merged";
  mergedAt: Date | null;
  createdAt: Date;
  body: string | null;
  headRepoFullName: string | null;
  baseRef: string;
};
export type SearchPage = { totalCount: number; items: RepoInfo[] };

type RateEntry = { limit: number; remaining: number; resetAt: number };

export type ScanClientOptions = {
  token: string;
  cache: KVNamespace;
  budget: Budget;
  fetch?: typeof fetch;
  now?: () => Date;
};

export type ScanClient = {
  /** True while rescanning and scoring (they leave the discovery reserve free); false for discovery. */
  keepReserve: boolean;
  /** Reads the recorded rate-limit state from the Cache (one subrequest). */
  loadRateLimits(): Promise<void>;
  /** Writes the state back when it changed. `force` ignores the budget (used when a limit was hit). */
  saveRateLimits(force?: boolean): Promise<void>;
  /** The reset time while the resource is under its 10 percent reserve, else null. */
  limitedUntil(resource?: "core" | "search"): Date | null;
  getRepo(ref: RepoRef): Promise<ScanResult<RepoInfo>>;
  getRepoById(id: number): Promise<ScanResult<RepoInfo>>;
  getRecentCommits(ref: RepoRef): Promise<ScanResult<CommitEntry[]>>;
  getCheckRunsAndStatus(ref: RepoRef, sha: string): Promise<ScanResult<CiState>>;
  getOldestOpenItems(ref: RepoRef): Promise<ScanResult<OpenItem[]>>;
  /** null when the file does not exist. `branch` reads another branch or ref; none reads the default branch. */
  getFileContent(ref: RepoRef, path: string, options?: { branch?: string }): Promise<ScanResult<string | null>>;
  /** Open issues (not pull requests), oldest first, with their numbers. */
  getOpenIssues(ref: RepoRef): Promise<ScanResult<OpenIssue[]>>;
  /** Names and results of the check runs and commit statuses of `ref` (a sha or a branch). */
  getCheckEntries(ref: RepoRef, gitRef: string): Promise<ScanResult<CheckEntries>>;
  /** `<base>...<head>`, where head is `<forkOwner>:<branch>` for a fork. not_found: the branch does not exist. */
  compareCommits(ref: RepoRef, base: string, head: string): Promise<ScanResult<Comparison>>;
  /** Pull requests whose head is `<owner>:<branch>`, any state, newest first. */
  getPullRequests(ref: RepoRef, options: { head: string }): Promise<ScanResult<PullRequestInfo[]>>;
  /** True when a non-draft release, or else the newest tag, was created or committed after `since`. */
  getReleasesAndTags(ref: RepoRef, since: Date): Promise<ScanResult<boolean>>;
  getTree(ref: RepoRef, branch: string): Promise<ScanResult<{ entries: TreeEntry[]; truncated: boolean }>>;
  searchRepositories(query: string, page: number, perPage: number): Promise<ScanResult<SearchPage>>;
};

// ---- Pure helpers (exported for tests) ----

/** CI rules of R11.7 and R11.8. */
export function decideCiState(
  checkRuns: { total_count: number; check_runs: { conclusion: string | null }[] },
  status: { state: string; total_count?: number },
): CiState {
  const bad = new Set(["failure", "timed_out", "cancelled", "startup_failure"]);
  if (checkRuns.check_runs.some((run) => run.conclusion !== null && bad.has(run.conclusion))) return "failing";
  if (status.state === "failure" || status.state === "error") return "failing";
  const statuses = status.total_count ?? (status.state === "pending" ? 0 : 1);
  return checkRuns.total_count === 0 && statuses === 0 ? "none" : "passing";
}

/** Open items older than `staleDays` with no comment (R11.6). */
export function countUnanswered(items: OpenItem[], now: Date, staleDays: number): number {
  const cutoff = now.getTime() - staleDays * 86_400_000;
  return items.filter((item) => item.comments === 0 && item.createdAt.getTime() <= cutoff).length;
}

function mapRepo(raw: z.infer<typeof RepoSchema>): ScanResult<RepoInfo> {
  const pushedAt = raw.pushed_at ? new Date(raw.pushed_at) : null;
  const created = new Date(raw.created_at);
  if (!pushedAt || Number.isNaN(pushedAt.getTime()) || Number.isNaN(created.getTime())) {
    return failure("invalid_shape");
  }
  return {
    ok: true,
    value: {
      githubRepoId: raw.id,
      owner: raw.owner.login,
      name: raw.name,
      language: raw.language?.trim() ? raw.language : "Unknown",
      description: raw.description ?? null,
      license: raw.license ? (raw.license.spdx_id ?? "other") : null,
      defaultBranch: raw.default_branch,
      stars: raw.stargazers_count,
      createdYear: created.getUTCFullYear(),
      pushedAt,
      openIssuesCount: raw.open_issues_count,
      archived: raw.archived,
      fork: raw.fork,
      isTemplate: raw.is_template ?? false,
      isPrivate: raw.private ?? false,
      parentFullName: raw.parent?.full_name ?? null,
    },
  };
}

const num = (value: string | null): number | null => {
  if (value === null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const repoPath = (ref: RepoRef) => `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}`;

type GetOptions = { etag?: boolean; accept?: string };
type Raw = { kind: "ok"; res: Response } | { kind: "not_modified" } | ScanFailure;

export function createScanClient(options: ScanClientOptions): ScanClient {
  const { token, cache, budget } = options;
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const clock = options.now ?? (() => new Date());
  let rates: Record<string, RateEntry> = {};
  let dirty = false;

  const client: ScanClient = {
    keepReserve: true,
    loadRateLimits,
    saveRateLimits,
    limitedUntil,
    getRepo: (ref) => getRepoAt(repoPath(ref), { etag: true }),
    getRepoById: (id) => getRepoAt(`/repositories/${id}`, { etag: true }),
    getRecentCommits,
    getCheckRunsAndStatus,
    getOldestOpenItems,
    getFileContent,
    getOpenIssues,
    getCheckEntries,
    compareCommits,
    getPullRequests,
    getReleasesAndTags,
    getTree,
    searchRepositories,
  };

  const charge = (cost = 1): boolean => {
    if (!canSpend(budget, cost, client.keepReserve)) return false;
    spend(budget, cost);
    return true;
  };

  function record(resource: string, res: Response): void {
    const limit = num(res.headers.get("x-ratelimit-limit"));
    const remaining = num(res.headers.get("x-ratelimit-remaining"));
    const reset = num(res.headers.get("x-ratelimit-reset"));
    if (limit === null || remaining === null || reset === null) return;
    const name = res.headers.get("x-ratelimit-resource") ?? resource;
    rates[name] = { limit, remaining, resetAt: reset * 1000 };
    dirty = true;
  }

  function limitedUntil(resource: "core" | "search" = "core"): Date | null {
    const entry = rates[resource];
    if (!entry || entry.resetAt <= clock().getTime()) return null;
    return entry.remaining < Math.ceil(entry.limit * RATE_RESERVE_SHARE) ? new Date(entry.resetAt) : null;
  }

  async function loadRateLimits(): Promise<void> {
    if (!charge()) return;
    const raw = await cache.get(RATE_KEY, "json").catch(() => null);
    const parsed = RateStateSchema.safeParse(raw);
    if (parsed.success) rates = { ...parsed.data, ...rates };
  }

  async function saveRateLimits(force = false): Promise<void> {
    if (!dirty) return;
    if (!charge()) {
      if (!force) return;
      budget.used += 1;
    }
    const latestReset = Math.max(0, ...Object.values(rates).map((entry) => entry.resetAt));
    const ttl = Math.min(3600, Math.max(60, Math.ceil((latestReset - clock().getTime()) / 1000)));
    await cache.put(RATE_KEY, JSON.stringify(rates), { expirationTtl: ttl }).catch(() => {});
    dirty = false;
  }

  /** One HTTP call with the shared rules: budget, rate-limit reserve, headers, status mapping. */
  async function fetchRaw(path: string, opts: GetOptions & { extraHeaders?: Record<string, string> }): Promise<Raw> {
    const resource = path.startsWith("/search") ? "search" : "core";
    const waitUntil = limitedUntil(resource);
    if (waitUntil) return { ok: false, reason: "rate_limited", retryAt: waitUntil };
    if (!charge()) return failure("budget");

    let res: Response;
    try {
      res = await send(`${API}${path}`, {
        headers: {
          Accept: opts.accept ?? "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "revenant",
          "X-GitHub-Api-Version": "2022-11-28",
          ...opts.extraHeaders,
        },
      });
    } catch {
      return failure("network");
    }
    record(resource, res);

    if (res.status === 304) return { kind: "not_modified" };
    if (res.ok) return { kind: "ok", res };
    if (res.status === 404 || res.status === 451) return failure("not_found");
    if (res.status === 429 || res.status === 403) {
      const retryAfter = num(res.headers.get("retry-after"));
      const exhausted = res.headers.get("x-ratelimit-remaining") === "0";
      const namesLimit =
        res.status === 429 || retryAfter !== null || exhausted || /rate limit/i.test(await res.text().catch(() => ""));
      if (namesLimit) {
        const reset = num(res.headers.get("x-ratelimit-reset"));
        const nowMs = clock().getTime();
        const retryAtMs =
          retryAfter !== null
            ? nowMs + retryAfter * 1000
            : exhausted && reset !== null
              ? reset * 1000
              : nowMs + DEFAULT_BACKOFF_MS;
        // Remember the block so the rest of this run, and the next run, stop early.
        rates[resource] = { limit: rates[resource]?.limit ?? 1, remaining: 0, resetAt: retryAtMs };
        dirty = true;
        return { ok: false, reason: "rate_limited", retryAt: new Date(retryAtMs) };
      }
    }
    return failure("http");
  }

  async function getJson<S extends z.ZodType>(
    path: string,
    schema: S,
    opts: GetOptions = {},
  ): Promise<ScanResult<z.output<S>>> {
    const cacheKey = `gh:etag:${API}${path}`;
    let cachedEtag: string | null = null;
    let cachedBody: unknown;
    const useEtag = opts.etag === true && cacheKey.length <= 500;
    if (useEtag) {
      if (!charge()) return failure("budget");
      const entry = EtagEntrySchema.safeParse(await cache.get(cacheKey, "json").catch(() => null));
      if (entry.success) {
        cachedEtag = entry.data.etag;
        cachedBody = entry.data.body;
      }
    }

    const raw = await fetchRaw(path, {
      ...opts,
      extraHeaders: cachedEtag ? { "If-None-Match": cachedEtag } : undefined,
    });
    if ("ok" in raw) return raw;

    if (raw.kind === "not_modified") {
      const parsed = schema.safeParse(cachedBody);
      return cachedEtag && parsed.success ? { ok: true, value: parsed.data } : failure("invalid_shape");
    }

    const parsed = schema.safeParse(await readJson(raw.res));
    if (!parsed.success) return failure("invalid_shape");
    const etag = raw.res.headers.get("etag");
    if (useEtag && etag && charge()) {
      await cache
        .put(cacheKey, JSON.stringify({ etag, body: parsed.data }), { expirationTtl: ETAG_TTL_SECONDS })
        .catch(() => {});
    }
    return { ok: true, value: parsed.data };
  }

  async function getRepoAt(path: string, opts: GetOptions): Promise<ScanResult<RepoInfo>> {
    const result = await getJson(path, RepoSchema, opts);
    return result.ok ? mapRepo(result.value) : result;
  }

  async function getRecentCommits(ref: RepoRef): Promise<ScanResult<CommitEntry[]>> {
    const result = await getJson(`${repoPath(ref)}/commits?per_page=100`, CommitsSchema);
    if (!result.ok) return result;
    const entries: CommitEntry[] = [];
    for (const item of result.value) {
      const date = new Date(item.commit.committer?.date ?? item.commit.author?.date ?? "");
      if (Number.isNaN(date.getTime())) continue;
      entries.push({
        sha: item.sha,
        committedAt: date,
        authorLogin: item.author?.login ?? null,
        githubUserType: item.author?.type ?? null,
      });
    }
    return entries.length > 0 ? { ok: true, value: entries } : failure("invalid_shape");
  }

  async function getCheckRunsAndStatus(ref: RepoRef, sha: string): Promise<ScanResult<CiState>> {
    const base = `${repoPath(ref)}/commits/${encodeURIComponent(sha)}`;
    const runs = await getJson(`${base}/check-runs?per_page=100`, CheckRunsSchema);
    if (!runs.ok) return runs;
    const status = await getJson(`${base}/status`, StatusSchema);
    if (!status.ok) return status;
    return { ok: true, value: decideCiState(runs.value, status.value) };
  }

  async function getOldestOpenItems(ref: RepoRef): Promise<ScanResult<OpenItem[]>> {
    const result = await getJson(
      `${repoPath(ref)}/issues?state=open&sort=created&direction=asc&per_page=100`,
      IssuesSchema,
    );
    if (!result.ok) return result;
    const items: OpenItem[] = [];
    for (const item of result.value) {
      const createdAt = new Date(item.created_at);
      if (!Number.isNaN(createdAt.getTime())) items.push({ createdAt, comments: item.comments });
    }
    return { ok: true, value: items };
  }

  async function getFileContent(
    ref: RepoRef,
    path: string,
    options: { branch?: string } = {},
  ): Promise<ScanResult<string | null>> {
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    const at = options.branch === undefined ? "" : `?ref=${encodeURIComponent(options.branch)}`;
    const raw = await fetchRaw(`${repoPath(ref)}/contents/${encoded}${at}`, {
      accept: "application/vnd.github.raw+json",
    });
    if ("ok" in raw) return raw.reason === "not_found" ? { ok: true, value: null } : raw;
    if (raw.kind === "not_modified") return failure("http");
    try {
      return { ok: true, value: await raw.res.text() };
    } catch {
      return failure("network");
    }
  }

  async function getOpenIssues(ref: RepoRef): Promise<ScanResult<OpenIssue[]>> {
    // per_page differs from getOldestOpenItems on purpose: the two use different schemas, and the
    // ETag cache is keyed by URL, so sharing a URL would hand one schema the other's trimmed body.
    const result = await getJson(
      `${repoPath(ref)}/issues?state=open&sort=created&direction=asc&per_page=50`,
      StaleIssuesSchema,
      { etag: true },
    );
    if (!result.ok) return result;
    const issues: OpenIssue[] = [];
    for (const item of result.value) {
      const createdAt = new Date(item.created_at);
      if (item.pull_request === undefined && !Number.isNaN(createdAt.getTime())) {
        issues.push({ number: item.number, createdAt, comments: item.comments });
      }
    }
    return { ok: true, value: issues };
  }

  async function getCheckEntries(ref: RepoRef, gitRef: string): Promise<ScanResult<CheckEntries>> {
    const base = `${repoPath(ref)}/commits/${encodeURIComponent(gitRef)}`;
    const runs = await getJson(`${base}/check-runs?per_page=100`, CheckEntriesRunsSchema, { etag: true });
    if (!runs.ok) return runs;
    const status = await getJson(`${base}/status`, CheckEntriesStatusSchema, { etag: true });
    if (!status.ok) return status;
    return {
      ok: true,
      value: {
        checkRuns: runs.value.check_runs.map((r) => ({ name: r.name, status: r.status ?? null, conclusion: r.conclusion })),
        statuses: status.value.statuses,
      },
    };
  }

  async function compareCommits(ref: RepoRef, base: string, head: string): Promise<ScanResult<Comparison>> {
    // Branch names keep their slashes and the owner separator: GitHub reads `a...owner:resurrect/x` as written.
    const part = (text: string) => text.split(/([/:])/).map((t) => (t === "/" || t === ":" ? t : encodeURIComponent(t))).join("");
    const result = await getJson(
      `${repoPath(ref)}/compare/${part(base)}...${part(head)}?per_page=100`,
      CompareSchema,
      { etag: true },
    );
    if (!result.ok) return result;
    const { commits, ahead_by: aheadBy, status } = result.value;
    return {
      ok: true,
      value: {
        status,
        aheadBy,
        headSha: aheadBy > 0 && commits.length === aheadBy ? (commits[commits.length - 1]?.sha ?? null) : null,
        commitMessages: commits.map((c) => c.commit.message),
      },
    };
  }

  async function getPullRequests(ref: RepoRef, options: { head: string }): Promise<ScanResult<PullRequestInfo[]>> {
    const params = new URLSearchParams({
      head: options.head,
      state: "all",
      sort: "created",
      direction: "desc",
      per_page: "30",
    });
    const result = await getJson(`${repoPath(ref)}/pulls?${params}`, PullsSchema, { etag: true });
    if (!result.ok) return result;
    const pulls: PullRequestInfo[] = [];
    for (const raw of result.value) {
      const createdAt = new Date(raw.created_at);
      const mergedAt = raw.merged_at === null ? null : new Date(raw.merged_at);
      if (Number.isNaN(createdAt.getTime()) || (mergedAt !== null && Number.isNaN(mergedAt.getTime()))) continue;
      pulls.push({
        number: raw.number,
        url: raw.html_url,
        // The list endpoint has no `merged` flag: a merge time is the proof.
        state: mergedAt !== null ? "merged" : raw.state === "open" ? "open" : "closed",
        mergedAt,
        createdAt,
        body: raw.body,
        headRepoFullName: raw.head.repo?.full_name ?? null,
        baseRef: raw.base.ref,
      });
    }
    return { ok: true, value: pulls };
  }

  async function getReleasesAndTags(ref: RepoRef, since: Date): Promise<ScanResult<boolean>> {
    const releases = await getJson(`${repoPath(ref)}/releases?per_page=10`, ReleasesSchema, { etag: true });
    if (!releases.ok) return releases;
    const released = releases.value.some((r) => {
      const at = r.created_at ? new Date(r.created_at).getTime() : NaN;
      return r.draft !== true && at > since.getTime();
    });
    if (released) return { ok: true, value: true };

    // No release: the newest tag counts when its commit is newer than the first claim (one tag read, one commit read).
    const tags = await getJson(`${repoPath(ref)}/tags?per_page=1`, TagsSchema, { etag: true });
    if (!tags.ok) return tags;
    const newest = tags.value[0];
    if (!newest) return { ok: true, value: false };
    const commit = await getJson(`${repoPath(ref)}/commits/${encodeURIComponent(newest.commit.sha)}`, CommitDateSchema);
    if (!commit.ok) return commit;
    const date = new Date(commit.value.commit.committer?.date ?? commit.value.commit.author?.date ?? "");
    return { ok: true, value: date.getTime() > since.getTime() };
  }

  async function getTree(
    ref: RepoRef,
    branch: string,
  ): Promise<ScanResult<{ entries: TreeEntry[]; truncated: boolean }>> {
    const result = await getJson(`${repoPath(ref)}/git/trees/${encodeURIComponent(branch)}?recursive=1`, TreeSchema);
    if (!result.ok) return result;
    const entries: TreeEntry[] = [];
    for (const node of result.value.tree) {
      if (node.type === "blob" || node.type === "tree") entries.push({ path: node.path, type: node.type });
    }
    return { ok: true, value: { entries, truncated: result.value.truncated ?? false } };
  }

  async function searchRepositories(query: string, page: number, perPage: number): Promise<ScanResult<SearchPage>> {
    const params = new URLSearchParams({
      q: query,
      sort: "stars",
      order: "desc",
      per_page: String(perPage),
      page: String(page),
    });
    const result = await getJson(`/search/repositories?${params}`, SearchSchema);
    if (!result.ok) return result;
    const items: RepoInfo[] = [];
    for (const raw of result.value.items) {
      // An item GitHub cannot date (empty repository) is skipped rather than failing the whole page.
      const mapped = mapRepo(raw);
      if (mapped.ok) items.push(mapped.value);
    }
    return { ok: true, value: { totalCount: result.value.total_count, items } };
  }

  return client;
}
