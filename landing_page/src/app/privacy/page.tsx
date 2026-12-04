import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy — Revenant",
  description: "What Revenant stores about you, why, for how long, and how to delete it.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy">
      <p>
        Revenant is a game about reviving abandoned open-source projects. It keeps as little about you as it can, and nothing
        it doesn&apos;t need to run the game. It never sells, shares or rents your data, shows no ads, and uses no third-party
        analytics or tracking.
      </p>

      <h2>Without signing in</h2>
      <p>
        You can walk the graveyard without an account. Nothing is stored about you. Like any website, Cloudflare (which
        hosts Revenant) sees your IP address to answer the request; Revenant uses it only to limit how many requests one
        address can make in a minute, and doesn&apos;t store it.
      </p>

      <h2>When you sign in with GitHub</h2>
      <p>Signing in (&ldquo;Light the Candle&rdquo;) uses a read-only GitHub App. Revenant stores:</p>
      <ul>
        <li>
          <strong>Your GitHub account id, username and display name</strong>, to know who you are and show your name.
        </li>
        <li>
          <strong>Your timezone</strong>, read from your browser when you sign in, so streaks and the Midnight Shift perk
          follow your own clock.
        </li>
        <li>
          <strong>Which of the site&apos;s 25 avatars you got.</strong> Your GitHub profile picture is not stored.
        </li>
        <li>
          <strong>A session</strong>, so you stay signed in for up to 30 days. Only a hash of the session cookie is stored.
        </li>
      </ul>
      <p>
        GitHub gives Revenant a one-time token to read your public profile at sign-in. It is used once and thrown away; it is
        never stored. Revenant never writes to your GitHub account or to any repository.
      </p>

      <h2>When you play</h2>
      <ul>
        <li>
          <strong>Quests you take</strong>: when you took them, your fork&apos;s name, your pull request&apos;s number and
          state, and the verification log you see in the terminal.
        </li>
        <li>
          <strong>Your progress</strong>: the XP you earn, perks, graves you raised and your notifications. Notifications
          are deleted after 90 days.
        </li>
        <li>
          <strong>If you install the GitHub App on your fork</strong>: the installation id and the account it belongs to,
          so pushes to your fork can be checked sooner.
        </li>
        <li>
          <strong>If you bury one of your repositories</strong>: that you buried it. The grave itself is public data from
          GitHub and stays listed if you delete your account, without your name on it.
        </li>
      </ul>
      <p>
        Everything Revenant reads from GitHub about repositories (commits, checks, issues, pull requests, dependency files)
        is public. It is read through GitHub&apos;s API with read-only permissions.
      </p>

      <h2>Where it lives</h2>
      <p>
        On Cloudflare (Workers, D1 and KV), which processes it on Revenant&apos;s behalf. Error reports from the site keep
        only the page path and a shortened error message; anything that looks like a link, an email address or a token is
        removed before it is logged.
      </p>

      <h2>Deleting your data</h2>
      <p>
        On your profile, <strong>Delete my account</strong> removes your account and everything listed above straight away.
        Nothing is kept. You can also revoke Revenant under GitHub → Settings → Applications. For anything else, ask at{" "}
        <a href={SITE.contact} rel="noopener noreferrer" target="_blank">
          the project&apos;s issue tracker
        </a>
        .
      </p>

      <h2>Cookies</h2>
      <p>
        One cookie keeps you signed in, and a short-lived one protects the sign-in from forgery (it holds a random value,
        the page to return to and your timezone, and lasts ten minutes). Your browser also remembers whether you turned the
        sound off; that stays on your device. No tracking or advertising cookies are used.
      </p>

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes with it.</p>
    </LegalPage>
  );
}
