import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { canonicalApplicationOrigin } from "@/lib/security/origin";
import { siteIndexingEnabled } from "@/lib/site-indexing";
import {
  INVITATION_SUBDOMAIN_HEADER,
  INVITATION_X_ROBOTS_TAG,
  invitationSlugFromHost,
  invitationSubdomainsEnabled,
} from "@/lib/invitation/subdomain";

/**
 * Edge-safe proxy (dulu `middleware`). Hanya cek keberadaan cookie sesi —
 * verifikasi role/entitlement dilakukan di Server Component / Route Handler.
 */
const PROTECTED = [
  "/dashboard",
  "/invitations",
  "/builder",
  "/media",
  "/billing",
  "/settings",
  "/admin",
];

/**
 * Hostname the visitor asked for. Self-hosted Next builds `request.nextUrl`
 * from the server's own bind address (`0.0.0.0:8080`), not from the Host
 * header, so read the header. Cloudflare Tunnel forwards the original Host
 * (no override configured). Used only to pick a route, never to build URLs.
 */
function requestHostname(request: NextRequest): string | null {
  const host = request.headers.get("host");
  if (!host) return null;
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/** App routes with a file extension that must not be served per subdomain. */
const APP_HOST_ONLY_FILES = new Set(["/sitemap.xml", "/llms.txt"]);

/**
 * `<slug>.ngaturi.com` → internal rewrite to `/<slug>` (#34). No DB lookup:
 * the invitation page applies its usual published/expired/not-found guards
 * and the add-on check. Returns `null` for every other host so the regular
 * proxy logic below runs unchanged.
 */
function routeInvitationSubdomain(request: NextRequest): NextResponse | null {
  if (!invitationSubdomainsEnabled()) return null;
  const hostname = requestHostname(request);
  if (!hostname) return null;
  const appOrigin = canonicalApplicationOrigin();
  const slug = invitationSlugFromHost(hostname, appOrigin);
  if (!slug) return null;

  const { pathname, search } = request.nextUrl;

  // robots.txt is per host, so the app's rules do not cover subdomains.
  // Invitations hold personal data: keep every crawler out (#47).
  if (pathname === "/robots.txt") {
    return new NextResponse("User-agent: *\nDisallow: /\n", {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-robots-tag": INVITATION_X_ROBOTS_TAG,
      },
    });
  }

  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = `/${slug}`;
    const headers = new Headers(request.headers);
    headers.set(INVITATION_SUBDOMAIN_HEADER, slug);
    const response = NextResponse.rewrite(url, { request: { headers } });
    response.headers.set("x-robots-tag", INVITATION_X_ROBOTS_TAG);
    return response;
  }

  // Theme fonts, music and other public files the invitation loads by
  // root-relative URL (images never reach the proxy, see the matcher).
  if (
    pathname.startsWith("/_next/") ||
    (/\.[a-z0-9]+$/i.test(pathname) && !APP_HOST_ONLY_FILES.has(pathname))
  ) {
    return NextResponse.next();
  }

  // Anything else (/pricing, /dashboard, /login, ...) lives on the app host.
  // Set the path on the app origin instead of resolving `pathname` against
  // it: a path like `//evil.com` would otherwise replace the host.
  const target = new URL(appOrigin);
  target.pathname = pathname;
  target.search = search;
  return NextResponse.redirect(target, 308);
}

export function proxy(request: NextRequest) {
  const invitationResponse = routeInvitationSubdomain(request);
  if (invitationResponse) return invitationResponse;

  const { pathname } = request.nextUrl;
  const needsAuth = PROTECTED.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  let response = NextResponse.next();
  if (request.headers.has(INVITATION_SUBDOMAIN_HEADER)) {
    // Only the subdomain rewrite may set this header.
    const headers = new Headers(request.headers);
    headers.delete(INVITATION_SUBDOMAIN_HEADER);
    response = NextResponse.next({ request: { headers } });
  }
  if (needsAuth && !getSessionCookie(request)) {
    const url = new URL("/login", canonicalApplicationOrigin());
    url.searchParams.set("next", pathname + request.nextUrl.search);
    response = NextResponse.redirect(url);
  }
  if (!siteIndexingEnabled()) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
