import { z } from "zod";

// The one definition of GET /api/me. The Worker builds its response with it and the
// frontend validates what it receives with it, so the two can't drift apart.
export const MeResponseSchema = z.object({
  id: z.number().int(),
  login: z.string(),
  name: z.string(),
  // 25 avatars live in src/assets/avatars; anything outside 0..24 is a broken payload.
  avatarIndex: z.number().int().min(0).max(24),
});

export type Me = z.infer<typeof MeResponseSchema>;
