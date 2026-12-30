import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth/helpers";
import { db } from "@/lib/db";
import { invitations } from "@/lib/db/schema";
import { paymentAvailability } from "@/lib/payments/registry";
import { isRenewalEligible } from "@/lib/payments/renewal-policy";
import { UnlockOptions } from "@/components/dashboard/unlock-options";
import { RenewalOption } from "@/components/dashboard/renewal-option";
import { PaymentSandboxNotice } from "@/components/payment-sandbox-notice";
import { SubdomainAddonOption } from "@/components/dashboard/subdomain-addon-option";
import { hasSubdomainAddon } from "@/lib/invitation/entitlement";
import {
  invitationSubdomainsEnabled,
  isInvitationSubdomainLabel,
} from "@/lib/invitation/subdomain";
import { env } from "@/lib/env";

export default async function UnlockPage({
  params,
}: {
  params: Promise<{ invitationId: string }>;
}) {
  const { invitationId } = await params;
  const session = await requireUser();
  const [inv] = await db
    .select()
    .from(invitations)
    .where(
      and(
        eq(invitations.id, invitationId),
        eq(invitations.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!inv) notFound();
  const canRenew = isRenewalEligible(inv);
  const availability = paymentAvailability();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl">
          {canRenew ? "Perpanjang undangan" : "Upgrade undangan"}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          {inv.isPaid
            ? `Undangan ini sudah paket ${inv.plan}.`
            : "Buka semua fitur, hilangkan watermark, dan edit tanpa batas waktu."}
        </p>
      </div>

      <PaymentSandboxNotice />

      {canRenew ? (
        <RenewalOption
          invitationId={inv.id}
          expiresAt={inv.expiresAt?.toISOString() ?? null}
          configured={availability.configured}
          providerLabel={availability.label}
        />
      ) : (
        <UnlockOptions
          invitationId={inv.id}
          configured={availability.configured}
          providerLabel={availability.label}
        />
      )}

      {inv.isPaid && invitationSubdomainsEnabled() ? (
        <SubdomainAddonOption
          invitationId={inv.id}
          slug={inv.slug}
          appUrl={env.BETTER_AUTH_URL}
          active={hasSubdomainAddon(inv)}
          slugUsable={isInvitationSubdomainLabel(inv.slug)}
          configured={availability.configured}
          providerLabel={availability.label}
        />
      ) : null}
    </div>
  );
}
