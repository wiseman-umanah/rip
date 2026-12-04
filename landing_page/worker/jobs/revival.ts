// Pure helpers for deciding whether a grave came back to life.
export type CommitSummary = {
  committedAt: Date;
  /** Login of the linked GitHub account, or null when the commit has no linked account. */
  authorLogin: string | null;
  /** GitHub user type of the linked account ("User", "Bot", ...), or null when unlinked. */
  githubUserType: string | null;
};

/** A commit with no linked account counts as human. */
export function isBotCommit(commit: CommitSummary): boolean {
  return (commit.authorLogin?.endsWith("[bot]") ?? false) || commit.githubUserType === "Bot";
}

/**
 * Date of the latest human commit. When every commit is a bot's, the oldest of them, so a grave kept
 * "alive" only by dependency bots still ages. Null for an empty list.
 */
export function computeLastActivityAt(commits: CommitSummary[]): Date | null {
  if (commits.length === 0) return null;
  const human = commits.filter((commit) => !isBotCommit(commit));
  const pool = human.length > 0 ? human : commits;
  const times = pool.map((commit) => commit.committedAt.getTime());
  return new Date(human.length > 0 ? Math.max(...times) : Math.min(...times));
}

export type RevivalDecision = { revived: boolean; lastActivityAt: Date };

/** Revived only when the bot-filtered last activity is strictly later than the stored one. */
export function decideRevival(
  stored: { pushedAt: Date; lastActivityAt: Date },
  fresh: { pushedAt: Date; commits: CommitSummary[] },
): RevivalDecision {
  const computed = computeLastActivityAt(fresh.commits);
  if (computed !== null && computed.getTime() > stored.lastActivityAt.getTime()) {
    // A bot-only history can end up "later" only through the oldest-of-100 rule, which is not a revival.
    const hasHuman = fresh.commits.some((commit) => !isBotCommit(commit));
    if (hasHuman) return { revived: true, lastActivityAt: computed };
  }
  return { revived: false, lastActivityAt: stored.lastActivityAt };
}
