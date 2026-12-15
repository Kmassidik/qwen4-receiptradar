import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Receipt, ReceiptItem, ReceiptWithDeadlines, StorePolicy } from './lib/types';
import { ReceiptRepository, newId } from './lib/repository';
import { computeDeadlines, resolvePolicy, deadlineStatus, CLOSING_SOON_DAYS } from './lib/deadlines';
import { parseReceiptText } from './lib/parse';
import { runOcr } from './ocr/ocrRunner';
import { makeThumbnail } from './lib/photo';
import { buildCsv, downloadCsv } from './lib/csv';
import { filterReceipts, sortByDeadline, type ReceiptFilter } from './lib/filters';
import { dueSoonEntries, notificationState, requestNotifications, showReminderNotification, type DueSoonEntry, type NotificationState } from './lib/reminders';

type View = 'receipts' | 'timeline' | 'add';

type ThemeMode = 'light' | 'dark' | 'system';

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const THEME_STORAGE_KEY = 'receiptradar-theme-v3';

function initialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // storage unavailable
  }
  // the reference design is light (white panels, light shell); visitors get
  // light unless they opt into dark via the toggle
  return 'light';
}

interface RepoState {
  repo: ReceiptRepository;
  entries: ReceiptWithDeadlines[];
  loading: boolean;
  error: string | null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function App() {
  const [view, setView] = useState<View>('receipts');
  const [repoState, setRepoState] = useState<RepoState | null>(null);
  const [filter, setFilter] = useState<ReceiptFilter>({});
  const [notifState, setNotifState] = useState<NotificationState>('default');
  const [themeMode, setThemeMode] = useState<ThemeMode>(initialThemeMode);
  const theme = resolveTheme(themeMode);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('auto', themeMode === 'system');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // storage unavailable
    }
  }, [theme, themeMode]);
  const repoRef = useRef<ReceiptRepository | null>(null);

  const refresh = useCallback(async () => {
    const repo = repoRef.current;
    if (!repo) return;
    try {
      const entries = await repo.list();
      setRepoState((prev) => (prev ? { ...prev, entries, loading: false, error: null } : prev));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setRepoState((prev) => (prev ? { ...prev, loading: false, error: message } : prev));
    }
  }, []);

  // Boot: open DB, sync bundled policies, load entries.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const repo = new ReceiptRepository();
      repoRef.current = repo;
      setRepoState({ repo, entries: [], loading: true, error: null });
      setNotifState(notificationState());
      await refresh();
      if (!cancelled) {
        setRepoState((prev) => (prev ? { ...prev, loading: false } : prev));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const entries = repoState?.entries ?? [];
  const today = todayIso();

  const dueSoon = useMemo(() => dueSoonEntries(entries, today), [entries, today]);

  const filtered = useMemo(() => {
    const f = filterReceipts(entries, filter, today);
    return sortByDeadline(f, today);
  }, [entries, filter, today]);

  const handleSaved = useCallback(async () => {
    await refresh();
    setView('receipts');
  }, [refresh]);

  const handleDeleted = useCallback(async (id: string) => {
    const repo = repoRef.current;
    if (!repo) return;
    await repo.delete(id);
    await refresh();
  }, [refresh]);

  const enableNotifications = useCallback(async () => {
    const state = await requestNotifications();
    setNotifState(state);
    if (state === 'granted') {
      const first = dueSoon[0];
      if (first) {
        showReminderNotification(
          'ReceiptRadar: deadline closing soon',
          `${first.storeName} — ${first.kind} window closes ${first.endsOn} (${first.daysLeft} day${first.daysLeft === 1 ? '' : 's'} left).`,
        );
      }
    }
  }, [dueSoon]);

  const exportCsv = useCallback(() => {
    const csv = buildCsv(entries, today);
    downloadCsv(csv);
  }, [entries, today]);

  return (
    <div className="app-shell">
      {/* WCAG 2.4.1: skip link so keyboard users jump past the header. */}
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">🧾</span>
          <div>
            <h1>ReceiptRadar</h1>
            <p className="tagline">Receipts, return windows &amp; warranties — on your device only.</p>
          </div>
        </div>
        <button
          type="button"
          className="theme-toggle"
          data-testid="theme-toggle"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => setThemeMode(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? '☀' : '🌙'}
        </button>
        <nav className="tab-list" aria-label="Main views">
          <button
            type="button"
            className="tab-button"
            data-testid="tab-receipts"
            aria-selected={view === 'receipts'}
            onClick={() => setView('receipts')}
          >
            Receipts
          </button>
          <button
            type="button"
            className="tab-button"
            data-testid="tab-timeline"
            aria-selected={view === 'timeline'}
            onClick={() => setView('timeline')}
          >
            Timeline
          </button>
          <button
            type="button"
            className="tab-button"
            data-testid="tab-add"
            aria-selected={view === 'add'}
            onClick={() => setView('add')}
          >
            Add receipt
          </button>
        </nav>
      </header>

      <main className="app-main" id="main-content" tabIndex={-1}>
        {repoState && !repoState.loading && !repoState.error && entries.length > 0 && view === 'receipts' && (
          <StatsStrip entries={entries} today={today} />
        )}

        {view === 'receipts' && (
          <ReceiptsView
            state={repoState}
            filter={filter}
            setFilter={setFilter}
            entries={filtered}
            totalCount={entries.length}
            today={today}
            dueSoon={dueSoon}
            notifState={notifState}
            onEnableNotifications={enableNotifications}
            onDelete={handleDeleted}
            onExport={exportCsv}
            onAdd={() => setView('add')}
          />
        )}

        {view === 'timeline' && (
          <TimelineView entries={filtered} totalCount={entries.length} today={today} filter={filter} setFilter={setFilter} />
        )}

        {view === 'add' && (
          <AddReceiptView repo={repoRef.current!} onSaved={handleSaved} onCancel={() => setView('receipts')} />
        )}
      </main>

      <footer className="app-footer">
        <span>Local-first: everything lives in your browser's IndexedDB. No account, no cloud.</span>
        <span>Export CSV anytime as your escape hatch.</span>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- banner

function StatsStrip({ entries, today }: { entries: ReceiptWithDeadlines[]; today: string }) {
  const counts = { open: 0, 'closing-soon': 0, expired: 0 };
  for (const entry of entries) {
    for (const d of entry.deadlines) {
      counts[deadlineStatus(d.endsOn, today)] += 1;
    }
  }
  return (
    <div className="stats-strip" role="group" aria-label="Deadline summary">
      <div className="stat" style={{ '--stat-color': 'var(--success)' } as React.CSSProperties}>
        <span className="stat-value" data-testid="stat-open">{counts.open}</span>
        <span className="stat-label">Open windows</span>
      </div>
      <div className="stat" style={{ '--stat-color': 'var(--warning)' } as React.CSSProperties}>
        <span className="stat-value" data-testid="stat-closing">{counts['closing-soon']}</span>
        <span className="stat-label">Closing soon</span>
      </div>
      <div className="stat" style={{ '--stat-color': 'var(--danger)' } as React.CSSProperties}>
        <span className="stat-value" data-testid="stat-expired">{counts.expired}</span>
        <span className="stat-label">Expired</span>
      </div>
    </div>
  );
}

function DueSoonBanner({ entries, notifState, onEnable }: {
  entries: DueSoonEntry[];
  notifState: NotificationState;
  onEnable: () => void;
}) {
  const plural = entries.length === 1 ? 'deadline' : 'deadlines';
  return (
    <div className="banner banner-warning" role="status">
      <span className="banner-icon" aria-hidden="true">⏰</span>
      <div>
        <strong>{entries.length} {plural} closing within {CLOSING_SOON_DAYS} days:</strong>
        <ul>
          {entries.slice(0, 4).map((e) => (
            <li key={`${e.receiptId}-${e.kind}`}>
              {e.storeName} — {e.kind} window ends {e.endsOn} ({e.daysLeft}d left)
            </li>
          ))}
        </ul>
        {notifState === 'default' && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onEnable} style={{ marginTop: '0.5rem' }}>
            Enable browser reminders
          </button>
        )}
        {notifState === 'granted' && (
          <span className="text-xs muted"> Browser reminders are on while this tab is open.</span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- receipts view

function ReceiptsView({ state, filter, setFilter, entries, totalCount, today, dueSoon, notifState, onEnableNotifications, onDelete, onExport, onAdd }: {
  state: RepoState | null;
  filter: ReceiptFilter;
  setFilter: (f: ReceiptFilter) => void;
  entries: ReceiptWithDeadlines[];
  totalCount: number;
  today: string;
  dueSoon: DueSoonEntry[];
  notifState: NotificationState;
  onEnableNotifications: () => void;
  onDelete: (id: string) => void;
  onExport: () => void;
  onAdd: () => void;
}) {
  if (!state || state.loading) {
    return <LoadingState label="Loading your receipts…" />;
  }
  if (state.error) {
    return (
      <div className="alert alert-error" role="alert">
        Could not open local storage: {state.error}
      </div>
    );
  }

  const hasFilters = Boolean(filter.query || filter.from || filter.to || filter.status);

  const upcoming = useMemo(() => {
    const rows: Array<{
      id: string;
      receiptId: string;
      kind: 'return' | 'warranty';
      endsOn: string;
      daysLeft: number;
      status: 'open' | 'closing-soon' | 'expired';
    }> = [];
    for (const entry of entries) {
      for (const d of entry.deadlines) {
        const [ty, tm, td] = today.split('-').map(Number);
        const [ey, em, ed] = d.endsOn.split('-').map(Number);
        const daysLeft = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000);
        rows.push({
          id: d.id,
          receiptId: entry.receipt.id,
          kind: d.kind,
          endsOn: d.endsOn,
          daysLeft,
          status: deadlineStatus(d.endsOn, today),
        });
      }
    }
    const rank = (r: typeof rows[number]) => (r.status === 'expired' ? 1 : 0);
    rows.sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return a.daysLeft - b.daysLeft;
    });
    return rows;
  }, [entries, today]);

  const upcomingActive = upcoming.filter((u) => u.status !== 'expired').slice(0, 6);

  return (
    <section className="dashboard" aria-label="Receipts">
      <div className="dash-main">
        {dueSoon.length > 0 && (
          <DueSoonBanner entries={dueSoon} notifState={notifState} onEnable={onEnableNotifications} />
        )}
        <div className="card dash-card">
          <div className="card-header">
            <h2>Your receipts</h2>
            <div className="row">
              <button type="button" className="btn btn-secondary btn-sm" data-testid="export-csv" onClick={onExport} disabled={totalCount === 0}>
                Export CSV
              </button>
              <button type="button" className="btn btn-primary btn-sm" data-testid="add-receipt-btn" onClick={onAdd}>
                + Add receipt
              </button>
            </div>
          </div>

          <FilterBar filter={filter} setFilter={setFilter} />

          {totalCount === 0 ? (
            <EmptyState
              icon="🧾"
              title="No receipts yet"
              body="Add your first receipt manually, or snap a photo and let on-device OCR fill it in for you. Nothing leaves this device."
              action={<button type="button" className="btn btn-primary" onClick={onAdd}>Add your first receipt</button>}
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon="🔍"
              title="No receipts match your filters"
              body="Try a different store name, item, date range or status."
              action={hasFilters ? <button type="button" className="btn btn-secondary" onClick={() => setFilter({})}>Clear filters</button> : undefined}
            />
          ) : (
            <ul className="receipt-list">
              {entries.map((entry) => (
                <ReceiptCard key={entry.receipt.id} entry={entry} today={today} onDelete={onDelete} />
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="dash-side">
        <aside className="card dash-card" aria-hidden="true">
          <div className="card-header">
            <h2>Upcoming</h2>
            <span className="hint">Soonest first</span>
          </div>
          {upcomingActive.length === 0 ? (
            <p className="text-sm muted">No upcoming deadlines. Add a receipt to start tracking.</p>
          ) : (
            <ul className="upcoming-list">
              {upcomingActive.map((u) => (
                <li key={u.id} className="upcoming-item">
                  <span className={`timeline-dot timeline-dot-${u.status}`} aria-hidden="true" />
                  <div className="upcoming-body">
                    <div className="upcoming-store">
                      {u.kind === 'return' ? 'Return window' : 'Warranty'}
                    </div>
                    <div className="upcoming-sub">
                      {u.daysLeft >= 0 ? `${u.daysLeft}d left` : 'expired'}
                    </div>
                  </div>
                  <span className={`badge badge-${u.status}`}>{statusLabel(u.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <aside className="card dash-card" aria-label="Quick add">
          <div className="card-header">
            <h2>Quick add</h2>
            <span className="hint">Manual entry</span>
          </div>
          <QuickAdd onAdd={onAdd} />
        </aside>
      </div>
    </section>
  );
}

function QuickAdd({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="quick-add">
      <p className="text-sm muted">Add a purchase and ReceiptRadar tracks its return window and warranty deadlines for you.</p>
      <button type="button" className="btn btn-primary" onClick={onAdd}>
        + Add receipt
      </button>
      <button type="button" className="btn btn-secondary" onClick={onAdd}>
        📷 Snap &amp; scan a receipt
      </button>
    </div>
  );
}

function ReceiptCard({ entry, today, onDelete }: { entry: ReceiptWithDeadlines; today: string; onDelete: (id: string) => void }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    (async () => {
      const repo = new ReceiptRepository();
      if (!entry.receipt.photoBlobKey) return;
      const photo = await repo.getPhoto(entry.receipt.photoBlobKey);
      if (!cancelled && photo?.thumbnail) {
        objectUrl = URL.createObjectURL(photo.thumbnail);
        setThumbUrl(objectUrl);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry.receipt.photoBlobKey]);

  const { receipt, deadlines } = entry;
  const itemsLabel = entry.items.length === 0
    ? 'no items'
    : entry.items.length === 1
      ? entry.items[0].name
      : `${entry.items.length} items`;
  const initials = receipt.storeName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return (
    <li className="receipt-card">
      {thumbUrl
        ? <img className="receipt-thumb" src={thumbUrl} alt={`Photo of ${receipt.storeName} receipt`} />
        : (
          <span className="receipt-thumb-placeholder slip" aria-hidden="true">
            <span className="slip-monogram">{initials}</span>
            <span className="slip-lines">
              <span /><span /><span />
            </span>
          </span>
        )}

      <div className="receipt-body">
        <div className="receipt-title">
          <strong>{receipt.storeName}</strong>
        </div>
        <div className="receipt-title">
          {receipt.storeKey === undefined && <StoreKeyBadge storeName={receipt.storeName} />}
          <span className="badge badge-neutral">{receipt.currency}</span>
        </div>
        <div className="receipt-meta">
          <span>{receipt.purchaseDate}</span>
          <span>{receipt.currency === 'USD' ? '$' : ''}{receipt.total.toFixed(2)}</span>
          <span>{itemsLabel}</span>
        </div>
      </div>

      <div className="receipt-deadlines">
        {deadlines.map((d) => {
          const status = deadlineStatus(d.endsOn, today);
          return (
            <span key={d.id} className="deadline-row">
              <span className={`badge badge-${status}`}>{statusLabel(status)}</span>
              <span>{d.kind === 'return' ? 'Return' : 'Warranty'} until <span className="days">{d.endsOn}</span></span>
            </span>
          );
        })}
        <button
          type="button"
          className="btn btn-danger btn-sm"
          onClick={() => onDelete(receipt.id)}
          aria-label={`Delete receipt from ${receipt.storeName}`}
        >
          Delete
        </button>
      </div>
    </li>
  );
}

function StoreKeyBadge({ storeName }: { storeName: string }) {
  const { isDefault } = resolvePolicy(storeName);
  if (!isDefault) return null;
  return <span className="badge badge-info" title="No bundled policy for this store — using the 30-day / 12-month default">default policy</span>;
}

function statusLabel(status: 'open' | 'closing-soon' | 'expired'): string {
  if (status === 'open') return 'open';
  if (status === 'closing-soon') return 'closing soon';
  return 'expired';
}

// ---------------------------------------------------------------- filter bar

function FilterBar({ filter, setFilter }: { filter: ReceiptFilter; setFilter: (f: ReceiptFilter) => void }) {
  return (
    <div className="filter-bar" role="search" aria-label="Search and filter receipts">
      <div className="field">
        <label htmlFor="filter-query">Search</label>
        <input
          id="filter-query"
          className="input"
          type="search"
          placeholder="Store or item…"
          value={filter.query ?? ''}
          onChange={(e) => setFilter({ ...filter, query: e.target.value || undefined })}
        />
      </div>
      <div className="field">
        <label htmlFor="filter-from">Purchased from</label>
        <input
          id="filter-from"
          className="input"
          type="date"
          value={filter.from ?? ''}
          onChange={(e) => setFilter({ ...filter, from: e.target.value || undefined })}
        />
      </div>
      <div className="field">
        <label htmlFor="filter-to">Purchased to</label>
        <input
          id="filter-to"
          className="input"
          type="date"
          value={filter.to ?? ''}
          onChange={(e) => setFilter({ ...filter, to: e.target.value || undefined })}
        />
      </div>
      <div className="field">
        <label htmlFor="filter-status">Status</label>
        <select
          id="filter-status"
          className="select"
          value={filter.status ?? ''}
          onChange={(e) => setFilter({ ...filter, status: (e.target.value || undefined) as ReceiptFilter['status'] })}
        >
          <option value="">Any status</option>
          <option value="open">Open</option>
          <option value="closing-soon">Closing soon</option>
          <option value="expired">Expired</option>
        </select>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- timeline view

function TimelineView({ entries, totalCount, today, filter, setFilter }: {
  entries: ReceiptWithDeadlines[];
  totalCount: number;
  today: string;
  filter: ReceiptFilter;
  setFilter: (f: ReceiptFilter) => void;
}) {
  const timelineEntries = useMemo(() => {
    const rows: Array<{
      id: string;
      receiptId: string;
      storeName: string;
      kind: 'return' | 'warranty';
      endsOn: string;
      status: 'open' | 'closing-soon' | 'expired';
    }> = [];
    for (const entry of entries) {
      for (const d of entry.deadlines) {
        rows.push({
          id: d.id,
          receiptId: entry.receipt.id,
          storeName: entry.receipt.storeName,
          kind: d.kind,
          endsOn: d.endsOn,
          status: deadlineStatus(d.endsOn, today),
        });
      }
    }
    rows.sort((a, b) => {
      const rank = (r: typeof rows[number]) => (r.status === 'expired' ? 1 : 0);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return a.endsOn < b.endsOn ? -1 : a.endsOn > b.endsOn ? 1 : 0;
    });
    return rows;
  }, [entries, today]);

  if (totalCount === 0) {
    return (
      <div className="card">
        <EmptyState
          icon="🗓️"
          title="Your timeline is empty"
          body="Add receipts and their return windows and warranties will show up here, soonest first."
        />
      </div>
    );
  }

  return (
    <section className="stack" aria-label="Deadline timeline">
      <div className="card">
        <div className="card-header">
          <h2>Deadline timeline</h2>
          <span className="hint">Sorted by soonest deadline; expired at the bottom.</span>
        </div>
        <FilterBar filter={filter} setFilter={setFilter} />
        {timelineEntries.length === 0 ? (
          <EmptyState icon="🔍" title="Nothing matches your filters" body="Try clearing the search or date filters." />
        ) : (
          <ol className="timeline">
            {timelineEntries.map((row) => (
              <li key={row.id} className="timeline-item">
                <span className={`timeline-dot timeline-dot-${row.status}`} aria-hidden="true" />
                <div className="timeline-card">
                  <div>
                    <div className="what">{row.storeName} — {row.kind === 'return' ? 'return window' : 'warranty'} ends</div>
                    <div className="when">{row.endsOn}</div>
                  </div>
                  <span className={`badge badge-${row.status}`}>{statusLabel(row.status)}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- add view (slices 1–3)

interface AddReceiptViewProps {
  repo: ReceiptRepository;
  onSaved: () => void;
  onCancel: () => void;
}

function AddReceiptView({ repo, onSaved, onCancel }: AddReceiptViewProps) {
  // Manual entry state (slice 1)
  const [storeName, setStoreName] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [total, setTotal] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Array<{ name: string; price: string }>>([]);
  const [returnDays, setReturnDays] = useState<string>('');
  const [warrantyMonths, setWarrantyMonths] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);

  // OCR state (slices 2–3)
  const [ocrPhase, setOcrPhase] = useState<'idle' | 'running' | 'done' | 'failed'>('idle');
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const policy = useMemo(() => resolvePolicy(storeName || 'unknown'), [storeName]);

  const handleFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setOcrPhase('failed');
      setOcrMessage('That file is not an image. Please pick a photo of the receipt.');
      return;
    }
    setPhotoFile(file);
    setOcrPhase('running');
    setOcrStatus('Starting OCR…');
    setOcrProgress(0);
    setOcrMessage(null);
    setRawText(null);

    const controller = new AbortController();
    abortRef.current = controller;

    const outcome = await runOcr(file, {
      signal: controller.signal,
      onProgress: (p) => {
        setOcrStatus(p.status);
        setOcrProgress(p.progress);
      },
    });

    if (controller.signal.aborted) return;

    if (outcome.kind === 'ok') {
      const parsed = parseReceiptText(outcome.text, todayIso());
      setRawText(outcome.text);
      if (parsed.storeName) setStoreName(parsed.storeName);
      if (parsed.purchaseDate) setPurchaseDate(parsed.purchaseDate);
      if (parsed.total !== undefined) setTotal(String(parsed.total));
      if (parsed.currency) setCurrency(parsed.currency);
      if (parsed.items.length > 0) {
        setItems(parsed.items.map((i) => ({ name: i.name, price: i.price !== undefined ? String(i.price) : '' })));
      }
      setOcrPhase('done');
      setOcrStatus('OCR complete — review and correct anything below, then save.');
    } else if (outcome.kind === 'no-text') {
      setOcrPhase('failed');
      setOcrMessage(`${outcome.message} You can still fill in the form manually.`);
    } else {
      setOcrPhase('failed');
      setOcrMessage(outcome.message);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }, [handleFile]);

  const saveManual = useCallback(async () => {
    setFormError(null);
    const trimmedStore = storeName.trim();
    if (!trimmedStore) {
      setFormError('Store name is required.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
      setFormError('Purchase date must be a valid date.');
      return;
    }
    const totalNum = Number(total);
    if (total === '' || !Number.isFinite(totalNum) || totalNum < 0) {
      setFormError('Total must be a number (0 or more).');
      return;
    }

    const matched = resolvePolicy(trimmedStore);

    const receipt: Omit<Receipt, 'id' | 'createdAt' | 'updatedAt'> = {
      storeName: trimmedStore,
      storeKey: matched.isDefault ? undefined : matched.policy.storeKey,
      purchaseDate,
      total: totalNum,
      currency: currency.trim().toUpperCase() || 'USD',
      notes: notes.trim() || undefined,
    };

    const savedItems: Array<Omit<ReceiptItem, 'id' | 'receiptId'>> = items
      .filter((i) => i.name.trim() !== '')
      .map((i) => ({
        name: i.name.trim(),
        price: i.price === '' ? undefined : Number(i.price),
      }));

    // Deadlines carry the receipt id; compute with the real id up front.
    const realId = newId();
    const realDeadlines = computeDeadlines({
      receiptId: realId,
      storeName: trimmedStore,
      purchaseDate,
      returnDaysOverride: returnDays === '' ? undefined : Number(returnDays),
      warrantyMonthsOverride: warrantyMonths === '' ? undefined : Number(warrantyMonths),
    }).map(({ policyLabel: _policyLabel, id: _id, receiptId: _receiptId, source, ...d }) => ({ ...d, source }));

    let photoBlobKey: string | undefined;
    if (photoFile) {
      const thumbnail = await makeThumbnail(photoFile);
      await repo.savePhoto({
        id: realId,
        blob: photoFile,
        thumbnail: thumbnail ?? photoFile,
        createdAt: new Date().toISOString(),
      });
      photoBlobKey = realId;
    }

    await repo.save({
      receipt: { ...receipt, id: realId, photoBlobKey },
      items: savedItems,
      deadlines: realDeadlines,
    });

    onSaved();
  }, [storeName, purchaseDate, total, currency, notes, items, returnDays, warrantyMonths, photoFile, repo, onSaved]);

  const cancelOcr = useCallback(() => {
    abortRef.current?.abort();
    setOcrPhase('idle');
    setOcrStatus('');
  }, []);

  return (
    <section className="stack" aria-label="Add receipt">
      <div className="card">
        <div className="card-header">
          <h2>Add a receipt</h2>
          <span className="hint">Snap a photo for on-device OCR, or fill it in manually.</span>
        </div>

        {/* OCR capture zone (slice 2) */}
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Upload receipt photo: click or drop an image file"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div className="dz-title">📷 Receipt photo</div>
          <div className="text-sm">Click to choose a photo, or drag &amp; drop it here.<br />OCR runs entirely on this device — the image never leaves your browser.</div>
          <input
            ref={fileInputRef}
            type="file"
            data-testid="ocr-file-input"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = '';
            }}
          />
        </div>

        {ocrPhase === 'running' && (
          <div className="stack" style={{ marginTop: '1rem' }} aria-live="polite">
            <div className="ocr-status">
              <span className="spinner" aria-hidden="true" />
              <span>{ocrStatus}… {Math.round(ocrProgress * 100)}%</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancelOcr}>Cancel</button>
            </div>
            <div className="progress-track" role="progressbar" aria-valuenow={Math.round(ocrProgress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="progress-fill" style={{ width: `${Math.round(ocrProgress * 100)}%` }} />
            </div>
          </div>
        )}

        {ocrPhase === 'done' && (
          <div className="alert alert-info" role="status" style={{ marginTop: '1rem' }}>
            ✓ {ocrStatus}
          </div>
        )}

        {(ocrPhase === 'failed') && ocrMessage && (
          <div className="alert alert-error" role="alert" style={{ marginTop: '1rem' }}>
            {ocrMessage}
          </div>
        )}

        {rawText && ocrPhase === 'done' && (
          <details style={{ marginTop: '1rem' }}>
            <summary className="text-sm muted" style={{ cursor: 'pointer' }}>Show raw OCR text</summary>
            <pre className="mono text-xs" style={{ whiteSpace: 'pre-wrap', background: 'var(--secondary)', padding: '0.75rem', borderRadius: '0.5rem', marginTop: '0.5rem' }}>{rawText}</pre>
          </details>
        )}

        {/* Manual entry form (slice 1) — also the fallback when OCR fails */}
        <form
          className="stack"
          style={{ marginTop: '1.5rem' }}
          onSubmit={(e) => { e.preventDefault(); void saveManual(); }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="f-store">Store *</label>
              <input
                id="f-store"
                className="input"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="e.g. Best Buy"
                required
              />
              <span className="field-hint">
                {storeName.trim()
                  ? policy.isDefault
                    ? `No bundled policy for "${storeName.trim()}" — using default (30-day return, 12-month warranty).`
                    : `Matched policy: ${policy.policy.label} (${policy.policy.returnDays}-day return, ${policy.policy.warrantyMonths}-month warranty).`
                  : 'Type a store name to see the matched policy.'}
              </span>
            </div>
            <div className="field">
              <label htmlFor="f-date">Purchase date *</label>
              <input
                id="f-date"
                className="input"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="f-total">Total *</label>
              <input
                id="f-total"
                className="input"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                placeholder="0.00"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="f-currency">Currency</label>
              <input
                id="f-currency"
                className="input"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                placeholder="USD"
                maxLength={3}
              />
            </div>
            <div className="field">
              <label htmlFor="f-returndays">Return window (days)</label>
              <input
                id="f-returndays"
                className="input"
                type="number"
                min="0"
                value={returnDays}
                onChange={(e) => setReturnDays(e.target.value)}
                placeholder={`Policy default: ${policy.policy.returnDays}`}
              />
            </div>
            <div className="field">
              <label htmlFor="f-warrantymonths">Warranty (months)</label>
              <input
                id="f-warrantymonths"
                className="input"
                type="number"
                min="0"
                value={warrantyMonths}
                onChange={(e) => setWarrantyMonths(e.target.value)}
                placeholder={`Policy default: ${policy.policy.warrantyMonths}`}
              />
            </div>
            <div className="field field-wide">
              <label htmlFor="f-notes">Notes</label>
              <textarea
                id="f-notes"
                className="textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Serial numbers, where you bought it, anything useful…"
              />
            </div>
          </div>

          <fieldset style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)' }}>
            <legend className="text-sm" style={{ fontWeight: 600, padding: '0 var(--space-2)' }}>Items</legend>
            {items.length === 0 && (
              <p className="text-sm muted">No items yet — OCR fills these in automatically when it can.</p>
            )}
            {items.map((item, idx) => (
              <div key={idx} className="row" style={{ marginTop: idx === 0 ? 0 : '0.5rem' }}>
                <input
                  className="input"
                  style={{ flex: 2 }}
                  value={item.name}
                  onChange={(e) => setItems(items.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it)))}
                  placeholder="Item name"
                  aria-label={`Item ${idx + 1} name`}
                />
                <input
                  className="input"
                  style={{ flex: 1 }}
                  type="number"
                  step="0.01"
                  min="0"
                  value={item.price}
                  onChange={(e) => setItems(items.map((it, i) => (i === idx ? { ...it, price: e.target.value } : it)))}
                  placeholder="Price"
                  aria-label={`Item ${idx + 1} price`}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setItems(items.filter((_, i) => i !== idx))}
                  aria-label={`Remove item ${idx + 1}`}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: '0.75rem' }}
              onClick={() => setItems([...items, { name: '', price: '' }])}
            >
              + Add item
            </button>
          </fieldset>

          {formError && (
            <div className="alert alert-error" role="alert">{formError}</div>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" data-testid="save-receipt">Save receipt</button>
          </div>
        </form>
      </div>

      <p className="text-xs muted">
        Deadlines preview: return until{' '}
        <strong>{computeDeadlines({ receiptId: 'preview', storeName: storeName || 'unknown', purchaseDate, returnDaysOverride: returnDays === '' ? undefined : Number(returnDays), warrantyMonthsOverride: warrantyMonths === '' ? undefined : Number(warrantyMonths) }).find((d) => d.kind === 'return')?.endsOn}</strong>
        , warranty until{' '}
        <strong>{computeDeadlines({ receiptId: 'preview', storeName: storeName || 'unknown', purchaseDate, returnDaysOverride: returnDays === '' ? undefined : Number(returnDays), warrantyMonthsOverride: warrantyMonths === '' ? undefined : Number(warrantyMonths) }).find((d) => d.kind === 'warranty')?.endsOn}</strong>.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- shared states

function LoadingState({ label }: { label: string }) {
  return (
    <div className="card" aria-live="polite">
      <div className="ocr-status">
        <span className="spinner" aria-hidden="true" />
        <span>{label}</span>
      </div>
    </div>
  );
}

function EmptyState({ icon, title, body, action }: { icon: string; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">{icon}</span>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}

export type { StorePolicy };