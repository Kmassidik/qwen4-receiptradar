/**
 * Search & filter helpers (spec §3, slice 5): store name, date range,
 * item name, warranty status. Pure functions, unit-tested.
 */
import type { DeadlineStatus, ReceiptWithDeadlines } from './types';
import { deadlineStatus } from './deadlines';

export interface ReceiptFilter {
  /** Case-insensitive substring match on store name or item names. */
  query?: string;
  /** Inclusive ISO date range on purchaseDate. */
  from?: string;
  to?: string;
  /** Filter by deadline status: receipt matches when ANY deadline has it. */
  status?: DeadlineStatus;
}

export function matchesQuery(entry: ReceiptWithDeadlines, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (entry.receipt.storeName.toLowerCase().includes(q)) return true;
  return entry.items.some((item) => item.name.toLowerCase().includes(q));
}

export function matchesDateRange(entry: ReceiptWithDeadlines, from?: string, to?: string): boolean {
  const { purchaseDate } = entry.receipt;
  if (from && purchaseDate < from) return false;
  if (to && purchaseDate > to) return false;
  return true;
}

export function matchesStatus(entry: ReceiptWithDeadlines, status: DeadlineStatus, todayIso: string): boolean {
  return entry.deadlines.some((d) => deadlineStatus(d.endsOn, todayIso) === status);
}

/** Apply all filters; returns entries in the same order. */
export function filterReceipts(
  entries: ReceiptWithDeadlines[],
  filter: ReceiptFilter,
  todayIso: string,
): ReceiptWithDeadlines[] {
  return entries.filter((entry) =>
    matchesQuery(entry, filter.query ?? '') &&
    matchesDateRange(entry, filter.from, filter.to) &&
    (filter.status === undefined || matchesStatus(entry, filter.status, todayIso)));
}

/** Sort by soonest upcoming deadline end (expired last, then by date desc). */
export function sortByDeadline(entries: ReceiptWithDeadlines[], todayIso: string): ReceiptWithDeadlines[] {
  const soonest = (entry: ReceiptWithDeadlines): string => {
    let best: string | undefined;
    for (const d of entry.deadlines) {
      if (!best || d.endsOn < best) best = d.endsOn;
    }
    return best ?? '9999-12-31';
  };

  const rank = (entry: ReceiptWithDeadlines): number => {
    const anyExpired = entry.deadlines.some((d) => deadlineStatus(d.endsOn, todayIso) === 'expired');
    return anyExpired ? 1 : 0;
  };

  return [...entries].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const sa = soonest(a);
    const sb = soonest(b);
    if (sa !== sb) return sa < sb ? -1 : 1;
    return b.receipt.purchaseDate.localeCompare(a.receipt.purchaseDate);
  });
}