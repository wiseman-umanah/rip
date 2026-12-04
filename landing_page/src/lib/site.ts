export const SITE = {
  name: "Revenant",
  title: "Revenant — A haunted graveyard for abandoned open-source code",
  description:
    "Every dead repo has unfinished business. Read their epitaphs, finish their quests, and watch them rise.",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  /** Where privacy and other requests go. The owner may change it before launch. */
  contact: "https://github.com/wiseman-umanah/rip/issues",
  /** The date the privacy policy and terms last changed. */
  legalUpdated: "4 December 2026",
} as const;
