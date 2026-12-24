"use client";

import { useState } from "react";
import { toast, Toaster } from "sonner";
import { SUBDOMAIN_ADDON_PRICE } from "@/lib/payments/plans";
import {
  checkoutFailureFeedback,
  PAYMENT_PENDING_MESSAGE,
} from "@/lib/payments/checkout-feedback";
import { invitationPublicUrl } from "@/lib/invitation/subdomain";

/** Add-on subdomain (#34): `<slug>.ngaturi.com` for this invitation. */
export function SubdomainAddonOption({
  invitationId,
  slug,
  appUrl,
  active,
  slugUsable,
  configured,
  providerLabel = "",
}: {
  invitationId: string;
  slug: string;
  appUrl: string;
  /** Add-on already owned. */
  active: boolean;
  /** Current slug is a valid, non-reserved hostname label. */
  slugUsable: boolean;
  configured: boolean;
  providerLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const address = invitationPublicUrl(slug, appUrl, true);

  async function buy() {
    setBusy(true);
    try {
      const response = await fetch("/api/payments/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invitationId, kind: "invitation_subdomain" }),
      });
      const data = await response.json();
      if (!response.ok) {
        const feedback = checkoutFailureFeedback(data, response.status);
        setVerificationPending(feedback.pending);
        if (feedback.pending) toast.info(feedback.message);
        else toast.error(feedback.message);
        setBusy(false);
        return;
      }
      if (typeof data.redirectUrl !== "string" || !data.redirectUrl)
        throw new Error("URL pembayaran tidak diterima");
      window.location.assign(data.redirectUrl);
    } catch {
      setVerificationPending(true);
      toast.info(PAYMENT_PENDING_MESSAGE);
      setBusy(false);
    }
  }

  if (active) {
    return (
      <section className="rounded-2xl border border-line bg-paper p-5">
        <h2 className="text-lg">Subdomain undangan</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Aktif. Undangan bisa dibuka di{" "}
          <a
            href={address}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-forest underline"
          >
            {address.replace(/^https?:\/\//, "")}
          </a>
          . Tautan lama tetap berlaku.
        </p>
      </section>
    );
  }

  return (
    <>
      <Toaster position="bottom-center" richColors />
      <section className="rounded-2xl border border-line bg-paper p-5">
        <h2 className="text-lg">Add-on: subdomain undangan</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Bagikan undangan dengan alamat sendiri:{" "}
          <b>{address.replace(/^https?:\/\//, "")}</b>. Tautan lama tetap
          berlaku.
        </p>
        <p className="mt-3 font-display text-2xl text-forest">
          Rp {SUBDOMAIN_ADDON_PRICE.toLocaleString("id-ID")}
        </p>
        <p className="mt-2 text-sm text-ink-soft">
          Sekali bayar, berlaku selama undangan aktif. Jika nama tautan diubah,
          subdomain ikut berubah.
        </p>

        {!slugUsable ? (
          <p className="mt-4 rounded-xl border border-gold/40 bg-gold/10 p-3 text-sm">
            Nama tautan ini tidak bisa dipakai sebagai subdomain. Ubah nama
            tautan terlebih dahulu.
          </p>
        ) : null}

        {!configured ? (
          <p className="mt-4 rounded-xl border border-gold/40 bg-gold/10 p-3 text-sm">
            Pembayaran online belum aktif di lingkungan ini.
          </p>
        ) : null}

        {verificationPending ? (
          <p
            role="status"
            className="mt-4 rounded-xl border border-gold/40 bg-gold/10 p-3 text-sm"
          >
            {PAYMENT_PENDING_MESSAGE}
          </p>
        ) : null}

        <button
          type="button"
          onClick={buy}
          disabled={!configured || !slugUsable || busy || verificationPending}
          className="mt-4 w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream hover:bg-forest-600 disabled:opacity-60"
        >
          {verificationPending
            ? "Menunggu verifikasi"
            : busy
              ? "Mengalihkan ke pembayaran…"
              : "Aktifkan subdomain"}
        </button>
        <p className="mt-3 text-xs text-muted">
          Pembayaran diproses melalui {providerLabel || "penyedia pembayaran"}.
        </p>
      </section>
    </>
  );
}
