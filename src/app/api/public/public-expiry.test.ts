import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithInvocationContext } from "@/lib/runtime/context";

const mocks = vi.hoisted(() => ({
  authorizeGuest: vi.fn(),
  transaction: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  headers: vi.fn(),
  rateLimit: vi.fn(),
  allowWithoutClientIp: vi.fn(),
  verifyTurnstile: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/invitation/guest-authorization", () => ({
  authorizeGuest: mocks.authorizeGuest,
}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: mocks.rateLimit,
  allowWithoutClientIp: mocks.allowWithoutClientIp,
}));
vi.mock("@/lib/turnstile", () => ({
  verifyTurnstile: mocks.verifyTurnstile,
}));
vi.mock("@/lib/auth/helpers", () => ({ getSession: mocks.getSession }));

import {
  GET as getGuestbook,
  POST as postGuestbook,
} from "./[id]/guestbook/route";
import { POST as postRsvp } from "./[id]/rsvp/route";

function selectedInvitation(row: object) {
  mocks.select.mockReturnValue({
    from: () => ({
      where: () => ({ limit: async () => [row] }),
    }),
  });
}

function selectedGuestbookRead(invitation: object, messages: object[]) {
  mocks.select
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({ limit: async () => [invitation] }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          orderBy: () => ({ limit: async () => messages }),
        }),
      }),
    });
}

function context() {
  return {
    params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.headers.mockResolvedValue(
    new Headers({ "x-forwarded-for": "127.0.0.1" }),
  );
  mocks.rateLimit.mockResolvedValue(true);
  mocks.allowWithoutClientIp.mockResolvedValue(true);
  mocks.verifyTurnstile.mockResolvedValue(true);
  mocks.getSession.mockResolvedValue(null);
  mocks.authorizeGuest.mockResolvedValue({
    id: "guest-1",
    guestName: "Tamu",
    maxGuests: 2,
  });
  mocks.transaction.mockImplementation((callback) =>
    callback({
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [] }) }),
      }),
      insert: mocks.insert,
    }),
  );
});

describe("public submission expiry enforcement", () => {
  it("returns approved guestbook reads while the invitation is active", async () => {
    const messages = [{ id: "message-1", name: "Tamu", message: "Selamat" }];
    selectedGuestbookRead(
      {
        status: "published",
        expiresAt: new Date("2099-01-01T00:00:00.000Z"),
        userId: "owner-1",
      },
      messages,
    );

    const response = await getGuestbook(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
      ),
      context(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ messages });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("rejects guestbook reads for an expired published invitation", async () => {
    selectedInvitation({
      status: "published",
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
      userId: "owner-1",
    });

    const response = await getGuestbook(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
      ),
      context(),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Undangan tidak aktif.",
    });
  });

  it("keeps guestbook reads available to the owner preview", async () => {
    const messages = [{ id: "message-1", name: "Tamu", message: "Selamat" }];
    selectedGuestbookRead(
      {
        status: "published",
        expiresAt: new Date("2020-01-01T00:00:00.000Z"),
        userId: "owner-1",
      },
      messages,
    );
    mocks.getSession.mockResolvedValue({ user: { id: "owner-1" } });

    const response = await getGuestbook(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
      ),
      context(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ messages });
  });

  it("accepts guestbook submissions before public expires_at", async () => {
    selectedInvitation({
      status: "published",
      expiresAt: new Date("2099-01-01T00:00:00.000Z"),
      globalSettings: {},
      sections: [{ type: "guestbook", props: { require_approval: false } }],
    });
    const row = {
      id: "message-1",
      name: "Tamu",
      message: "Selamat",
      createdAt: new Date("2026-09-23T00:00:00.000Z"),
    };
    mocks.insert.mockReturnValue({
      values: () => ({ returning: async () => [row] }),
    });

    const response = await postGuestbook(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Tamu", message: "Selamat" }),
        },
      ),
      context(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      pending: false,
    });
  });

  it("accepts RSVP submissions before public expires_at", async () => {
    selectedInvitation({
      id: "11111111-1111-4111-8111-111111111111",
      status: "published",
      expiresAt: new Date("2099-01-01T00:00:00.000Z"),
    });
    mocks.insert.mockReturnValue({
      values: vi.fn(async () => undefined),
    });

    const response = await postRsvp(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/rsvp",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Tamu",
            status: "attending",
            guest_count: 1,
          }),
        },
      ),
      context(),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("uses Cloudflare's client IP for guestbook rate limiting", async () => {
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.1",
      }),
    );
    mocks.rateLimit.mockResolvedValue(false);

    const response = await runWithInvocationContext({}, () =>
      postGuestbook(
        new Request(
          "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
        context(),
      ),
    );

    expect(response.status).toBe(429);
    expect(mocks.rateLimit).toHaveBeenCalledWith("gb:203.0.113.10", 5, 60);
  });

  it("ignores forged forwarded IP headers on direct Node requests", async () => {
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.1",
      }),
    );
    mocks.allowWithoutClientIp.mockResolvedValue(false);
    const response = await postRsvp(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/rsvp",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Tamu", status: "attending" }),
        },
      ),
      context(),
    );
    expect(response.status).toBe(429);
    // Never a key shared by the whole site: only this invitation's budget.
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.allowWithoutClientIp).toHaveBeenCalledWith(
      "rsvp",
      "11111111-1111-4111-8111-111111111111",
    );
    expect(mocks.verifyTurnstile).toHaveBeenCalledWith(undefined, null);
  });

  it.each([
    ["an invalid body", "{}", true],
    [
      "a failed Turnstile check",
      JSON.stringify({ name: "Tamu", status: "attending" }),
      false,
    ],
  ])(
    "does not spend the invitation's budget on %s",
    async (_label, body, human) => {
      mocks.verifyTurnstile.mockResolvedValue(human);
      const response = await postRsvp(
        new Request("http://localhost/rsvp", { method: "POST", body }),
        context(),
      );
      expect(response.status).toBe(400);
      expect(mocks.allowWithoutClientIp).not.toHaveBeenCalled();
    },
  );

  it("does not bypass RSVP rate limiting when Redis fails", async () => {
    mocks.allowWithoutClientIp.mockRejectedValue(
      new Error("redis unavailable"),
    );

    await expect(
      postRsvp(
        new Request(
          "http://localhost/api/public/11111111-1111-4111-8111-111111111111/rsvp",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Tamu", status: "attending" }),
          },
        ),
        context(),
      ),
    ).rejects.toThrow("redis unavailable");
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects guestbook submission for an expired published invitation", async () => {
    selectedInvitation({
      status: "published",
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
      globalSettings: {},
      sections: [],
    });

    const response = await postGuestbook(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/guestbook",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Tamu", message: "Selamat" }),
        },
      ),
      context(),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Undangan tidak aktif.",
    });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects RSVP submission for an expired published invitation", async () => {
    selectedInvitation({
      id: "11111111-1111-4111-8111-111111111111",
      status: "published",
      expiresAt: new Date("2020-01-01T00:00:00.000Z"),
    });

    const response = await postRsvp(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/rsvp",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Tamu",
            status: "attending",
            guest_count: 1,
          }),
        },
      ),
      context(),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Undangan tidak aktif.",
    });
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

