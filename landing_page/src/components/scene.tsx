"use client";

import { createContext, use } from "react";

export type SceneName = "landing" | "graveyard" | "profile";

export const SCENE_PATH: Record<SceneName, string> = { landing: "/", graveyard: "/graveyard", profile: "/profile" };

export type SceneApi = {
  scene: SceneName;
  /** Play the cinematic move to another scene. */
  go: (next: SceneName) => void;
  /** The grave whose side panel is open (`/graveyard?grave=<id>`), if any. */
  grave: string | null;
  openGrave: (id: string) => void;
  closeGrave: () => void;
  /** The top bar's "Search the dead". */
  query: string;
  setQuery: (q: string) => void;
};

export const SceneContext = createContext<SceneApi>({
  scene: "landing",
  go: () => {},
  grave: null,
  openGrave: () => {},
  closeGrave: () => {},
  query: "",
  setQuery: () => {},
});

export function useScene() {
  return use(SceneContext);
}

export function sceneFromLocation(): { scene: SceneName; grave: string | null } {
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  const scene: SceneName = path.endsWith(SCENE_PATH.graveyard) ? "graveyard" : path.endsWith(SCENE_PATH.profile) ? "profile" : "landing";
  const grave = scene === "graveyard" ? new URLSearchParams(window.location.search).get("grave") : null;
  return { scene, grave };
}
