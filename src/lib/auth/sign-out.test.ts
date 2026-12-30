import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("./client", () => ({ signOut: mocks.signOut }));

import { requestSignOut } from "./sign-out";

beforeEach(() => vi.clearAllMocks());

describe("requestSignOut", () => {
  it("succeeds only when the server confirms the sign-out", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    await expect(requestSignOut()).resolves.toBe(true);
  });

  it.each([
    ["an HTTP error", { data: null, error: { status: 500 } }],
    ["an unconfirmed response", { data: { success: false }, error: null }],
    ["an empty response", { data: null, error: null }],
  ])("reports failure for %s", async (_name, response) => {
    mocks.signOut.mockResolvedValue(response);
    await expect(requestSignOut()).resolves.toBe(false);
  });

  it("reports failure when the request is cancelled or offline", async () => {
    mocks.signOut.mockRejectedValue(new TypeError("Load failed"));
    await expect(requestSignOut()).resolves.toBe(false);
  });

  it("survives navigation and cannot hang forever", async () => {
    mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
    await requestSignOut();
    expect(mocks.signOut).toHaveBeenCalledWith({
      fetchOptions: { keepalive: true, timeout: expect.any(Number) },
    });
  });
});
