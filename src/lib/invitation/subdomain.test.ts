import { describe, expect, it } from "vitest";
import {
  invitationPublicUrl,
  invitationSlugFromHost,
  isInvitationSubdomainLabel,
} from "./subdomain";

describe("isInvitationSubdomainLabel", () => {
  it("accepts slugs that are valid DNS labels", () => {
    for (const slug of ["saya-kamu", "andi-rima-x1y2z3", "a1b", "a".repeat(63)])
      expect(isInvitationSubdomainLabel(slug)).toBe(true);
  });

  it("rejects reserved names, punycode and invalid labels", () => {
    for (const slug of [
      "www",
      "dev",
      "media-dev",
      "admin",
      "kelola-tamu",
      "xn--abc",
      "-awal",
      "akhir-",
      "Huruf",
      "weiß",
      "a.b",
      "a".repeat(64),
      "",
    ])
      expect(isInvitationSubdomainLabel(slug)).toBe(false);
  });
});

describe("invitationSlugFromHost", () => {
  const app = "https://ngaturi.com";

  it("returns the slug for a one-level subdomain of the app host", () => {
    expect(invitationSlugFromHost("saya-kamu.ngaturi.com", app)).toBe(
      "saya-kamu",
    );
    expect(invitationSlugFromHost("Saya-Kamu.NGATURI.com.", app)).toBe(
      "saya-kamu",
    );
  });

  it("ignores the app host, deeper subdomains, reserved names and other domains", () => {
    for (const host of [
      "ngaturi.com",
      "www.ngaturi.com",
      "dev.ngaturi.com",
      "media-dev.ngaturi.com",
      "a.b.ngaturi.com",
      "saya-kamu.dev.ngaturi.com",
      "saya-kamu.evil.com",
      "saya-kamungaturi.com",
      "saya-kamu.ngaturi.com.evil.com",
    ])
      expect(invitationSlugFromHost(host, app)).toBeNull();
  });

  it("follows the configured app host", () => {
    expect(
      invitationSlugFromHost("saya-kamu.localhost", "http://localhost:3030"),
    ).toBe("saya-kamu");
    expect(
      invitationSlugFromHost(
        "saya-kamu.ngaturi.com",
        "https://dev.ngaturi.com",
      ),
    ).toBeNull();
  });
});

describe("invitationPublicUrl", () => {
  it("uses the subdomain only when the invitation is served there", () => {
    expect(invitationPublicUrl("saya-kamu", "https://ngaturi.com", true)).toBe(
      "https://saya-kamu.ngaturi.com",
    );
    expect(invitationPublicUrl("saya-kamu", "https://ngaturi.com", false)).toBe(
      "https://ngaturi.com/saya-kamu",
    );
  });

  it("keeps port and normalises a trailing slash", () => {
    expect(
      invitationPublicUrl("saya-kamu", "http://localhost:3030/", true),
    ).toBe("http://saya-kamu.localhost:3030");
    expect(
      invitationPublicUrl("saya-kamu", "http://localhost:3030/", false),
    ).toBe("http://localhost:3030/saya-kamu");
  });

  it("falls back to the path link for slugs that cannot be a hostname", () => {
    expect(invitationPublicUrl("www", "https://ngaturi.com", true)).toBe(
      "https://ngaturi.com/www",
    );
  });
});
