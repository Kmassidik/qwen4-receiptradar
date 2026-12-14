import { describe, expect, it } from 'vitest';
import { addDays, addMonths, computeDeadlines, deadlineStatus, daysBetween, itemWindow, resolvePolicy, soonestDeadlineEnd } from './deadlines';
import { DEFAULT_POLICY } from '../data/storePolicies';

describe('date math helpers', () => {
  it('addMonths clamps day-of-month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29'); // leap year
    expect(addMonths('2026-03-15', 12)).toBe('2027-03-15');
  });

  it('addDays crosses month and year boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('daysBetween handles negative ranges', () => {
    expect(daysBetween('2026-01-01', '2026-01-31')).toBe(30);
    expect(daysBetween('2026-01-31', '2026-01-01')).toBe(-30);
  });
});

describe('policy resolution', () => {
  it('matches known stores case-insensitively', () => {
    expect(resolvePolicy('best buy').policy.storeKey).toBe('bestbuy');
    expect(resolvePolicy('BESTBUY').policy.storeKey).toBe('bestbuy');
    expect(resolvePolicy("Lowe's #123").policy.storeKey).toBe('lowes');
    expect(resolvePolicy('Amazon.com').policy.storeKey).toBe('amazon');
  });

  it('falls back to the default policy for unknown stores', () => {
    const { policy, isDefault } = resolvePolicy('Corner Shop');
    expect(isDefault).toBe(true);
    expect(policy).toBe(DEFAULT_POLICY);
    expect(policy.returnDays).toBe(30);
    expect(policy.warrantyMonths).toBe(12);
  });
});

describe('computeDeadlines', () => {
  it('computes return + warranty from the bundled policy', () => {
    const deadlines = computeDeadlines({
      receiptId: 'r1',
      storeName: 'Best Buy',
      purchaseDate: '2026-01-15',
    });
    expect(deadlines).toHaveLength(2);

    const ret = deadlines.find((d) => d.kind === 'return')!;
    const war = deadlines.find((d) => d.kind === 'warranty')!;
    expect(ret.endsOn).toBe('2026-01-30'); // 15 days
    expect(war.endsOn).toBe('2027-01-15'); // 12 months
    expect(ret.source).toBe('policy');
    expect(ret.startsOn).toBe('2026-01-15');
  });

  it('uses default policy (30d / 12mo) for unknown stores', () => {
    const deadlines = computeDeadlines({
      receiptId: 'r2',
      storeName: 'Mystery Mart',
      purchaseDate: '2026-02-01',
    });
    const ret = deadlines.find((d) => d.kind === 'return')!;
    expect(ret.endsOn).toBe('2026-03-03'); // 30 days
  });

  it('per-receipt override wins over policy', () => {
    const deadlines = computeDeadlines({
      receiptId: 'r3',
      storeName: 'Best Buy',
      purchaseDate: '2026-01-15',
      returnDaysOverride: 60,
      warrantyMonthsOverride: 24,
    });
    const ret = deadlines.find((d) => d.kind === 'return')!;
    const war = deadlines.find((d) => d.kind === 'warranty')!;
    expect(ret.endsOn).toBe('2026-03-16');
    expect(war.endsOn).toBe('2028-01-15');
    expect(ret.source).toBe('override');
    expect(war.source).toBe('override');
  });

  it('stored override deadlines replace computed ones', () => {
    const stored = [{
      id: 'stored-return',
      receiptId: 'r4',
      kind: 'return' as const,
      startsOn: '2026-01-15',
      endsOn: '2026-06-01',
      source: 'override' as const,
    }];
    const deadlines = computeDeadlines({
      receiptId: 'r4',
      storeName: 'Target',
      purchaseDate: '2026-01-15',
      storedDeadlines: stored,
    });
    const ret = deadlines.find((d) => d.kind === 'return')!;
    expect(ret.id).toBe('stored-return');
    expect(ret.endsOn).toBe('2026-06-01');
  });
});

describe('deadlineStatus', () => {
  it('expired when endsOn is in the past', () => {
    expect(deadlineStatus('2026-12-01', '2026-12-14')).toBe('expired');
  });

  it('closing-soon within 7 days (inclusive)', () => {
    expect(deadlineStatus('2026-12-14', '2026-12-14')).toBe('closing-soon'); // today
    expect(deadlineStatus('2026-12-21', '2026-12-14')).toBe('closing-soon'); // 7 days
    expect(deadlineStatus('2026-12-22', '2026-12-14')).toBe('open'); // 8 days
  });

  it('open beyond the threshold', () => {
    expect(deadlineStatus('2027-06-01', '2026-12-14')).toBe('open');
  });
});

describe('itemWindow', () => {
  it('falls back to the store policy', () => {
    const { policy } = resolvePolicy('Costco');
    const w = itemWindow({ name: 'TV', returnDays: undefined, warrantyMonths: undefined }, policy);
    expect(w.returnDays).toBe(90);
    expect(w.warrantyMonths).toBe(24);
    expect(w.source).toBe('policy');
  });

  it('item override wins', () => {
    const { policy } = resolvePolicy('Costco');
    const w = itemWindow({ name: 'TV', returnDays: 14, warrantyMonths: undefined }, policy);
    expect(w.returnDays).toBe(14);
    expect(w.warrantyMonths).toBe(24);
    expect(w.source).toBe('item');
  });
});

describe('soonestDeadlineEnd', () => {
  it('returns the earliest end date', () => {
    const soon = soonestDeadlineEnd([
      { id: 'a', receiptId: 'r', kind: 'return', startsOn: '2026-01-01', endsOn: '2026-05-01', source: 'policy' },
      { id: 'b', receiptId: 'r', kind: 'warranty', startsOn: '2026-01-01', endsOn: '2026-03-01', source: 'policy' },
    ]);
    expect(soon).toBe('2026-03-01');
  });

  it('undefined for empty list', () => {
    expect(soonestDeadlineEnd([])).toBeUndefined();
  });
});