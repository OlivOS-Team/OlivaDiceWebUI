import React from 'react';
import { Bell, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { standalone } from './api';
import { useI18n, type TranslationKey } from './i18n';
import { prefersReducedMotion, useAnimatedPresence, useConfirm } from './ui';

export type NotifyKind = 'info' | 'success' | 'warning' | 'error';
export type NotifyOptions = { kind?: NotifyKind; reveal?: boolean; page?: string };
export type NotifyFunction = (message: string, option?: boolean | NotifyOptions) => void;
export type NotificationEntry = {
  id: string | number;
  time: number;
  kind: NotifyKind;
  message: string;
  page: string;
  read: boolean;
};

type ActiveToast = {
  id: string | number;
  kind: NotifyKind;
  message: string;
  duration: number;
};

type NotificationContextValue = {
  notify: NotifyFunction;
  entries: NotificationEntry[];
  unreadCount: number;
  markAllRead: () => void;
  clearHistory: (confirmedCutoff?: number) => void;
  clearToasts: () => void;
  pageLabels: Record<string, string>;
};

const HISTORY_LIMIT = 200;
const MAX_VISIBLE_TOASTS = 4;
const STORAGE_KEY = `olivadice-${standalone ? 'standalone' : 'official'}-notifications`;
const CLEARED_AT_KEY = `olivadice-${standalone ? 'standalone' : 'official'}-notifications-cleared`;

const VALID_KINDS: ReadonlySet<string> = new Set<NotifyKind>([
  'info',
  'success',
  'warning',
  'error',
]);

const STATUS_COLOR: Record<NotifyKind, string> = {
  info: 'hsl(var(--status-info))',
  success: 'hsl(var(--status-success))',
  warning: 'hsl(var(--status-warning))',
  error: 'hsl(var(--status-error))',
};

const STATUS_BORDER: Record<NotifyKind, string> = {
  info: 'hsl(var(--status-info) / 0.4)',
  success: 'hsl(var(--status-success) / 0.4)',
  warning: 'hsl(var(--status-warning) / 0.45)',
  error: 'hsl(var(--status-error) / 0.5)',
};

const KIND_LABEL_KEY: Record<NotifyKind, TranslationKey> = {
  info: 'toast.kind.info',
  success: 'toast.kind.success',
  warning: 'toast.kind.warn',
  error: 'toast.kind.error',
};

const TAB_ID = Math.random().toString(36).slice(2, 8);
let sequence = 0;

function isNotificationEntry(value: unknown): value is NotificationEntry {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  const validId =
    (typeof item.id === 'number' && Number.isFinite(item.id)) ||
    (typeof item.id === 'string' && item.id.trim().length > 0);
  return (
    validId &&
    typeof item.time === 'number' &&
    Number.isFinite(item.time) &&
    typeof item.kind === 'string' &&
    VALID_KINDS.has(item.kind) &&
    typeof item.message === 'string' &&
    item.message.trim().length > 0 &&
    typeof item.page === 'string' &&
    typeof item.read === 'boolean'
  );
}

function readClearedAt(): number {
  try {
    const raw = localStorage.getItem(CLEARED_AT_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeClearedAt(timestamp: number): void {
  try {
    const next = String(timestamp);
    if (localStorage.getItem(CLEARED_AT_KEY) !== next) {
      localStorage.setItem(CLEARED_AT_KEY, next);
    }
  } catch {
    /* Official plugin frames may have an opaque origin. */
  }
}

function readStoredNotifications(): NotificationEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isNotificationEntry);
  } catch {
    return [];
  }
}

function writeNotificationsIfChanged(entries: NotificationEntry[]): void {
  try {
    const serialized = JSON.stringify(entries);
    if (localStorage.getItem(STORAGE_KEY) !== serialized) {
      localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    /* Official plugin frames may have an opaque origin. */
  }
}

function mergeNotifications(
  base: NotificationEntry[],
  incoming: NotificationEntry[],
  cutoff: number,
): NotificationEntry[] {
  const byId = new Map<string | number, NotificationEntry>();
  for (const list of [base, incoming]) {
    for (const item of list) {
      if (item.time <= cutoff) continue;
      const existing = byId.get(item.id);
      if (existing) {
        byId.set(item.id, { ...existing, read: existing.read || item.read });
      } else {
        byId.set(item.id, item);
      }
    }
  }
  const merged = Array.from(byId.values()).sort(
    (a, b) => a.time - b.time || String(a.id).localeCompare(String(b.id)),
  );
  return merged.slice(-HISTORY_LIMIT);
}

function formatEntryTime(time: number, locale: string): string {
  try {
    return new Date(time).toLocaleString(locale, { hour12: false });
  } catch {
    return new Date(time).toISOString();
  }
}

const NotificationContext = React.createContext<NotificationContextValue | null>(null);

function ToastItem({
  toast,
  closing,
  onClose,
}: {
  toast: ActiveToast;
  closing: boolean;
  onClose: (id: string | number) => void;
}) {
  const { t, translateText } = useI18n();
  const mountedRef = React.useRef(true);
  const hoveredRef = React.useRef(false);
  const focusedRef = React.useRef(false);
  const timerRef = React.useRef<number | null>(null);
  const startedAtRef = React.useRef(0);
  const remainingRef = React.useRef(toast.duration);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = React.useCallback(() => {
    if (
      !mountedRef.current ||
      hoveredRef.current ||
      focusedRef.current ||
      timerRef.current !== null
    ) {
      return;
    }
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        if (mountedRef.current) onCloseRef.current(toast.id);
      },
      Math.max(0, remainingRef.current),
    );
  }, [toast.id]);

  const pauseTimer = React.useCallback(() => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
  }, []);

  React.useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  React.useEffect(() => {
    remainingRef.current = toast.duration;
    startTimer();
    return clearTimer;
  }, [toast.id, toast.duration, startTimer, clearTimer]);

  const handleClose = () => {
    clearTimer();
    onClose(toast.id);
  };

  const borderColor = STATUS_BORDER[toast.kind];
  const statusColor = STATUS_COLOR[toast.kind];

  return (
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      style={{ borderColor }}
      onMouseEnter={() => {
        hoveredRef.current = true;
        pauseTimer();
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
        if (!focusedRef.current) startTimer();
      }}
      onFocus={() => {
        focusedRef.current = true;
        pauseTimer();
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          focusedRef.current = false;
          if (!hoveredRef.current) startTimer();
        }
      }}
      className={cn(
        'pointer-events-auto flex items-start gap-2.5 rounded-lg border ' +
          'bg-card px-3 py-2.5 text-foreground',
        closing ? 'od-toast-out' : 'animate-toast-in',
      )}
    >
      <div className="min-w-0 flex-1">
        <span
          className="block font-mono text-[11px] font-semibold uppercase leading-none tracking-wider"
          style={{ color: statusColor }}
        >
          {t(KIND_LABEL_KEY[toast.kind])}
        </span>
        <p className="mt-1.5 break-words whitespace-pre-line text-xs leading-5 text-foreground sm:text-sm">
          {translateText(toast.message)}
        </p>
      </div>
      <button
        type="button"
        aria-label={t('toast.closeAria')}
        onClick={handleClose}
        className={
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground ' +
          'transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none ' +
          'focus-visible:ring-2 focus-visible:ring-ring sm:h-6 sm:w-6'
        }
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function NotificationProvider({
  children,
  currentPage,
  pageLabels,
}: {
  children: React.ReactNode;
  currentPage: string;
  pageLabels: Record<string, string>;
}) {
  const initialRef = React.useRef<{ cutoff: number; entries: NotificationEntry[] } | null>(null);
  if (initialRef.current === null) {
    const cutoff = readClearedAt();
    initialRef.current = {
      cutoff,
      entries: mergeNotifications([], readStoredNotifications(), cutoff),
    };
  }

  const [entries, setEntries] = React.useState<NotificationEntry[]>(
    () => initialRef.current?.entries ?? [],
  );
  const [toasts, setToasts] = React.useState<ActiveToast[]>([]);
  const [exitingToastIds, setExitingToastIds] = React.useState<Set<string | number>>(
    () => new Set(),
  );
  const toastExitTimersRef = React.useRef<Map<string | number, number>>(new Map());
  const entriesRef = React.useRef<NotificationEntry[]>(entries);
  const clearedAtRef = React.useRef<number>(initialRef.current.cutoff);
  const currentPageRef = React.useRef<string>(currentPage);
  currentPageRef.current = currentPage;

  React.useEffect(
    () => () => {
      for (const timer of toastExitTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastExitTimersRef.current.clear();
    },
    [],
  );

  const dismissToast = React.useCallback((id: string | number) => {
    if (prefersReducedMotion() || document.hidden) {
      const existing = toastExitTimersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
        toastExitTimersRef.current.delete(id);
      }
      setExitingToastIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setToasts(prev => prev.filter(item => item.id !== id));
      return;
    }
    if (toastExitTimersRef.current.has(id)) return;
    setExitingToastIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const timer = window.setTimeout(() => {
      toastExitTimersRef.current.delete(id);
      setExitingToastIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setToasts(prev => prev.filter(item => item.id !== id));
    }, 176);
    toastExitTimersRef.current.set(id, timer);
  }, []);

  const clearToasts = React.useCallback(() => {
    for (const timer of toastExitTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    toastExitTimersRef.current.clear();
    setExitingToastIds(new Set());
    setToasts([]);
  }, []);

  const notify = React.useCallback<NotifyFunction>((message, option) => {
    if (!message || !message.trim()) return;
    const text = message.trim();
    let kind: NotifyKind = 'info';
    let reveal = false;
    let page = currentPageRef.current;

    if (typeof option === 'boolean') {
      kind = option ? 'error' : 'info';
    } else if (option && typeof option === 'object') {
      kind = option.kind ?? 'info';
      reveal = option.reveal ?? false;
      page = option.page ?? currentPageRef.current;
    }

    const storedCutoff = readClearedAt();
    const cutoff = Math.max(clearedAtRef.current, storedCutoff);
    clearedAtRef.current = cutoff;

    const now = Date.now();
    const time = Math.max(now, cutoff + 1);
    const id = `${time}-${TAB_ID}-${++sequence}`;
    const entry: NotificationEntry = {
      id,
      time,
      kind,
      message: text,
      page,
      read: false,
    };

    const merged = mergeNotifications(
      readStoredNotifications(),
      [...entriesRef.current, entry],
      cutoff,
    );
    entriesRef.current = merged;
    if (cutoff > storedCutoff) writeClearedAt(cutoff);
    writeNotificationsIfChanged(merged);
    setEntries(merged);

    const duration = reveal ? 10000 : kind === 'error' ? 8000 : 5000;
    setToasts(prev => [...prev, { id, kind, message: text, duration }].slice(-MAX_VISIBLE_TOASTS));
  }, []);

  const markAllRead = React.useCallback(() => {
    const storedCutoff = readClearedAt();
    const cutoff = Math.max(clearedAtRef.current, storedCutoff);
    clearedAtRef.current = cutoff;

    const localRead = entriesRef.current.map(item => (item.read ? item : { ...item, read: true }));
    const storedRead = readStoredNotifications().map(item =>
      item.read ? item : { ...item, read: true },
    );
    const merged = mergeNotifications(storedRead, localRead, cutoff);
    entriesRef.current = merged;
    if (cutoff > storedCutoff) writeClearedAt(cutoff);
    writeNotificationsIfChanged(merged);
    setEntries(merged);
  }, []);

  const clearHistory = React.useCallback((confirmedCutoff?: number) => {
    const storedCutoff = readClearedAt();
    if (confirmedCutoff !== undefined) {
      const cutoff = Math.max(confirmedCutoff, clearedAtRef.current, storedCutoff);
      const merged = mergeNotifications(readStoredNotifications(), entriesRef.current, cutoff);
      clearedAtRef.current = cutoff;
      entriesRef.current = merged;
      writeClearedAt(cutoff);
      writeNotificationsIfChanged(merged);
      setEntries(merged);
      return;
    }
    const latestLocal = entriesRef.current.reduce((max, item) => Math.max(max, item.time), 0);
    const latestStored = readStoredNotifications().reduce(
      (max, item) => Math.max(max, item.time),
      0,
    );
    const cutoff = Math.max(
      Date.now(),
      clearedAtRef.current,
      storedCutoff,
      latestLocal,
      latestStored,
    );
    clearedAtRef.current = cutoff;
    entriesRef.current = [];
    writeClearedAt(cutoff);
    writeNotificationsIfChanged([]);
    setEntries([]);
  }, []);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      try {
        if (event.storageArea && event.storageArea !== window.localStorage) return;
      } catch {
        return;
      }
      if (event.key === null) {
        const storedCutoff = readClearedAt();
        const storedEntries = mergeNotifications([], readStoredNotifications(), storedCutoff);
        clearedAtRef.current = storedCutoff;
        entriesRef.current = storedEntries;
        setEntries(storedEntries);
        return;
      }
      if (event.key !== STORAGE_KEY && event.key !== CLEARED_AT_KEY) return;

      const storedCutoff = readClearedAt();
      const cutoff = Math.max(clearedAtRef.current, storedCutoff);
      clearedAtRef.current = cutoff;

      const storedEntries = readStoredNotifications();
      const merged = mergeNotifications(storedEntries, entriesRef.current, cutoff);
      entriesRef.current = merged;
      if (cutoff > storedCutoff) writeClearedAt(cutoff);
      writeNotificationsIfChanged(merged);
      setEntries(merged);
    };

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const unreadCount = React.useMemo(
    () => entries.reduce((count, item) => count + (item.read ? 0 : 1), 0),
    [entries],
  );

  const value = React.useMemo<NotificationContextValue>(
    () => ({
      notify,
      entries,
      unreadCount,
      markAllRead,
      clearHistory,
      clearToasts,
      pageLabels,
    }),
    [notify, entries, unreadCount, markAllRead, clearHistory, clearToasts, pageLabels],
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <div
        id="toast-stack"
        className={
          'pointer-events-none fixed right-3 bottom-3 left-3 z-[90] flex flex-col gap-2 ' +
          'sm:right-6 sm:bottom-6 sm:left-auto sm:w-[380px]'
        }
      >
        {toasts.map(toast => (
          <ToastItem
            key={toast.id}
            toast={toast}
            closing={exitingToastIds.has(toast.id)}
            onClose={dismissToast}
          />
        ))}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = React.useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within NotificationProvider');
  }
  const { notify, entries, unreadCount, markAllRead, clearHistory, clearToasts } = context;
  return { notify, entries, unreadCount, markAllRead, clearHistory, clearToasts };
}

