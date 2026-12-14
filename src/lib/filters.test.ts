import { describe, expect, it } from 'vitest';
import { filterReceipts, matchesQuery, sortByDeadline } from './filters';
import type { ReceiptWithDeadlines } from './types';

const TODAY = '2026-12-14';

function makeEntry(id: string, storeName: string, purchaseDate: string, items: string[], deadlineEnds: string[]): ReceiptWithDeadlines {
  return {
    receipt: {
      id,
      storeName,
      purchaseDate,
      total: 10,
      currency: 'USD',
      createdAt: `${purchaseDate}T00:00:00.000Z`,
      updatedAt: `${purchaseDate}T00:00:00.000Z`,
    },
    items: items.map((name, i) => ({ id: `${id}-i${i}`, receiptId: id, name })),
    deadlines: deadlineEnds.map((endsOn, i) => ({
      id: `${id}-d${i}`,
      receiptId: id,
      kind: (i === 0 ? 'return' : 'warranty') as 'return' | 'warranty',
      startsOn: purchaseDate,
      endsOn,
      source: 'policy' as const,
    })),
  };
}

const ENTRIES: ReceiptWithDeadlines[] = [
  makeEntry('a', 'Best Buy', '2026-11-01', ['USB Cable', 'Mouse'], ['2026-11-16', '2027-11-01']),
  makeEntry('b', 'Costco', '2026-06-15', ['TV Stand'], ['2026-09-13', '2028-06-15']),
  makeEntry('c', 'Amazon', '2026-12-10', ['Headphones'], ['2027-01-09', '2028-12-10']),
];
// Statuses relative to TODAY (2026-12-14):
//   a: return expired, warranty open  → not "closing-soon", is "open"
//   b: both expired                   → not "open"
//   c: both open                      → "open"

describe('matchesQuery', () => {
  it('matches store names case-insensitively', () => {
    expect(matchesQuery(ENTRIES[0], 'best buy')).toBe(true);
    expect(matchesQuery(ENTRIES[0], 'BEST')).toBe(true);
    expect(matchesQuery(ENTRIES[0], 'costco')).toBe(false);
  });

  it('matches item names', () => {
    expect(matchesQuery(ENTRIES[0], 'headphones')).toBe(false);
    expect(matchesQuery(ENTRIES[2], 'headphones')).toBe(true);
  });

  it('empty query matches everything', () => {
    expect(matchesQuery(ENTRIES[0], '   ')).toBe(true);
  });
});

describe('filterReceipts', () => {
  it('filters by store/item query', () => {
    const result = filterReceipts(ENTRIES, { query: 'cable' }, TODAY);
    expect(result.map((e) => e.receipt.id)).toEqual(['a']);
  });

  it('filters by date range', () => {
    const result = filterReceipts(ENTRIES, { from: '2026-11-01', to: '2026-12-31' }, TODAY);
    expect(result.map((e) => e.receipt.id).sort()).toEqual(['a', 'c']);
  });

  it('filters by deadline status (any deadline matches)', () => {
    const result = filterReceipts(ENTRIES, { status: 'closing-soon' }, TODAY);
    // Amazon return ends 2027-01-09 → open; warranty open. Best Buy both expired.
    // Costco expired. None closing soon relative to 2026-12-14.
    expect(result).toHaveLength(0);

    // a: warranty open; b: warranty open (2028-06-15) even though return expired;
    // c: both open.
    const open = filterReceipts(ENTRIES, { status: 'open' }, TODAY);
    expect(open.map((e) => e.receipt.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('combines filters', () => {
    // query 'a' matches Best Buy (store) and Amazon (store); date range keeps both.
    const result = filterReceipts(ENTRIES, { query: 'a', from: '2026-11-01' }, TODAY);
    expect(result.map((e) => e.receipt.id).sort()).toEqual(['a', 'c']);
  });
});

describe('sortByDeadline', () => {
  it('sorts by soonest deadline, expired last', () => {
    const sorted = sortByDeadline(ENTRIES, TODAY);
    // c: open → rank 0, first
    // a: has an expired deadline → rank 1; soonest end 2026-11-16
    // b: all expired → rank 1; soonest end 2026-09-13 (earlier than a's)
    expect(sorted[0].receipt.id).toBe('c');
    const ids = sorted.map((e) => e.receipt.id);
    expect(ids.indexOf('b')).toBeLessThan(ids.indexOf('a'));
  });

  it('does not mutate the input', () => {
    const copy = [...ENTRIES];
    sortByDeadline(ENTRIES, TODAY);
    expect(ENTRIES).toEqual(copy);
  });
});