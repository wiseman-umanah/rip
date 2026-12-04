import { and, asc, desc, eq, gte, lt, or, sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import { z } from "zod";
import {
  GraveDetailsSchema,
  GraveIdParamSchema,
  GraveListResponseSchema,
  ListGravesQuerySchema,
  TreeNodeSchema,
  decodeCursor,
  encodeCursor,
} from "../../shared/grave";
import { TIER_BANDS, TIER_BAND_SIZE } from "../../shared/tier";
import { getDb } from "../db/client";
import { graves } from "../db/schema";
import type { AppEnv } from "../env";
import { markNeedsFix, buildTree, type BuiltTree } from "../jobs/tree";
import { parseStoredSignals } from "../jobs/signals";
import { toDetails, toSummary } from "../lib/grave-view";
import { openGithub } from "../lib/github-access";
import { jsonError } from "../middleware/require-soul";
import { hasRising, listed } from "../lib/listed";

export const gravesRoutes = new Hono<AppEnv>();

const TREE_TTL_SECONDS = 24 * 60 * 60;
const treeKey = (id: string) => `gh:tree:${id}`;
const CachedTreeSchema = z.object({ nodes: z.array(TreeNodeSchema), truncated: z.boolean() });

const withCache = (c: { header(name: string, value: string): void }) => c.header("Cache-Control", "public, max-age=60");

gravesRoutes.get("/graves", async (c) => {
  const parsed = ListGravesQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json(jsonError("bad_request", "Invalid query."), 400);
  const { query, tier, language, cursor, limit } = parsed.data;

  const position = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !position) return c.json(jsonError("bad_request", "Invalid cursor."), 400);

  // Filters shared by the list and the totals. The cursor is applied to the list only.
  const filters: SQL[] = [listed];
  const text = query?.trim();
  if (text) {
    // instr() on lower-cased text is a literal, case-insensitive substring match: `%`, `_` and `\` need no
    // escaping, and D1's 50-byte limit on LIKE patterns can't turn a long search into a 500.
    const needle = text.toLowerCase();
    const has = (column: SQL | AnySQLiteColumn) => sql`instr(lower(${column}), ${needle}) > 0`;
    filters.push(
      or(has(graves.name), has(graves.owner), has(sql`coalesce(${graves.description}, '')`), has(graves.language), has(sql`coalesce(${graves.causeOfDeath}, '')`))!,
    );
  }
  if (tier) {
    const index = TIER_BANDS.indexOf(tier);
    filters.push(gte(graves.score, index * TIER_BAND_SIZE));
    if (index < TIER_BANDS.length - 1) filters.push(lt(graves.score, (index + 1) * TIER_BAND_SIZE));
  }
  if (language) filters.push(sql`${graves.language} = ${language} COLLATE NOCASE`);

  const after = position
    ? or(
        lt(graves.score, position.score),
        and(eq(graves.score, position.score), lt(graves.stars, position.stars)),
        and(eq(graves.score, position.score), eq(graves.stars, position.stars), sql`${graves.id} > ${position.id}`),
      )
    : undefined;

  const db = getDb(c.env.DB);
  const [rows, [counts], [all], [risen]] = await db.batch([
    db
      .select({ grave: graves, risen: sql<number>`${hasRising}` })
      .from(graves)
      .where(and(...filters, after))
      .orderBy(desc(graves.score), desc(graves.stars), asc(graves.id))
      .limit(limit + 1),
    db
      .select({
        matching: sql<number>`count(*)`,
        banshees: sql<number>`coalesce(sum(${graves.score} >= ${(TIER_BANDS.length - 1) * TIER_BAND_SIZE}), 0)`,
      })
      .from(graves)
      .where(and(...filters)),
    db.select({ all: sql<number>`count(*)` }).from(graves).where(listed),
    // Independent of the search and the filters, like `all`.
    db.select({ risen: sql<number>`count(*)` }).from(graves).where(and(listed, hasRising)),
  ]);

  const page = rows.slice(0, limit);
  const last = page[page.length - 1]?.grave;
  const body = GraveListResponseSchema.parse({
    graves: page.map((row) => toSummary(row.grave, Number(row.risen) === 1)),
    nextCursor:
      rows.length > limit && last ? encodeCursor({ score: last.score ?? 0, stars: last.stars, id: last.id }) : null,
    totals: {
      matching: Number(counts?.matching ?? 0),
      all: Number(all?.all ?? 0),
      banshees: Number(counts?.banshees ?? 0),
      risen: Number(risen?.risen ?? 0),
    },
  });
  withCache(c);
  return c.json(body);
});

gravesRoutes.get("/graves/:id", async (c) => {
  const param = GraveIdParamSchema.safeParse({ id: c.req.param("id") });
  if (!param.success) return c.json(jsonError("bad_request", "Invalid grave id."), 400);

  const db = getDb(c.env.DB);
  const [found] = await db
    .select({ grave: graves, risen: sql<number>`${hasRising}` })
    .from(graves)
    .where(and(eq(graves.id, param.data.id), listed))
    .limit(1);
  if (!found) return c.json(jsonError("not_found", "No such grave."), 404);
  const row = found.grave;

  const signals = parseStoredSignals(row.signals);
  if (!signals) return c.json(jsonError("not_found", "No such grave."), 404);

  // The tree comes from the Cache for 24 hours; a miss reads GitHub once. Any failure leaves the rest intact.
  let built: BuiltTree | null = null;
  const cached = CachedTreeSchema.safeParse(await c.env.CACHE.get(treeKey(row.id), "json").catch(() => null));
  if (cached.success) {
    built = cached.data;
  } else {
    const github = await openGithub(c.env);
    if (github.ok) {
      const result = await github.scan.getTree({ owner: row.owner, name: row.name }, row.defaultBranch);
      await github.finish();
      if (result.ok) {
        built = buildTree(result.value.entries, result.value.truncated);
        await c.env.CACHE.put(treeKey(row.id), JSON.stringify(built), { expirationTtl: TREE_TTL_SECONDS }).catch(() => {});
      }
    }
  }

  const nodes = built
    ? markNeedsFix(built.nodes, {
        ciFailing: signals.ciState === "failing",
        manifestPath: signals.manifestPath,
        dependencyProblem: signals.outdatedOrDeprecatedCount > 0 || signals.vulnerableCount > 0,
      })
    : [];
  const details = toDetails(
    row,
    { nodes, available: built !== null, truncated: built?.truncated ?? false },
    new Date(),
    Number(found.risen) === 1,
  );
  if (!details) return c.json(jsonError("not_found", "No such grave."), 404);
  withCache(c);
  return c.json(GraveDetailsSchema.parse(details));
});

gravesRoutes.all("/graves", (c) => {
  c.header("Allow", "GET");
  return c.json(jsonError("method_not_allowed", "Use GET."), 405);
});
gravesRoutes.all("/graves/:id", (c) => {
  c.header("Allow", "GET");
  return c.json(jsonError("method_not_allowed", "Use GET."), 405);
});
