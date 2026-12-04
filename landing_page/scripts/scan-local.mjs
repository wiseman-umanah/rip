// Runs one scan batch against the LOCAL database (the same state `pnpm db:migrate:local` fills).
// It starts `wrangler dev --test-scheduled`, fires the real scheduled() handler once through
// /__scheduled, shows what the Worker logged, and stops wrangler again.
// Needs credentials in .dev.vars: GITHUB_TOKEN, or GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY + GITHUB_APP_INSTALLATION_ID.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const varsPath = process.env.DEV_VARS_PATH ?? ".dev.vars";
const PORT = 8788;

// Only the names of keys that have a value are read; no value is ever printed.
function configuredKeys() {
  if (!existsSync(varsPath)) return new Set();
  const keys = new Set();
  for (const line of readFileSync(varsPath, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (match && match[2] !== '""' && !line.trimStart().startsWith("#")) keys.add(match[1]);
  }
  return keys;
}

const keys = configuredKeys();
const appKeys = ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_INSTALLATION_ID"];
if (!keys.has("GITHUB_TOKEN") && !appKeys.every((key) => keys.has(key))) {
  const missing = appKeys.filter((key) => !keys.has(key));
  console.error(`scan:local needs GitHub credentials in ${varsPath}.`);
  console.error(`Missing: ${[...missing, "or GITHUB_TOKEN"].join(", ")}`);
  process.exit(1);
}
if (!existsSync("out")) {
  console.error("No ./out folder: run `pnpm build` once so wrangler can serve the static assets.");
  process.exit(1);
}

const wrangler = spawn("pnpm", ["exec", "wrangler", "dev", "--local", "--test-scheduled", "--port", String(PORT)], {
  stdio: ["ignore", "pipe", "pipe"],
});
const stop = (code) => {
  wrangler.kill("SIGTERM");
  process.exit(code);
};
process.on("SIGINT", () => stop(130));

let ready = false;
const onData = (chunk) => {
  const text = chunk.toString();
  process.stdout.write(text);
  if (!ready && text.includes("Ready on")) {
    ready = true;
    void trigger();
  }
};
wrangler.stdout.on("data", onData);
wrangler.stderr.on("data", onData);
wrangler.on("exit", (code) => {
  if (!ready) {
    console.error("wrangler exited before it was ready.");
    process.exit(code ?? 1);
  }
});
setTimeout(() => {
  if (!ready) {
    console.error("wrangler did not become ready within 90 seconds.");
    stop(1);
  }
}, 90_000);

async function trigger() {
  try {
    const res = await fetch(`http://localhost:${PORT}/__scheduled?cron=*%2F10+*+*+*+*`);
    console.log(`scheduled handler answered ${res.status}`);
    // Give the log lines a moment to flush before stopping wrangler.
    setTimeout(() => stop(res.ok ? 0 : 1), 500);
  } catch (error) {
    console.error(`could not reach the scheduled handler: ${error instanceof Error ? error.name : "error"}`);
    stop(1);
  }
}
