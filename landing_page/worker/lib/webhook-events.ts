import { z } from "zod";

// Lean schemas for the webhook events we act on: only the fields used, everything else ignored.
// Parsed only after the signature has been checked against the raw body.

const Repo = z.object({ name: z.string().min(1), owner: z.object({ login: z.string().min(1) }) });
const Installation = z.object({ id: z.number().int().positive() });

const RepoEvent = z.object({ repository: Repo, installation: Installation.optional() });

export const HANDLED_EVENTS = ["push", "check_suite", "check_run", "workflow_run", "pull_request", "installation", "installation_repositories"] as const;
export type HandledEvent = (typeof HANDLED_EVENTS)[number];

const PullRequestEvent = z.object({
  action: z.string(),
  repository: Repo,
  installation: Installation.optional(),
  pull_request: z.object({
    head: z.object({ repo: z.object({ full_name: z.string() }).nullable() }),
  }),
});

const InstallationEvent = z.object({
  action: z.string(),
  installation: Installation.extend({ account: z.object({ login: z.string() }).optional() }),
});

const InstallationReposEvent = z.object({ action: z.string(), installation: Installation });

/** What a delivery means for us, or null if the payload doesn't match its event's schema. */
export type WebhookAction =
  /** New activity on a repository (a fork, usually): its linked souls' claims on it are due. */
  | { kind: "repo_activity"; owner: string; name: string; installationId: number | null }
  /** A pull request on an upstream: the claims of souls whose fork is the head are due. */
  | { kind: "pull_request"; upstreamOwner: string; upstreamName: string; headFullName: string | null }
  /** The installation was removed: forget the link. */
  | { kind: "installation_deleted"; installationId: number }
  /** Suspended, unsuspended, or its repositories changed: the linked soul's claims are due. */
  | { kind: "installation_changed"; installationId: number };

export function parseWebhook(event: HandledEvent, payload: unknown): WebhookAction | null {
  switch (event) {
    case "push":
    case "check_suite":
    case "check_run":
    case "workflow_run": {
      const p = RepoEvent.safeParse(payload);
      return p.success
        ? { kind: "repo_activity", owner: p.data.repository.owner.login, name: p.data.repository.name, installationId: p.data.installation?.id ?? null }
        : null;
    }
    case "pull_request": {
      const p = PullRequestEvent.safeParse(payload);
      return p.success
        ? {
            kind: "pull_request",
            upstreamOwner: p.data.repository.owner.login,
            upstreamName: p.data.repository.name,
            headFullName: p.data.pull_request.head.repo?.full_name ?? null,
          }
        : null;
    }
    case "installation": {
      const p = InstallationEvent.safeParse(payload);
      if (!p.success) return null;
      return p.data.action === "deleted"
        ? { kind: "installation_deleted", installationId: p.data.installation.id }
        : { kind: "installation_changed", installationId: p.data.installation.id };
    }
    case "installation_repositories": {
      const p = InstallationReposEvent.safeParse(payload);
      return p.success ? { kind: "installation_changed", installationId: p.data.installation.id } : null;
    }
  }
}

export const isHandledEvent = (name: string | undefined): name is HandledEvent =>
  !!name && (HANDLED_EVENTS as readonly string[]).includes(name);
