import type { NextConfig } from "next";

const allowedDevOrigins =
  process.env.NODE_ENV === "development"
    ? (process.env.ALLOWED_DEV_ORIGINS ?? "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    : [];

const nextConfig: NextConfig = {
  output: "standalone",
  ...(allowedDevOrigins.length > 0 && { allowedDevOrigins }),

  redirects() {
    return [
      // Merged into /invitations. Redirecting here, before any HTML streams,
      // avoids a second in-browser navigation that cancels pending requests.
      { source: "/dashboard", destination: "/invitations", permanent: false },
      // Used to list real users' invitations without their opt-in (#26). The
      // template catalog shows the same designs with sample data. Browsers
      // cache this, so a future opt-in gallery needs a new URL.
      {
        source: "/undangan-terbaru",
        destination: "/templates",
        permanent: true,
      },
      // Legacy links and persisted asset URLs share the canonical template.
      {
        source: "/templates/enchanted-garden/:path*",
        destination: "/templates/sekar-jawa-3d/:path*",
        permanent: true,
      },
      {
        source: "/themes/enchanted-garden/:path*",
        destination: "/themes/sekar-jawa-3d/:path*",
        permanent: true,
      },
    ];
  },

  // Dev-only request log must not print bearer-token delegation URLs.
  logging: { incomingRequests: { ignore: [/\/kelola-tamu\//] } },

  // Delegation URLs carry a bearer token: no caching, indexing or Referer.
  headers() {
    return [
      {
        source: "/kelola-tamu/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // Invitation share cards render couple names/photos; meta robots on the
      // page does not cover image responses.
      {
        source: "/:slug/opengraph-image",
        headers: [{ key: "X-Robots-Tag", value: "noindex, noimageindex" }],
      },
    ];
  },

  turbopack: {
    root: import.meta.dirname,
  },
  // keep recently-visited dynamic pages (dashboard) in the client router
  // cache briefly so back-and-forth navigation is instant
  experimental: {
    staleTimes: { dynamic: 30, static: 180 },
  },
  images: {
    // Uploaded media is already resized and encoded by Sharp. Keeping the
    // browser on its runtime R2 URL avoids freezing one environment's media
    // hostname into the standalone image (and avoids an open image proxy).
    unoptimized: true,
    remotePatterns: [
      // dummy/placeholder images for template defaults (free to use)
      { protocol: "https", hostname: "picsum.photos" },
      { protocol: "https", hostname: "i.pravatar.cc" },
      { protocol: "https", hostname: "api.dicebear.com" },
    ],
  },
};

export default nextConfig;
