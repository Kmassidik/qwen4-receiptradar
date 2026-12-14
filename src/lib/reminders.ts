/**
 * Reminders (spec §3, slice 5): in-app "due soon" banner data + optional
 * foreground browser notifications. No background push in v0.
 */
import type { DeadlineStatus, ReceiptWithDeadlines } from './types';
import { deadlineStatus } from './deadlines';

export interface DueSoonEntry {
  receiptId: string;
  storeName: string;
  kind: 'return' | 'warranty';
  endsOn: string;
  daysLeft: number;
}

function daysLeft(endsOn: string, todayIso: string): number {
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = endsOn.split('-').map(Number);
  const today = Date.UTC(ty, tm - 1, td);
  const end = Date.UTC(ey, em - 1, ed);
  return Math.round((end - today) / 86400000);
}

/** Receipts with a return or warranty deadline closing within CLOSING_SOON_DAYS. */
export function dueSoonEntries(entries: ReceiptWithDeadlines[], todayIso: string): DueSoonEntry[] {
  const out: DueSoonEntry[] = [];
  for (const entry of entries) {
    for (const d of entry.deadlines) {
      const status: DeadlineStatus = deadlineStatus(d.endsOn, todayIso);
      if (status !== 'closing-soon') continue;
      out.push({
        receiptId: entry.receipt.id,
        storeName: entry.receipt.storeName,
        kind: d.kind,
        endsOn: d.endsOn,
        daysLeft: daysLeft(d.endsOn, todayIso),
      });
    }
  }
  out.sort((a, b) => a.daysLeft - b.daysLeft);
  return out;
}

export type NotificationState = 'unsupported' | 'default' | 'granted' | 'denied';

export function notificationState(): NotificationState {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission as NotificationState;
}

/** Ask for notification permission. Returns the resulting state. */
export async function requestNotifications(): Promise<NotificationState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  const result = await Notification.requestPermission();
  return result as NotificationState;
}

/** Show a foreground notification; no-op when not granted or unsupported. */
export function showReminderNotification(title: string, body: string): boolean {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    new Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}