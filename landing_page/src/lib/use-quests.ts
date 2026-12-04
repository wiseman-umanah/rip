"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { CheckResponse, QuestsSignedInResponse } from "../../shared/quests";
import { ApiError } from "@/lib/api/client";
import { checkMyWork, claimQuest, getQuests, letQuestRest, type QuestsView } from "@/lib/api/quests";
import { refreshNotifications } from "@/lib/notifications";
import { refreshProgress } from "@/lib/progress";

export type QuestsLoad = { status: "loading" } | { status: "failed" } | { status: "loaded"; view: QuestsView };

/** What went wrong with the last action, for one themed line in the panel. */
export type QuestProblem =
  | { kind: "throttled"; seconds: number }
  | { kind: "unavailable" }
  | { kind: "incomplete" }
  | { kind: "claim"; questId: number; message: string };

const POLL_MS = 60_000;

const CLAIM_MESSAGES: Record<string, string> = {
  fork_not_yours: "That fork belongs to another soul.",
  fork_not_found: "That repository isn't a fork of this grave.",
  rate_limited: "You already carry 20 quests. Finish or rest one first.",
};

const verifiedIds = (v: QuestsView | null) => new Set((v?.claims ?? []).filter((c) => c.status === "verified").map((c) => c.questId));

/**
 * The quests of one grave and everything the soul can do with them. It reloads when the soul signs in,
 * polls every minute (and on focus) only while a claim is in progress and the tab is visible, and tells
 * the panel about live changes: quests that just became verified, and a rising that just happened. A
 * change already true on the first load is never reported, so opening a risen grave doesn't replay it.
 */
export function useQuests(graveId: string, soulStatus: "loading" | "signed-in" | "signed-out") {
  const [load, setLoad] = useState<QuestsLoad>({ status: "loading" });
  const [claiming, setClaiming] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<QuestProblem | null>(null);
  const [justVerified, setJustVerified] = useState<{ ids: number[]; at: number } | null>(null);
  const [justRose, setJustRose] = useState<number | null>(null);
  const last = useRef<QuestsView | null>(null);

  /** Takes a new view and works out what changed since the last one. */
  const take = useCallback((view: QuestsView) => {
    const before = last.current;
    last.current = view;
    setLoad({ status: "loaded", view });
    if (!before) return;
    const was = verifiedIds(before);
    const fresh = [...verifiedIds(view)].filter((id) => !was.has(id));
    if (fresh.length > 0) {
      setJustVerified({ ids: fresh, at: Date.now() });
      void refreshProgress();
      void refreshNotifications();
    }
    if (!before.rising && view.rising) {
      setJustRose(Date.now());
      void refreshProgress();
      void refreshNotifications();
    }
  }, []);

  const fetchView = useCallback(async () => {
    try {
      take(await getQuests(graveId));
    } catch {
      if (!last.current) setLoad({ status: "failed" });
    }
  }, [graveId, take]);

  // Load once the soul state is known (a signed-in soul gets their own claims in the same response).
  // State is only set from the promise's callbacks, never synchronously inside the effect.
  useEffect(() => {
    if (soulStatus === "loading") return;
    let cancelled = false;
    getQuests(graveId).then(
      (view) => {
        if (!cancelled) take(view);
      },
      () => {
        if (!cancelled && !last.current) setLoad({ status: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [graveId, take, soulStatus]);

  // Poll while there is work in progress and someone is looking.
  const inProgress = load.status === "loaded" && (load.view.claims ?? []).some((c) => c.status === "in_progress");
  useEffect(() => {
    if (!inProgress) return;
    const tick = () => {
      if (document.visibilityState === "visible") void fetchView();
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [inProgress, fetchView]);

  const claim = useCallback(
    async (questId: number, fork?: string) => {
      setClaiming(questId);
      setProblem(null);
      try {
        take((await claimQuest(graveId, questId, fork)) as QuestsSignedInResponse);
      } catch (e) {
        const code = e instanceof ApiError ? e.code : null;
        setProblem({ kind: "claim", questId, message: (code && CLAIM_MESSAGES[code]) || "The grave didn't answer. Try again." });
      } finally {
        setClaiming(null);
      }
    },
    [graveId, take],
  );

  const rest = useCallback(
    async (questId: number) => {
      setClaiming(questId);
      setProblem(null);
      try {
        take(await letQuestRest(graveId, questId));
      } catch {
        setProblem({ kind: "claim", questId, message: "The quest wouldn't rest. Try again." });
      } finally {
        setClaiming(null);
      }
    },
    [graveId, take],
  );

  const check = useCallback(async () => {
    setChecking(true);
    setProblem(null);
    try {
      const result: CheckResponse = await checkMyWork(graveId);
      take(result);
      if (!result.complete) setProblem({ kind: "incomplete" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setProblem({ kind: "throttled", seconds: e.retryAfterSeconds ?? 30 });
      else setProblem({ kind: "unavailable" });
    } finally {
      setChecking(false);
    }
  }, [graveId, take]);

  const retry = useCallback(() => {
    setLoad({ status: "loading" });
    void fetchView();
  }, [fetchView]);

  return { load, claiming, checking, problem, justVerified, justRose, claim, rest, check, retry };
}
