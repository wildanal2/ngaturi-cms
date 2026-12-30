import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getSession } from "@/lib/auth/helpers";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import { PLANS } from "@/lib/payments/plans";
import { reservePaymentAttempt } from "@/lib/payments/checkout";
import { resolveCheckoutProvider } from "@/lib/payments/registry";
import {
  PaymentProviderError,
  type PaymentProvider,
} from "@/lib/payments/provider";
import {
  persistProviderReference,
  recordProviderReferenceFailure,
} from "@/lib/payments/reference";
import { env } from "@/lib/env";
import { invitationSubdomainsEnabled } from "@/lib/invitation/subdomain";
import {
  PAYMENT_PENDING_CODE,
  PAYMENT_PENDING_MESSAGE,
} from "@/lib/payments/checkout-feedback";

const Body = z.object({
  invitationId: z.string(),
  kind: z.enum([
    "invitation_unlock",
    "invitation_renewal",
    "invitation_subdomain",
  ]),
  plan: z.enum(["basic", "premium"]).optional(),
});

export async function POST(req: Request) {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
  let provider: PaymentProvider;
  try {
    provider = resolveCheckoutProvider();
    if (!provider.isConfigured())
      throw new PaymentProviderError("payment_not_configured", "unavailable");
  } catch {
    return NextResponse.json(
      {
        code: "payment_unavailable",
        error:
          "Pembayaran online belum aktif. Hubungi tim kami untuk upgrade manual.",
      },
      { status: 503 },
    );
  }
  const { invitationId, kind, plan } = parsed.data;
  if (kind === "invitation_subdomain" && !invitationSubdomainsEnabled()) {
    return NextResponse.json(
      { error: "Subdomain undangan belum tersedia." },
      { status: 400 },
    );
  }
  const db = getDb();
  const orderPrefix = {
    invitation_unlock: "UNL",
    invitation_renewal: "RNW",
    invitation_subdomain: "SUB",
  }[kind];
  // Keep durable references <=30 ASCII characters for historical DOKU compatibility.
  const orderId = `NG${orderPrefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  let payment: Awaited<ReturnType<typeof reservePaymentAttempt>>;
  try {
    payment = await reservePaymentAttempt(
      {
        userId: session.user.id,
        invitationId,
        kind,
        plan,
        provider: provider.name,
        merchantReference: orderId,
      },
      db,
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, [number, string]> = {
      invitation_not_found: [404, "Undangan tidak ditemukan."],
      already_paid: [409, "Undangan ini sudah aktif."],
      renewal_requires_paid_invitation: [
        400,
        "Hanya undangan berbayar yang dapat diperpanjang.",
      ],
      subdomain_requires_paid_invitation: [
        400,
        "Subdomain hanya tersedia untuk undangan berbayar.",
      ],
      subdomain_already_active: [409, "Subdomain undangan ini sudah aktif."],
      subdomain_invalid_slug: [
        400,
        "Nama tautan ini tidak bisa dipakai sebagai subdomain. Ubah nama tautan terlebih dahulu.",
      ],
      payment_in_progress: [409, PAYMENT_PENDING_MESSAGE],
    };
    if (Object.hasOwn(errors, code)) {
      const [status, message] = errors[code];
      return NextResponse.json(
        {
          error: message,
          ...(code === "payment_in_progress"
            ? { code: PAYMENT_PENDING_CODE }
            : {}),
        },
        { status },
      );
    }
    throw error;
  }

  const callbackUrl = new URL("/payment/callback", env.BETTER_AUTH_URL);
  callbackUrl.searchParams.set("invoice", orderId);
  let created;
  const creationStartedAt = performance.now();
  try {
    // The durable attempt transaction has committed before this external request.
    created = await provider.createPayment({
      merchantReference: orderId,
      amount: payment.amount,
      currency: "IDR",
      itemName:
        kind === "invitation_renewal"
          ? "Perpanjangan undangan 90 hari"
          : kind === "invitation_subdomain"
            ? "Add-on subdomain undangan"
            : `Upgrade undangan ${PLANS[plan ?? "basic"].name}`,
      customer: { name: session.user.name, email: session.user.email },
      callbackUrl: callbackUrl.toString(),
    });
  } catch (error) {
    const elapsedMs = Math.max(
      0,
      Math.round(performance.now() - creationStartedAt),
    );
    const providerError =
      error instanceof PaymentProviderError ? error : undefined;
    const rejected =
      error instanceof PaymentProviderError && error.outcome === "rejected";
    if (rejected) {
      await db
        .update(payments)
        .set({
          status: "failed",
          rawWebhook: {
            creation: { outcome: "rejected", provider: provider.name },
          },
        })
        .where(
          and(eq(payments.id, payment.id), eq(payments.status, "pending")),
        );
    }
    console.error(
      "Payment creation outcome",
      JSON.stringify({
        paymentId: payment.id,
        provider: provider.name,
        category: rejected ? "provider_rejected" : "provider_outcome_unknown",
        errorCode: providerError?.code ?? "unexpected_provider_error",
        outcome: providerError?.outcome ?? "unknown",
        elapsedMs,
        upstreamStatus: providerError?.diagnostics.upstreamStatus,
        checkoutHostname: providerError?.diagnostics.checkoutHostname,
        checkoutPathType: providerError?.diagnostics.checkoutPathType,
      }),
    );
    return NextResponse.json(
      {
        code: rejected ? "payment_rejected" : PAYMENT_PENDING_CODE,
        error: rejected
          ? "Penyedia menolak transaksi pembayaran."
          : PAYMENT_PENDING_MESSAGE,
      },
      { status: 502 },
    );
  }

  if (created.providerPaymentId) {
    try {
      await persistProviderReference(
        payment.id,
        provider.name,
        orderId,
        created.providerPaymentId,
        db,
      );
    } catch {
      try {
        await recordProviderReferenceFailure(payment.id, db);
      } catch {
        /* Safe log below; the durable attempt remains unresolved. */
      }
      console.warn(
        "Provider reference was not persisted",
        JSON.stringify({
          paymentId: payment.id,
          provider: provider.name,
          category: "reference_persistence_failed",
        }),
      );
      return NextResponse.json(
        { code: PAYMENT_PENDING_CODE, error: PAYMENT_PENDING_MESSAGE },
        { status: 502 },
      );
    }
  }
  return NextResponse.json({ redirectUrl: created.redirectUrl });
}
