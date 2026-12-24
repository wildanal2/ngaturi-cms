import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { invitations, invitationViews } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { InvitationRenderer } from "@/lib/invitation/renderer";
import { getSession } from "@/lib/auth/helpers";
import {
  getPublicInvitation,
  openGuestByToken,
  invitationSummary,
} from "@/lib/invitation/query";
import { InvitationCover } from "@/components/invitation/cover";
import { trustedClientIp } from "@/lib/security/request-metadata";
import { resolveTemplateComposition } from "@/lib/templates/catalog";
import {
  canViewInvitation,
  isInvitationPubliclyActive,
} from "@/lib/invitation/visibility";
import {
  INVITATION_SUBDOMAIN_HEADER,
  invitationPublicUrl,
} from "@/lib/invitation/subdomain";

const SITE_URL = process.env.BETTER_AUTH_URL!;

const INVITATION_ROBOTS = {
  index: false,
  follow: false,
  nosnippet: true,
  noimageindex: true,
  googleBot: {
    index: false,
    follow: false,
    nosnippet: true,
    noimageindex: true,
  },
} satisfies Metadata["robots"];

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const inv = await getPublicInvitation(slug);
  if (!inv || !isInvitationPubliclyActive(inv)) {
    return { title: "Undangan tidak ditemukan", robots: { index: false } };
  }

  const s = invitationSummary(inv);
  const dateText = inv.eventDate
    ? new Date(inv.eventDate).toLocaleDateString("id-ID", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";
  const title = `Undangan ${s.eventLabel} ${s.names}`;
  const description =
    `Dengan hormat kami mengundang Anda untuk hadir di acara ${s.eventLabel.toLowerCase()} ${s.names}` +
    (dateText ? ` pada ${dateText}` : "") +
    (s.venueName ? ` di ${s.venueName}` : "") +
    ". Konfirmasi kehadiran (RSVP) & kirim ucapan di sini.";
  const url = invitationPublicUrl(inv.slug, SITE_URL, inv.onSubdomain);

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      locale: "id_ID",
      url,
      siteName: "Ngaturi",
      title,
      description,
      images: [
        {
          url: `/${inv.slug}/opengraph-image`,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`/${inv.slug}/opengraph-image`],
    },
    // Invitations carry personal data (names, dates, venue, photos) that
    // couples shared with their guests, not with search engines or AI
    // answers (UU PDP 27/2022: purpose limitation). Keep them crawlable so
    // the directive is seen, but never indexed, snippeted or image-indexed.
    robots: INVITATION_ROBOTS,
  };
}

export default async function InvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ to?: string }>;
}) {
  const { slug } = await params;
  const { to } = await searchParams;
  const inv = await getPublicInvitation(slug);
  if (!inv) notFound();

  // Owners retain preview access when draft or expired; public visitors do not.
  const now = new Date();
  const isPubliclyActive = isInvitationPubliclyActive(inv, now);
  const viewerUserId = isPubliclyActive ? null : (await getSession())?.user.id;
  if (!canViewInvitation(inv, viewerUserId, now)) notFound();
  const isPreview = !isPubliclyActive;

  // Reached through <slug>.ngaturi.com (the proxy sets this header only on
  // that rewrite) without the subdomain add-on: send guests to the path
  // link instead. Temporary, since the add-on may be bought later (#34).
  const h = await headers();
  if (h.get(INVITATION_SUBDOMAIN_HEADER) === slug && !inv.onSubdomain) {
    const target = new URL(invitationPublicUrl(slug, SITE_URL, false));
    if (to) target.searchParams.set("to", to);
    redirect(target.toString());
  }

  const guest = to ? await openGuestByToken(inv.id, to) : null;
  const guestName = guest?.name ?? null;

  // track view setelah response
  const ip = trustedClientIp(h);
  const ua = h.get("user-agent") ?? null;
  after(async () => {
    try {
      await db.insert(invitationViews).values({
        invitationId: inv.id,
        visitorId: (ip ?? "anon").slice(0, 100),
        ipAddress: ip?.slice(0, 64) ?? null,
        userAgent: ua?.slice(0, 500) ?? null,
        referrer: h.get("referer")?.slice(0, 500) ?? null,
      });
      await db
        .update(invitations)
        .set({ viewCount: sql`${invitations.viewCount} + 1` })
        .where(eq(invitations.id, inv.id));
    } catch {
      console.warn(
        "Public invitation analytics failed",
        JSON.stringify({
          invitationId: inv.id,
          category: "background_write_failed",
        }),
      );
    }
  });

  const hasCoverSection = inv.sections.some((s) => s.type === "cover");

  const s = invitationSummary(inv);

  return (
    <>
      {/* crawler-visible heading (behind the cover overlay) */}
      <h1 className="sr-only">
        Undangan {s.eventLabel} {s.names}
      </h1>
      {isPreview ? (
        <div className="fixed inset-x-0 top-0 z-[60] bg-wine py-1.5 text-center text-xs font-medium text-white">
          PRATINJAU PEMILIK — undangan ini tidak sedang aktif untuk publik
        </div>
      ) : null}
      {!hasCoverSection &&
      inv.global.cover_enabled !== false &&
      resolveTemplateComposition(inv.sourceTemplate) !== "cinematic-vintage" ? (
        <InvitationCover
          names={
            (inv.sections.find((s) => s.type === "hero")?.props
              ?.couple_names as string) ??
            inv.eventTitle ??
            "Undangan"
          }
          guestName={guestName}
          global={inv.global}
        />
      ) : null}
      <InvitationRenderer
        opening={
          !hasCoverSection &&
          inv.global.cover_enabled !== false &&
          resolveTemplateComposition(inv.sourceTemplate) ===
            "cinematic-vintage" ? (
            <InvitationCover
              names={
                (inv.sections.find((s) => s.type === "hero")?.props
                  .couple_names as string) ??
                inv.eventTitle ??
                "Undangan"
              }
              guestName={guestName}
              global={inv.global}
            />
          ) : undefined
        }
        sections={inv.sections}
        global={inv.global}
        composition={resolveTemplateComposition(inv.sourceTemplate)}
        invitationId={inv.id}
        guestName={guestName}
      />
      {inv.hasWatermark ? (
        <p className="bg-white py-4 text-center text-xs text-gray-400">
          Dibuat dengan Ngaturi · buat undanganmu di ngaturi.com
        </p>
      ) : null}
    </>
  );
}
