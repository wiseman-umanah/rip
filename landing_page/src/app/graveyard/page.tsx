import type { Metadata } from "next";

import { Experience } from "@/components/experience";

export const metadata: Metadata = {
  title: "The Public Graveyard — Revenant",
  description: "Abandoned open-source projects, waiting for someone to finish what they started.",
};

export default function GraveyardPage() {
  return <Experience initial="graveyard" />;
}
