import type { DeadlineKind, DeadlineStatus, ReceiptDeadline, StorePolicy } from './types';
import { findPolicy, DEFAULT_POLICY } from '../data/storePolicies';

/**
 * Deadline computation (spec §3, slice 4).
 *
 * Priority for the window length of a receipt:
 *   1. per-receipt override (deadline record with source 'override')
 *   2. bundled store policy matched by store name
 *   3. default policy (30-day return / 12-month warranty)
 *
 * Per-item overrides (warrantyMonths / returnDays) are stored on items and
 * win over everything else for that item's own deadline view.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Closing-soon threshold in days (spec: ≤7 days). */
export const CLOSING_SOON_DAYS = 7;

/** Add months to an ISO date, clamping day-of-month (Jan 31 + 1mo → Feb 28/29). */
export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetMonth = m - 1 + months;
  const targetYear = y + Math.floor(targetMonth / 12);
  const targetMonthIndex = ((targetMonth % 12) + 12) % 12;
  const daysInTarget = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const day = Math.min(d, daysInTarget);
  const mm = String(targetMonthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${String(targetYear).padStart(4, '0')}-${mm}-${dd}`;
}

/** Add days to an ISO date. */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whole days from `fromIso` to `toIso` (negative when toIso is earlier). */
export function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / MS_PER_DAY);
}

export interface DeadlineInput {
  receiptId: string;
  storeName: string;
  purchaseDate: string;
  /** Per-receipt overrides, when the user edited the deadlines. */
  returnDaysOverride?: number;
  warrantyMonthsOverride?: number;
  /** Explicit deadline records already stored (source 'override' wins). */
  storedDeadlines?: ReceiptDeadline[];
}

export interface ComputedDeadline extends ReceiptDeadline {
  policyLabel: string;
  source: 'policy' | 'override' | 'default';
}

/** Resolve the effective policy for a store name. */
export function resolvePolicy(storeName: string): { policy: StorePolicy; isDefault: boolean } {
  const policy = findPolicy(storeName);
  if (policy) return { policy, isDefault: false };
  return { policy: DEFAULT_POLICY, isDefault: true };
}

/**
 * Compute the two deadlines (return + warranty) for a receipt.
 * Stored override deadlines replace the computed ones for the same kind.
 */
export function computeDeadlines(input: DeadlineInput): ComputedDeadline[] {
  const { receiptId, storeName, purchaseDate } = input;
  const { policy } = resolvePolicy(storeName);

  const storedReturn = input.storedDeadlines?.find((d) => d.kind === 'return');
  const storedWarranty = input.storedDeadlines?.find((d) => d.kind === 'warranty');

  const returnDays = input.returnDaysOverride ?? policy.returnDays;
  const warrantyMonths = input.warrantyMonthsOverride ?? policy.warrantyMonths;

  const returnDeadline: ComputedDeadline = storedReturn
    ? { ...storedReturn, policyLabel: policy.label, source: storedReturn.source }
    : {
        id: `${receiptId}:return`,
        receiptId,
        kind: 'return',
        startsOn: purchaseDate,
        endsOn: addDays(purchaseDate, returnDays),
        source: input.returnDaysOverride !== undefined ? 'override' : 'policy',
        policyLabel: policy.label,
      };

  const warrantyDeadline: ComputedDeadline = storedWarranty
    ? { ...storedWarranty, policyLabel: policy.label, source: storedWarranty.source }
    : {
        id: `${receiptId}:warranty`,
        receiptId,
        kind: 'warranty',
        startsOn: purchaseDate,
        endsOn: addMonths(purchaseDate, warrantyMonths),
        source: input.warrantyMonthsOverride !== undefined ? 'override' : 'policy',
        policyLabel: policy.label,
      };

  return [returnDeadline, warrantyDeadline];
}

/** Derived status of a deadline relative to today (never stored). */
export function deadlineStatus(endsOn: string, todayIso: string): DeadlineStatus {
  const daysLeft = daysBetween(todayIso, endsOn);
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= CLOSING_SOON_DAYS) return 'closing-soon';
  return 'open';
}

/** Status of a deadline for "now". */
export function deadlineStatusNow(endsOn: string, now: Date = new Date()): DeadlineStatus {
  return deadlineStatus(endsOn, now.toISOString().slice(0, 10));
}

/** The soonest upcoming deadline end date, or undefined when none. */
export function soonestDeadlineEnd(deadlines: ReceiptDeadline[]): string | undefined {
  let soonest: string | undefined;
  for (const d of deadlines) {
    if (!soonest || daysBetween(soonest, d.endsOn) < 0) soonest = d.endsOn;
  }
  return soonest;
}

/**
 * Per-item effective window: item override wins, else receipt/store policy.
 * Used for item-level display; v0 tracks windows per receipt but the model
 * supports per-item overrides (spec §5). Accepts a partial item so callers
 * can pass form state before ids exist.
 */
export function itemWindow<T extends { returnDays?: number; warrantyMonths?: number }>(
  item: T,
  policy: StorePolicy,
): { returnDays: number; warrantyMonths: number; source: 'item' | 'policy' } {
  const hasItemOverride = item.returnDays !== undefined || item.warrantyMonths !== undefined;
  return {
    returnDays: item.returnDays ?? policy.returnDays,
    warrantyMonths: item.warrantyMonths ?? policy.warrantyMonths,
    source: hasItemOverride ? 'item' : 'policy',
  };
}

export type { DeadlineKind };