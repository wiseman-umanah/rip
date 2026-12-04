// The one table of test commands, read by the Worker (quest responses) and the grave panel.
const TEST_COMMANDS: Record<string, string> = {
  JavaScript: "npm test",
  TypeScript: "npm test",
  Python: "pytest",
  Go: "go test ./...",
  Rust: "cargo test",
};

export const GENERIC_TEST_COMMAND = "make test";

export function testCommandFor(language: string): string {
  return Object.hasOwn(TEST_COMMANDS, language) ? TEST_COMMANDS[language] : GENERIC_TEST_COMMAND;
}
