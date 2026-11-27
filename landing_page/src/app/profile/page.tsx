import type { Metadata } from "next";

import { Experience } from "@/components/experience";

export const metadata: Metadata = {
  title: "Your profile — Revenant",
  description: "Your graveyard shifts, perks, and the graves you're bringing back.",
};

export default function ProfilePage() {
  return <Experience initial="profile" />;
}
