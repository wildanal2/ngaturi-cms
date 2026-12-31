import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), select: vi.fn() }));
vi.mock("@/lib/auth/helpers", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/db", () => ({ db: { select: mocks.select } }));
vi.mock("@/lib/admin/actions", () => ({}));

const pages = import.meta.glob<{ default: () => Promise<unknown> }>(
  "./**/page.tsx",
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockRejectedValue(new Error("redirect:/invitations"));
});

it("finds every admin page", () => {
  expect(Object.keys(pages).length).toBeGreaterThanOrEqual(4);
});

it.each(Object.keys(pages))(
  "%s refuses a non-admin before reading any data",
  async (path) => {
    const page = await pages[path]();
    await expect(page.default()).rejects.toThrow("redirect:/invitations");
    expect(mocks.select).not.toHaveBeenCalled();
  },
);
