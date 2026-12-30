import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  afterTasks: [] as Array<() => Promise<void>>,
  openGuestByToken: vi.fn(),
  getPublicInvitation: vi.fn(),
  invitationSummary: vi.fn(),
  getSession: vi.fn(),
  headers: vi.fn(),
  insertValues: vi.fn(),
  notFound: vi.fn(),
  redirect: vi.fn(),
  updateWhere: vi.fn(),
}));

vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => {
    mocks.after(task);
    mocks.afterTasks.push(task);
  },
}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
}));
vi.mock("@/lib/auth/helpers", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/invitation/query", () => ({
  getPublicInvitation: mocks.getPublicInvitation,
  openGuestByToken: mocks.openGuestByToken,
  invitationSummary: mocks.invitationSummary,
}));
vi.mock("@/lib/db", () => ({
  db: {
    insert: () => ({ values: mocks.insertValues }),
    update: () => ({
      set: () => ({ where: mocks.updateWhere }),
    }),
  },
}));
vi.mock("@/lib/templates/catalog", () => ({
  resolveTemplateComposition: vi.fn(() => undefined),
}));
vi.mock("@/lib/invitation/renderer", () => ({
  InvitationRenderer: () => null,
}));
vi.mock("@/components/invitation/cover", () => ({
  InvitationCover: () => null,
}));

import InvitationPage, { generateMetadata } from "./page";
import { runWithInvocationContext } from "@/lib/runtime/context";

