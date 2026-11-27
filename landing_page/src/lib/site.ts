export const SITE = {
  name: "Revenant",
  title: "Revenant — A haunted graveyard for abandoned open-source code",
  description:
    "Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
} as const;
