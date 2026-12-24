import { describe, expect, it, vi } from "vitest";
import { hasSignedInSession } from "./header-auth-switch";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("hasSignedInSession", () => {
  it("reads Better Auth's get-session endpoint with same-origin cookies", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ session: { id: "s1" }, user: { id: "u1" } }),
    );
    await expect(hasSignedInSession(fetchImpl)).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/auth/get-session",
      expect.objectContaining({
        credentials: "same-origin",
        cache: "no-store",
      }),
    );
  });

  it("treats a null session, an error status or a network failure as signed out", async () => {
    await expect(
      hasSignedInSession(vi.fn(async () => json(null))),
    ).resolves.toBe(false);
    await expect(
      hasSignedInSession(vi.fn(async () => json({ error: "x" }, 500))),
    ).resolves.toBe(false);
    await expect(
      hasSignedInSession(
        vi.fn(async () => {
          throw new TypeError("offline");
        }),
      ),
    ).resolves.toBe(false);
  });
});