function invitation(overrides: Record<string, unknown> = {}) {
  return {
    id: "invitation-1",
    slug: "alya-bima",
    sourceTemplate: "classic",
    userId: "owner-1",
    status: "published",
    eventTitle: "Alya & Bima",
    eventType: "wedding",
    eventDate: null,
    expiresAt: "2099-01-01T00:00:00.000Z",
    hasWatermark: false,
    onSubdomain: false,
    sections: [],
    global: {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.afterTasks.length = 0;
  mocks.getPublicInvitation.mockResolvedValue(invitation());
  mocks.invitationSummary.mockReturnValue({
    eventLabel: "Pernikahan",
    names: "Alya & Bima",
    photo: null,
    venueName: null,
    venueAddress: null,
  });
  mocks.openGuestByToken.mockResolvedValue(null);
  mocks.getSession.mockResolvedValue(null);
  mocks.headers.mockResolvedValue(
    new Headers({
      "x-forwarded-for": "203.0.113.10, 198.51.100.1",
      "user-agent": "runtime-test",
      referer: "https://example.test/source",
    }),
  );
  mocks.insertValues.mockResolvedValue(undefined);
  mocks.updateWhere.mockResolvedValue(undefined);
  mocks.notFound.mockImplementation(() => {
    throw new Error("not-found");
  });
  mocks.redirect.mockImplementation((url: string) => {
    throw new Error(`redirect:${url}`);
  });
});

describe("invitation subdomain (#34)", () => {
  const viaSubdomain = (slug = "alya-bima") =>
    mocks.headers.mockResolvedValue(
      new Headers({ "x-ngaturi-invitation-subdomain": slug }),
    );
  const render = (to?: string) =>
    InvitationPage({
      params: Promise.resolve({ slug: "alya-bima" }),
      searchParams: Promise.resolve(to ? { to } : {}),
    });

  it("sends subdomain visitors without the add-on to the path link, keeping ?to", async () => {
    viaSubdomain();
    await expect(render("guest-token")).rejects.toThrow(
      "redirect:http://localhost:3030/alya-bima?to=guest-token",
    );
    // before the guest link is marked opened or a view is recorded
    expect(mocks.openGuestByToken).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("renders on the subdomain when the add-on is active", async () => {
    viaSubdomain();
    mocks.getPublicInvitation.mockResolvedValue(
      invitation({ onSubdomain: true }),
    );
    await expect(render()).resolves.toBeTruthy();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("keeps the path link working with or without the add-on", async () => {
    for (const onSubdomain of [false, true]) {
      mocks.getPublicInvitation.mockResolvedValue(invitation({ onSubdomain }));
      await expect(render()).resolves.toBeTruthy();
    }
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("keeps the existing not-found guard for unknown and inactive invitations", async () => {
    viaSubdomain();
    mocks.getPublicInvitation.mockResolvedValue(null);
    await expect(render()).rejects.toThrow("not-found");
    mocks.getPublicInvitation.mockResolvedValue(
      invitation({ status: "draft" }),
    );
    await expect(render()).rejects.toThrow("not-found");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("points canonical and og:url at the subdomain once it is active", async () => {
    mocks.getPublicInvitation.mockResolvedValue(
      invitation({ onSubdomain: true }),
    );
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "alya-bima" }),
    });
    expect(metadata.alternates?.canonical).toBe(
      "http://alya-bima.localhost:3030",
    );
    expect(metadata.openGraph?.url).toBe("http://alya-bima.localhost:3030");
  });
});

describe("public invitation runtime flow", () => {
  it("renders an active personalized invitation and schedules bounded analytics once", async () => {
    mocks.openGuestByToken.mockResolvedValue({
      id: "guest-1",
      name: "Tamu Satu",
    });

    await expect(
      InvitationPage({
        params: Promise.resolve({ slug: "alya-bima" }),
        searchParams: Promise.resolve({ to: "guest-token" }),
      }),
    ).resolves.toBeTruthy();

    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.openGuestByToken).toHaveBeenCalledWith(
      "invitation-1",
      "guest-token",
    );
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.afterTasks).toHaveLength(1);

    await mocks.afterTasks[0]();
    expect(mocks.insertValues).toHaveBeenCalledOnce();
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        invitationId: "invitation-1",
        visitorId: "anon",
        ipAddress: null,
        userAgent: "runtime-test",
        referrer: "https://example.test/source",
      }),
    );
    expect(mocks.updateWhere).toHaveBeenCalledOnce();
    // The open is recorded atomically with the name read, not in the deferred task.
  });

  it("uses Cloudflare identity only inside a trusted Worker invocation", async () => {
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.1",
      }),
    );
    await runWithInvocationContext({}, () =>
      InvitationPage({
        params: Promise.resolve({ slug: "alya-bima" }),
        searchParams: Promise.resolve({}),
      }),
    );
    await mocks.afterTasks[0]();
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        visitorId: "203.0.113.10",
        ipAddress: "203.0.113.10",
      }),
    );
  });

  it("keeps personal data out of search and AI indexes", async () => {
    mocks.invitationSummary.mockReturnValue({
      eventLabel: "Pernikahan",
      names: "Alya & Bima",
      photo: "https://media.example.test/alya.webp",
      venueName: "Gedung Serbaguna",
      venueAddress: "Jl. Mawar No. 1",
    });
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "alya-bima" }),
    });
    expect(metadata.robots).toMatchObject({
      index: false,
      follow: false,
      nosnippet: true,
      noimageindex: true,
      googleBot: { index: false, follow: false, nosnippet: true },
    });

    const rendered = await InvitationPage({
      params: Promise.resolve({ slug: "alya-bima" }),
      searchParams: Promise.resolve({}),
    });
    const children = [rendered.props.children].flat(Infinity) as Array<{
      props?: { type?: string };
    }>;
    expect(
      children.some((child) => child?.props?.type === "application/ld+json"),
    ).toBe(false);
  });

  it("keeps inactive invitations available only to their owner preview", async () => {
    mocks.getPublicInvitation.mockResolvedValue(
      invitation({ status: "draft", expiresAt: null }),
    );
    mocks.getSession.mockResolvedValue({ user: { id: "owner-1" } });

    await expect(
      InvitationPage({
        params: Promise.resolve({ slug: "alya-bima" }),
        searchParams: Promise.resolve({}),
      }),
    ).resolves.toBeTruthy();
    expect(mocks.getSession).toHaveBeenCalledOnce();
    expect(mocks.after).toHaveBeenCalledOnce();
  });

  it("rejects an expired invitation for a public visitor before scheduling analytics", async () => {
    mocks.getPublicInvitation.mockResolvedValue(
      invitation({ expiresAt: "2020-01-01T00:00:00.000Z" }),
    );

    await expect(
      InvitationPage({
        params: Promise.resolve({ slug: "alya-bima" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("not-found");
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("logs a background write failure without rejecting the rendered response", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.insertValues.mockRejectedValueOnce(new Error("database unavailable"));

    await expect(
      InvitationPage({
        params: Promise.resolve({ slug: "alya-bima" }),
        searchParams: Promise.resolve({}),
      }),
    ).resolves.toBeTruthy();
    await expect(mocks.afterTasks[0]()).resolves.toBeUndefined();

    expect(mocks.updateWhere).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(
      "Public invitation analytics failed",
      JSON.stringify({
        invitationId: "invitation-1",
        category: "background_write_failed",
      }),
    );
    warning.mockRestore();
  });
});
