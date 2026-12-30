import { describe, expect, it } from "vitest";
import type { Invitation } from "./entitlement";
import {
  BASIC_MAX_GALLERY_PHOTOS,
  FREE_TRIAL_EDIT_DAYS,
  accountTier,
  canChangeToTemplate,
  canEditInvitation,
  canPublishInvitation,
  canSetGalleryPhotoCount,
  canUploadMedia,
  editExpiresAtFor,
  hasProFeatures,
  hasSubdomainAddon,
  hasWatermark,
  invitationStage,
  isEditLocked,
  isTrialActive,
  maxInvitationsFor,
  planLabel,
  servesOnSubdomain,
  slugEditBlock,
} from "./entitlement";

const inv = (o: Partial<Invitation>) => o as Invitation;

describe("maxInvitationsFor", () => {
  it("free account gets 1", () => {
    expect(maxInvitationsFor(0)).toBe(1);
    expect(maxInvitationsFor(null)).toBe(1);
    expect(maxInvitationsFor(undefined)).toBe(1);
  });
  it("each paid package adds one slot", () => {
    expect(maxInvitationsFor(1)).toBe(2);
    expect(maxInvitationsFor(3)).toBe(4);
  });
  it("clamps negative bonus", () => {
    expect(maxInvitationsFor(-5)).toBe(1);
  });
});

describe("editExpiresAtFor", () => {
  it("gives free trials a 3-day window", () => {
    expect(FREE_TRIAL_EDIT_DAYS).toBe(3);
    const base = new Date("2026-01-01T00:00:00Z");
    const out = editExpiresAtFor("free_trial", base);
    expect(out?.toISOString()).toBe("2026-01-04T00:00:00.000Z");
  });
  it("returns null for paid plans", () => {
    expect(editExpiresAtFor("basic")).toBeNull();
    expect(editExpiresAtFor("premium")).toBeNull();
  });
});

describe("isEditLocked", () => {
  const past = new Date(Date.now() - 86_400_000);
  const future = new Date(Date.now() + 86_400_000);

  it("locks an expired unpaid free trial", () => {
    expect(
      isEditLocked(
        inv({ plan: "free_trial", isPaid: false, editExpiresAt: past }),
      ),
    ).toBe(true);
  });
  it("does not lock while still within the window", () => {
    expect(
      isEditLocked(
        inv({ plan: "free_trial", isPaid: false, editExpiresAt: future }),
      ),
    ).toBe(false);
  });
  it("never locks a paid invitation", () => {
    expect(
      isEditLocked(
        inv({ plan: "free_trial", isPaid: true, editExpiresAt: past }),
      ),
    ).toBe(false);
    expect(
      isEditLocked(inv({ plan: "basic", isPaid: true, editExpiresAt: past })),
    ).toBe(false);
  });
  it("fails closed for a trial without an expiry and at the exact boundary", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    expect(
      isEditLocked(
        inv({ plan: "free_trial", isPaid: false, editExpiresAt: null }),
        now,
      ),
    ).toBe(true);
    expect(
      isEditLocked(
        inv({ plan: "free_trial", isPaid: false, editExpiresAt: now }),
        now,
      ),
    ).toBe(true);
  });
});

describe("hasWatermark", () => {
  it("only unpaid free trials carry a watermark", () => {
    expect(hasWatermark(inv({ plan: "free_trial", isPaid: false }))).toBe(true);
    expect(hasWatermark(inv({ plan: "free_trial", isPaid: true }))).toBe(false);
    expect(hasWatermark(inv({ plan: "basic", isPaid: true }))).toBe(false);
  });
});

describe("planLabel", () => {
  it("maps to friendly names", () => {
    expect(planLabel(inv({ plan: "free_trial", isPaid: false }))).toBe(
      "Gratis",
    );
    expect(planLabel(inv({ plan: "basic", isPaid: true }))).toBe("Basic");
    expect(planLabel(inv({ plan: "premium", isPaid: true }))).toBe("Premium");
    expect(planLabel(inv({ plan: "basic", isPaid: false }))).toBe("Gratis");
  });
});