export function NotificationBell({ className }: { className?: string }) {
  const context = React.useContext(NotificationContext);
  if (!context) {
    throw new Error('NotificationBell must be used within NotificationProvider');
  }

  const { entries, unreadCount, markAllRead, clearHistory, pageLabels } = context;
  const { t, locale, translateText } = useI18n();
  const confirm = useConfirm();
  const [open, setOpen] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const clearTimerRef = React.useRef<number | null>(null);
  const panelPresence = useAnimatedPresence(open, 140);
  const [badgeAnim, setBadgeAnim] = React.useState<'pop' | 'bump' | ''>('');
  const prevUnreadRef = React.useRef(unreadCount);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const confirmingRef = React.useRef(false);

  React.useEffect(
    () => () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
    },
    [],
  );

  React.useEffect(() => {
    const prev = prevUnreadRef.current;
    prevUnreadRef.current = unreadCount;
    if (unreadCount === 0 || prefersReducedMotion()) {
      setBadgeAnim('');
      return;
    }
    if (prev === 0 && unreadCount > 0) setBadgeAnim('pop');
    else if (prev !== unreadCount) setBadgeAnim('bump');
    else return;
    const timer = window.setTimeout(() => setBadgeAnim(''), 220);
    return () => window.clearTimeout(timer);
  }, [unreadCount]);

  React.useEffect(() => {
    if (open && unreadCount > 0) {
      markAllRead();
    }
  }, [open, unreadCount, markAllRead]);

  React.useEffect(() => {
    if (!open) return;

    const hasOpenModal = () =>
      confirmingRef.current ||
      Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));

    const onPointerDown = (event: PointerEvent) => {
      if (hasOpenModal()) return;
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || hasOpenModal()) return;
      setOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const orderedEntries = React.useMemo(() => [...entries].reverse(), [entries]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) markAllRead();
  };

  const handleClear = async () => {
    if (entries.length === 0 || clearing) return;
    confirmingRef.current = true;
    try {
      const confirmed = await confirm(t('notifications.clearConfirm'), {
        confirmLabel: t('action.clear'),
        destructive: true,
      });
      if (!confirmed) return;
      const latestLocal = entries.reduce((max, item) => Math.max(max, item.time), 0);
      const confirmedCutoff = Math.max(Date.now(), latestLocal);
      if (prefersReducedMotion() || document.hidden) {
        clearHistory(confirmedCutoff);
        return;
      }
      setClearing(true);
      if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = window.setTimeout(() => {
        clearTimerRef.current = null;
        clearHistory(confirmedCutoff);
        setClearing(false);
      }, 180);
    } finally {
      confirmingRef.current = false;
    }
  };

  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const bellAria =
    unreadCount > 0
      ? t('notifications.bellUnreadAria', { count: unreadCount })
      : t('notifications.bellTitle');

  return (
    <div
      ref={rootRef}
      className={cn('relative inline-flex', className)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={bellAria}
        title={t('notifications.bellTitle')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={handleToggle}
        className={cn(
          'relative inline-flex h-8 w-7 items-center justify-center rounded-sm border ' +
            'border-transparent text-foreground transition-colors hover:border-border ' +
            'hover:bg-accent focus-visible:outline-none focus-visible:ring-2 ' +
            'focus-visible:ring-ring sm:h-9 sm:w-9',
          open && 'border-border bg-accent',
        )}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-0 right-0 flex h-4 min-w-[16px] ' +
                'items-center justify-center rounded-[2px] bg-primary px-1 font-mono ' +
                'text-[10px] font-semibold leading-none tabular-nums text-primary-foreground',
              badgeAnim === 'pop' && 'od-badge-pop',
              badgeAnim === 'bump' && 'od-badge-bump',
            )}
          >
            {badgeText}
          </span>
        )}
      </button>
      {panelPresence.rendered && (
        <div
          role="dialog"
          aria-label={t('notifications.title')}
          className={cn(
            'fixed inset-x-3 top-14 z-[80] flex max-h-[75dvh] flex-col overflow-hidden ' +
              'rounded-lg border border-border bg-card text-card-foreground sm:absolute ' +
              'sm:inset-x-auto sm:top-full sm:right-0 sm:mt-1 sm:w-96',
            panelPresence.closing ? 'od-menu-exit' : 'od-menu-enter',
          )}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border bg-bar px-3 py-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-xs font-semibold text-bar-foreground sm:text-sm">
                {t('notifications.title')}
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {t('notifications.count', { shown: entries.length, limit: HISTORY_LIMIT })}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={entries.length === 0 || clearing}
                onClick={() => void handleClear()}
                className={
                  'inline-flex h-7 items-center rounded-sm border border-border bg-card px-2 ' +
                  'text-xs font-medium text-foreground transition-colors ' +
                  'hover:border-destructive/50 hover:text-destructive ' +
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                  'disabled:pointer-events-none disabled:opacity-40'
                }
              >
                {t('notifications.clear')}
              </button>
              <button
                type="button"
                aria-label={t('action.close')}
                title={t('action.close')}
                onClick={() => setOpen(false)}
                className={
                  'inline-flex h-7 w-7 items-center justify-center rounded-sm ' +
                  'text-muted-foreground transition-colors hover:bg-accent ' +
                  'hover:text-foreground focus-visible:outline-none ' +
                  'focus-visible:ring-2 focus-visible:ring-ring'
                }
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div
            className={cn(
              'min-h-0 flex-1 overflow-y-auto divide-y divide-border',
              clearing && 'od-notifications-clearing',
            )}
          >
            {orderedEntries.length === 0 ? (
              <div className="od-state-enter px-4 py-10 text-center text-xs text-muted-foreground">
                {t('notifications.empty')}
              </div>
            ) : (
              orderedEntries.map(entry => {
                const statusColor = STATUS_COLOR[entry.kind];
                const pageLabel = Object.prototype.hasOwnProperty.call(pageLabels, entry.page)
                  ? pageLabels[entry.page]
                  : '';
                return (
                  <div
                    key={entry.id}
                    className="px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="shrink-0 font-mono text-[11px] font-semibold uppercase leading-none tracking-wider"
                          style={{ color: statusColor }}
                        >
                          {t(KIND_LABEL_KEY[entry.kind])}
                        </span>
                        {pageLabel && (
                          <span className="truncate text-[11px] leading-none text-muted-foreground">
                            {pageLabel}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatEntryTime(entry.time, locale)}
                      </span>
                    </div>
                    <p className="mt-1.5 break-words whitespace-pre-line text-xs leading-5 text-foreground">
                      {translateText(entry.message)}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
