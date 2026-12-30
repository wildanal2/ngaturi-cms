import { customAlphabet } from "nanoid";
import { RESERVED_SLUGS } from "./reserved-slugs";

export { RESERVED_SLUGS };

const nano = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 6);

/**
 * ASCII only (a-z, 0-9, "-"): every slug must also be a valid DNS label for
 * `<slug>.ngaturi.com` (#34). Accents fold to their base letter; other
 * scripts drop out.
 */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

/** Slug unik: <base>-<6 char acak>. */
export function makeSlug(base: string): string {
  const b = slugify(base) || "undangan";
  return `${b}-${nano()}`;
}

/**
 * Validasi & normalisasi slug pilihan pengguna. Return `{ slug }` bila
 * valid, atau `{ error }`.
 */
export function validateCustomSlug(
  raw: string,
): { slug: string } | { error: string } {
  const slug = slugify(raw);
  if (slug.length < 3) {
    return { error: "Minimal 3 karakter (huruf/angka)." };
  }
  if (slug.length > 40) {
    return { error: "Maksimal 40 karakter." };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    return { error: "Hanya huruf kecil, angka, dan tanda hubung." };
  }
  // A valid slug must stay a usable subdomain label (#34), otherwise a rename
  // silently turns off a paid subdomain add-on. slugify already collapses
  // "--", so this only guards against future changes to it.
  if (slug.startsWith("xn--")) {
    return { error: 'Tidak boleh diawali "xn--".' };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return { error: "Nama tautan itu sudah dipakai sistem, pilih yang lain." };
  }
  return { slug };
}
