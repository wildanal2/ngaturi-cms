-- Add-on subdomain undangan (#34). Hanya menambah; tidak ada data yang diubah.
-- accounts.issuer sengaja dipertahankan (lihat 0009), jadi tidak di-drop di sini.
ALTER TYPE "public"."purchase_kind" ADD VALUE IF NOT EXISTS 'invitation_subdomain';--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "subdomain_activated_at" timestamp;
