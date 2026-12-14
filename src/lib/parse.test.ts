import { describe, expect, it } from 'vitest';
import { extractAmount, extractCurrency, extractDateFromLine, extractStoreName, extractTotal, isItemLine, parseReceiptText } from './parse';

const TODAY = '2026-12-14';

describe('extractDateFromLine', () => {
  it('reads ISO dates', () => {
    expect(extractDateFromLine('Date: 2026-11-05', TODAY)?.iso).toBe('2026-11-05');
  });

  it('reads MM/DD/YYYY and rejects future dates', () => {
    expect(extractDateFromLine('11/05/2026', TODAY)?.iso).toBe('2026-11-05');
    // A future date is rejected outright (spec: never accept future dates).
    expect(extractDateFromLine('12/25/2026', TODAY)).toBeNull();
  });

  it('prefers a past date over a future one on the same line', () => {
    // "12/25/2026" is future; "11/05/2026" is past → past wins.
    expect(extractDateFromLine('Issued 11/05/2026 valid till 12/25/2026', TODAY)?.iso).toBe('2026-11-05');
  });

  it('reads month-name formats', () => {
    expect(extractDateFromLine('Mar 12, 2024', TODAY)?.iso).toBe('2024-03-12');
    expect(extractDateFromLine('12 Mar 2024', TODAY)?.iso).toBe('2024-03-12');
    expect(extractDateFromLine('September 3 2025', TODAY)?.iso).toBe('2025-09-03');
  });

  it('handles DD.MM.YYYY', () => {
    expect(extractDateFromLine('05.11.2026', TODAY)?.iso).toBe('2026-11-05');
  });

  it('returns null when no date present', () => {
    expect(extractDateFromLine('TOTAL $42.10', TODAY)).toBeNull();
  });

  it('rejects impossible dates', () => {
    expect(extractDateFromLine('2026-13-45', TODAY)).toBeNull();
    expect(extractDateFromLine('02/30/2026', TODAY)).toBeNull();
  });
});

describe('extractAmount', () => {
  it('parses currency-formatted amounts', () => {
    expect(extractAmount('TOTAL $1,234.56')).toBe(1234.56);
    expect(extractAmount('Amount Due: $42.10')).toBe(42.1);
    expect(extractAmount('12.99')).toBe(12.99);
  });

  it('parses European decimal comma', () => {
    expect(extractAmount('Gesamt 1.234,56')).toBe(1234.56);
    expect(extractAmount('12,50')).toBe(12.5);
  });

  it('uses the last amount on the line (item price position)', () => {
    expect(extractAmount('2 x Widget 12.99')).toBe(12.99);
  });

  it('undefined when no amount', () => {
    expect(extractAmount('Thank you!')).toBeUndefined();
  });
});

describe('extractTotal', () => {
  it('finds the TOTAL line amount', () => {
    const text = 'Widget 12.99\nGadget 8.50\nSUBTOTAL 21.49\nTAX 1.72\nTOTAL 23.21';
    expect(extractTotal(text)).toBe(23.21);
  });

  it('finds AMOUNT DUE', () => {
    expect(extractTotal('Item 5.00\nAMOUNT DUE $5.50')).toBe(5.5);
  });

  it('prefers the largest total-like amount', () => {
    expect(extractTotal('TOTAL 23.21\nGRAND TOTAL 23.21')).toBe(23.21);
  });

  it('undefined when no total line', () => {
    expect(extractTotal('Widget 12.99\nGadget 8.50')).toBeUndefined();
  });
});

describe('extractStoreName', () => {
  it('picks the first meaningful header line', () => {
    const text = 'BEST BUY #1234\n123 Main St\nDate: 2026-11-05\nTOTAL $42.10';
    expect(extractStoreName(text)).toBe('BEST BUY #1234');
  });

  it('skips lines that are dates or totals', () => {
    const text = '2026-11-05\nSOME STORE\nTOTAL $1.00';
    expect(extractStoreName(text)).toBe('SOME STORE');
  });

  it('undefined for empty text', () => {
    expect(extractStoreName('')).toBeUndefined();
  });
});

describe('isItemLine', () => {
  it('accepts name + trailing price', () => {
    expect(isItemLine('USB-C Cable 12.99')).toBe(true);
  });

  it('rejects totals, subtotals, noise', () => {
    expect(isItemLine('TOTAL 23.21')).toBe(false);
    expect(isItemLine('SUBTOTAL 21.49')).toBe(false);
    expect(isItemLine('Thank you for shopping!')).toBe(false);
    expect(isItemLine('2026-11-05')).toBe(false);
  });

  it('rejects lines without a trailing price', () => {
    expect(isItemLine('Some random text')).toBe(false);
  });
});

describe('extractCurrency', () => {
  it('maps symbols to ISO codes', () => {
    expect(extractCurrency('Total $42.10')).toBe('USD');
    expect(extractCurrency('Gesamt 12,50 €')).toBe('EUR');
  });

  it('undefined when no symbol', () => {
    expect(extractCurrency('42.10')).toBeUndefined();
  });
});

describe('parseReceiptText', () => {
  const SAMPLE = `BEST BUY
123 Main St, Anytown
Date: 2026-11-05

USB-C Cable        $12.99
Wireless Mouse     $24.50
Laptop Stand       $35.00
SUBTOTAL           $72.49
TAX                 $5.80
TOTAL              $78.29

Thank you for shopping!`;

  it('parses store, date, total, currency and items', () => {
    const parsed = parseReceiptText(SAMPLE, TODAY);
    expect(parsed.storeName).toBe('BEST BUY');
    expect(parsed.purchaseDate).toBe('2026-11-05');
    expect(parsed.total).toBe(78.29);
    expect(parsed.currency).toBe('USD');
    expect(parsed.items.map((i) => i.name)).toEqual(['USB-C Cable', 'Wireless Mouse', 'Laptop Stand']);
    expect(parsed.items.map((i) => i.price)).toEqual([12.99, 24.5, 35]);
  });

  it('keeps raw text for the user to correct', () => {
    const parsed = parseReceiptText(SAMPLE, TODAY);
    expect(parsed.rawText).toBe(SAMPLE);
  });

  it('handles garbage gracefully (all undefined, no throw)', () => {
    const parsed = parseReceiptText('??? !!! @@@\n\n\n', TODAY);
    expect(parsed.storeName).toBeUndefined();
    expect(parsed.purchaseDate).toBeUndefined();
    expect(parsed.total).toBeUndefined();
    expect(parsed.items).toEqual([]);
  });

  it('deduplicates repeated item names', () => {
    const text = 'STORE\nCable 5.00\nCable 5.00\nTOTAL 10.00';
    const parsed = parseReceiptText(text, TODAY);
    expect(parsed.items).toHaveLength(1);
  });
});