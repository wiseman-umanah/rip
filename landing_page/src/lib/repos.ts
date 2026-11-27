/**
 * Sample graves for The Public Graveyard. Swap `GRAVES` for real data (e.g. the GitHub API) later;
 * the UI only relies on the `Grave` shape and `graveDetails()`.
 */
export type Spirit = "whisper" | "restless" | "poltergeist" | "banshee" | "risen";
export type Language = "JavaScript" | "TypeScript" | "Python" | "Go" | "Rust";

export type Grave = {
  id: string;
  name: string;
  owner: string;
  language: Language;
  born: number;
  died: number;
  /** ISO date of the last commit: "silent for" counts from here. */
  lastCommit: string;
  stars: number;
  causeOfDeath: string;
  /** 0..100: how haunted the project is. Sets its spirit (see `spiritFor`). */
  score: number;
  /** Which headstone artwork to use on the card. */
  stone: "rip" | "cracked";
};

export const GRAVES: Grave[] = [
  { id: "my-first-api", name: "my-first-api", owner: "mossy-labs", language: "JavaScript", born: 2022, died: 2022, lastCommit: "2022-04-04", stars: 18, causeOfDeath: "a missing .env file", score: 58, stone: "rip" },
  { id: "pixel-garden", name: "pixel-garden", owner: "lunar-moth", language: "Python", born: 2021, died: 2022, lastCommit: "2022-09-17", stars: 42, causeOfDeath: "dependency hell", score: 41, stone: "rip" },
  { id: "ts-event-bus", name: "ts-event-bus", owner: "quietcrypt", language: "TypeScript", born: 2023, died: 2024, lastCommit: "2024-01-30", stars: 131, causeOfDeath: "a breaking change in v2", score: 72, stone: "rip" },
  { id: "vue-kanban", name: "vue-kanban", owner: "hollow-oak", language: "JavaScript", born: 2020, died: 2021, lastCommit: "2021-06-11", stars: 260, causeOfDeath: "scope creep", score: 86, stone: "cracked" },
  { id: "discord-meme-bot", name: "discord-meme-bot", owner: "sable-io", language: "JavaScript", born: 2022, died: 2023, lastCommit: "2023-03-02", stars: 57, causeOfDeath: "the free tier ending", score: 64, stone: "rip" },
  { id: "stock-oracle", name: "stock-oracle", owner: "lunar-moth", language: "Python", born: 2023, died: 2023, lastCommit: "2023-11-20", stars: 9, causeOfDeath: "overfitting", score: 35, stone: "rip" },
  { id: "deno-blog-engine", name: "deno-blog-engine", owner: "quietcrypt", language: "TypeScript", born: 2021, died: 2022, lastCommit: "2022-07-08", stars: 74, causeOfDeath: "“I'll refactor it later”", score: 52, stone: "rip" },
  { id: "go-url-shortener", name: "go-url-shortener", owner: "ashgrove", language: "Go", born: 2022, died: 2023, lastCommit: "2023-05-14", stars: 112, causeOfDeath: "a merge conflict nobody resolved", score: 68, stone: "rip" },
  { id: "todo-cli-rs", name: "todo-cli-rs", owner: "ironwick", language: "Rust", born: 2024, died: 2024, lastCommit: "2024-08-22", stars: 23, causeOfDeath: "fighting the borrow checker", score: 91, stone: "cracked" },
  { id: "weather-widget", name: "weather-widget", owner: "sable-io", language: "JavaScript", born: 2019, died: 2020, lastCommit: "2020-10-03", stars: 15, causeOfDeath: "an API key that expired", score: 21, stone: "rip" },
];

export function findGrave(id: string | null) {
  return id ? (GRAVES.find((g) => g.id === id) ?? null) : null;
}

/** The haunt meter's four tiers, 25 points each. */
export const TIERS = [
  { spirit: "whisper", label: "Whisper", omen: "Faint footsteps. Nobody has noticed yet." },
  { spirit: "restless", label: "Restless", omen: "Doors creak. Issues pile up." },
  { spirit: "poltergeist", label: "Poltergeist", omen: "Things fly off the shelves. CI is red." },
  { spirit: "banshee", label: "Banshee", omen: "It screams at 3am. Users are leaving." },
] as const;

export function tierFor(score: number) {
  return TIERS[Math.min(3, Math.floor(score / 25))];
}

export function spiritFor(grave: Grave, risen: boolean): Spirit {
  return risen ? "risen" : tierFor(grave.score).spirit;
}

export function silentDays(grave: Grave) {
  return Math.max(0, Math.floor((Date.now() - new Date(grave.lastCommit).getTime()) / 86_400_000));
}

/** Chip colours per language, as in the design (JS yellow, Python/TS/Go blue, Rust pink). */
export const LANGUAGE_STYLE: Record<Language, string> = {
  JavaScript: "border-[#e9c33b] text-[#e9c33b]",
  TypeScript: "border-[#6f8fe8] text-[#8fa8f0]",
  Python: "border-[#6f8fe8] text-[#8fa8f0]",
  Go: "border-[#4fa3e0] text-[#6fb7ea]",
  Rust: "border-[#e05aa0] text-[#ec7bb6]",
};

