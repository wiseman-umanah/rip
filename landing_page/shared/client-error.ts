import { z } from "zod";

/**
 * A browser error report (phase 5). Small on purpose: no stack, no query strings, no user input beyond the error
 * message, which is cut short. The Worker writes it to Workers Logs and keeps nothing else.
 */
export const ClientErrorSchema = z
  .object({
    kind: z.enum(["error", "unhandledrejection", "render", "test"]),
    message: z.string().max(300),
    // The page path only, e.g. "/graveyard". The query string is dropped before sending.
    path: z.string().max(200).regex(/^\/[^?#]*$/),
    // Where it was thrown, when the browser says: a script path and line, e.g. "/_next/static/chunks/a.js:1:200".
    source: z.string().max(200).optional(),
  })
  .strict();

export type ClientError = z.infer<typeof ClientErrorSchema>;
