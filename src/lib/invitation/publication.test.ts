import { describe, expect, it } from "vitest";
import { isAirtimeOver, publicationExpiry } from "./publication";

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = at("2026-09-23");
const airtime = (values: Partial<Parameters<typeof isAirtimeOver>[0]>) => ({
  eventDate: null,
  publishedAt: null,
  expiresAt: null,
  paidAt: null,
  ...values,
});

describe("publicationExpiry", () => {
  it("never shortens a later expiry granted by renewal", () => {
    const renewedUntil = at("2027-03-01");
    expect(
      publicationExpiry(
        airtime({
          eventDate: at("2026-10-01"),
          publishedAt: at("2026-09-01"),
          expiresAt: renewedUntil,
        }),
        now,
      ),
    ).toEqual(renewedUntil);
  });

  it("uses event date plus 30 days when it is later", () => {
    expect(
      publicationExpiry(
        airtime({
          eventDate: at("2026-12-01"),
          publishedAt: at("2026-09-01"),
          expiresAt: at("2026-11-01"),
        }),
        now,
      ),
    ).toEqual(at("2026-12-31"));
  });

  it("gives a first publication 30 days even when the event has passed", () => {
    expect(
      publicationExpiry(airtime({ eventDate: at("2026-01-01") }), now),
    ).toEqual(at("2026-10-23"));
  });

  it("caps the event at two years after publication, however often it moves", () => {
    const publishedAt = at("2026-01-01");
    const cap = new Date(publishedAt.getTime() + 760 * 86_400_000);
    const first = publicationExpiry(
      airtime({ eventDate: at("2099-01-01"), publishedAt }),
      now,
    );
    expect(first).toEqual(cap);
    expect(
      publicationExpiry(
        airtime({ eventDate: at("2099-06-01"), publishedAt, expiresAt: first }),
        at("2028-01-01"),
      ),
    ).toEqual(cap);
  });
});

describe("isAirtimeOver", () => {
  const ended = {
    publishedAt: at("2026-07-01"),
    expiresAt: at("2026-09-01"),
  };

  it("holds after expiry no matter where the event date is moved", () => {
    expect(
      isAirtimeOver(airtime({ ...ended, eventDate: at("2027-09-01") }), now),
    ).toBe(true);
    expect(
      isAirtimeOver(airtime({ ...ended, paidAt: at("2026-07-02") }), now),
    ).toBe(true);
  });

  it("does not block drafts, active, renewed or unlimited invitations", () => {
    for (const values of [
      {},
      { expiresAt: at("2026-09-01") },
      { publishedAt: at("2026-07-01") },
      { ...ended, expiresAt: at("2026-12-01") },
    ])
      expect(isAirtimeOver(airtime(values), now)).toBe(false);
  });

  it("starts new airtime once for a package bought after expiry", () => {
    const upgraded = airtime({ ...ended, paidAt: at("2026-09-20") });
    expect(isAirtimeOver(upgraded, now)).toBe(false);
    const expiresAt = publicationExpiry(upgraded, now);
    expect(expiresAt).toEqual(at("2026-10-20"));
    expect(isAirtimeOver({ ...upgraded, expiresAt }, at("2026-10-21"))).toBe(
      true,
    );
  });
});
