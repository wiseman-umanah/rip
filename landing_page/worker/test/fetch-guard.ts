import { afterEach } from "vitest";
import { unmocked } from "./mock-fetch";

afterEach(() => {
  const urls = unmocked.splice(0);
  if (urls.length > 0) throw new Error(`Test sent a request to an unmocked URL: ${urls.join(", ")}`);
});
