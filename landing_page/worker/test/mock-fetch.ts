import { vi } from "vitest";

// A fetch for tests that answers by URL and records an unmocked URL. A test that triggers one fails
// in the afterEach of fetch-guard.ts even when the code under test swallows the thrown error.
export type MockRoute = {
  match: string | RegExp | ((url: string, init?: RequestInit) => boolean);
  respond: Response | Error | ((url: string, init?: RequestInit) => Response | Promise<Response>);
};

export type MockFetch = typeof fetch & { calls: Array<{ url: string; init?: RequestInit }> };

export const unmocked: string[] = [];

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function createMockFetch(routes: MockRoute[]): MockFetch {
  const calls: MockFetch["calls"] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    const route = routes.find((r) =>
      typeof r.match === "string" ? url.includes(r.match) : r.match instanceof RegExp ? r.match.test(url) : r.match(url, init),
    );
    if (!route) {
      unmocked.push(url);
      throw new Error(`unmocked fetch: ${url}`);
    }
    if (route.respond instanceof Error) throw route.respond;
    if (typeof route.respond === "function") return route.respond(url, init);
    return route.respond.clone();
  };
  return Object.assign(vi.fn(impl), { calls }) as unknown as MockFetch;
}

export const headerOf = (init: RequestInit | undefined, name: string): string | null =>
  new Headers(init?.headers).get(name);
