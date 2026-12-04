"use client";

import { useSyncExternalStore } from "react";

import type { Me } from "../../../shared/me";
import { logout as apiLogout } from "./auth";
import { deleteMe, getMe } from "./me";

export type SoulState = { status: "loading" } | { status: "signed-out"; error?: true } | { status: "signed-in"; soul: Me };

const LOADING: SoulState = { status: "loading" };
const SIGNED_OUT: SoulState = { status: "signed-out" };
const SIGNED_OUT_ERROR: SoulState = { status: "signed-out", error: true };

// One shared request and one shared result for every component that asks who the visitor is.
let state: SoulState = LOADING;
let started = false;
const listeners = new Set<() => void>();

function set(next: SoulState) {
  state = next;
  listeners.forEach((l) => l());
}

function load() {
  if (started) return;
  started = true;
  // A failure never reaches the render tree: the crypt keeps humming, the visitor is just signed out.
  getMe().then(
    (me) => set(me ? { status: "signed-in", soul: me } : SIGNED_OUT),
    () => set(SIGNED_OUT_ERROR),
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => {
    listeners.delete(listener);
  };
}

/** Signs out. The visitor ends up signed-out even if the request fails, because a dead session shouldn't look alive. */
async function logout() {
  try {
    await apiLogout();
  } catch {
    // Ignored on purpose: see above.
  }
  set(SIGNED_OUT);
}

/** Deletes the account for good, then the visitor is signed out. A failure throws and leaves the soul signed in. */
export async function deleteAccount() {
  await deleteMe();
  set(SIGNED_OUT);
}

/** Test helper: forget everything so the next consumer triggers a fresh request. */
export function resetSoulForTests() {
  state = LOADING;
  started = false;
  listeners.clear();
}

export type Soul = SoulState & { logout: () => Promise<void> };

/** Who is visiting: `loading`, `signed-out` (maybe with an error flag) or `signed-in` with the soul. */
export function useSoul(): Soul {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => LOADING,
  );
  return { ...current, logout };
}
