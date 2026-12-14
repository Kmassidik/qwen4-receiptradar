import type { StorePolicy } from '../lib/types';

/**
 * Bundled store-policy table (spec §3): small, curated, overridable.
 * Default policy for unknown stores: 30-day return, 12-month warranty.
 * Keys are matched case-insensitively against normalized store names.
 */
export const DEFAULT_RETURN_DAYS = 30;
export const DEFAULT_WARRANTY_MONTHS = 12;

export const STORE_POLICIES: StorePolicy[] = [
  { storeKey: 'amazon', label: 'Amazon', returnDays: 30, warrantyMonths: 24 },
  { storeKey: 'bestbuy', label: 'Best Buy', returnDays: 15, warrantyMonths: 12 },
  { storeKey: 'costco', label: 'Costco', returnDays: 90, warrantyMonths: 24 },
  { storeKey: 'target', label: 'Target', returnDays: 90, warrantyMonths: 12 },
  { storeKey: 'walmart', label: 'Walmart', returnDays: 90, warrantyMonths: 12 },
  { storeKey: 'homedepot', label: 'The Home Depot', returnDays: 90, warrantyMonths: 12 },
  { storeKey: 'lowes', label: "Lowe's", returnDays: 90, warrantyMonths: 12 },
  { storeKey: 'ikea', label: 'IKEA', returnDays: 365, warrantyMonths: 60 },
  { storeKey: 'apple', label: 'Apple Store', returnDays: 14, warrantyMonths: 12 },
  { storeKey: 'samclub', label: "Sam's Club", returnDays: 90, warrantyMonths: 12 },
];

/** Normalize a store name for policy matching: lowercase, strip punctuation/spaces. */
export function normalizeStoreName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const POLICY_BY_KEY = new Map(STORE_POLICIES.map((p) => [normalizeStoreName(p.storeKey), p]));

/** Look up a bundled policy by store name. Returns undefined when unknown. */
export function findPolicy(storeName: string): StorePolicy | undefined {
  const normalized = normalizeStoreName(storeName);
  if (!normalized) return undefined;
  // Exact normalized match first.
  const exact = POLICY_BY_KEY.get(normalized);
  if (exact) return exact;
  // Then containment, so "Amazon.com", "Best Buy #231", "IKEA Burnaby" match.
  for (const [key, policy] of POLICY_BY_KEY) {
    if (normalized.includes(key)) return policy;
  }
  return undefined;
}

/** Default policy applied to stores not in the bundled table. */
export const DEFAULT_POLICY: StorePolicy = {
  storeKey: 'default',
  label: 'Default policy',
  returnDays: DEFAULT_RETURN_DAYS,
  warrantyMonths: DEFAULT_WARRANTY_MONTHS,
};