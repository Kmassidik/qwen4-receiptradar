// @vitest-environment jsdom
/**
 * Slice 1 integration test: manual receipt entry end-to-end.
 * Form → IndexedDB (fake-indexeddb, a real implementation, not mocks) → list.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { ReceiptRepository } from './repository';
import { resetDbCache, openDb, STORE_RECEIPTS, STORE_ITEMS, STORE_DEADLINES, STORE_PHOTOS } from './db';

/** Wipe all object stores so tests are isolated (fake-indexeddb keeps data per process). */
async function clearAllStores(): Promise<void> {
  const db = await openDb();
  for (const store of [STORE_RECEIPTS, STORE_ITEMS, STORE_DEADLINES, STORE_PHOTOS]) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

describe('ReceiptRepository (slice 1: manual entry → IndexedDB → list)', () => {
  beforeEach(async () => {
    resetDbCache();
    await clearAllStores();
  });

  it('saves a receipt and reads it back with items and deadlines', async () => {
    const repo = new ReceiptRepository();
    const saved = await repo.save({
      receipt: {
        storeName: 'Costco',
        purchaseDate: '2026-12-01',
        total: 12.34,
        currency: 'USD',
      },
      items: [{ name: 'Rotisserie chicken', price: 4.99 }],
      deadlines: [
        { kind: 'return', startsOn: '2026-12-01', endsOn: '2027-03-01', source: 'policy' },
        { kind: 'warranty', startsOn: '2026-12-01', endsOn: '2027-12-01', source: 'policy' },
      ],
    });

    expect(saved.id).toBeTruthy();
    const fetched = await repo.get(saved.id);
    expect(fetched?.storeName).toBe('Costco');
    expect(fetched?.total).toBe(12.34);

    const list = await repo.list();
    expect(list).toHaveLength(1);
    expect(list[0].receipt.storeName).toBe('Costco');
    expect(list[0].items).toHaveLength(1);
    expect(list[0].items[0].name).toBe('Rotisserie chicken');
    expect(list[0].deadlines).toHaveLength(2);
  });

  it('lists multiple receipts and deletes one completely', async () => {
    const repo = new ReceiptRepository();
    await repo.save({ receipt: { storeName: 'A', purchaseDate: '2026-01-01', total: 1, currency: 'USD' }, items: [], deadlines: [] });
    await repo.save({ receipt: { storeName: 'B', purchaseDate: '2026-01-02', total: 2, currency: 'USD' }, items: [{ name: 'x' }], deadlines: [] });

    let list = await repo.list();
    expect(list).toHaveLength(2);

    const idOfA = list.find((e) => e.receipt.storeName === 'A')!.receipt.id;
    await repo.delete(idOfA);
    list = await repo.list();
    expect(list).toHaveLength(1);
    expect(list[0].receipt.storeName).toBe('B');
  });

  it('updates a receipt without losing createdAt', async () => {
    const repo = new ReceiptRepository();
    const saved = await repo.save({
      receipt: { storeName: 'Target', purchaseDate: '2026-06-01', total: 10, currency: 'USD' },
      items: [],
      deadlines: [],
    });
    const firstCreated = saved.createdAt;

    // createdAt must survive an update even when updatedAt moves on; no real
    // timer needed because save() always stamps updatedAt = now.
    const updated = await repo.save({
      receipt: { id: saved.id, storeName: 'Target', purchaseDate: '2026-06-01', total: 12, currency: 'USD' },
      items: [],
      deadlines: [],
    });

    expect(updated.createdAt).toBe(firstCreated);
    expect(updated.total).toBe(12);
    expect(updated.updatedAt >= updated.createdAt).toBe(true);
  });

  it('opens the same database twice without conflict (persistence across "restarts")', async () => {
    const repo1 = new ReceiptRepository();
    await repo1.save({ receipt: { storeName: 'Walmart', purchaseDate: '2026-05-05', total: 5, currency: 'USD' }, items: [], deadlines: [] });

    // "Restart": new repository instance over the same underlying DB.
    resetDbCache();
    const db = await openDb();
    const repo2 = new ReceiptRepository(Promise.resolve(db));
    const list = await repo2.list();
    expect(list).toHaveLength(1);
    expect(list[0].receipt.storeName).toBe('Walmart');
  });
});