import { signOut } from "./client";

const SIGN_OUT_TIMEOUT_MS = 15_000;

/**
 * Ends the session and reports whether the server confirmed it. The Better
 * Auth client resolves with `error` on HTTP failures instead of throwing, so
 * both paths must count as "still signed in".
 *
 * `keepalive` lets the request outlive the page: a navigation that starts
 * while it is in flight must not cancel the sign-out.
 */
export async function requestSignOut(): Promise<boolean> {
  try {
    const { data, error } = await signOut({
      fetchOptions: { keepalive: true, timeout: SIGN_OUT_TIMEOUT_MS },
    });
    return !error && data?.success === true;
  } catch {
    return false;
  }
}
