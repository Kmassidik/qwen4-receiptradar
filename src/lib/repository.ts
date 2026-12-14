/**
 * Repository over IndexedDB: receipts + items + deadlines as one aggregate.
 * The UI never talks to raw stores; it goes through this repository.
 */
import type { Receipt, ReceiptItem, ReceiptDeadline, ReceiptWithDeadlines, StorePolicy } from './types';
import {
  openDb,
  putReceipt,
  getReceipt,
  getAllReceipts,
  deleteReceipt as deleteReceiptRaw,
  putItem,
  getItemsForReceipt,
  putDeadline,
  getDeadlinesForReceipt,
  getAllDeadlines,
  deletePhoto,
  getPhoto,
  putPhoto,
  type PhotoRecord,
} from './db';

export interface SaveReceiptInput {
  receipt: Omit<Receipt, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
  items: Array<Omit<ReceiptItem, 'id' | 'receiptId'> & { id?: string }>;
  deadlines: Array<Omit<ReceiptDeadline, 'id' | 'receiptId'> & { id?: string }>;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  // Fallback for very old browsers; still unique enough for local storage.
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ReceiptRepository {
  private dbPromise: Promise<IDBDatabase>;

  constructor(dbPromise?: Promise<IDBDatabase>) {
    this.dbPromise = dbPromise ?? openDb();
  }

  async save(input: SaveReceiptInput): Promise<Receipt> {
    const db = await this.dbPromise;
    const now = new Date().toISOString();
    const id = input.receipt.id ?? newId();
    // Preserve createdAt when updating an existing receipt.
    const existing = input.receipt.id ? await getReceipt(db, id) : undefined;
    const receipt: Receipt = {
      ...input.receipt,
      id,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await putReceipt(db, receipt);

    for (const item of input.items) {
      await putItem(db, { ...item, id: item.id ?? newId(), receiptId: id });
    }
    for (const deadline of input.deadlines) {
      await putDeadline(db, { ...deadline, id: deadline.id ?? newId(), receiptId: id });
    }
    return receipt;
  }

  async get(id: string): Promise<Receipt | undefined> {
    const db = await this.dbPromise;
    return getReceipt(db, id);
  }

  async list(): Promise<ReceiptWithDeadlines[]> {
    const db = await this.dbPromise;
    const receipts = await getAllReceipts(db);
    const out: ReceiptWithDeadlines[] = [];
    for (const receipt of receipts) {
      const [items, deadlines] = await Promise.all([
        getItemsForReceipt(db, receipt.id),
        getDeadlinesForReceipt(db, receipt.id),
      ]);
      out.push({ receipt, items, deadlines });
    }
    return out;
  }

  async delete(id: string): Promise<void> {
    const db = await this.dbPromise;
    const receipt = await getReceipt(db, id);
    await deleteReceiptRaw(db, id);
    if (receipt?.photoBlobKey) {
      await deletePhoto(db, receipt.photoBlobKey);
    }
  }

  async deadlines(): Promise<ReceiptDeadline[]> {
    const db = await this.dbPromise;
    return getAllDeadlines(db);
  }

  // ---- photos ----

  async savePhoto(record: PhotoRecord): Promise<void> {
    const db = await this.dbPromise;
    await putPhoto(db, record);
  }

  async getPhoto(id: string): Promise<PhotoRecord | undefined> {
    const db = await this.dbPromise;
    return getPhoto(db, id);
  }
}

export type { StorePolicy };