describe("personal RSVP and message authorization", () => {
  const active = {
    id: "11111111-1111-4111-8111-111111111111",
    status: "published",
    expiresAt: null,
    sections: [],
  };
  const submit = (route: typeof postRsvp, payload: unknown) =>
    route(
      new Request(
        "http://localhost/api/public/11111111-1111-4111-8111-111111111111/rsvp",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      ),
      context(),
    );
  it.each([postRsvp, postGuestbook])(
    "rejects unauthorized direct payloads without writing",
    async (route) => {
      selectedInvitation(active);
      mocks.authorizeGuest.mockResolvedValue(undefined);
      const response = await submit(route, {
        name: "Other guest",
        guest_token: "invalid-token",
        guest_id: "victim",
        invitation_id: "other",
        status: "attending",
        message: "Fake",
      });
      expect(response.status).toBe(403);
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );
  it.each([postRsvp, postGuestbook])(
    "rejects invalid request bodies",
    async (route) => {
      expect((await submit(route, { guest_token: 42 })).status).toBe(400);
      expect(mocks.insert).not.toHaveBeenCalled();
    },
  );
  it("rejects an RSVP already linked to the authorized guest", async () => {
    selectedInvitation(active);
    mocks.transaction.mockImplementation((callback) =>
      callback({
        select: () => ({
          from: () => ({
            where: () => ({ limit: async () => [{ id: "previous" }] }),
          }),
        }),
        insert: mocks.insert,
      }),
    );
    expect(
      (
        await submit(postRsvp, {
          name: "Tamu",
          guest_token: "valid",
          status: "maybe",
        })
      ).status,
    ).toBe(409);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("enforces the authorized guest's party size", async () => {
    selectedInvitation(active);
    expect(
      (
        await submit(postRsvp, {
          name: "Tamu",
          guest_token: "valid",
          status: "attending",
          guest_count: 3,
        })
      ).status,
    ).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("persists the server-derived guest identity and ignores injected IDs", async () => {
    selectedInvitation(active);
    const values = vi.fn(async () => undefined);
    mocks.insert.mockReturnValue({ values });
    expect(
      (
        await submit(postRsvp, {
          name: "Tamu",
          guest_token: "valid",
          guest_id: "victim",
          invitation_id: "other",
          status: "attending",
        })
      ).status,
    ).toBe(200);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        invitationId: "11111111-1111-4111-8111-111111111111",
        guestInviteId: "guest-1",
        name: "Tamu",
      }),
    );
  });
});
