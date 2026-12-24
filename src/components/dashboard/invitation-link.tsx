"use client";

import { useState, useTransition } from "react";
import { Check, Link2, Lock, Pencil } from "lucide-react";
import { toast } from "sonner";
import { updateInvitationSlug } from "@/lib/invitation/actions";
import {
  SLUG_EDIT_BLOCK_MESSAGE,
  type SlugEditBlock,
} from "@/lib/invitation/entitlement";
import { invitationPublicUrl } from "@/lib/invitation/subdomain";

export function InvitationLink({
  invitationId,
  slug,
  appUrl,
  onSubdomain = false,
  editBlock,
}: {
  invitationId: string;
  slug: string;
  appUrl: string;
  /** Served at `<slug>.ngaturi.com` (subdomain add-on, #34). */
  onSubdomain?: boolean;
  /** Alasan tautan tidak bisa diubah; `null` jika boleh diubah. */
  editBlock: SlugEditBlock | null;
}) {
  const base = appUrl.replace(/\/$/, "");
  const linkFor = (value: string) =>
    invitationPublicUrl(value, appUrl, onSubdomain);
  const [current, setCurrent] = useState(slug);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(slug);
  const [pending, start] = useTransition();

  function save() {
    start(async () => {
      const res = await updateInvitationSlug(invitationId, draft);
      if (res.ok) {
        setCurrent(res.slug);
        setDraft(res.slug);
        setEditing(false);
        toast.success("Tautan undangan diperbarui");
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="rounded-xl border border-line bg-paper p-4">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Link2 size={14} /> Tautan undangan
      </p>

      {!editing ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="max-w-full truncate rounded-lg bg-cream-200 px-3 py-1.5 text-sm">
            {linkFor(current)}
          </code>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(linkFor(current));
                toast.success("Tautan tersalin");
              } catch {}
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs hover:bg-cream-200"
          >
            <Check size={13} /> Salin
          </button>
          {editBlock ? null : (
            <button
              type="button"
              onClick={() => {
                setDraft(current);
                setEditing(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs hover:bg-cream-200"
            >
              <Pencil size={13} /> Ubah nama tautan
            </button>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-1 text-sm">
            {onSubdomain ? null : (
              <span className="whitespace-nowrap text-muted">{base}/</span>
            )}
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="andi-rima"
              className="min-w-0 flex-1 rounded-lg border border-line bg-white px-2.5 py-1.5"
            />
            {onSubdomain ? (
              <span className="whitespace-nowrap text-muted">
                .{new URL(appUrl).host}
              </span>
            ) : null}
          </div>
          <p className="text-[11px] text-muted">
            Huruf kecil, angka, dan tanda hubung. 3–40 karakter. Contoh:{" "}
            <code>andi-rima</code> atau <code>wildanfirda</code>.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={pending || draft.trim().length < 3}
              className="rounded-full bg-forest px-4 py-1.5 text-xs font-medium text-cream disabled:opacity-60"
            >
              {pending ? "Menyimpan…" : "Simpan"}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={pending}
              className="rounded-full border border-line px-4 py-1.5 text-xs hover:bg-cream-200"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {editBlock && !editing ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          <Lock size={11} /> {SLUG_EDIT_BLOCK_MESSAGE[editBlock]}
          {editBlock === "free" ? (
            <a
              href={`/invitations/${invitationId}/unlock`}
              className="font-medium text-forest underline underline-offset-2"
            >
              Upgrade
            </a>
          ) : null}
        </p>
      ) : null}

      {current !== slug ? (
        <p className="mt-2 text-[11px] text-gold">
          Tautan lama <code>{linkFor(slug)}</code> tidak berlaku lagi.
        </p>
      ) : null}
    </div>
  );
}
