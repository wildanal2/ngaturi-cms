"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Same endpoint Better Auth's `useSession` reads, without shipping the auth
 * client (better-auth + nanostores) to every marketing page (#26).
 */
export async function hasSignedInSession(
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res = await fetchImpl("/api/auth/get-session", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
      cache: "no-store",
      signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { user?: unknown } | null;
    return Boolean(data?.user);
  } catch {
    return false;
  }
}

/** Shows the guest CTAs until a signed-in session is confirmed. */
export function HeaderAuthSwitch({
  guest,
  member,
}: {
  guest: ReactNode;
  member: ReactNode;
}) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    hasSignedInSession(fetch, controller.signal).then((value) => {
      if (!controller.signal.aborted) setSignedIn(value);
    });
    return () => controller.abort();
  }, []);

  return signedIn ? member : guest;
}