describe("trial gets pro features", () => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  it("active trial has pro features", () => {
    const t = inv({
      plan: "free_trial",
      isPaid: false,
      isEditLocked: false,
      editExpiresAt: future,
    });
    expect(isTrialActive(t)).toBe(true);
    expect(hasProFeatures(t)).toBe(true);
  });
  it("expired trial loses pro features", () => {
    const t = inv({
      plan: "free_trial",
      isPaid: false,
      isEditLocked: false,
      editExpiresAt: past,
    });
    expect(isTrialActive(t)).toBe(false);
    expect(hasProFeatures(t)).toBe(false);
  });
  it("uses edit expiry rather than the materialized lock flag", () => {
    const t = inv({
      plan: "free_trial",
      isPaid: false,
      isEditLocked: true,
      editExpiresAt: future,
    });
    expect(isTrialActive(t)).toBe(true);
    expect(hasProFeatures(t)).toBe(true);
  });
  it("paid premium always has pro features", () => {
    expect(
      hasProFeatures(
        inv({
          plan: "premium",
          isPaid: true,
          isEditLocked: false,
          editExpiresAt: null,
        }),
      ),
    ).toBe(true);
  });
  it("paid basic does NOT get pro features", () => {
    expect(
      hasProFeatures(
        inv({
          plan: "basic",
          isPaid: true,
          isEditLocked: false,
          editExpiresAt: null,
        }),
      ),
    ).toBe(false);
  });
});

describe("central mutation policy", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const activeTrial = inv({
    plan: "free_trial",
    isPaid: false,
    isEditLocked: false,
    editExpiresAt: new Date("2026-01-01T00:00:01.000Z"),
  });
  const expiredTrial = inv({
    ...activeTrial,
    editExpiresAt: now,
  });
  const basic = inv({
    plan: "basic",
    isPaid: true,
    isEditLocked: false,
    editExpiresAt: null,
  });

  it("ends edit and publish permission immediately at edit_expires_at", () => {
    expect(canEditInvitation(activeTrial, now)).toBe(true);
    expect(canPublishInvitation(activeTrial, now)).toBe(true);
    expect(canEditInvitation(expiredTrial, now)).toBe(false);
    expect(canPublishInvitation(expiredTrial, now)).toBe(false);
  });

  it("gives the trial Premium-equivalent mutations", () => {
    expect(canChangeToTemplate(activeTrial, "premium", false, now)).toBe(true);
    expect(canUploadMedia(activeTrial, "audio", 100, now)).toBe(true);
    expect(canUploadMedia(activeTrial, "image", 100, now)).toBe(true);
  });

  it("applies Basic grandfathering limits only to new mutations", () => {
    expect(BASIC_MAX_GALLERY_PHOTOS).toBe(30);
    expect(canChangeToTemplate(basic, "premium", false, now)).toBe(false);
    expect(canChangeToTemplate(basic, "premium", true, now)).toBe(true);
    expect(canUploadMedia(basic, "audio", 0, now)).toBe(false);
    expect(canUploadMedia(basic, "image", 29, now)).toBe(true);
    expect(canUploadMedia(basic, "image", 30, now)).toBe(false);
    expect(canSetGalleryPhotoCount(basic, 30, 31, now)).toBe(false);
    expect(canSetGalleryPhotoCount(basic, 35, 35, now)).toBe(true);
    expect(canSetGalleryPhotoCount(basic, 35, 34, now)).toBe(true);
    expect(canSetGalleryPhotoCount(basic, 35, 36, now)).toBe(false);
  });
});

describe("accountTier", () => {
  const in2days = new Date(Date.now() + 2 * 86_400_000);
  const trialInv = inv({
    plan: "free_trial",
    isPaid: false,
    isEditLocked: false,
    editExpiresAt: in2days,
  });
  const premiumInv = inv({
    plan: "premium",
    isPaid: true,
    isEditLocked: false,
    editExpiresAt: null,
  });

  it("no invitations → free", () => {
    expect(accountTier([]).tier).toBe("free");
  });
  it("active trial → trial with days left", () => {
    const r = accountTier([trialInv]);
    expect(r.tier).toBe("trial");
    expect(r.trialDaysLeft).toBe(2);
  });
  it("any paid premium → premium (wins over trial)", () => {
    expect(accountTier([trialInv, premiumInv]).tier).toBe("premium");
  });
});

