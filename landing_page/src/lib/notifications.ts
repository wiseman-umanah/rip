/** Sample notifications for the bell in the top bar, until the backend sends real ones. */
export type Notice = { id: string; icon: "banshee" | "candle" | "raven" | "bell"; title: string; body: string; when: string; graveId?: string };

export const NOTICES: Notice[] = [
  { id: "n1", icon: "banshee", title: "A banshee wails in vue-kanban", body: "3 new issues since you last visited. It's getting louder.", when: "12m ago", graveId: "vue-kanban" },
  { id: "n2", icon: "candle", title: "A candle was lit for my-first-api", body: "Someone else started a quest on this grave.", when: "1h ago", graveId: "my-first-api" },
  { id: "n3", icon: "raven", title: "The raven brings word", body: "todo-cli-rs has been silent for over a year. Will you dig?", when: "yesterday", graveId: "todo-cli-rs" },
  { id: "n4", icon: "bell", title: "Your streak survives", body: "4 nights in a row. Don't let the candle go out.", when: "2d ago" },
];
