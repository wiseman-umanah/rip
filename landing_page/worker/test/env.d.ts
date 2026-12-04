import type { D1Migration } from "cloudflare:test";
import type { Bindings } from "../env";

// Types the `env` that tests import from "cloudflare:workers".
declare global {
  namespace Cloudflare {
    interface Env extends Bindings {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
