import { NotificationsResponseSchema, ProfileResponseSchema, type NotificationsResponse, type ProfileResponse } from "../../../shared/progression";
import { request } from "./client";

/** The signed-in soul's profile: XP, level, streak, activity, perks and the graves they're tending. */
export function getProfile(): Promise<ProfileResponse> {
  return request("/api/me/profile", ProfileResponseSchema);
}

/** The latest notifications, newest first, and the unread count. */
export function getNotifications(): Promise<NotificationsResponse> {
  return request("/api/notifications", NotificationsResponseSchema);
}

/** Marks every notification up to and including `upTo` as read; answers with the fresh list. */
export function markNotificationsRead(upTo: number): Promise<NotificationsResponse> {
  return request("/api/notifications/read", NotificationsResponseSchema, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ upTo }),
  });
}
