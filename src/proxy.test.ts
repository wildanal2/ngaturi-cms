import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("better-auth/cookies", () => ({ getSessionCookie: vi.fn(() => null) }));

import { proxy } from "./proxy";
afterEach(() => vi.unstubAllEnvs());

describe("protected route redirect", () => {
  it("preserves the full protected destination including query", () => {
    const location = proxy(
      new NextRequest(
        "https://example.com/invitations/new?template=lakon-kencana",
      ),
    ).headers.get("location")!;
    expect(new URL(location).searchParams.get("next")).toBe(
      "/invitations/new?template=lakon-kencana",
    );
  });
  it("sets review noindex on public responses and protected redirects", () => {
    vi.stubEnv("SITE_INDEXING_ENABLED", "false");
    for (const path of ["/", "/dashboard"]) {
      expect(
        proxy(new NextRequest(`https://example.com${path}`)).headers.get(
          "x-robots-tag",
        ),
      ).toBe("noindex, nofollow");
    }
    vi.stubEnv("SITE_INDEXING_ENABLED", "true");
    expect(
      proxy(new NextRequest("https://example.com/")).headers.has(
        "x-robots-tag",
      ),
    ).toBe(false);
  });
  it("ignores forged request host and protocol for the login destination", () => {
    const request = new NextRequest("https://evil.example/dashboard", {
      headers: {
        host: "evil.example",
        "x-forwarded-host": "169.254.169.254",
        "x-forwarded-proto": "http",
      },
    });
    const response = proxy(request);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3030/login?next=%2Fdashboard",
    );
  });
});

describe("invitation subdomains (#34)", () => {
  // test env: BETTER_AUTH_URL=http://localhost:3030 → app host "localhost"
  const enable = () => vi.stubEnv("INVITATION_SUBDOMAINS_ENABLED", "true");
  // Self-hosted Next hands the proxy its bind address as the URL; the host
  // the visitor asked for only arrives in the Host header.
  const at = (url: string) => {
    const { host, pathname, search } = new URL(url);
    return proxy(
      new NextRequest(`http://0.0.0.0:8080${pathname}${search}`, {
        headers: { host },
      }),
    );
  };

  it("does nothing while the feature flag is off", () => {
    const response = at("http://saya-kamu.localhost:3030/");
    expect(response.headers.has("x-middleware-rewrite")).toBe(false);
    expect(
      response.headers.has(
        "x-middleware-request-x-ngaturi-invitation-subdomain",
      ),
    ).toBe(false);
  });

  it("rewrites the subdomain root to the existing invitation route, keeping ?to", () => {
    enable();
    const response = at("http://saya-kamu.localhost:3030/?to=andi");
    const target = new URL(response.headers.get("x-middleware-rewrite")!);
    expect(target.pathname).toBe("/saya-kamu");
    expect(target.searchParams.get("to")).toBe("andi");
    expect(
      response.headers.get(
        "x-middleware-request-x-ngaturi-invitation-subdomain",
      ),
    ).toBe("saya-kamu");
    expect(response.headers.get("x-robots-tag")).toBe(
      "noindex, nofollow, nosnippet, noimageindex",
    );
  });

  it("serves public files the invitation loads by root-relative URL", () => {
    enable();
    for (const path of [
      "/themes/gerbang-puspa/fonts/Fraunces.woff2",
      "/themes/sage-hijau-melayang/music.mp3",
      "/site.webmanifest",
    ]) {
      const response = at(`http://saya-kamu.localhost:3030${path}`);
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.has("x-middleware-rewrite")).toBe(false);
      expect(response.headers.has("location")).toBe(false);
    }
  });

  it("closes the subdomain to crawlers with its own robots.txt", async () => {
    enable();
    const response = at("http://saya-kamu.localhost:3030/robots.txt");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("User-agent: *\nDisallow: /\n");
  });

  it("sends every other path, including protected and app-only files, to the app host", () => {
    enable();
    for (const path of [
      "/pricing?ref=wa",
      "/dashboard",
      "/login",
      "/sitemap.xml",
      "/llms.txt",
      "/opengraph-image",
    ]) {
      const response = at(`http://saya-kamu.localhost:3030${path}`);
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(
        `http://localhost:3030${path}`,
      );
    }
  });

  it("never redirects off the app host, even for protocol-relative paths", () => {
    enable();
    for (const path of [
      "//evil.example/x",
      "/\\evil.example/x",
      "///evil.example/x",
    ]) {
      const response = proxy(
        new NextRequest(`http://0.0.0.0:8080${path}`, {
          headers: { host: "saya-kamu.localhost:3030" },
        }),
      );
      expect(response.status, path).toBe(308);
      const location = new URL(response.headers.get("location")!);
      expect(location.host, path).toBe("localhost:3030");
    }
  });

  it("leaves the app host, reserved names and deeper subdomains to the regular flow", () => {
    enable();
    for (const url of [
      "http://localhost:3030/saya-kamu",
      "http://www.localhost:3030/",
      "http://a.b.localhost:3030/",
    ]) {
      const response = at(url);
      expect(response.headers.has("x-middleware-rewrite")).toBe(false);
      expect(response.status).toBe(200);
    }
    expect(at("http://localhost:3030/dashboard").headers.get("location")).toBe(
      "http://localhost:3030/login?next=%2Fdashboard",
    );
  });

  it("routes by the Host header, not the server address in the request URL", () => {
    enable();
    const viaHeader = at("http://saya-kamu.localhost:3030/");
    expect(viaHeader.headers.get("x-middleware-rewrite")).toBe(
      "http://0.0.0.0:8080/saya-kamu",
    );
    const urlOnly = proxy(
      new NextRequest("http://saya-kamu.localhost:3030/", {
        headers: { host: "localhost:3030" },
      }),
    );
    expect(urlOnly.headers.has("x-middleware-rewrite")).toBe(false);
    const noHost = proxy(new NextRequest("http://saya-kamu.localhost:3030/"));
    expect(noHost.headers.has("x-middleware-rewrite")).toBe(false);
  });

  it("strips a forged subdomain header from regular requests", () => {
    const response = proxy(
      new NextRequest("http://localhost:3030/saya-kamu", {
        headers: { "x-ngaturi-invitation-subdomain": "saya-kamu" },
      }),
    );
    expect(response.headers.get("x-middleware-override-headers")).not.toContain(
      "x-ngaturi-invitation-subdomain",
    );
    expect(
      response.headers.has(
        "x-middleware-request-x-ngaturi-invitation-subdomain",
      ),
    ).toBe(false);
  });
});
