import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage } from "@/components/legal-page";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms — Revenant",
  description: "The rules of the graveyard.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms">
      <p>
        By signing in to Revenant you agree to these terms. They are short because the game is simple: you fix real
        abandoned open-source projects, and Revenant checks your work on GitHub.
      </p>

      <h2>The game</h2>
      <ul>
        <li>
          Revenant lists public GitHub repositories that look abandoned. A listing says nothing bad about their authors; it
          is an invitation to help.
        </li>
        <li>
          Your work happens on GitHub, in your own fork, under GitHub&apos;s terms and each project&apos;s license.
          Revenant never pushes, comments or opens anything for you.
        </li>
        <li>
          XP, levels, perks and streaks are for fun. They have no money value and can&apos;t be traded. They may be
          rebalanced as the game changes.
        </li>
      </ul>

      <h2>Play fair</h2>
      <ul>
        <li>Don&apos;t try to trick verification, overload the service, or get around its limits.</li>
        <li>Don&apos;t spam maintainers with low-effort pull requests. Be the kind of contributor you&apos;d want.</li>
        <li>Only bury repositories you own.</li>
      </ul>
      <p>Accounts that break these rules may be removed.</p>

      <h2>No guarantees</h2>
      <p>
        Revenant is provided as it is, without warranties. It may change, pause or stop. It isn&apos;t responsible for
        what happens in repositories on GitHub, including whether a maintainer merges your work.
      </p>

      <h2>Your account</h2>
      <p>
        You can delete your account at any time from your profile. See the <Link href="/privacy">privacy policy</Link> for what is
        stored and how it is deleted. Questions go to{" "}
        <a href={SITE.contact} rel="noopener noreferrer" target="_blank">
          the project&apos;s issue tracker
        </a>
        .
      </p>

      <h2>Changes</h2>
      <p>If these terms change, the date at the top changes with them. Playing after a change means you accept it.</p>
    </LegalPage>
  );
}
