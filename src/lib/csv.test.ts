import { describe, expect, it } from 'vitest';
import { buildCsv, CSV_COLUMNS } from './csv';
import type { ReceiptWithDeadlines } from './types';

const TODAY = '2026-12-14';

function entry(overrides: Partial<ReceiptWithDeadlines['receipt']> = {}, items: string[] = []): ReceiptWithDeadlines {
  return {
    receipt: {
      id: 'r1',
      storeName: 'Best Buy',
      purchaseDate: '2026-11-01',
      total: 100,
      currency: 'USD',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
      ...overrides,
    },
    items: items.map((name, i) => ({ id: `i${i}`, receiptId: 'r1', name })),
    deadlines: [
      { id: 'd1', receiptId: 'r1', kind: 'return', startsOn: '2026-11-01', endsOn: '2026-11-16', source: 'policy' },
      { id: 'd2', receiptId: 'r1', kind: 'warranty', startsOn: '2026-11-01', endsOn: '2027-11-01', source: 'policy' },
    ],
  };
}

describe('buildCsv', () => {
  it('emits a header row with all columns', () => {
    const csv = buildCsv([], TODAY);
    expect(csv.split('\r\n')[0]).toBe(CSV_COLUMNS.join(','));
  });

  it('emits one row per receipt with computed dates and statuses', () => {
    const csv = buildCsv([entry()], TODAY);
    const rows = csv.split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain('Best Buy');
    expect(rows[1]).toContain('2026-11-01');
    expect(rows[1]).toContain('2026-11-16'); // return end
    expect(rows[1]).toContain('expired'); // return expired by TODAY
    expect(rows[1]).toContain('2027-11-01'); // warranty end
    expect(rows[1]).toContain('open'); // warranty still open
  });

  it('escapes commas and quotes in store names', () => {
    const csv = buildCsv([entry({ storeName: 'Bob\'s, "The" Store' })], TODAY);
    expect(csv).toContain('"Bob\'s, ""The"" Store"');
  });

  it('includes item names joined with semicolons', () => {
    const csv = buildCsv([entry({}, ['Cable', 'Mouse'])], TODAY);
    expect(csv).toContain('Cable; Mouse');
  });

  it('marks default-policy stores', () => {
    const csv = buildCsv([entry({ storeName: 'Unknown Mart' })], TODAY);
    expect(csv).toContain('default');
  });
});