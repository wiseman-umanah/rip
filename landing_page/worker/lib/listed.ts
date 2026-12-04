import { and, eq, or, sql } from "drizzle-orm";
import { graves, risings } from "../db/schema";

/** True for a grave that at least one soul has raised. */
export const hasRising = sql`exists (select 1 from ${risings} where ${risings.graveId} = ${graves.id})`;

/**
 * A grave the API shows: `active`, or `revived` with a rising (it stays in the graveyard as RISEN).
 * `removed` is never shown. The graves.status CHECK needs no change for this.
 */
export const listed = or(eq(graves.status, "active"), and(eq(graves.status, "revived"), hasRising))!;
