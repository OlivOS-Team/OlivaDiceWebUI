import React from 'react';
import { Check, ChevronDown, Globe, LoaderCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { LANGUAGE_META, LANGUAGES, useI18n } from './i18n';

export type ConfirmOptions = { title?: string; confirmLabel?: string; destructive?: boolean };
type ConfirmRequest = ConfirmOptions & { message: string; resolve: (confirmed: boolean) => void };
export type ConfirmFunction = (message: string, options?: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = React.createContext<ConfirmFunction | null>(null);

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

/**
 * Keeps a popup or modal mounted briefly while its exit animation plays.
 * Skips waiting when reduced motion is enabled or the tab is hidden.
 */
export function useAnimatedPresence(open: boolean, durationMs = 140) {
  const [rendered, setRendered] = React.useState(open);
  const [closing, setClosing] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    if (prefersReducedMotion() || document.hidden || durationMs <= 0) {
      setClosing(false);
      setRendered(false);
      return;
    }
    setClosing(true);
    const timer = window.setTimeout(() => {
      setClosing(false);
      setRendered(false);
    }, durationMs + 16);
    return () => window.clearTimeout(timer);
  }, [open, rendered, durationMs]);

  return { rendered: open || rendered, closing: !open && closing };
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), ' +
  'select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [request, setRequest] = React.useState<ConfirmRequest | null>(null);
  const [displayRequest, setDisplayRequest] = React.useState<ConfirmRequest | null>(null);
  const requestRef = React.useRef<ConfirmRequest | null>(null);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);
  const cancelBtnRef = React.useRef<HTMLButtonElement>(null);
  const confirmBtnRef = React.useRef<HTMLButtonElement>(null);
  const dialogPresence = useAnimatedPresence(Boolean(request), 140);

  React.useEffect(() => {
    if (request) setDisplayRequest(request);
  }, [request]);

  const activeRequest = request ?? (dialogPresence.rendered ? displayRequest : null);

  const confirm = React.useCallback<ConfirmFunction>(
    (message, options = {}) =>
      new Promise(resolve => {
        const previous = requestRef.current;
        if (previous) {
          previous.resolve(false);
        } else {
          previousFocusRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }
        const next: ConfirmRequest = { message, resolve, ...options };
        requestRef.current = next;
        setRequest(next);
      }),
    [],
  );

  const close = React.useCallback((confirmed: boolean) => {
    const current = requestRef.current;
    if (!current) return;
    requestRef.current = null;
    setRequest(null);
    const previousFocus = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    current.resolve(confirmed);
  }, []);

  React.useEffect(
    () => () => {
      const current = requestRef.current;
      if (current) {
        requestRef.current = null;
        current.resolve(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    if (!request) return;
    const target = request.destructive ? cancelBtnRef.current : confirmBtnRef.current;
    target?.focus();
  }, [request]);

  React.useEffect(() => {
    if (!request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false);
        return;
      }
      if (event.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter(el => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || !container.contains(active) || active === first) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || !container.contains(active) || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [request, close]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {dialogPresence.rendered && activeRequest && (
        <div
          aria-hidden={dialogPresence.closing || undefined}
          className={cn(
            'fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4',
            dialogPresence.closing ? 'od-dialog-backdrop-out' : 'od-dialog-backdrop-in',
          )}
          onPointerDown={event => {
            if (!dialogPresence.closing && event.target === event.currentTarget) close(false);
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-message"
            className={cn(
              'flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-lg ' +
                'border border-border bg-card text-card-foreground',
              dialogPresence.closing ? 'od-dialog-out' : 'od-dialog-in',
            )}
          >
            <div className="border-b border-border bg-bar px-4 py-2.5">
              <h2
                id="confirm-title"
                className={cn(
                  'text-sm font-semibold tracking-tight',
                  activeRequest.destructive ? 'text-destructive' : 'text-bar-foreground',
                )}
              >
                {activeRequest.title || t('confirm.title')}
              </h2>
            </div>
            <div className="overflow-y-auto p-4 sm:p-5">
              <p
                id="confirm-message"
                className="break-words whitespace-pre-line text-sm leading-6 text-muted-foreground"
              >
                {activeRequest.message}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-border bg-bar/50 px-4 py-3">
              <Button
                ref={cancelBtnRef}
                variant="outline"
                autoFocus={Boolean(activeRequest.destructive)}
                disabled={dialogPresence.closing}
                onClick={() => close(false)}
              >
                {t('confirm.cancel')}
              </Button>
              <Button
                ref={confirmBtnRef}
                variant={activeRequest.destructive ? 'destructive' : 'default'}
                autoFocus={!activeRequest.destructive}
                disabled={dialogPresence.closing}
                onClick={() => close(true)}
              >
                {activeRequest.confirmLabel || t('confirm.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFunction {
  const confirm = React.useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm must be used within ConfirmProvider');
  return confirm;
}

export function scrollIntoViewOnMobile(target: HTMLElement | null) {
  if (typeof window === 'undefined' || window.innerWidth >= 1024 || !target) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  });
}

export function PanelBar({
  title,
  meta,
  action,
  className,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 border-b border-border bg-bar px-3 py-2',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="min-w-0 break-words text-sm font-semibold text-bar-foreground">{title}</div>
        {meta && (
          <div className="min-w-0 break-words font-mono text-xs tabular-nums text-muted-foreground">
            {meta}
          </div>
        )}
      </div>
      {action && <div className="flex max-w-full shrink-0 items-center gap-1.5">{action}</div>}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
  className,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <label
      className={cn(
        'inline-flex select-none items-center gap-2 text-sm text-foreground',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
    >
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={event => onChange(event.target.checked)}
      />
      <span
        aria-hidden="true"
        className={
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-input ' +
          'bg-background transition-colors peer-checked:border-primary peer-checked:bg-primary ' +
          'peer-focus-visible:ring-2 peer-focus-visible:ring-ring'
        }
      >
        {checked && <Check className="h-3 w-3 text-primary-foreground" />}
      </span>
      {label !== undefined && label !== null && label !== false && (
        <span className="min-w-0 leading-tight">{label}</span>
      )}
    </label>
  );
}

export function LanguageMenu({
  align = 'right',
  placement = 'bottom',
  mobileFixed = false,
  className,
}: {
  align?: 'left' | 'right';
  placement?: 'top' | 'bottom';
  mobileFixed?: boolean;
  className?: string;
}) {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const menuPresence = useAnimatedPresence(open, 140);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const hasOpenModal = () =>
      Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
    const onPointerDown = (event: PointerEvent) => {
      if (hasOpenModal()) return;
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !hasOpenModal()) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={cn('relative inline-flex', className)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={t('shell.lang.label')}
        title={t('shell.lang.label')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={cn(
          'inline-flex h-8 items-center gap-1 rounded-sm border border-transparent px-1.5 ' +
            'font-mono text-xs font-medium text-foreground transition-colors ' +
            'hover:border-border hover:bg-accent focus-visible:outline-none ' +
            'focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:px-2.5',
          open && 'border-border bg-accent',
        )}
      >
        <Globe className="h-3.5 w-3.5 shrink-0" />
        <span>{LANGUAGE_META[lang].short}</span>
      </button>
      {menuPresence.rendered && (
        <div
          role="menu"
          aria-label={t('shell.lang.label')}
          className={cn(
            'z-50 min-w-[9rem] max-w-[calc(100vw-1.5rem)] rounded-lg border border-border ' +
              'bg-popover p-1 text-popover-foreground',
            placement === 'top'
              ? menuPresence.closing
                ? 'od-menu-exit-up'
                : 'od-menu-enter-up'
              : menuPresence.closing
                ? 'od-menu-exit'
                : 'od-menu-enter',
            mobileFixed && placement === 'bottom'
              ? cn(
                  'fixed top-14 sm:absolute sm:top-full sm:mt-1',
                  align === 'right' ? 'right-3 sm:right-0' : 'left-3 sm:left-0',
                )
              : cn(
                  'absolute',
                  placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1',
                  align === 'right' ? 'right-0' : 'left-0',
                ),
          )}
        >
          {LANGUAGES.map(code => {
            const active = code === lang;
            return (
              <button
                key={code}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  setLang(code);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-sm ' +
                    'px-2.5 py-1.5 text-left text-xs transition-colors sm:text-sm',
                  active
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'hover:bg-accent/70 hover:text-accent-foreground',
                )}
              >
                <span>{LANGUAGE_META[code].label}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-foreground" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const INLINE_ALERT_STYLE: Record<'info' | 'warning' | 'error', React.CSSProperties> = {
  info: {
    borderColor: 'hsl(var(--status-info) / 0.4)',
    backgroundColor: 'hsl(var(--status-info) / 0.06)',
  },
  warning: {
    borderColor: 'hsl(var(--status-warning) / 0.45)',
    backgroundColor: 'hsl(var(--status-warning) / 0.08)',
  },
  error: {
    borderColor: 'hsl(var(--status-error) / 0.45)',
    backgroundColor: 'hsl(var(--status-error) / 0.08)',
  },
};

export function InlineAlert({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'error';
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      style={INLINE_ALERT_STYLE[tone]}
      className={cn(
        'od-state-enter rounded-lg border px-3 py-2.5 text-xs leading-6 text-foreground sm:text-sm',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        className="rounded-sm bg-card pl-9"
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

export function Empty({
  title,
  detail,
  className,
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'od-state-enter flex min-h-40 flex-col items-center justify-center rounded-lg border ' +
          'border-dashed border-border bg-card/50 px-6 py-8 text-center',
        className,
      )}
    >
      <p className="text-sm font-medium text-foreground">{title}</p>
      {detail && <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">{detail}</p>}
    </div>
  );
}

export function Busy({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        'od-shell-enter flex min-h-40 items-center justify-center gap-2 font-mono text-xs text-muted-foreground',
        className,
      )}
    >
      <LoaderCircle className="h-4 w-4 animate-spin text-primary" />
      <span>{t('common.loading')}</span>
    </div>
  );
}

export function SectionTitle({
  title,
  description,
  action,
  meta,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-col gap-2 border-b border-border pb-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 sm:basis-[240px]">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="break-words text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {title}
          </h2>
          {meta && (
            <span className="min-w-0 break-words font-mono text-xs tabular-nums text-muted-foreground">
              {meta}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-0.5 break-words text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      {action && <div className="max-w-full shrink-0">{action}</div>}
    </div>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };

/**
 * A dropdown drawn by the page instead of the operating system.
 *
 * A native <select> renders its popup with the platform's own theme and colours, which
 * looks foreign inside this panel. This keeps the trigger and the option list in the
 * same visual language as the rest of the UI while still supporting keyboard use.
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  size = 'md',
  className = '',
  placeholder,
  placement = 'bottom',
  align = 'left',
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
  placeholder?: string;
  placement?: 'top' | 'bottom';
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = React.useState(false);
  const menuPresence = useAnimatedPresence(open, 140);
  const [active, setActive] = React.useState(-1);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const current = options.find(option => option.value === value);
  const height = size === 'sm' ? 'h-8 gap-1 px-2 text-xs' : 'h-9 gap-2 px-3 text-sm';

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const commit = (next: string) => {
    setOpen(false);
    triggerRef.current?.focus();
    if (next !== value) onChange(next);
  };

  const stepActive = (from: number, step: 1 | -1) => {
    let index = from < 0 ? (step > 0 ? -1 : 0) : from;
    for (let hop = 0; hop < options.length; hop += 1) {
      index = (index + step + options.length) % options.length;
      if (!options[index]?.disabled) return index;
    }
    return -1;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (!open) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        setActive(options.findIndex(option => option.value === value));
        setOpen(true);
        return;
      }
      const option = options[active];
      if (option && !option.disabled) commit(option.value);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (options.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!open) {
        const selected = options.findIndex(option => option.value === value);
        setActive(selected >= 0 ? selected : stepActive(-1, step));
        setOpen(true);
        return;
      }
      setActive(stepActive(active, step));
    }
  };

  return (
    <div
      ref={rootRef}
      onKeyDown={onKeyDown}
      className={cn('relative min-w-0', className)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          setActive(options.findIndex(option => option.value === value));
          setOpen(currentOpen => !currentOpen);
        }}
        className={cn(
          'flex w-full items-center justify-between rounded-sm border border-border ' +
            'bg-card text-left font-medium text-foreground outline-none transition-colors ' +
            'hover:border-primary/50 hover:bg-accent focus-visible:border-ring ' +
            'focus-visible:ring-1 focus-visible:ring-ring',
          height,
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !current && 'text-muted-foreground')}>
          {current?.label ?? placeholder ?? ''}
        </span>
        <ChevronDown
          className={cn('od-chevron h-4 w-4 shrink-0 text-muted-foreground', open && 'rotate-180')}
        />
      </button>
      {menuPresence.rendered && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={cn(
            'absolute z-50 max-h-64 w-max min-w-full max-w-[calc(100vw-2rem)] overflow-y-auto ' +
              'rounded-lg border border-border bg-popover p-1 text-popover-foreground',
            placement === 'top'
              ? menuPresence.closing
                ? 'od-menu-exit-up'
                : 'od-menu-enter-up'
              : menuPresence.closing
                ? 'od-menu-exit'
                : 'od-menu-enter',
            align === 'right' ? 'right-0' : 'left-0',
            placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1',
          )}
        >
          {options.map((option, index) => (
            <button
              type="button"
              tabIndex={-1}
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              onMouseEnter={() => setActive(index)}
              onClick={() => {
                if (!option.disabled) commit(option.value);
              }}
              className={cn(
                'flex w-full cursor-pointer items-center justify-between gap-3 rounded-sm ' +
                  'px-2.5 py-1.5 text-left text-sm transition-colors',
                option.disabled
                  ? 'cursor-not-allowed opacity-50'
                  : index === active
                    ? 'bg-accent text-accent-foreground'
                    : '',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value && (
                <Check className="h-4 w-4 shrink-0 text-accent-foreground" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const DEFAULT_PAGE_SIZE = 100;

function buildPageChoices(currentPage: number, pageCount: number): number[] {
  if (pageCount <= 500) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }
  const set = new Set<number>();
  for (let i = 1; i <= 20; i += 1) set.add(i);
  for (
    let i = Math.max(1, currentPage - 100);
    i <= Math.min(pageCount, currentPage + 100);
    i += 1
  ) {
    set.add(i);
  }
  for (let i = Math.max(1, pageCount - 19); i <= pageCount; i += 1) set.add(i);
  return Array.from(set).sort((a, b) => a - b);
}

export function PaginationBar({
  page,
  pageCount,
  total,
  pageSize = DEFAULT_PAGE_SIZE,
  disabled = false,
  ariaLabel,
  className,
  onPageChange,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize?: number;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onPageChange: (nextPage: number) => boolean | void | Promise<boolean | void>;
}) {
  const { t } = useI18n();
  const safePageCount = Math.max(1, pageCount);
  const currentPage = Math.min(Math.max(1, page), safePageCount);
  const [draft, setDraft] = React.useState(String(currentPage));
  const [open, setOpen] = React.useState(false);
  const menuPresence = useAnimatedPresence(open, 140);
  const controlsRef = React.useRef<HTMLDivElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const activeOptionRef = React.useRef<HTMLButtonElement>(null);
  const currentPageRef = React.useRef(currentPage);
  const mountedRef = React.useRef(true);
  currentPageRef.current = currentPage;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    setDraft(String(currentPage));
  }, [currentPage]);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  React.useEffect(() => {
    if (open) {
      activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [open]);

  const jumpTo = (target: number) => {
    const clamped = Math.min(Math.max(1, target), safePageCount);
    setOpen(false);
    setDraft(String(clamped));
    if (disabled || clamped === currentPage) return;
    const result = onPageChange(clamped);
    if (result && typeof (result as Promise<boolean | void>).then === 'function') {
      void (result as Promise<boolean | void>).then(accepted => {
        if (mountedRef.current && accepted === false) {
          setDraft(String(currentPageRef.current));
        }
      });
    } else if (result === false) {
      setDraft(String(currentPage));
    }
  };

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (!/^\d+$/.test(trimmed)) {
      setDraft(String(currentPage));
      return;
    }
    jumpTo(Number(trimmed));
  };

  const digits = Math.min(6, Math.max(2, String(safePageCount).length));
  const choices = React.useMemo(
    () => (menuPresence.rendered ? buildPageChoices(currentPage, safePageCount) : []),
    [menuPresence.rendered, currentPage, safePageCount],
  );

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 border-t border-border ' +
          'bg-bar/40 px-3 py-2 text-xs text-muted-foreground',
        className,
      )}
    >
      <span className="font-mono tabular-nums">
        {total
          ? `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, total)}`
          : '0'}{' '}
        / {total}
      </span>
      <div
        ref={controlsRef}
        className="flex flex-wrap items-center gap-1.5"
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || currentPage <= 1}
          onClick={() => jumpTo(currentPage - 1)}
        >
          {t('common.prevPage')}
        </Button>
        <div className="inline-flex items-center gap-1.5">
          <div
            ref={rootRef}
            className={cn(
              'relative inline-flex h-8 items-center rounded-sm border border-border bg-card ' +
                'transition-colors focus-within:border-ring focus-within:ring-1 ' +
                'focus-within:ring-ring',
              disabled && 'opacity-50',
            )}
          >
            <input
              type="text"
              inputMode="numeric"
              aria-label={ariaLabel || t('common.pageInputAria')}
              disabled={disabled}
              value={draft}
              style={{ width: `${digits + 1.8}ch` }}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setDraft(event.target.value.replace(/\D/g, ''))}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitDraft();
                  event.currentTarget.blur();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setDraft(String(currentPage));
                  setOpen(false);
                  event.currentTarget.blur();
                }
              }}
              onBlur={event => {
                if (!controlsRef.current?.contains(event.relatedTarget as Node)) {
                  commitDraft();
                }
              }}
              className={
                'h-full bg-transparent px-1.5 text-center font-mono text-base tabular-nums ' +
                'text-foreground outline-none sm:text-xs'
              }
            />
            <button
              type="button"
              aria-label={t('common.pageSelectAria')}
              aria-haspopup="listbox"
              aria-expanded={open}
              disabled={disabled || safePageCount <= 1}
              onClick={() => setOpen(current => !current)}
              className={
                'flex h-full items-center justify-center border-l border-border/70 px-1.5 ' +
                'text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ' +
                'disabled:pointer-events-none disabled:opacity-40'
              }
            >
              <ChevronDown
                className={cn('od-chevron h-3.5 w-3.5 shrink-0', open && 'rotate-180')}
              />
            </button>
            {menuPresence.rendered && (
              <div
                role="listbox"
                aria-label={ariaLabel || t('common.pageSelectAria')}
                className={cn(
                  'absolute bottom-full right-0 z-50 mb-1 max-h-56 min-w-[4.5rem] ' +
                    'overflow-y-auto rounded-lg border border-border bg-popover p-1 ' +
                    'text-popover-foreground',
                  menuPresence.closing ? 'od-menu-exit-up' : 'od-menu-enter-up',
                )}
              >
                {choices.map(num => {
                  const active = num === currentPage;
                  return (
                    <button
                      key={num}
                      ref={active ? activeOptionRef : undefined}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => jumpTo(num)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1 ' +
                          'font-mono text-xs tabular-nums transition-colors',
                        active
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'hover:bg-accent/70 hover:text-accent-foreground',
                      )}
                    >
                      <span>{num}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <span className="select-none font-mono text-xs tabular-nums text-muted-foreground">
            / {safePageCount}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || currentPage >= safePageCount}
          onClick={() => jumpTo(currentPage + 1)}
        >
          {t('common.nextPage')}
        </Button>
      </div>
    </div>
  );
}
