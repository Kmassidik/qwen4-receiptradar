import type { ParsedReceipt } from './types';

/**
 * Deterministic receipt parser (spec §3, slice 3): pure regex/rule matching
 * over OCR text. No AI, no network. Everything here is unit-testable.
 *
 * Heuristics:
 *  - store name: first non-empty line that looks like a name (not a date,
 *    not a total, mostly letters)
 *  - date: common receipt formats (YYYY-MM-DD, MM/DD/YYYY, DD.MM.YYYY,
 *    "Mar 12, 2024", "12 Mar 2024"), with future-date rejection
 *  - total: line containing TOTAL / AMOUNT DUE / BALANCE DUE with an amount,
 *    preferring the largest such amount on the receipt
 *  - items: lines with a trailing price that are not header/total lines
 */

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
const MONTH_FULL: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const CURRENCY_SYMBOLS: Record<string, string> = {
  '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR',
};

interface DateCandidate {
  iso: string;
  /** Higher wins: more explicit format, more recent-but-not-future. */
  score: number;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidIsoDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= daysInMonth;
}

function isFuture(iso: string, todayIso: string): boolean {
  return iso > todayIso;
}

/** Try to extract one date from a line. Returns the best candidate or null. */
export function extractDateFromLine(line: string, todayIso: string): DateCandidate | null {
  const candidates: DateCandidate[] = [];

  // YYYY-MM-DD or YYYY/MM/DD
  let m = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(line);
  if (m) {
    const iso = `${m[1]}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
    if (isValidIsoDate(iso)) candidates.push({ iso, score: 100 });
  }

  // DD.MM.YYYY (European) — check before MM/DD to avoid misreading.
  m = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/.exec(line);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += year > 70 ? 1900 : 2000;
    const iso = `${year}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`; // DD.MM → month=m[2], day=m[1]
    if (isValidIsoDate(iso)) candidates.push({ iso, score: 85 });
  }

  // MM/DD/YYYY or DD/MM/YYYY or MM-DD-YY etc.
  m = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/.exec(line);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += year > 70 ? 1900 : 2000;
    const a = Number(m[1]);
    const b = Number(m[2]);
    // Prefer unambiguous MM/DD when both orders are valid; reject impossible months.
    const tryOrder = (mo: number, d: number, score: number) => {
      const iso = `${year}-${pad(mo)}-${pad(d)}`;
      if (isValidIsoDate(iso)) candidates.push({ iso, score });
    };
    if (a <= 12 && b <= 31) tryOrder(a, b, 80); // MM/DD
    if (b <= 12 && a <= 31 && a !== b) tryOrder(b, a, 60); // DD/MM
  }

  // "Mar 12, 2024" / "March 12 2024" / "12 Mar 2024" / "12th of March 2024"
  m = new RegExp(`\\b(${MONTHS})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'i').exec(line);
  if (m) {
    const month = MONTH_FULL[m[1].toLowerCase().slice(0, 4)] ?? MONTH_FULL[m[1].toLowerCase().slice(0, 3)];
    if (month) {
      const iso = `${m[3]}-${pad(month)}-${pad(Number(m[2]))}`;
      if (isValidIsoDate(iso)) candidates.push({ iso, score: 90 });
    }
  }
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS})[a-z]*\\.?,?\\s+(\\d{4})\\b`, 'i').exec(line);
  if (m) {
    const month = MONTH_FULL[m[2].toLowerCase().slice(0, 4)] ?? MONTH_FULL[m[2].toLowerCase().slice(0, 3)];
    if (month) {
      const iso = `${m[3]}-${pad(month)}-${pad(Number(m[1]))}`;
      if (isValidIsoDate(iso)) candidates.push({ iso, score: 90 });
    }
  }

  if (candidates.length === 0) return null;

  // Spec: future dates are rejected outright (a purchase date in the future
  // is an OCR misread, not a date to keep).
  const valid = candidates.filter((c) => !isFuture(c.iso, todayIso));
  if (valid.length === 0) return null;
  valid.sort((a, b) => (b.score - a.score) || (b.iso < a.iso ? -1 : 1));
  return valid[0];
}

/** Extract a monetary amount from a line: "$1,234.56", "1234.56", "1 234,56". */
export function extractAmount(line: string): number | undefined {
  // Skip quantities like "2 x 12.99" by preferring the last amount on the line
  // for totals, and the trailing amount for items (handled by caller).
  const matches = [...line.matchAll(/(?:[$€£¥₹]\s*)?(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2}))(?!\d)/g)];
  if (matches.length === 0) return undefined;
  const raw = matches[matches.length - 1][1];
  const value = parseNumeric(raw);
  return Number.isFinite(value) ? value : undefined;
}

function parseNumeric(raw: string): number {
  let s = raw.trim();
  // "1,234.56" → 1234.56 ; "1.234,56" → 1234.56 ; "12,50" → 12.50
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const value = Number(s);
  return Number.isFinite(value) ? value : NaN;
}

const TOTAL_RE = /\b(total|amount due|balance due|grand total|amount)\b/i;
const SUBTOTAL_RE = /\b(sub\s?total|subtotal|tax|vat|gst|hst|pst|discount|savings|cash|change|card|visa|mastercard|amex|tender|refund)\b/i;
const NOISE_RE = /\b(thank you|thanks|return policy|no receipt|customer copy|www\.|http|invoice|order #|order no|transaction|phone|tel|fax|email|reg#|cashier|tx)\b/i;

function isHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) return true;
  if (trimmed.length < 3) return true;
  if (NOISE_RE.test(trimmed)) return true;
  if (SUBTOTAL_RE.test(trimmed) && !TOTAL_RE.test(trimmed)) return true;
  if (extractDateFromLine(trimmed, '9999-12-31') !== null) return true;
  return false;
}

/** Candidate item line: trailing price, not noise, not a total/subtotal line. */
export function isItemLine(line: string): boolean {
  const trimmed = line.trim();
  if (isHeaderLine(trimmed)) return false;
  if (TOTAL_RE.test(trimmed)) return false;
  const amount = extractAmount(trimmed);
  if (amount === undefined || amount <= 0) return false;
  // The line must actually end with (or nearly end with) the price.
  const tail = trimmed.slice(-12);
  if (!/[\d]\s*$/.test(tail)) return false;
  // Require at least 2 alphabetic characters before the price (a real name).
  const beforePrice = trimmed.replace(/[\d.,$\s€£¥₹]+$/, '');
  if ((beforePrice.match(/[a-zA-Z]/g) ?? []).length < 2) return false;
  return true;
}

/** A line looks price-bearing when it carries a currency symbol or a decimal amount. */
function isPriceLine(line: string): boolean {
  if (/[$€£¥₹]/.test(line)) return true;
  return /\d+[.,]\d{2}\b/.test(line);
}

/** Pick the store name: first meaningful non-noise line of the receipt. */
export function extractStoreName(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length < 3) continue;
    if (NOISE_RE.test(line)) continue;
    if (TOTAL_RE.test(line)) continue;
    if (extractDateFromLine(line, '9999-12-31') !== null) continue;
    // A store header may contain a store number ("BEST BUY #1234") but never
    // a price; price-bearing lines are items or totals.
    if (isPriceLine(line)) continue;
    const letters = (line.match(/[a-zA-Z]/g) ?? []).length;
    if (letters < 3) continue;
    if (letters / line.length < 0.5) continue;
    return line.replace(/\s+/g, ' ').slice(0, 60);
  }
  return undefined;
}

/** Find the total: prefer TOTAL/AMOUNT DUE lines, largest amount among them. */
export function extractTotal(text: string): number | undefined {
  const lines = text.split(/\r?\n/);
  let best: number | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    if (!TOTAL_RE.test(line)) continue;
    if (SUBTOTAL_RE.test(line) && !/\b(total|amount due|balance due)\b/i.test(line)) continue;
    const amount = extractAmount(line);
    if (amount === undefined || amount <= 0) continue;
    if (best === undefined || amount > best) best = amount;
  }
  return best;
}

/** Currency symbol → ISO code from the first symbol seen, else undefined. */
export function extractCurrency(text: string): string | undefined {
  for (const ch of text) {
    const code = CURRENCY_SYMBOLS[ch];
    if (code) return code;
  }
  // No symbol: European receipts often use a trailing "EUR"/"EU" marker.
  if (/\bEUR\b/i.test(text)) return 'EUR';
  return undefined;
}

/** Parse raw OCR text into a structured receipt (best-effort, user confirms). */
export function parseReceiptText(text: string, todayIso: string): ParsedReceipt {
  const lines = text.split(/\r?\n/);
  const items: Array<{ name: string; price?: number }> = [];
  const seen = new Set<string>();

  for (const raw of lines) {
    const line = raw.trim();
    if (!isItemLine(line)) continue;
    const price = extractAmount(line);
    const name = line
      .replace(/[\d.,$\s€£¥₹]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ name: name.slice(0, 80), price });
  }

  return {
    storeName: extractStoreName(text),
    purchaseDate: extractDateFromLine(text, todayIso)?.iso,
    total: extractTotal(text),
    currency: extractCurrency(text),
    items,
    rawText: text,
  };
}