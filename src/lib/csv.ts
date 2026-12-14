/**
 * CSV export (spec §3, slice 5): full receipt list with computed
 * return/warranty dates, client-side Blob download. No server involved.
 */
import type { ReceiptDeadline, ReceiptItem, ReceiptWithDeadlines } from './types';
import { deadlineStatus, resolvePolicy } from './deadlines';

function csvEscape(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const CSV_COLUMNS = [
  'store',
  'purchaseDate',
  'total',
  'currency',
  'items',
  'returnEndsOn',
  'returnStatus',
  'warrantyEndsOn',
  'warrantyStatus',
  'deadlineSource',
  'notes',
] as const;

function findDeadline(deadlines: ReceiptDeadline[], kind: 'return' | 'warranty'): ReceiptDeadline | undefined {
  return deadlines.find((d) => d.kind === kind);
}

/** Build the CSV body (without BOM) for a list of receipts. */
export function buildCsv(entries: ReceiptWithDeadlines[], todayIso: string): string {
  const rows: string[] = [CSV_COLUMNS.join(',')];

  for (const { receipt, items, deadlines } of entries) {
    const ret = findDeadline(deadlines, 'return');
    const war = findDeadline(deadlines, 'warranty');
    const { isDefault } = resolvePolicy(receipt.storeName);

    const row = [
      receipt.storeName,
      receipt.purchaseDate,
      receipt.total,
      receipt.currency,
      items.map((i: ReceiptItem) => i.name).join('; '),
      ret?.endsOn ?? '',
      ret ? deadlineStatus(ret.endsOn, todayIso) : '',
      war?.endsOn ?? '',
      war ? deadlineStatus(war.endsOn, todayIso) : '',
      isDefault ? 'default' : 'policy',
      receipt.notes ?? '',
    ].map(csvEscape).join(',');

    rows.push(row);
  }

  return rows.join('\r\n');
}

/** Trigger a client-side CSV download. Returns the filename used. */
export function downloadCsv(csv: string, filename = 'receiptradar-export.csv'): string {
  // BOM so Excel opens UTF-8 correctly.
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return filename;
}