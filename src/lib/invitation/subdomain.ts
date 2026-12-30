import { RESERVED_SLUGS } from "./reserved-slugs";

/**
 * Invitation subdomains (#34): `https://<slug>.ngaturi.com` is an internal
 * rewrite of `https://ngaturi.com/<slug>`. Everything here is pure (no env
 * module, no DB) so the proxy and client components can share it.
 */

/**
 * Request header the proxy sets on a subdomain rewrite. The proxy strips it
 * from every other request, so a page may trust it.
 */
export const INVITATION_SUBDOMAIN_HEADER = "x-ngaturi-invitation-subdomain";

/** Same directives as the invitation page metadata (#47). */
export const INVITATION_X_ROBOTS_TAG =
  "noindex, nofollow, nosnippet, noimageindex";

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Server flag. Off until wildcard DNS and the Cloudflare Tunnel route for
 * `*.<app host>` are live; while off, links stay `ngaturi.com/<slug>` and the
 * add-on cannot be bought.
 */
export function invitationSubdomainsEnabled(): boolean {
  return process.env.INVITATION_SUBDOMAINS_ENABLED === "true";
}

/** Whether `slug` can be served as `<slug>.<app host>`. */
export function isInvitationSubdomainLabel(slug: string): boolean {
  return (
    DNS_LABEL.test(slug) &&
    !slug.startsWith("xn--") &&
    !RESERVED_SLUGS.has(slug)
  );
}

/**
 * The invitation slug for a one-level subdomain of the app host, or `null`
 * for the app host itself, deeper subdomains, reserved names and other
 * domains.
 */
export function invitationSlugFromHost(
  hostname: string,
  appOrigin: string,
): string | null {
  const root = new URL(appOrigin).hostname.toLowerCase();
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const suffix = `.${root}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return isInvitationSubdomainLabel(label) ? label : null;
}

/**
 * Public link for an invitation: `https://<slug>.<app host>` when it is served
 * on its subdomain, otherwise `https://<app host>/<slug>`.
 */
export function invitationPublicUrl(
  slug: string,
  appOrigin: string,
  onSubdomain: boolean,
): string {
  const url = new URL(appOrigin);
  if (onSubdomain && isInvitationSubdomainLabel(slug)) {
    url.hostname = `${slug}.${url.hostname}`;
    return url.origin;
  }
  return `${url.origin}/${slug}`;
}
