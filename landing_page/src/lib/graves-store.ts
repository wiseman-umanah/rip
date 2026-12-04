"use client";

import { useSyncExternalStore } from "react";

import { listGraves, type ListGravesParams } from "./api/graves";
import { toGrave, type Grave } from "./repos";

export type Totals = { matching: number; all: number; banshees: number; risen: number };

export type GravesState = {
  graves: Grave[];
  totals: Totals;
  nextCursor: string | null;
  /** The first page of the current search: `error` keeps whatever graves are already held. */
  status: "idle" | "loading" | "loaded" | "error";
  /** The "Dig deeper" request, tracked apart so a failure never hides the loaded cards. */
  more: "idle" | "loading" | "error";
  /** Every grave loaded this visit, for the profile and anything else that looks one up. */
  byId: ReadonlyMap<string, Grave>;
  /** The search the current result answers (or is waiting for). */
  params: ListGravesParams;
};

const EMPTY_TOTALS: Totals = { matching: 0, all: 0, banshees: 0, risen: 0 };

function initial(): GravesState {
  return { graves: [], totals: EMPTY_TOTALS, nextCursor: null, status: "idle", more: "idle", byId: new Map(), params: {} };
}

let state: GravesState = initial();
// Bumped for every request; a response that isn't the latest is dropped (latest request wins).
let seq = 0;
let firstPage: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<GravesState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function remember(list: Grave[]): ReadonlyMap<string, Grave> {
  const next = new Map(state.byId);
  for (const g of list) next.set(g.id, g);
  return next;
}

function isEmpty(params: ListGravesParams) {
  return !params.query && !params.tier && !params.language && !params.cursor;
}

function runSearch(params: ListGravesParams): Promise<void> {
  const mine = ++seq;
  set({ status: "loading", more: "idle", params });
  const p = listGraves(params).then(
    (res) => {
      if (mine !== seq) return;
      const list = res.graves.map(toGrave);
      set({ graves: list, totals: res.totals, nextCursor: res.nextCursor, status: "loaded", more: "idle", byId: remember(list) });
    },
    () => {
      if (mine !== seq) return;
      // Whatever is already on screen stays; the scene shows the error beside it.
      set({ status: "error", more: "idle" });
    },
  );
  firstPage = p;
  return p;
}

/** Starts a fresh search. Always the first page; a slower older answer is ignored. */
export function search(params: ListGravesParams = {}): void {
  void runSearch(params);
}

/**
 * Makes sure the first page of the unfiltered graveyard is loading or loaded. Everyone who asks
 * shares the one request, so the landing prefetch, the loader and the scene never double up.
 */
export function prefetchFirstPage(): Promise<void> {
  if (firstPage && isEmpty(state.params) && state.status !== "error") return firstPage;
  return runSearch({});
}

/** Appends the next page ("Dig deeper"). */
export function loadMore(): void {
  const cursor = state.nextCursor;
  if (!cursor || state.more === "loading" || state.status === "loading") return;
  const mine = ++seq;
  const params = state.params;
  set({ more: "loading" });
  listGraves({ ...params, cursor }).then(
    (res) => {
      if (mine !== seq) return;
      const fresh = res.graves.map(toGrave).filter((g) => !state.graves.some((x) => x.id === g.id));
      set({
        graves: [...state.graves, ...fresh],
        totals: res.totals,
        nextCursor: res.nextCursor,
        more: "idle",
        byId: remember(fresh),
      });
    },
    () => {
      if (mine !== seq) return;
      set({ more: "error" });
    },
  );
}

/** Tries again whatever failed last: the next page if that was it, otherwise the first page. */
export function retry(): void {
  if (state.more === "error") loadMore();
  else void runSearch(state.params);
}

export function getGravesState(): GravesState {
  return state;
}

/** Test helper: forget everything. */
export function resetGravesStoreForTests() {
  state = initial();
  seq = 0;
  firstPage = null;
  listeners.clear();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const SERVER_STATE = initial();

export function useGravesStore() {
  const current = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
  return { ...current, search, loadMore, retry, prefetchFirstPage };
}
