import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import {
  fetchVaultPages,
  GITHUB_RAW_BASE,
  GITHUB_TREE_URL,
} from "../src/lib/wiki/fetch";

type FetchMock = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) => Promise<Response>;

async function withMockedFetch<T>(
  mockFetch: FetchMock,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function getRequestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

test.describe("Vault fetch (mocked fixtures)", () => {
  test("task 2.2: fetches vault pages from mocked GitHub API and filters to wiki markdown files", async () => {
    let treeCalls = 0;
    let rawCalls = 0;

    const result = await withMockedFetch(
      async (input, init) => {
        const url = getRequestUrl(input);

        if (url === GITHUB_TREE_URL) {
          treeCalls += 1;
          const headers = new Headers(init?.headers);
          expect(headers.get("User-Agent")).toBe("portfolio-wiki-graph");
          expect(headers.get("Accept")).toBe("application/vnd.github.v3+json");

          const treeBody = fs.readFileSync(
            path.resolve("tests/fixtures/wiki/tree.json"),
            "utf-8",
          );
          return new Response(treeBody, {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (url.startsWith(`${GITHUB_RAW_BASE}/`)) {
          rawCalls += 1;
          const relVaultPath = decodeURIComponent(
            url.slice(`${GITHUB_RAW_BASE}/`.length),
          );
          const localFile = path.resolve(
            "tests/fixtures/wiki/pages",
            relVaultPath.replace(/^wiki\//, ""),
          );
          if (fs.existsSync(localFile)) {
            return new Response(fs.readFileSync(localFile, "utf-8"), {
              status: 200,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            });
          }
          return new Response("Not Found", { status: 404 });
        }

        throw new Error(`Unexpected outbound fetch URL in mocked test: ${url}`);
      },
      () => fetchVaultPages(),
    );

    expect(result.status).toBe("success");
    expect(treeCalls).toBe(1);
    expect(rawCalls).toBe(15);

    if (result.status === "success") {
      console.log(
        `Fetched ${result.pages.length} Markdown pages from fixture vault:`,
      );
      for (const page of result.pages) {
        console.log(` - ${page.path}`);
        expect(page.path.startsWith("wiki/")).toBe(true);
        expect(page.path.endsWith(".md")).toBe(true);
        expect(page.content.length).toBeGreaterThan(0);
      }
      expect(result.pages.length).toBe(15);
    }
  });

  test("returns empty status when vault tree contains no markdown pages", async () => {
    const result = await withMockedFetch(
      async (input) => {
        const url = getRequestUrl(input);
        if (url === GITHUB_TREE_URL) {
          const emptyTree = fs.readFileSync(
            path.resolve("tests/fixtures/wiki/empty-vault/tree.json"),
            "utf-8",
          );
          return new Response(emptyTree, {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(
          `Unexpected outbound fetch URL in empty vault test: ${url}`,
        );
      },
      () => fetchVaultPages(),
    );

    expect(result.status).toBe("empty");
  });

  test("returns discriminated error states for rate limit, HTTP error, and network failure", async () => {
    const rateLimited = await withMockedFetch(
      async () =>
        new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      () => fetchVaultPages(),
    );
    expect(rateLimited.status).toBe("error");
    if (rateLimited.status === "error") {
      expect(rateLimited.reason).toBe("rate_limited");
      expect(rateLimited.statusCode).toBe(403);
    }

    const httpError = await withMockedFetch(
      async () =>
        new Response("Internal Server Error", {
          status: 500,
          statusText: "Internal Server Error",
        }),
      () => fetchVaultPages(),
    );
    expect(httpError.status).toBe("error");
    if (httpError.status === "error") {
      expect(httpError.reason).toBe("http_error");
      expect(httpError.statusCode).toBe(500);
    }

    const networkError = await withMockedFetch(
      async () => {
        throw new Error("connection timeout");
      },
      () => fetchVaultPages(),
    );
    expect(networkError.status).toBe("error");
    if (networkError.status === "error") {
      expect(networkError.reason).toBe("network_error");
      expect(networkError.message).toContain("connection timeout");
    }
  });
});

test("@live fetches vault pages from live GitHub vault and logs count matching markdown page count", async () => {
  const result = await fetchVaultPages();
  if (result.status !== "success") {
    console.error("Live vault fetch failed:", result);
  }
  expect(result.status).toBe("success");

  if (result.status === "success") {
    console.log(
      `Fetched ${result.pages.length} Markdown pages from live vault:`,
    );
    for (const page of result.pages) {
      console.log(` - ${page.path}`);
      expect(page.path.startsWith("wiki/")).toBe(true);
      expect(page.path.endsWith(".md")).toBe(true);
      expect(page.content.length).toBeGreaterThan(0);
    }
    // Live vault has at least 15 markdown pages
    expect(result.pages.length).toBeGreaterThanOrEqual(15);
  }
});