export const SPIRIT_STYLE: Record<Spirit, { label: string; className: string }> = {
  whisper: { label: "WHISPER", className: "bg-[#24264a] text-[#a9b4e8]" },
  restless: { label: "Restless", className: "bg-[#0e3a5c] text-[#4aa3f0]" },
  poltergeist: { label: "POLTERGEIST", className: "bg-[#4a2706] text-[#ff8904]" },
  banshee: { label: "BANSHEE", className: "bg-[#3d1236] text-[#f070c8]" },
  risen: { label: "RISEN", className: "bg-[#0d3a1f] text-[#34c768]" },
};

/* ------------------------------------------------------------ the grave's insides */

export type TreeNode = { path: string; depth: number; kind: "dir" | "file"; needsFix?: boolean };
export type Quest = { title: string; file: string; command: string; xp: number };

const TEST_CMD: Record<Language, string> = {
  JavaScript: "npm test",
  TypeScript: "npm test",
  Python: "pytest",
  Go: "go test ./...",
  Rust: "cargo test",
};

const TREES: Record<Language, TreeNode[]> = {
  JavaScript: [
    { path: ".github/workflows/", depth: 0, kind: "dir" },
    { path: "ci.yml", depth: 1, kind: "file" },
    { path: "src/", depth: 0, kind: "dir" },
    { path: "index.js", depth: 1, kind: "file", needsFix: true },
    { path: "test/", depth: 0, kind: "dir" },
    { path: "index.test.js", depth: 1, kind: "file", needsFix: true },
    { path: "package.json", depth: 0, kind: "file" },
    { path: "package-lock.json", depth: 0, kind: "file" },
    { path: "README.md", depth: 0, kind: "file" },
    { path: ".gitignore", depth: 0, kind: "file" },
  ],
  TypeScript: [
    { path: ".github/workflows/", depth: 0, kind: "dir" },
    { path: "ci.yml", depth: 1, kind: "file", needsFix: true },
    { path: "src/", depth: 0, kind: "dir" },
    { path: "index.ts", depth: 1, kind: "file", needsFix: true },
    { path: "types.ts", depth: 1, kind: "file" },
    { path: "tsconfig.json", depth: 0, kind: "file" },
    { path: "package.json", depth: 0, kind: "file" },
    { path: "README.md", depth: 0, kind: "file" },
  ],
  Python: [
    { path: "app/", depth: 0, kind: "dir" },
    { path: "__init__.py", depth: 1, kind: "file" },
    { path: "main.py", depth: 1, kind: "file", needsFix: true },
    { path: "tests/", depth: 0, kind: "dir" },
    { path: "test_main.py", depth: 1, kind: "file", needsFix: true },
    { path: "requirements.txt", depth: 0, kind: "file" },
    { path: "README.md", depth: 0, kind: "file" },
  ],
  Go: [
    { path: "cmd/server/", depth: 0, kind: "dir" },
    { path: "main.go", depth: 1, kind: "file" },
    { path: "internal/store/", depth: 0, kind: "dir" },
    { path: "store.go", depth: 1, kind: "file", needsFix: true },
    { path: "store_test.go", depth: 1, kind: "file", needsFix: true },
    { path: "go.mod", depth: 0, kind: "file" },
    { path: "README.md", depth: 0, kind: "file" },
  ],
  Rust: [
    { path: "src/", depth: 0, kind: "dir" },
    { path: "main.rs", depth: 1, kind: "file", needsFix: true },
    { path: "store.rs", depth: 1, kind: "file", needsFix: true },
    { path: "Cargo.toml", depth: 0, kind: "file" },
    { path: "Cargo.lock", depth: 0, kind: "file" },
    { path: "README.md", depth: 0, kind: "file" },
  ],
};

const MAIN_FILE: Record<Language, string> = {
  JavaScript: "src/index.js",
  TypeScript: "src/index.ts",
  Python: "app/main.py",
  Go: "internal/store/store.go",
  Rust: "src/main.rs",
};

/** Everything the grave's side panel shows, derived from the grave. */
export function graveDetails(grave: Grave) {
  const tree = TREES[grave.language];
  const main = MAIN_FILE[grave.language];
  const cmd = TEST_CMD[grave.language];
  const quests: Quest[] = [
    { title: "Fix the failing build", file: main, command: cmd, xp: 24 },
    { title: `Resolve the TODO in ${main.split("/").pop()}`, file: main, command: cmd, xp: 24 },
    { title: "Replace an outdated dependency", file: main, command: cmd, xp: 24 },
    { title: `Close ${(grave.stars % 17) + 6} stale issues`, file: main, command: cmd, xp: 24 },
  ];
  return {
    repo: `${grave.owner}/${grave.name}`,
    branch: `resurrect/${grave.name}`,
    tree,
    files: tree.filter((n) => n.kind === "file").length,
    needFixing: tree.filter((n) => n.needsFix).length,
    quests,
    command: cmd,
  };
}
