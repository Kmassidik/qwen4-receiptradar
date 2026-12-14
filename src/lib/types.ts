/** Core domain types for ReceiptRadar. All entities live in IndexedDB. */

export interface Receipt {
  id: string;
  storeName: string;
  /** Key into the bundled store-policy table, when the store matches. */
  storeKey?: string;
  purchaseDate: string; // ISO date (YYYY-MM-DD)
  total: number;
  currency: string; // ISO 4217 code, e.g. "USD"
  notes?: string;
  photoBlobKey?: string;
  createdAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
}

export interface ReceiptItem {
  id: string;
  receiptId: string;
  name: string;
  price?: number;
  quantity?: number;
  /** Per-item warranty override in months; wins over receipt/store policy. */
  warrantyMonths?: number;
  /** Per-item return-window override in days; wins over receipt/store policy. */
  returnDays?: number;
}

export type DeadlineKind = 'return' | 'warranty';
export type DeadlineSource = 'policy' | 'override' | 'default';

export interface ReceiptDeadline {
  id: string;
  receiptId: string;
  kind: DeadlineKind;
  startsOn: string; // ISO date
  endsOn: string; // ISO date
  source: DeadlineSource;
}

/** Derived status of a deadline relative to "now". Never stored. */
export type DeadlineStatus = 'open' | 'closing-soon' | 'expired';

export interface StorePolicy {
  storeKey: string;
  label: string;
  returnDays: number;
  warrantyMonths: number;
  notes?: string;
}

/** One receipt plus its items and computed deadlines, as shown in the UI. */
export interface ReceiptWithDeadlines {
  receipt: Receipt;
  items: ReceiptItem[];
  deadlines: ReceiptDeadline[];
}

/** Result of deterministic parse over raw OCR text (slice 3). */
export interface ParsedReceipt {
  storeName?: string;
  purchaseDate?: string;
  total?: number;
  currency?: string;
  items: Array<{ name: string; price?: number }>;
  /** Raw OCR text, kept so the review screen can show what was seen. */
  rawText: string;
}

/** OCR job state surfaced to the UI. */
export interface OcrProgress {
  status: string;
  progress: number; // 0..1
}

export type OcrOutcome =
  | { kind: 'ok'; text: string }
  | { kind: 'no-text'; message: string }
  | { kind: 'error'; message: string };