import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  revokeUserSessions: vi.fn(),
  where: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: { update: () => ({ set: () => ({ where: mocks.where }) }) },
}));
vi.mock("@/lib/auth/helpers", () => ({
  requireAdmin: mocks.requireAdmin,
  revokeUserSessions: mocks.revokeUserSessions,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { setUserRole, setUserStatus } from "./actions";

beforeEach(() => vi.clearAllMocks());

it.each([
  ["demotion", () => setUserRole("user-1", "user")],
  ["suspension", () => setUserStatus("user-1", "suspended")],
  ["deletion", () => setUserStatus("user-1", "deleted")],
])("signs the user out everywhere after %s", async (_label, change) => {
  await change();
  expect(mocks.revokeUserSessions).toHaveBeenCalledExactlyOnceWith("user-1");
  // Revoke last, or a session refreshed in between would survive.
  expect(mocks.where.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.revokeUserSessions.mock.invocationCallOrder[0],
  );
});

it("keeps sessions when access is granted", async () => {
  await setUserRole("user-1", "admin");
  await setUserStatus("user-1", "active");
  expect(mocks.revokeUserSessions).not.toHaveBeenCalled();
});

it("changes nothing for a non-admin", async () => {
  mocks.requireAdmin.mockRejectedValueOnce(new Error("redirect:/invitations"));
  await expect(setUserRole("user-1", "admin")).rejects.toThrow("redirect");
  expect(mocks.where).not.toHaveBeenCalled();
});
