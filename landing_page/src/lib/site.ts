export const SITE = {
  name: "Revenant",
  title: "Revenant — A haunted graveyard for abandoned open-source code",
  description:
    "Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.",
  /** Where "Light the Candle and Enter the Graveyard" goes. Set NEXT_PUBLIC_APP_URL once the app exists. */
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
} as const;
