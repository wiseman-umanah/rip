import type { ClaimEventKind } from "../../shared/quests";
import { QUEST_LIMITS } from "../jobs/weights";

export type { ClaimEventKind };

/** Cuts a claim-event line to the 200 characters the API allows. Shorter text is returned unchanged. */
export function clipEventText(text: string): string {
  return text.length <= QUEST_LIMITS.eventTextMax ? text : text.slice(0, QUEST_LIMITS.eventTextMax);
}

// Values come from GitHub or a manifest. Control characters and line breaks could fake extra log lines.
const cleanValue = (value: string | number): string =>
  String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

/**
 * One log line from a fixed template such as "{package} still pins {version}" and validated values.
 * Unknown placeholders stay as written; the values never carry a body, header, token or stack.
 */
export function eventLine(template: string, values: Record<string, string | number>): string {
  const text = template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(values, key) ? cleanValue(values[key]) : whole,
  );
  return clipEventText(text);
}
