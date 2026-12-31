const DAY_MS = 86_400_000;
/** An invitation stays online this long after its event. */
const PUBLICATION_DAYS = 30;
/** How far the event may move without buying a renewal. */
const MAX_EVENT_LEAD_DAYS = 730;

interface Airtime {
  eventDate: Date | null;
  publishedAt: Date | null;
  expiresAt: Date | null;
  paidAt: Date | null;
}

/** A package bought after the previous airtime ended starts a new one. */
function boughtAfterExpiry({ paidAt, expiresAt }: Airtime): boolean {
  return Boolean(paidAt && expiresAt && paidAt > expiresAt);
}

/**
 * The published invitation used up its airtime. The owner edits the event date
 * freely, so publishing again must not hand out more: that needs a renewal.
 */
export function isAirtimeOver(inv: Airtime, now: Date): boolean {
  return Boolean(
    inv.publishedAt &&
    inv.expiresAt &&
    inv.expiresAt <= now &&
    !boughtAfterExpiry(inv),
  );
}

/**
 * Event date + 30 days. The date counts only between the start of the airtime
 * and two years later, so moving it cannot keep an invitation online forever.
 * Never shortens airtime that was already granted, e.g. by a renewal.
 */
export function publicationExpiry(inv: Airtime, now: Date): Date {
  const start = boughtAfterExpiry(inv) ? inv.paidAt! : (inv.publishedAt ?? now);
  const event = Math.min(
    Math.max((inv.eventDate ?? start).getTime(), start.getTime()),
    start.getTime() + MAX_EVENT_LEAD_DAYS * DAY_MS,
  );
  const expiry = new Date(event + PUBLICATION_DAYS * DAY_MS);
  return inv.expiresAt && inv.expiresAt > expiry ? inv.expiresAt : expiry;
}
