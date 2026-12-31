import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { invitations, guestbookMessages } from "@/lib/db/schema";
import { allowWithoutClientIp, rateLimit } from "@/lib/rate-limit";
import { verifyTurnstile } from "@/lib/turnstile";
import {
  canViewInvitation,
  isInvitationPubliclyActive,
} from "@/lib/invitation/visibility";
import { getSession } from "@/lib/auth/helpers";
import { authorizeGuest } from "@/lib/invitation/guest-authorization";
import { trustedClientIp } from "@/lib/security/request-metadata";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const [inv] = await db
    .select({
      status: invitations.status,
      expiresAt: invitations.expiresAt,
      userId: invitations.userId,
    })
    .from(invitations)
    .where(eq(invitations.id, id))
    .limit(1);
  if (!inv) {
    return NextResponse.json(
      { error: "Undangan tidak aktif." },
      { status: 404 },
    );
  }
  const isPubliclyActive = isInvitationPubliclyActive(inv);
  const viewerUserId = isPubliclyActive ? null : (await getSession())?.user.id;
  if (!canViewInvitation(inv, viewerUserId)) {
    return NextResponse.json(
      { error: "Undangan tidak aktif." },
      { status: 404 },
    );
  }

  const rows = await db
    .select({
      id: guestbookMessages.id,
      name: guestbookMessages.name,
      message: guestbookMessages.message,
      createdAt: guestbookMessages.createdAt,
    })
    .from(guestbookMessages)
    .where(
      and(
        eq(guestbookMessages.invitationId, id),
        eq(guestbookMessages.status, "approved"),
      ),
    )
    .orderBy(desc(guestbookMessages.createdAt))
    .limit(100);
  return NextResponse.json({ messages: rows });
}

const Body = z.object({
  guest_token: z.string().min(1).max(40).optional(),
  _hp: z.string().optional(),
  "cf-turnstile-response": z.string().optional(),
  name: z.string().trim().min(1).max(255),
  message: z.string().min(1).max(1000),
});

const LINK_RE = /(https?:\/\/|www\.)/i;

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
  const h = await headers();
  const ip = trustedClientIp(h);
  const tooMany = () =>
    NextResponse.json({ error: "Terlalu banyak percobaan." }, { status: 429 });

  if (ip && !(await rateLimit(`gb:${ip}`, 5, 60))) return tooMany();

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
  }
  if (parsed.data._hp) return NextResponse.json({ ok: true, pending: true });

  if (!(await verifyTurnstile(parsed.data["cf-turnstile-response"], ip))) {
    return NextResponse.json(
      { error: "Verifikasi keamanan gagal." },
      { status: 400 },
    );
  }
  if (!ip && !(await allowWithoutClientIp("gb", id))) return tooMany();

  const [inv] = await db
    .select({
      status: invitations.status,
      expiresAt: invitations.expiresAt,
      settings: invitations.globalSettings,
      sections: invitations.sections,
    })
    .from(invitations)
    .where(eq(invitations.id, id))
    .limit(1);
  if (!inv || !isInvitationPubliclyActive(inv)) {
    return NextResponse.json(
      { error: "Undangan tidak aktif." },
      { status: 404 },
    );
  }

  const guest = await authorizeGuest(
    id,
    parsed.data.guest_token,
    parsed.data.name,
  );
  if (!guest)
    return NextResponse.json(
      { error: "Gunakan link undangan personal dengan nama tamu yang sesuai." },
      { status: 403 },
    );

  const gbSection = (
    inv.sections as Array<{ type: string; props?: Record<string, unknown> }>
  ).find((s) => s.type === "guestbook");
  const requireApproval = gbSection?.props?.require_approval !== false;
  const looksSpammy = LINK_RE.test(parsed.data.message);
  const status = looksSpammy
    ? "spam"
    : requireApproval
      ? "pending"
      : "approved";

  const [row] = await db
    .insert(guestbookMessages)
    .values({
      invitationId: id,
      name: guest.guestName,
      message: parsed.data.message,
      status,
      ipAddress: ip?.slice(0, 64) ?? null,
    })
    .returning({
      id: guestbookMessages.id,
      name: guestbookMessages.name,
      message: guestbookMessages.message,
      createdAt: guestbookMessages.createdAt,
    });

  return NextResponse.json({
    ok: true,
    pending: status !== "approved",
    message: status === "approved" ? row : undefined,
  });
}
