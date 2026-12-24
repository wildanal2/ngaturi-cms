/**
 * Names an invitation can never use, shared by the slug validator and the
 * subdomain proxy so the two never drift. Covers top-level app routes
 * (`ngaturi.com/<slug>`) and hostnames that already exist or are kept for
 * infrastructure (`<slug>.ngaturi.com`): an explicit DNS record wins over the
 * wildcard, so an invitation named `media-dev` would show the media bucket.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // app routes
  "api",
  "admin",
  "billing",
  "builder",
  "dashboard",
  "invitations",
  "kelola-tamu",
  "legal",
  "login",
  "logout",
  "media",
  "payment",
  "pricing",
  "register",
  "settings",
  "templates",
  "undangan-terbaru",
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "favicon.ico",
  "icon",
  "apple-icon",
  "opengraph-image",
  "_next",
  // brand
  "undangan",
  "ngaturi",
  // hostnames
  "www",
  "app",
  "dev",
  "staging",
  "media-dev",
  "mail",
  "cdn",
  "assets",
  "static",
]);