describe("invitationStage", () => {
  const base = {
    status: "draft" as const,
    plan: "free_trial" as const,
    isPaid: false,
    editExpiresAt: new Date(Date.now() + 86_400_000),
    isEditLocked: false,
    expiresAt: null,
  };

  it("draft → tells the user to publish", () => {
    expect(invitationStage(base).stage).toBe("draft");
    expect(invitationStage(base).hint).toMatch(/Terbitkan/i);
  });
  it("published → good tone + share hint", () => {
    const s = invitationStage({ ...base, status: "published" });
    expect(s.stage).toBe("published");
    expect(s.tone).toBe("good");
  });
  it("expired edit window on an unpaid draft → edit-locked", () => {
    const s = invitationStage({
      ...base,
      editExpiresAt: new Date(Date.now() - 86_400_000),
    });
    expect(s.stage).toBe("edit-locked");
  });
  it("past expiresAt → expired", () => {
    const s = invitationStage({
      ...base,
      status: "published",
      expiresAt: new Date(Date.now() - 86_400_000),
    });
    expect(s.stage).toBe("expired");
  });
});

describe("slugEditBlock (issue #19)", () => {
  // Hari H: 14 Feb 2027 WIB. Acara jam 08:00 WIB = 01:00 UTC.
  const eventDate = new Date("2027-02-14T08:00:00+07:00");
  const paid = inv({ plan: "basic", isPaid: true, eventDate });

  it("blocks every unpaid invitation, even during an active trial", () => {
    const trial = inv({
      plan: "free_trial",
      isPaid: false,
      editExpiresAt: new Date("2027-01-04T00:00:00.000Z"),
      eventDate,
    });
    expect(slugEditBlock(trial, new Date("2027-01-02T00:00:00.000Z"))).toBe(
      "free",
    );
    expect(slugEditBlock({ ...trial, eventDate: null })).toBe("free");
  });

  it("allows a paid invitation until the end of the day before the event (WIB)", () => {
    expect(slugEditBlock(paid, new Date("2027-01-01T00:00:00.000Z"))).toBeNull();
    // 13 Feb 23:59:59 WIB
    expect(
      slugEditBlock(paid, new Date("2027-02-13T23:59:59+07:00")),
    ).toBeNull();
  });

  it("locks a paid invitation from 00:00 WIB on the event day onwards", () => {
    // 14 Feb 00:00 WIB is still 13 Feb in UTC.
    expect(slugEditBlock(paid, new Date("2027-02-14T00:00:00+07:00"))).toBe(
      "event_day",
    );
    expect(slugEditBlock(paid, new Date("2027-02-14T20:00:00+07:00"))).toBe(
      "event_day",
    );
    expect(slugEditBlock(paid, new Date("2027-03-01T00:00:00.000Z"))).toBe(
      "event_day",
    );
  });

  it("uses the WIB calendar day of a late-evening event", () => {
    // 20 Feb 23:30 WIB = 20 Feb 16:30 UTC; hari H tetap 20 Feb WIB.
    const late = inv({
      plan: "premium",
      isPaid: true,
      eventDate: new Date("2027-02-20T23:30:00+07:00"),
    });
    expect(
      slugEditBlock(late, new Date("2027-02-19T23:59:59+07:00")),
    ).toBeNull();
    expect(slugEditBlock(late, new Date("2027-02-20T00:00:00+07:00"))).toBe(
      "event_day",
    );
  });

  it("allows a paid invitation without an event date", () => {
    expect(slugEditBlock({ ...paid, eventDate: null })).toBeNull();
  });
});

describe("subdomain add-on (#34)", () => {
  const base = {
    slug: "saya-kamu",
    isPaid: true,
    subdomainActivatedAt: new Date("2026-12-01T00:00:00Z"),
  };

  it("requires a paid invitation that bought the add-on", () => {
    expect(hasSubdomainAddon(base)).toBe(true);
    expect(hasSubdomainAddon({ ...base, subdomainActivatedAt: null })).toBe(
      false,
    );
    expect(hasSubdomainAddon({ ...base, isPaid: false })).toBe(false);
  });

  it("serves on the subdomain only with the flag on and a hostname-safe slug", () => {
    expect(servesOnSubdomain(base, true)).toBe(true);
    expect(servesOnSubdomain(base, false)).toBe(false);
    expect(servesOnSubdomain({ ...base, slug: "www" }, true)).toBe(false);
    expect(servesOnSubdomain({ ...base, subdomainActivatedAt: null }, true)).toBe(
      false,
    );
  });
});
