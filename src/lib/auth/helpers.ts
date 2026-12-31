import { cache } from "react";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { auth, type Session } from "./config";
import { sanitizedAuthHeaders } from "@/lib/security/request-metadata";

/**
 * Ambil sesi saat ini (atau null). `cache()` men-dedup panggilan dalam satu
 * request — layout + page + komponen lain hanya memverifikasi cookie sekali.
 */
export const getSession = cache(
  async function getSession(): Promise<Session | null> {
    const session = await auth.api.getSession({
      headers: sanitizedAuthHeaders(await headers()),
    });
    if (!session) return null;

    // The stored session holds a snapshot of the user from sign-in. Re-read the
    // account state so suspension, soft deletion, a deleted row, or a changed
    // role takes effect immediately for every authoritative server operation.
    const [account] = await getDb()
      .select({ status: users.status, role: users.role })
      .from(users)
      .where(eq(users.id, session.user.id))
      .limit(1);

    if (account?.status !== "active") return null;
    return { ...session, user: { ...session.user, role: account.role } };
  },
);

/** Wajib login — redirect ke /login kalau belum. */
export async function requireUser(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/** Wajib admin — redirect ke /invitations kalau bukan admin. */
export async function requireAdmin(): Promise<Session> {
  const session = await requireUser();
  const role = (session.user as { role?: string }).role;
  if (role !== "admin") redirect("/invitations");
  return session;
}

/**
 * Sign a user out everywhere. `getSession` already re-reads role and status,
 * so a Redis failure here must not undo or hide the account change itself.
 */
export async function revokeUserSessions(userId: string): Promise<void> {
  try {
    const { internalAdapter } = await auth.$context;
    await internalAdapter.deleteUserSessions(userId);
  } catch (error) {
    console.error("[auth] could not revoke user sessions", error);
  }
}
