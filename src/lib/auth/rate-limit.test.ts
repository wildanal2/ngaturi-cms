import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  counts: new Map<string, number>(),
}));
vi.mock("@/lib/redis", () => ({
  redis: {
    get: async (key: string) => mocks.store.get(key) ?? null,
    set: async (key: string, value: string) => void mocks.store.set(key, value),
    delete: async (key: string) => void mocks.store.delete(key),
    getAndDelete: async (key: string) => mocks.store.get(key) ?? null,
    incrementWithTtl: async (key: string) => {
      const next = (mocks.counts.get(key) ?? 0) + 1;
      mocks.counts.set(key, next);
      return next;
    },
  },
}));
vi.mock("@/lib/env", async (importOriginal) => ({
  env: {
    ...(await importOriginal<typeof import("@/lib/env")>()).env,
    BETTER_AUTH_URL: "https://ngaturi.example",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
  },
}));

import { auth } from "./config";

// Real Better Auth on purpose: whether a custom rule applies depends on its
// own path matching.
async function signIn(times: number, headers: Record<string, string> = {}) {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) {
    const response = await auth.handler(
      new Request("https://ngaturi.example/api/auth/sign-in/social", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://ngaturi.example",
          ...headers,
        },
        body: JSON.stringify({ provider: "google", callbackURL: "/" }),
      }),
    );
    statuses.push(response.status);
  }
  return statuses;
}

beforeEach(() => {
  mocks.store.clear();
  mocks.counts.clear();
});

it("never counts visitors together when no client IP is trusted", async () => {
  expect(await signIn(6)).toEqual([200, 200, 200, 200, 200, 200]);
});

it("still limits each trusted client IP on its own", async () => {
  const ip = (value: string) => ({ "x-ngaturi-trusted-client-ip": value });
  expect(await signIn(4, ip("203.0.113.10"))).toEqual([200, 200, 200, 429]);
  expect(await signIn(1, ip("203.0.113.11"))).toEqual([200]);
});
