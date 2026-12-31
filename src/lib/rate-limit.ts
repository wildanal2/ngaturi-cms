import { redis } from "@/lib/redis";

/**
 * Fixed-window rate limiter backed by Redis.
 * @returns true jika request masih diizinkan.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const redisKey = `rl:${key}`;
  const count = await redis.incrementWithTtl(redisKey, windowSeconds);
  return count <= limit;
}

/**
 * Public submissions when no trusted client IP is available. One shared key
 * would let a single visitor block every invitation, so the budget is per
 * invitation and wide enough for many guests answering at once. Spend it only
 * after validation and Turnstile.
 */
export function allowWithoutClientIp(
  scope: "rsvp" | "gb",
  invitationId: string,
): Promise<boolean> {
  return rateLimit(`${scope}:invitation:${invitationId}`, 60, 60);
}
