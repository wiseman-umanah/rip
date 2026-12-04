"use client";

/**
 * The bell's notifications, from `GET /api/notifications`. Loaded when a soul signs in, refreshed every two
 * minutes while the tab is visible (and on focus), and cleared on sign-out. Opening the list marks everything
 * shown as read on the server.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { Notification, NotificationKind, NotificationsResponse } from "../../shared/progression";
import { getNotifications, markNotificationsRead } from "@/lib/api/profile";
import { useSoul } from "@/lib/api/use-soul";

export type { Notification };

/** Which picture each kind of notice wears. */
export const NOTICE_ICON: Record<NotificationKind, "banshee" | "candle" | "raven" | "bell"> = {
  banshee: "banshee",
  candle: "candle",
  merged: "raven",
  risen: "raven",
  perk: "candle",
  streak: "bell",
};

const POLL_MS = 120_000;
const EMPTY: NotificationsResponse = { notifications: [], unread: 0 };

let state: NotificationsResponse = EMPTY;
let loaded = false;
let inFlight: Promise<void> | null = null;
const subs = new Set<() => void>();
const set = (next: NotificationsResponse) => {
  state = next;
  subs.forEach((f) => f());
};

export function refreshNotifications(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = getNotifications()
    .then(
      (n) => {
        loaded = true;
        set(n);
      },
      () => undefined, // keep what we had
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Marks everything shown as read. The dot goes out at once; the server's answer replaces the list. */
export async function markAllRead(): Promise<void> {
  const newest = state.notifications[0];
  if (!newest || state.unread === 0) return;
  set({ notifications: state.notifications.map((n) => ({ ...n, read: true })), unread: 0 });
  try {
    set(await markNotificationsRead(newest.id));
  } catch {
    // Left as read here; the next refresh tells the truth.
  }
}

export function resetNotificationsForTests() {
  state = EMPTY;
  loaded = false;
  inFlight = null;
  subs.clear();
}

/** "12m ago", "3h ago", "yesterday", "4d ago", or a date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86_400);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function useNotifications() {
  const soul = useSoul();
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  );
  const signedIn = soul.status === "signed-in";

  useEffect(() => {
    if (soul.status === "signed-out" && (loaded || state !== EMPTY)) {
      loaded = false;
      set(EMPTY);
    }
    if (!signedIn) return;
    void refreshNotifications();
    const tick = () => {
      if (document.visibilityState === "visible") void refreshNotifications();
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [signedIn, soul.status]);

  const markRead = useCallback(() => void markAllRead(), []);
  return { ...current, markRead };
}
