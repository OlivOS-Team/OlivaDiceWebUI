import React from 'react';
import {
  Archive,
  ArrowRight,
  Blocks,
  BookOpenText,
  Bot,
  Check,
  Copy,
  Files,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareReply,
  Moon,
  PanelLeft,
  PanelTop,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { api, botQuery, standalone, type Account, type Relations } from './api';
import olivaLogo from './assets/olivos.svg?raw';
import { useI18n, type TranslationKey } from './i18n';
import {
  NotificationBell,
  NotificationProvider,
  useNotifications,
  type NotifyFunction,
} from './notifications';
import { AccountsPage } from './pages/AccountsPage';
import { BackupPage } from './pages/BackupPage';
import { CensorPage } from './pages/CensorPage';
import { ChanceCustomPage } from './pages/ChanceCustomPage';
import { DecksPage } from './pages/DecksPage';
import { HelpPage } from './pages/HelpPage';
import { RepliesPage } from './pages/RepliesPage';
import { ServerPage } from './pages/ServerPage';
import { SettingsPage } from './pages/SettingsPage';
import { InlineAlert, LanguageMenu, PanelBar, SectionTitle, Select, useConfirm } from './ui';

type View =
  | 'dashboard'
  | 'accounts'
  | 'settings'
  | 'replies'
  | 'chance-custom'
  | 'help'
  | 'censor'
  | 'decks'
  | 'backup'
  | 'server';
type NavLayout = 'top' | 'side';
type Theme = 'light' | 'dark';

const VIEW_LABEL_KEYS: Record<View, TranslationKey> = {
  dashboard: 'nav.dashboard',
  accounts: 'nav.accounts',
  settings: 'nav.settings',
  replies: 'nav.replies',
  'chance-custom': 'nav.chanceCustom',
  help: 'nav.help',
  censor: 'nav.censor',
  decks: 'nav.decks',
  backup: 'nav.backup',
  server: 'nav.server',
};

const nav: {
  headingKey: TranslationKey;
  items: { id: View; icon: React.ComponentType<{ className?: string }> }[];
}[] = [
  {
    headingKey: 'nav.group.overview',
    items: [
      { id: 'dashboard', icon: LayoutDashboard },
      { id: 'accounts', icon: Bot },
    ],
  },
  {
    headingKey: 'nav.group.content',
    items: [
      { id: 'replies', icon: MessageSquareReply },
      { id: 'chance-custom', icon: Blocks },
      { id: 'help', icon: BookOpenText },
      { id: 'censor', icon: ShieldCheck },
      { id: 'decks', icon: Files },
    ],
  },
  {
    headingKey: 'nav.group.system',
    items: [
      { id: 'settings', icon: Settings2 },
      { id: 'backup', icon: Archive },
      ...(standalone ? [{ id: 'server' as View, icon: Globe2 }] : []),
    ],
  },
];

const needsBot = (view: View) => ['replies', 'help'].includes(view);

const initialView = (): View => {
  const hash = location.hash.slice(1) as View;
  return hash in VIEW_LABEL_KEYS && (standalone || hash !== 'server') ? hash : 'dashboard';
};

const preferenceKey = (name: string) =>
  `olivadice-${standalone ? 'standalone' : 'official'}-${name}`;

const readPreference = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(preferenceKey(name)) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
};

const writePreference = (name: string, value: string) => {
  try {
    localStorage.setItem(preferenceKey(name), value);
  } catch {
    /* Official plugin frames may have an opaque origin. */
  }
};

const readSession = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeSession = (key: string, value: string) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* Official plugin frames or restricted browsers may block sessionStorage. */
  }
};

const removeSession = (key: string) => {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Official plugin frames or restricted browsers may block sessionStorage. */
  }
};

const copyText = async (value: string) => {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      /* HTTP and embedded frames may deny the Clipboard API. */
    }
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.readOnly = true;
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.top = '0';
  input.style.fontSize = '16px';
  document.body.appendChild(input);
  input.focus();
  input.select();
  input.setSelectionRange(0, value.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } finally {
    input.remove();
  }
  if (!copied) throw new Error('copy unavailable');
};

type Shared = { token: string; bot: string; notify: NotifyFunction };

const LogoMark = ({ className = 'h-7 w-7' }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn('block shrink-0 [&_svg]:h-full [&_svg]:w-full', className)}
    dangerouslySetInnerHTML={{ __html: olivaLogo }}
  />
);

function BrandMark({
  compact = false,
  tabIndex,
  onClick,
}: {
  compact?: boolean;
  tabIndex?: number;
  onClick?: () => void;
}) {
  const { t } = useI18n();
  const logo = <LogoMark className={compact ? 'h-7 w-7' : 'h-7 w-7 sm:h-8 sm:w-8'} />;

  if (onClick) {
    return (
      <button
        type="button"
        tabIndex={tabIndex}
        aria-label={t('app.name')}
        title={t('app.name')}
        onClick={onClick}
        className={
          'flex shrink-0 items-center justify-center rounded-sm transition-opacity ' +
          'hover:opacity-85 focus-visible:outline-none focus-visible:ring-1 ' +
          'focus-visible:ring-ring'
        }
      >
        {logo}
      </button>
    );
  }
  return (
    <div
      aria-label={t('app.name')}
      className="flex shrink-0 items-center justify-center"
    >
      {logo}
    </div>
  );
}

const COLOR_SCHEME_DARK_QUERY = '(prefers-color-scheme: dark)';
const readSystemTheme = (): Theme =>
  typeof window !== 'undefined' && window.matchMedia?.(COLOR_SCHEME_DARK_QUERY).matches
    ? 'dark'
    : 'light';

const SIDEBAR_MOBILE_QUERY = '(max-width: 1023.98px)';
const SIDEBAR_SWIPE_OPEN_DISTANCE = 44;
const SIDEBAR_SWIPE_CLOSE_DISTANCE = 36;
const SIDEBAR_SWIPE_BLOCKED =
  'input, select, textarea, [contenteditable], [draggable="true"], ' +
  '[role="slider"], [role="option"], [role="listbox"], [role="menu"], iframe, canvas';

type SidebarSwipeState = {
  id: number;
  x: number;
  y: number;
  open: boolean;
  mobile: boolean;
  backdropTap: boolean;
  width: number;
  time: number;
  lastTime: number;
  distance: number;
  peak: number;
  forward: boolean;
  progress: number | null;
};

type GlobalSummary = {
  settings: number;
  enabled: boolean;
  censorAvailable: boolean;
  censors: number;
  chanceAvailable: boolean;
  chanceRules: number;
  backupAvailable: boolean;
  backupEnabled: boolean;
  backupPassDay: number | null;
};

type ServerSummary = {
  bind: string;
  port: number;
  restartRequired: boolean;
};

type DashboardSummary = {
  settings: number;
  enabled: boolean;
  replies: number;
  docs: number;
  decks: number;
  censorAvailable: boolean;
  censors: number;
  chanceAvailable: boolean;
  chanceRules: number;
  global: GlobalSummary;
  server?: ServerSummary;
  masterCommand: string | null;
};

const EMPTY_GLOBAL_SUMMARY: GlobalSummary = {
  settings: 0,
  enabled: false,
  censorAvailable: false,
  censors: 0,
  chanceAvailable: false,
  chanceRules: 0,
  backupAvailable: false,
  backupEnabled: false,
  backupPassDay: null,
};

type DashboardTile = {
  id: string;
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: 'default' | 'muted' | 'success' | 'warning';
  compactValue?: boolean;
  icon: React.ComponentType<{ className?: string }>;
  className?: string;
  onClick: () => void;
};

function DashboardMetricTile({ tile }: { tile: DashboardTile }) {
  const Icon = tile.icon;
  const valueStyle =
    tile.tone === 'success'
      ? { color: 'hsl(var(--status-success))' }
      : tile.tone === 'warning'
        ? { color: 'hsl(var(--status-warning))' }
        : undefined;
  return (
    <button
      type="button"
      onClick={tile.onClick}
      className={cn(
        'group flex min-w-0 flex-col justify-between bg-card p-3.5 text-left transition-colors ' +
          'hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 ' +
          'focus-visible:ring-inset focus-visible:ring-ring sm:p-4',
        tile.className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80 transition-colors group-hover:text-primary" />
          <span className="truncate">{tile.label}</span>
        </span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-primary" />
      </div>
      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          style={valueStyle}
          className={cn(
            'min-w-0 break-all font-mono font-semibold tabular-nums',
            tile.compactValue ? 'text-sm sm:text-base' : 'text-xl sm:text-2xl',
            tile.tone === 'muted' ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {tile.value}
        </span>
        {tile.sub && (
          <span className="truncate font-mono text-[11px] text-muted-foreground">{tile.sub}</span>
        )}
      </div>
    </button>
  );
}

function Dashboard({
  token,
  bot,
  accounts,
  navigate,
  selectBot,
  notify,
}: Shared & {
  accounts: Account[];
  navigate: (view: View, targetBot?: string) => void;
  selectBot: (next: string) => Promise<boolean>;
}) {
  const { t, translateAccountLabel } = useI18n();
  const [stats, setStats] = React.useState({
    settings: 0,
    replies: 0,
    docs: 0,
    decks: 0,
    censorAvailable: false,
    censors: 0,
    chanceAvailable: false,
    chanceRules: 0,
    enabled: false,
  });
  const [globalStats, setGlobalStats] = React.useState<GlobalSummary>(EMPTY_GLOBAL_SUMMARY);
  const [serverStats, setServerStats] = React.useState<ServerSummary | null>(null);
  const [onlineCount, setOnlineCount] = React.useState<string | null>(null);
  const [masterCommand, setMasterCommand] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const tRef = React.useRef(t);
  tRef.current = t;
  const cmdPointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const cmdCodeRef = React.useRef<HTMLElement>(null);
  const copyTimerRef = React.useRef<number | null>(null);
  const mountedRef = React.useRef(true);
  const bots = React.useMemo(() => accounts.filter(item => item.hash !== 'unity'), [accounts]);
  const isGlobal = bot === 'unity';
  const current = isGlobal ? undefined : bots.find(account => account.hash === bot);
  const scope = current?.hash;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [masterCommand]);

  React.useEffect(() => {
    let active = true;
    void api<{ online: string | null }>('/api/online-status', token)
      .then(result => {
        if (active) setOnlineCount(result.online ?? null);
      })
      .catch(() => {
        if (active) setOnlineCount(null);
      });
    return () => {
      active = false;
    };
  }, [token]);

  React.useEffect(() => {
    let active = true;
    const targetBot = scope || 'unity';
    setLoading(true);
    void api<DashboardSummary>(`/api/summary${botQuery(targetBot)}`, token)
      .then(result => {
        if (!active) return;
        setStats({
          settings: result.settings,
          enabled: result.enabled,
          replies: result.replies,
          docs: result.docs,
          decks: result.decks,
          censorAvailable: Boolean(result.censorAvailable),
          censors: result.censors ?? 0,
          chanceAvailable: Boolean(result.chanceAvailable),
          chanceRules: result.chanceRules ?? 0,
        });
        setGlobalStats(result.global || EMPTY_GLOBAL_SUMMARY);
        setServerStats(result.server || null);
        setMasterCommand(result.masterCommand);
        setLoading(false);
      })
      .catch(cause => {
        if (!active) return;
        setStats({
          settings: 0,
          enabled: false,
          replies: 0,
          docs: 0,
          decks: 0,
          censorAvailable: false,
          censors: 0,
          chanceAvailable: false,
          chanceRules: 0,
        });
        setGlobalStats(EMPTY_GLOBAL_SUMMARY);
        setServerStats(null);
        setMasterCommand(null);
        notify((cause as Error).message || tRef.current('dashboard.partialStatsFailed'), {
          kind: 'error',
        });
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, token, notify]);

  const copyMasterCommand = async () => {
    if (!masterCommand) return;
    try {
      await copyText(masterCommand);
      if (mountedRef.current) {
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          if (mountedRef.current) setCopied(false);
        }, 1800);
      }
      notify(tRef.current('dashboard.master.copied'), { kind: 'success' });
    } catch {
      if (mountedRef.current && cmdCodeRef.current && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(cmdCodeRef.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      notify(tRef.current('dashboard.master.copyLimited'), { kind: 'warning' });
    }
  };

  const globalTiles: DashboardTile[] = [
    {
      id: 'global-settings',
      label: t('dashboard.kpi.settings'),
      value: loading ? '—' : globalStats.settings,
      icon: Settings2,
      onClick: () => navigate('settings', 'unity'),
    },
    {
      id: 'global-chance',
      label: t('dashboard.kpi.chanceCustom'),
      value: loading
        ? '—'
        : globalStats.chanceAvailable
          ? globalStats.chanceRules
          : t('dashboard.status.unavailable'),
      tone: !loading && !globalStats.chanceAvailable ? 'muted' : 'default',
      compactValue: !loading && !globalStats.chanceAvailable,
      icon: Blocks,
      onClick: () => navigate('chance-custom', 'unity'),
    },
    {
      id: 'global-censor',
      label: t('dashboard.kpi.censor'),
      value: loading
        ? '—'
        : globalStats.censorAvailable
          ? globalStats.censors
          : t('dashboard.status.unavailable'),
      tone: !loading && !globalStats.censorAvailable ? 'muted' : 'default',
      compactValue: !loading && !globalStats.censorAvailable,
      icon: ShieldCheck,
      onClick: () => navigate('censor', 'unity'),
    },
    {
      id: 'global-backup',
      label: t('dashboard.kpi.backup'),
      value: loading
        ? '—'
        : !globalStats.backupAvailable
          ? t('dashboard.status.unavailable')
          : globalStats.backupEnabled
            ? t('dashboard.status.enabled')
            : t('dashboard.status.disabled'),
      sub:
        !loading && globalStats.backupEnabled && globalStats.backupPassDay
          ? t('dashboard.backup.everyDays', { days: globalStats.backupPassDay })
          : undefined,
      tone: loading ? 'default' : globalStats.backupEnabled ? 'success' : 'muted',
      compactValue: !loading,
      icon: Archive,
      onClick: () => navigate('backup'),
    },
    ...(standalone
      ? [
          {
            id: 'global-server',
            label: t('dashboard.kpi.server'),
            value: loading ? '—' : serverStats ? `${serverStats.bind}:${serverStats.port}` : '—',
            sub:
              !loading && serverStats?.restartRequired
                ? t('dashboard.server.restartRequired')
                : undefined,
            tone: (!loading && serverStats?.restartRequired ? 'warning' : 'default') as
              'warning' | 'default',
            compactValue: true,
            icon: Globe2,
            className: 'col-span-2 lg:col-span-1',
            onClick: () => navigate('server'),
          },
        ]
      : []),
  ];

  const accountTiles: DashboardTile[] = [
    {
      id: 'account-settings',
      label: t('dashboard.kpi.settings'),
      value: loading ? '—' : stats.settings,
      icon: Settings2,
      onClick: () => navigate('settings', scope),
    },
    {
      id: 'account-replies',
      label: t('dashboard.kpi.replies'),
      value: loading ? '—' : stats.replies,
      icon: MessageSquareReply,
      onClick: () => navigate('replies', scope),
    },
    {
      id: 'account-chance',
      label: t('dashboard.kpi.chanceCustom'),
      value: loading
        ? '—'
        : stats.chanceAvailable
          ? stats.chanceRules
          : t('dashboard.status.unavailable'),
      tone: !loading && !stats.chanceAvailable ? 'muted' : 'default',
      compactValue: !loading && !stats.chanceAvailable,
      icon: Blocks,
      onClick: () => navigate('chance-custom', scope),
    },
    {
      id: 'account-help',
      label: t('dashboard.kpi.helpDocs'),
      value: loading ? '—' : stats.docs,
      icon: BookOpenText,
      onClick: () => navigate('help', scope),
    },
    {
      id: 'account-censor',
      label: t('dashboard.kpi.censor'),
      value: loading
        ? '—'
        : stats.censorAvailable
          ? stats.censors
          : t('dashboard.status.unavailable'),
      tone: !loading && !stats.censorAvailable ? 'muted' : 'default',
      compactValue: !loading && !stats.censorAvailable,
      icon: ShieldCheck,
      onClick: () => navigate('censor', scope),
    },
    {
      id: 'account-decks',
      label: t('dashboard.kpi.drawGroups'),
      value: loading ? '—' : stats.decks,
      icon: Files,
      onClick: () => navigate('decks', scope),
    },
  ];

  const globalPanel = (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <PanelBar title={t('dashboard.global.title')} />
      <div
        className={cn(
          'grid grid-cols-2 gap-px bg-border',
          standalone ? 'lg:grid-cols-5' : 'lg:grid-cols-4',
        )}
      >
        {globalTiles.map(tile => (
          <DashboardMetricTile
            key={tile.id}
            tile={tile}
          />
        ))}
      </div>
    </div>
  );

  const accountPanel = !isGlobal && (
    <div
      key={scope || 'empty'}
      className="od-tab-panel-enter overflow-hidden rounded-lg border border-border bg-card"
    >
      <PanelBar title={t('dashboard.currentAccount.title')} />
      <div className="p-4 sm:p-5">
        {current ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="break-words text-sm font-semibold text-foreground sm:text-base">
                {translateAccountLabel(current)}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 break-all font-mono text-xs text-muted-foreground">
                <span>{current.model || t('shell.account.defaultModel')}</span>
                <span className="opacity-75">{scope}</span>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => navigate('settings', scope)}
              >
                {t('dashboard.shortcut.settings')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => navigate('accounts', scope)}
              >
                {t('dashboard.shortcut.masters')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{t('dashboard.currentAccount.empty')}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => navigate('accounts')}
            >
              {t('dashboard.shortcut.accounts')}
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-px border-t border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
        {accountTiles.map(tile => (
          <DashboardMetricTile
            key={tile.id}
            tile={tile}
          />
        ))}
      </div>
    </div>
  );

  return (
    <>
      <SectionTitle
        title={t('dashboard.title')}
        action={
          onlineCount !== null ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-muted-foreground">
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: 'hsl(var(--status-success))' }}
              />
              {t('dashboard.onlineCount', { count: onlineCount })}
            </span>
          ) : undefined
        }
      />

      {masterCommand && (
        <div className="od-state-enter mb-4 rounded-lg border border-border bg-card p-3 sm:p-4">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="text-sm font-semibold text-foreground">
              {t('dashboard.master.title')}
            </span>
            <span className="text-xs text-muted-foreground">{t('dashboard.master.prompt')}</span>
          </div>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <code
              ref={cmdCodeRef}
              role="button"
              tabIndex={0}
              title={t('dashboard.master.copy')}
              onPointerDown={event => {
                cmdPointerRef.current = { x: event.clientX, y: event.clientY };
              }}
              onClick={event => {
                const start = cmdPointerRef.current;
                cmdPointerRef.current = null;
                if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
                  return;
                }
                const selected = window.getSelection()?.toString().trim() ?? '';
                if (selected && selected !== masterCommand.trim()) return;
                void copyMasterCommand();
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  void copyMasterCommand();
                }
              }}
              className={
                'flex min-w-0 flex-1 cursor-pointer select-all items-center break-all rounded-md ' +
                'border border-border bg-muted/60 px-3 py-2 font-mono text-sm text-foreground ' +
                'transition-colors hover:border-primary/50 hover:bg-accent/40 ' +
                'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
              }
            >
              {masterCommand}
            </code>
            <Button
              type="button"
              variant="outline"
              className="shrink-0 sm:h-auto"
              onClick={() => void copyMasterCommand()}
            >
              {copied ? (
                <>
                  <Check className="mr-1.5 h-3.5 w-3.5 text-primary" />
                  {t('action.copied')}
                </>
              ) : (
                <>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  {t('dashboard.master.copy')}
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-4">
        {isGlobal ? (
          globalPanel
        ) : (
          <>
            {accountPanel}
            {globalPanel}
          </>
        )}

        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar
            title={t('dashboard.kpi.accounts')}
            meta={t('dashboard.accounts.count', { count: bots.length })}
            action={
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => navigate('accounts')}
              >
                {t('dashboard.shortcut.accounts')}
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            }
          />
          {bots.length ? (
            <div className="grid gap-1 p-2 sm:grid-cols-2 lg:grid-cols-3">
              {bots.map(item => {
                const active = Boolean(current && item.hash === current.hash);
                return (
                  <button
                    key={item.hash}
                    type="button"
                    onClick={() => void selectBot(item.hash)}
                    className={cn(
                      'flex min-w-0 items-center gap-2.5 rounded-md px-3 py-2 text-left ' +
                        'transition-colors focus-visible:outline-none focus-visible:ring-1 ' +
                        'focus-visible:ring-ring',
                      active
                        ? 'bg-accent text-accent-foreground'
                        : 'text-foreground hover:bg-accent/55',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'h-2 w-2 shrink-0 rounded-full',
                        active ? 'bg-primary' : 'bg-muted-foreground/45',
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {translateAccountLabel(item)}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">
                        {item.model || t('shell.account.defaultModel')}
                      </span>
                    </span>
                    {active && (
                      <span className="shrink-0 font-mono text-[11px] font-medium text-accent-foreground">
                        {t('dashboard.accounts.currentTag')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="p-4 text-sm text-muted-foreground sm:p-5">
              {t('dashboard.overview.noAccounts')}
            </div>
          )}
        </div>
      </div>

      <figure className="mt-6 border-t border-border/60 pt-4">
        <blockquote className="text-xs leading-6 text-muted-foreground sm:text-sm">
          {t('dashboard.quote.text')}
        </blockquote>
        <figcaption className="mt-1 text-right font-mono text-xs text-muted-foreground/80">
          {t('dashboard.quote.source')}
        </figcaption>
      </figure>
    </>
  );
}

function OlivaDiceShell({
  view,
  setView,
  labels,
}: {
  view: View;
  setView: React.Dispatch<React.SetStateAction<View>>;
  labels: Record<View, string>;
}) {
  const { t, translateAccountLabel, translateText } = useI18n();
  const confirm = useConfirm();
  const { notify, clearToasts } = useNotifications();
  const preview = standalone ? location.protocol === 'file:' : window.parent === window;
  const [token, setToken] = React.useState(() =>
    standalone ? readSession('olivadice-token') || '' : '',
  );
  const [inputToken, setInputToken] = React.useState('');
  const [connected, setConnected] = React.useState(false);
  const [connectError, setConnectError] = React.useState('');
  const [version, setVersion] = React.useState('');
  const [accounts, setAccounts] = React.useState<Account[]>([]);
  const [relations, setRelations] = React.useState<Relations>({
    available: false,
    accountHashes: [],
    relations: [],
  });
  const [bot, setBot] = React.useState(() =>
    standalone ? readSession('olivadice-bot') || 'unity' : 'unity',
  );
  const [navLayout, setNavLayout] = React.useState<NavLayout>(() =>
    readPreference('layout', ['top', 'side'], standalone ? 'side' : 'top'),
  );
  const [theme, setTheme] = React.useState<Theme>(() =>
    standalone ? readPreference('theme', ['light', 'dark'], readSystemTheme()) : readSystemTheme(),
  );
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(
    () => readPreference('sidebar-collapsed', ['false', 'true'], 'false') === 'true',
  );
  const [isNarrow, setIsNarrow] = React.useState(() =>
    typeof window !== 'undefined'
      ? Boolean(window.matchMedia?.(SIDEBAR_MOBILE_QUERY).matches)
      : false,
  );
  const [loading, setLoading] = React.useState(false);
  const dirty = React.useRef(false);
  const connectedOnce = React.useRef(false);
  const connectSeqRef = React.useRef(0);
  const navSeqRef = React.useRef(0);
  const viewRef = React.useRef(view);
  const botRef = React.useRef(bot);
  const accountsRef = React.useRef(accounts);
  const connectedRef = React.useRef(connected);
  const helpReturnBot = React.useRef('');
  const topNavRef = React.useRef<HTMLElement>(null);
  const topNavIndicatorRef = React.useRef<HTMLSpanElement>(null);
  const topNavIndicatorReadyRef = React.useRef(false);
  const shellRef = React.useRef<HTMLDivElement>(null);
  const sidebarRef = React.useRef<HTMLElement>(null);
  const sidebarToggleRef = React.useRef<HTMLButtonElement>(null);
  const sidebarCloseRef = React.useRef<HTMLButtonElement>(null);
  const sidebarReturnFocusRef = React.useRef<HTMLElement | null>(null);
  const sidebarSwipeRef = React.useRef<SidebarSwipeState | null>(null);
  const suppressSwipeClickRef = React.useRef(false);
  const suppressSwipeClickTimerRef = React.useRef<number | null>(null);
  const menuOpenRef = React.useRef(menuOpen);
  const sidebarCollapsedRef = React.useRef(sidebarCollapsed);
  const isNarrowRef = React.useRef(isNarrow);

  viewRef.current = view;
  botRef.current = bot;
  accountsRef.current = accounts;
  connectedRef.current = connected;
  menuOpenRef.current = menuOpen;
  sidebarCollapsedRef.current = sidebarCollapsed;
  isNarrowRef.current = isNarrow;

  const clearSidebarSwipe = React.useCallback(() => {
    const swipe = sidebarSwipeRef.current;
    const shell = shellRef.current;
    if (swipe && swipe.progress !== null && shell) {
      shell.removeAttribute('data-sidebar-swiping');
      shell.style.removeProperty('--od-sidebar-swipe-progress');
      if (shell.hasPointerCapture?.(swipe.id)) {
        try {
          shell.releasePointerCapture(swipe.id);
        } catch {
          /* Capture may already be released by the browser. */
        }
      }
    }
    sidebarSwipeRef.current = null;
  }, []);

  const setDrawerOpen = React.useCallback(
    (next: boolean, restoreFocus = true) => {
      if (shellRef.current) {
        shellRef.current.dataset.sidebarOpen = String(next);
      }
      clearSidebarSwipe();
      const prev = menuOpenRef.current;
      if (next && !prev && document.activeElement instanceof HTMLElement) {
        sidebarReturnFocusRef.current = document.activeElement;
      }
      menuOpenRef.current = next;
      setMenuOpen(next);
      if (next && !prev && restoreFocus) {
        window.requestAnimationFrame(() => {
          sidebarCloseRef.current?.focus({ preventScroll: true });
        });
      } else if (!next && prev && restoreFocus) {
        const previous = sidebarReturnFocusRef.current;
        const fallback = sidebarToggleRef.current;
        const target =
          previous && previous.isConnected && previous !== document.body ? previous : fallback;
        target?.focus({ preventScroll: true });
      }
      if (!next) sidebarReturnFocusRef.current = null;
    },
    [clearSidebarSwipe],
  );

  const setDesktopCollapsed = React.useCallback(
    (next: boolean) => {
      if (shellRef.current) {
        shellRef.current.dataset.sidebarCollapsed = String(next);
      }
      clearSidebarSwipe();
      sidebarCollapsedRef.current = next;
      setSidebarCollapsed(next);
      writePreference('sidebar-collapsed', String(next));
    },
    [clearSidebarSwipe],
  );

  const toggleSidebar = React.useCallback(() => {
    if (isNarrowRef.current) {
      setDrawerOpen(!menuOpenRef.current);
    } else {
      setDesktopCollapsed(!sidebarCollapsedRef.current);
    }
  }, [setDesktopCollapsed, setDrawerOpen]);

  const pageNotify = React.useMemo<Record<View, NotifyFunction>>(() => {
    const scope =
      (targetView: View): NotifyFunction =>
      (message, option) => {
        if (typeof option === 'boolean') {
          notify(message, { kind: option ? 'error' : 'info', page: targetView });
        } else if (option && typeof option === 'object') {
          notify(message, option.page !== undefined ? option : { ...option, page: targetView });
        } else {
          notify(message, { page: targetView });
        }
      };
    return {
      dashboard: scope('dashboard'),
      accounts: scope('accounts'),
      settings: scope('settings'),
      replies: scope('replies'),
      'chance-custom': scope('chance-custom'),
      help: scope('help'),
      censor: scope('censor'),
      decks: scope('decks'),
      backup: scope('backup'),
      server: scope('server'),
    };
  }, [notify]);

  React.useLayoutEffect(() => {
    const navEl = topNavRef.current;
    const indicator = topNavIndicatorRef.current;
    if (!connected || navLayout !== 'top' || !navEl || !indicator) {
      topNavIndicatorReadyRef.current = false;
      return;
    }
    const sync = (immediate: boolean) => {
      const activeTab = navEl.querySelector<HTMLElement>('[data-active="true"]');
      if (!activeTab) {
        indicator.style.opacity = '0';
        return;
      }
      if (immediate) indicator.style.transition = 'none';
      indicator.style.opacity = '1';
      indicator.style.transform = `translateX(${activeTab.offsetLeft}px) scaleX(${activeTab.offsetWidth / 100})`;
      if (immediate) {
        void indicator.offsetWidth;
        indicator.style.transition = '';
      }
    };
    const isInitial = !topNavIndicatorReadyRef.current;
    sync(isInitial);
    topNavIndicatorReadyRef.current = true;
    const activeTab = navEl.querySelector<HTMLElement>('[data-active="true"]');
    activeTab?.scrollIntoView({ inline: 'center', block: 'nearest' });
    if (typeof ResizeObserver === 'undefined') return;
    const measureActive = () => {
      const active = navEl.querySelector<HTMLElement>('[data-active="true"]');
      return active ? `${active.offsetLeft}:${active.offsetWidth}` : '';
    };
    let prevGeometry = measureActive();
    const observer = new ResizeObserver(() => {
      const nextGeometry = measureActive();
      if (nextGeometry === prevGeometry) return;
      prevGeometry = nextGeometry;
      sync(true);
    });
    navEl.querySelectorAll<HTMLElement>('button').forEach(tab => observer.observe(tab));
    observer.observe(navEl);
    return () => observer.disconnect();
  }, [view, navLayout, connected, labels]);

  const onDirtyChange = React.useCallback((value: boolean) => {
    dirty.current = value;
  }, []);

  const applyBot = React.useCallback((next: string) => {
    setBot(next);
    botRef.current = next;
    if (standalone && accountsRef.current.some(item => item.hash === next)) {
      writeSession('olivadice-bot', next);
    }
  }, []);

  const leaveHelpOnlyMaster = React.useCallback((from: View, to: View) => {
    if (from !== 'help' || to === 'help') return '';
    const returnTo = helpReturnBot.current;
    helpReturnBot.current = '';
    const currentBot = botRef.current;
    const listed = accountsRef.current;
    if (
      listed.some(item => item.hash === currentBot) ||
      !returnTo ||
      !listed.some(item => item.hash === returnTo)
    ) {
      return '';
    }
    setBot(returnTo);
    botRef.current = returnTo;
    if (standalone) writeSession('olivadice-bot', returnTo);
    return returnTo;
  }, []);

  const commitView = React.useCallback(
    (next: View, targetBot?: string) => {
      const restored = leaveHelpOnlyMaster(viewRef.current, next);
      const listed = accountsRef.current;
      let active = restored || botRef.current;
      if (targetBot && (targetBot === 'unity' || listed.some(item => item.hash === targetBot))) {
        applyBot(targetBot);
        active = targetBot;
      }
      if (needsBot(next) && (active === 'unity' || !listed.some(item => item.hash === active))) {
        const first = listed.find(item => item.hash !== 'unity');
        if (first) applyBot(first.hash);
      }
      viewRef.current = next;
      setView(next);
      setDrawerOpen(false, false);
    },
    [applyBot, leaveHelpOnlyMaster, setDrawerOpen, setView],
  );

  const connect = React.useCallback(
    async (key: string) => {
      const seq = ++connectSeqRef.current;
      setLoading(true);
      setConnectError('');
      try {
        const accountsPromise = api<{ accounts: Account[]; version: string }>('/api/accounts', key);
        const relationsPromise = api<Relations>('/api/relations', key).catch((): Relations => ({
          available: false,
          accountHashes: [],
          relations: [],
        }));
        const result = await accountsPromise;
        if (seq !== connectSeqRef.current) return;
        const nextRelations = await relationsPromise;
        if (seq !== connectSeqRef.current) return;

        const stored = standalone ? readSession('olivadice-bot') : null;
        const next =
          stored && result.accounts.some(item => item.hash === stored)
            ? stored
            : result.accounts.find(item => item.hash !== 'unity')?.hash || 'unity';
        const wasConnected = connectedOnce.current;
        const currentBot = botRef.current;
        const resolvedBot =
          wasConnected && result.accounts.some(item => item.hash === currentBot)
            ? currentBot
            : wasConnected && viewRef.current === 'help' && helpReturnBot.current
              ? currentBot
              : next;

        setAccounts(result.accounts);
        setVersion(result.version);
        setRelations(nextRelations);
        setBot(resolvedBot);
        botRef.current = resolvedBot;
        accountsRef.current = result.accounts;
        connectedOnce.current = true;
        if (standalone) {
          if (result.accounts.some(item => item.hash === resolvedBot)) {
            writeSession('olivadice-bot', resolvedBot);
          }
          writeSession('olivadice-token', key);
          setToken(key);
        }
        setConnected(true);
      } catch (cause) {
        if (seq !== connectSeqRef.current) return;
        const message = (cause as Error).message;
        if (standalone) removeSession('olivadice-token');
        setConnected(false);
        setConnectError(message);
        notify(message, { kind: 'error', page: connectedRef.current ? viewRef.current : '' });
      } finally {
        if (seq === connectSeqRef.current) setLoading(false);
      }
    },
    [notify],
  );

  React.useEffect(() => {
    if (!preview && (!standalone || token)) void connect(token);
  }, []);

  React.useEffect(
    () => () => {
      connectSeqRef.current += 1;
      navSeqRef.current += 1;
    },
    [],
  );

  React.useEffect(() => {
    if (standalone) return;
    const query = window.matchMedia?.(COLOR_SCHEME_DARK_QUERY);
    if (!query) return;
    const sync = () => setTheme(query.matches ? 'dark' : 'light');
    sync();
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync);
      return () => query.removeEventListener('change', sync);
    }
    query.addListener(sync);
    return () => query.removeListener(sync);
  }, []);

  React.useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#191b1f' : '#f2f4f7';
    if (standalone) {
      document.documentElement.style.colorScheme = theme;
      writePreference('theme', theme);
    } else {
      document.documentElement.style.removeProperty('color-scheme');
    }
  }, [theme]);

  React.useEffect(() => {
    writePreference('layout', navLayout);
    setDrawerOpen(false, false);
  }, [navLayout, setDrawerOpen]);

  React.useEffect(() => {
    const query = window.matchMedia?.(SIDEBAR_MOBILE_QUERY);
    if (!query) return;
    const sync = () => {
      clearSidebarSwipe();
      isNarrowRef.current = query.matches;
      setIsNarrow(query.matches);
      if (!query.matches && menuOpenRef.current) {
        setDrawerOpen(false, false);
      }
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, [clearSidebarSwipe, setDrawerOpen]);

  React.useEffect(() => {
    const locked = connected && navLayout === 'side' && isNarrow && menuOpen;
    document.body.classList.toggle('od-sidebar-open', locked);
    return () => {
      document.body.classList.remove('od-sidebar-open');
    };
  }, [connected, navLayout, isNarrow, menuOpen]);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, setDrawerOpen]);

  React.useEffect(() => {
    const clearSuppressClick = () => {
      suppressSwipeClickRef.current = false;
      if (suppressSwipeClickTimerRef.current !== null) {
        window.clearTimeout(suppressSwipeClickTimerRef.current);
        suppressSwipeClickTimerRef.current = null;
      }
    };

    const armSuppressClick = () => {
      suppressSwipeClickRef.current = true;
      if (suppressSwipeClickTimerRef.current !== null) {
        window.clearTimeout(suppressSwipeClickTimerRef.current);
      }
      suppressSwipeClickTimerRef.current = window.setTimeout(() => {
        suppressSwipeClickRef.current = false;
        suppressSwipeClickTimerRef.current = null;
      }, 450);
    };

    if (!connected || navLayout !== 'side') {
      clearSidebarSwipe();
      clearSuppressClick();
      return;
    }

    const startSwipe = (event: PointerEvent) => {
      clearSuppressClick();
      if (event.pointerType !== 'touch') return;
      clearSidebarSwipe();
      if (!event.isPrimary) return;
      const shell = shellRef.current;
      if (
        !shell ||
        document.querySelector(
          '[role="dialog"][aria-modal="true"], [role="listbox"], [role="menu"]',
        ) ||
        (window.visualViewport?.scale ?? 1) > 1.02 ||
        window.getSelection()?.isCollapsed === false
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const mobile = isNarrowRef.current;
      const open = mobile ? menuOpenRef.current : !sidebarCollapsedRef.current;
      if (open) {
        if (!target.closest('#od-sidebar, #od-sidebar-backdrop')) return;
      } else {
        if (!target.closest('#od-shell-content')) return;
        const width = document.documentElement.clientWidth;
        if (event.clientX < 16 || event.clientX > width - 16) return;
      }
      if (target.closest(SIDEBAR_SWIPE_BLOCKED)) return;
      for (let node: Element | null = target; node && node !== shell; node = node.parentElement) {
        if (
          node.scrollWidth > node.clientWidth + 1 &&
          /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)
        ) {
          return;
        }
      }
      sidebarSwipeRef.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        open,
        mobile,
        backdropTap: open && mobile && Boolean(target.closest('#od-sidebar-backdrop')),
        width: 0,
        time: event.timeStamp,
        lastTime: event.timeStamp,
        distance: 0,
        peak: 0,
        forward: false,
        progress: null,
      };
    };

    const moveSwipe = (event: PointerEvent) => {
      const swipe = sidebarSwipeRef.current;
      if (swipe?.id !== event.pointerId) return;
      const shell = shellRef.current;
      if (!shell) return;
      const dx = event.clientX - swipe.x;
      const distance = (swipe.open ? -1 : 1) * dx;
      if (swipe.progress === null) {
        const dy = Math.abs(event.clientY - swipe.y);
        if ((dy >= 10 && dy > Math.abs(dx) * 1.2) || distance <= -10) {
          clearSidebarSwipe();
          return;
        }
        if (distance < 8 || distance < dy * 1.15) return;
        swipe.width = sidebarRef.current?.getBoundingClientRect().width || 184;
        try {
          shell.setPointerCapture(event.pointerId);
        } catch {
          /* Ignore if pointer capture is unavailable in the host frame. */
        }
        armSuppressClick();
      }
      if (distance !== swipe.distance) {
        swipe.forward = distance > swipe.distance;
        swipe.distance = distance;
        swipe.lastTime = event.timeStamp;
        swipe.peak = Math.max(swipe.peak, distance);
      }
      swipe.progress = Math.max(0, Math.min(1, Number(swipe.open) + dx / swipe.width));
      shell.style.setProperty('--od-sidebar-swipe-progress', String(swipe.progress));
      shell.setAttribute('data-sidebar-swiping', 'true');
    };

    const preventSwipeScroll = (event: TouchEvent) => {
      const swipe = sidebarSwipeRef.current;
      if (swipe && swipe.progress !== null && event.touches.length === 1 && event.cancelable) {
        event.preventDefault();
      }
    };

    const endSwipe = (event: PointerEvent) => {
      const swipe = sidebarSwipeRef.current;
      if (swipe?.id !== event.pointerId) return;
      if (swipe.progress === null) {
        const isBackdropTap =
          swipe.backdropTap &&
          Math.hypot(event.clientX - swipe.x, event.clientY - swipe.y) < 10 &&
          event.target instanceof Element &&
          Boolean(event.target.closest('#od-sidebar-backdrop'));
        clearSidebarSwipe();
        if (isBackdropTap) {
          armSuppressClick();
          setDrawerOpen(false);
        }
        return;
      }
      const distance = (swipe.open ? -1 : 1) * (event.clientX - swipe.x);
      const threshold = swipe.open
        ? Math.min(SIDEBAR_SWIPE_CLOSE_DISTANCE, Math.max(16, swipe.x * 0.55))
        : SIDEBAR_SWIPE_OPEN_DISTANCE;
      const flick =
        distance >= 22 &&
        swipe.forward &&
        distance >= swipe.peak - 4 &&
        event.timeStamp - swipe.lastTime <= 80 &&
        distance >= (event.timeStamp - swipe.time) * 0.45;
      const nextOpen = distance >= threshold || flick ? !swipe.open : swipe.open;
      armSuppressClick();
      if (swipe.mobile) {
        setDrawerOpen(nextOpen, false);
      } else {
        setDesktopCollapsed(!nextOpen);
      }
    };

    const cancelSwipe = (event: PointerEvent) => {
      if (sidebarSwipeRef.current?.id === event.pointerId) clearSidebarSwipe();
    };

    const suppressClick = (event: MouseEvent) => {
      if (!suppressSwipeClickRef.current || !event.isTrusted || event.detail === 0) return;
      clearSuppressClick();
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    document.addEventListener('pointerdown', startSwipe, { passive: true });
    document.addEventListener('pointermove', moveSwipe, { passive: true });
    document.addEventListener('touchmove', preventSwipeScroll, { passive: false });
    document.addEventListener('pointerup', endSwipe, { passive: true });
    document.addEventListener('pointercancel', cancelSwipe, { passive: true });
    document.addEventListener('click', suppressClick, true);
    window.addEventListener('resize', clearSidebarSwipe);
    return () => {
      clearSidebarSwipe();
      clearSuppressClick();
      document.removeEventListener('pointerdown', startSwipe);
      document.removeEventListener('pointermove', moveSwipe);
      document.removeEventListener('touchmove', preventSwipeScroll);
      document.removeEventListener('pointerup', endSwipe);
      document.removeEventListener('pointercancel', cancelSwipe);
      document.removeEventListener('click', suppressClick, true);
      window.removeEventListener('resize', clearSidebarSwipe);
    };
  }, [clearSidebarSwipe, connected, navLayout, setDesktopCollapsed, setDrawerOpen]);

  React.useEffect(() => {
    const onHash = () => {
      void (async () => {
        const next = initialView();
        if (next === viewRef.current) return;
        const seq = ++navSeqRef.current;
        if (dirty.current) {
          const ok = await confirm(t('shell.unsaved.leave'), {
            confirmLabel: t('confirm.discard'),
            destructive: true,
          });
          if (seq !== navSeqRef.current) return;
          if (!ok) {
            location.hash = viewRef.current;
            return;
          }
          dirty.current = false;
        }
        commitView(next);
      })();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [commitView, confirm, t]);

  React.useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  const onlineBot = (hash: string) => accounts.some(item => item.hash === hash);

  const offlineMasterOf = (slave: string) => {
    const link = relations.relations.find(item => item.slave === slave && !item.masterOnline);
    return link && !onlineBot(link.master) ? link.master : '';
  };

  const helpAnchorSlave = onlineBot(bot) ? bot : helpReturnBot.current;
  const helpOnlyMaster = view === 'help' ? offlineMasterOf(helpAnchorSlave) : '';

  const selectBot = async (next: string) => {
    if (next !== bot && next !== 'unity' && !onlineBot(next) && next !== helpOnlyMaster) {
      return false;
    }
    if (next !== bot && dirty.current) {
      if (
        !(await confirm(t('shell.unsaved.switchAccount'), {
          confirmLabel: t('confirm.discard'),
          destructive: true,
        }))
      ) {
        return false;
      }
      dirty.current = false;
    }
    if (view === 'help' && next === helpOnlyMaster && next && onlineBot(bot)) {
      helpReturnBot.current = bot;
    } else if (onlineBot(next)) {
      helpReturnBot.current = '';
    }
    applyBot(next);
    return true;
  };

  const navigate = async (next: View, targetBot?: string) => {
    const seq = ++navSeqRef.current;
    if (next !== viewRef.current && dirty.current) {
      const ok = await confirm(t('shell.unsaved.leave'), {
        confirmLabel: t('confirm.discard'),
        destructive: true,
      });
      if (seq !== navSeqRef.current || !ok) return;
      dirty.current = false;
    }
    commitView(next, targetBot);
    if (location.hash !== `#${next}`) location.hash = next;
  };

  const logout = async () => {
    if (dirty.current) {
      if (
        !(await confirm(t('shell.unsaved.logout'), {
          confirmLabel: t('confirm.discard'),
          destructive: true,
        }))
      ) {
        return;
      }
      dirty.current = false;
    }
    connectSeqRef.current += 1;
    navSeqRef.current += 1;
    if (standalone) removeSession('olivadice-token');
    connectedOnce.current = false;
    helpReturnBot.current = '';
    setDrawerOpen(false, false);
    setLoading(false);
    setToken('');
    setConnected(false);
    setConnectError('');
    setAccounts([]);
    setRelations({ available: false, accountHashes: [], relations: [] });
    setVersion('');
    setInputToken('');
    clearToasts();
  };

  const iconBtnClass =
    'h-8 w-7 rounded-sm border border-transparent hover:border-border sm:h-9 sm:w-9';

  const themeToggle = standalone ? (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={iconBtnClass}
      onClick={() => setTheme(value => (value === 'dark' ? 'light' : 'dark'))}
      title={theme === 'dark' ? t('shell.theme.toLight') : t('shell.theme.toDark')}
      aria-label={theme === 'dark' ? t('shell.theme.toLight') : t('shell.theme.toDark')}
    >
      {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </Button>
  ) : null;

  if (!connected) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-3 py-8 sm:px-6">
          <div className="od-page-enter mx-auto w-full max-w-[480px] overflow-hidden rounded-lg border border-border bg-card">
            <PanelBar
              title={<BrandMark compact />}
              action={
                <>
                  <LanguageMenu align="right" />
                  {themeToggle}
                </>
              }
            />
            <div className="p-4 sm:p-6">
              {preview && (
                <InlineAlert
                  tone="warning"
                  className="mb-4"
                >
                  {standalone ? t('auth.preview.standalone') : t('auth.preview.official')}
                </InlineAlert>
              )}
              {standalone ? (
                <>
                  <div className="flex items-center gap-3">
                    <LogoMark className="h-8 w-8" />
                    <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                      {t('auth.standalone.title')}
                    </h1>
                  </div>
                  <p className="mt-3 break-words text-xs leading-5 text-muted-foreground">
                    {t('auth.standalone.tokenPathPrefix')}{' '}
                    <code className="break-all rounded-sm border border-border bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                      plugin/data/OlivaDiceWebUIStandalone/admin-token.txt
                    </code>
                  </p>
                  {connectError && (
                    <InlineAlert
                      tone="error"
                      className="mt-3"
                    >
                      {translateText(connectError)}
                    </InlineAlert>
                  )}
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={event => {
                      event.preventDefault();
                      void connect(inputToken.trim());
                    }}
                  >
                    <Input
                      type="password"
                      autoComplete="off"
                      className="font-mono"
                      value={inputToken}
                      onChange={event => setInputToken(event.target.value)}
                      placeholder={t('auth.standalone.tokenPlaceholder')}
                      disabled={preview}
                      required
                    />
                    <Button
                      type="submit"
                      className="w-full"
                      disabled={loading || preview}
                    >
                      {loading ? t('auth.standalone.connecting') : t('auth.standalone.connect')}
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </form>
                  <p className="mt-4 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                    {t('auth.standalone.remoteHint')}
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <LogoMark className="h-8 w-8" />
                    <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                      {loading
                        ? t('auth.official.connectingTitle')
                        : t('auth.official.disconnectedTitle')}
                    </h1>
                  </div>
                  <p className="mt-3 break-words text-xs leading-5 text-muted-foreground sm:text-sm sm:leading-6">
                    {connectError ? translateText(connectError) : t('auth.official.defaultMessage')}
                  </p>
                  <Button
                    type="button"
                    className="mt-5 w-full"
                    disabled={loading || preview}
                    onClick={() => void connect('')}
                  >
                    {loading ? t('auth.standalone.connecting') : t('auth.official.reconnect')}
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                  <p className="mt-4 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                    {t('auth.official.hint')}
                  </p>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  const pageOnlyMaster = Boolean(helpOnlyMaster && bot === helpOnlyMaster);
  const current = accounts.find(account => account.hash === bot);
  const slaveMaster = relations.relations.find(item => item.slave === bot)?.master || '';
  const helpAnchorAccount = accounts.find(item => item.hash === helpAnchorSlave);

  const accountOptions = [
    ...accounts.map(account => ({ value: account.hash, label: translateAccountLabel(account) })),
    ...(helpOnlyMaster && !accounts.some(account => account.hash === helpOnlyMaster)
      ? [
          {
            value: helpOnlyMaster,
            label: t('shell.account.offlineMasterOption', { hash: helpOnlyMaster.slice(0, 8) }),
          },
        ]
      : []),
  ];

  const accountSelect = (mobile = false) => (
    <div className={mobile ? 'w-full sm:hidden' : 'hidden sm:block'}>
      <Select
        ariaLabel={mobile ? t('shell.account.mobileSelectAria') : t('shell.account.selectAria')}
        size="sm"
        className={mobile ? 'w-full' : 'w-48 md:w-60 xl:w-64'}
        align={mobile ? 'left' : 'right'}
        value={bot}
        onChange={value => void selectBot(value)}
        options={accountOptions}
      />
    </div>
  );

  const controls = () => (
    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
      {accountSelect()}
      <LanguageMenu
        align="right"
        mobileFixed
      />
      <NotificationBell />
      {themeToggle}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={iconBtnClass}
        onClick={() => setNavLayout(value => (value === 'side' ? 'top' : 'side'))}
        title={navLayout === 'side' ? t('shell.layout.toTop') : t('shell.layout.toSide')}
        aria-label={navLayout === 'side' ? t('shell.layout.toTop') : t('shell.layout.toSide')}
      >
        {navLayout === 'side' ? (
          <PanelTop className="h-4 w-4" />
        ) : (
          <PanelLeft className="h-4 w-4" />
        )}
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={iconBtnClass}
        disabled={loading}
        onClick={() => void connect(token)}
        title={t('shell.refreshAccounts')}
        aria-label={t('shell.refreshAccounts')}
      >
        <RotateCcw className={cn('h-4 w-4', loading && 'animate-spin')} />
      </Button>
      {standalone && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={iconBtnClass}
          onClick={() => void logout()}
          title={t('shell.logout')}
          aria-label={t('shell.logout')}
        >
          <LogOut className="h-4 w-4" />
        </Button>
      )}
    </div>
  );

  const globalScope =
    view === 'backup' || view === 'server' || (!current && !pageOnlyMaster) || bot === 'unity';

  const scopeLabel = pageOnlyMaster
    ? t('shell.account.offlineMasterScope')
    : globalScope
      ? t('shell.scope.global')
      : current
        ? translateAccountLabel(current)
        : t('shell.scope.global');

  const page = (
    <main
      id="od-shell-main"
      className="mx-auto max-w-[1440px] px-3 py-4 sm:px-4 sm:py-5 md:px-6 md:py-6"
    >
      <div className="mb-4 flex flex-col gap-2 border-b border-border/70 pb-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
          <span className="shrink-0">{t('shell.scope.label')}</span>
          <span
            aria-hidden="true"
            className="font-mono text-muted-foreground/60"
          >
            /
          </span>
          <span
            style={{
              color: globalScope ? 'hsl(var(--status-error))' : 'hsl(var(--status-success))',
            }}
            className="break-words font-mono font-semibold"
          >
            {scopeLabel}
          </span>
        </div>
        {accountSelect(true)}
      </div>
      <div
        key={view}
        className="od-page-enter"
      >
        {view === 'dashboard' && (
          <Dashboard
            token={token}
            bot={bot}
            accounts={accounts}
            navigate={navigate}
            selectBot={selectBot}
            notify={pageNotify.dashboard}
          />
        )}
        {view === 'accounts' && (
          <AccountsPage
            token={token}
            bot={bot}
            accounts={accounts}
            selectBot={selectBot}
            notify={pageNotify.accounts}
          />
        )}
        {view === 'settings' && (
          <SettingsPage
            token={token}
            bot={bot}
            notify={pageNotify.settings}
          />
        )}
        {view === 'replies' &&
          (bot === 'unity' ? (
            <SelectAccount
              accounts={accounts}
              selectBot={selectBot}
            />
          ) : (
            <RepliesPage
              key={bot}
              token={token}
              bot={bot}
              notify={pageNotify.replies}
              onDirtyChange={onDirtyChange}
            />
          ))}
        {view === 'chance-custom' && (
          <ChanceCustomPage
            token={token}
            bot={bot}
            notify={pageNotify['chance-custom']}
            onDirtyChange={onDirtyChange}
          />
        )}
        {view === 'help' &&
          (bot === 'unity' ? (
            <SelectAccount
              accounts={accounts}
              selectBot={selectBot}
            />
          ) : (
            <HelpPage
              token={token}
              bot={bot}
              notify={pageNotify.help}
              onDirtyChange={onDirtyChange}
              masterHash={slaveMaster}
              pageOnlyMaster={pageOnlyMaster}
              returnAccountLabel={
                helpAnchorAccount ? translateAccountLabel(helpAnchorAccount) : helpAnchorSlave
              }
            />
          ))}
        {view === 'censor' && (
          <CensorPage
            token={token}
            bot={bot}
            notify={pageNotify.censor}
          />
        )}
        {view === 'decks' && (
          <DecksPage
            token={token}
            bot={bot}
            notify={pageNotify.decks}
          />
        )}
        {view === 'backup' && (
          <BackupPage
            token={token}
            notify={pageNotify.backup}
            onDirtyChange={onDirtyChange}
          />
        )}
        {standalone && view === 'server' && (
          <ServerPage
            token={token}
            notify={pageNotify.server}
            onDirtyChange={onDirtyChange}
          />
        )}
      </div>
    </main>
  );

  const isSide = navLayout === 'side';
  const sidebarExpanded = isSide && (isNarrow ? menuOpen : !sidebarCollapsed);
  const sidebarToggleLabel = isNarrow
    ? menuOpen
      ? t('shell.menu.close')
      : t('shell.menu.open')
    : sidebarCollapsed
      ? t('shell.sidebar.expand')
      : t('shell.sidebar.collapse');
  const headerBrandVisible = !isSide || isNarrow || sidebarCollapsed;
  const headerSlashVisible = isSide && (isNarrow || sidebarCollapsed);

  return (
    <div
      id="od-shell"
      ref={shellRef}
      data-nav-layout={navLayout}
      data-sidebar-open={String(isSide && menuOpen)}
      data-sidebar-collapsed={String(isSide && sidebarCollapsed)}
      className="od-shell-enter min-h-screen bg-background text-foreground"
    >
      <div
        id="od-sidebar-backdrop"
        aria-hidden="true"
        className="fixed inset-0 z-30 bg-black/55"
        onClick={() => setDrawerOpen(false)}
      />
      <aside
        id="od-sidebar"
        ref={sidebarRef}
        aria-hidden={!sidebarExpanded ? 'true' : undefined}
        className="fixed inset-y-0 left-0 z-40 flex w-[11.5rem] max-w-[85vw] flex-col border-r border-border bg-card"
      >
        <div className="flex h-12 items-center gap-2 border-b border-border px-3">
          <BrandMark
            compact
            tabIndex={sidebarExpanded ? 0 : -1}
            onClick={() => void navigate('dashboard')}
          />
          <button
            ref={sidebarCloseRef}
            type="button"
            tabIndex={sidebarExpanded ? 0 : -1}
            className={
              'ml-auto flex h-8 w-8 items-center justify-center rounded-sm ' +
              'text-muted-foreground transition-colors hover:bg-accent ' +
              'hover:text-foreground lg:hidden'
            }
            aria-label={t('shell.menu.close')}
            onClick={() => setDrawerOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <nav
          id="od-sidebar-nav"
          className="flex-1 space-y-5 overflow-y-auto px-2 py-4"
        >
          {nav.map(group => (
            <div key={group.headingKey}>
              <div className="mb-1.5 px-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {t(group.headingKey)}
              </div>
              <div className="space-y-0.5">
                {group.items.map(({ id, icon: Icon }) => {
                  const active = view === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      tabIndex={sidebarExpanded ? 0 : -1}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => void navigate(id)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 ' +
                          'text-left text-sm transition-colors',
                        active
                          ? 'bg-primary font-medium text-primary-foreground'
                          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                      )}
                    >
                      <Icon
                        className={cn('h-4 w-4 shrink-0', active && 'text-primary-foreground')}
                      />
                      <span className="truncate">{labels[id]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="flex items-center gap-1.5 border-t border-border bg-bar px-3 py-2 font-mono text-[11px] text-muted-foreground">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: 'hsl(var(--status-success))' }}
          />
          <span className="truncate">{t('shell.status.connected')}</span>
          {version && (
            <span className="ml-auto shrink-0 tabular-nums text-foreground/80">v{version}</span>
          )}
        </div>
      </aside>
      <div
        id="od-shell-content"
        className="min-w-0"
      >
        <header
          id="od-shell-header"
          className="sticky top-0 z-20 border-b border-border bg-card"
        >
          <div className="flex h-12 items-center justify-between gap-2 px-3 md:px-6">
            <div className="flex min-w-0 items-center">
              <div
                className="od-header-slot od-header-menu-slot"
                data-visible={String(isSide)}
                aria-hidden={!isSide ? 'true' : undefined}
              >
                <Button
                  ref={sidebarToggleRef}
                  type="button"
                  size="icon"
                  variant="ghost"
                  tabIndex={isSide ? 0 : -1}
                  title={sidebarToggleLabel}
                  aria-label={sidebarToggleLabel}
                  aria-expanded={sidebarExpanded}
                  className="h-8 w-8 shrink-0 rounded-sm"
                  onClick={toggleSidebar}
                >
                  <Menu className="h-4 w-4" />
                </Button>
              </div>
              <div
                className="od-header-slot od-header-brand-slot"
                data-visible={String(headerBrandVisible)}
                aria-hidden={!headerBrandVisible ? 'true' : undefined}
              >
                <BrandMark
                  compact
                  tabIndex={headerBrandVisible ? 0 : -1}
                  onClick={() => void navigate('dashboard')}
                />
              </div>
              <div
                className="od-header-slot od-header-slash-slot"
                data-visible={String(headerSlashVisible)}
                aria-hidden="true"
              >
                <span className="w-2.5 text-center font-mono text-xs text-muted-foreground/50 sm:text-sm">
                  /
                </span>
              </div>
              <div
                className="od-header-title-slot"
                data-visible={String(isSide)}
                aria-hidden={!isSide ? 'true' : undefined}
              >
                <span className="min-w-0 overflow-hidden truncate text-xs font-semibold text-foreground sm:text-sm">
                  {labels[view]}
                </span>
              </div>
            </div>
            {controls()}
          </div>
          <div
            id="od-topnav-wrap"
            aria-hidden={isSide ? 'true' : undefined}
          >
            <div className="min-h-0 overflow-hidden">
              <nav
                ref={topNavRef}
                className="relative flex items-stretch overflow-x-auto overflow-y-hidden scroll-smooth border-t border-border bg-bar/50 px-2 md:px-6"
              >
                {nav
                  .flatMap(group => group.items)
                  .map(({ id, icon: Icon }, index) => {
                    const active = view === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        tabIndex={isSide ? -1 : 0}
                        data-active={active ? 'true' : undefined}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => void navigate(id)}
                        className={cn(
                          'relative z-10 flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 ' +
                            'border-b-transparent px-3 py-2 text-xs transition-colors sm:text-sm',
                          index > 0 && 'border-l border-l-border/80',
                          active
                            ? 'font-medium text-accent-foreground'
                            : 'text-muted-foreground hover:bg-accent/55 hover:text-foreground',
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4',
                            active && 'text-primary',
                          )}
                        />
                        <span>{labels[id]}</span>
                      </button>
                    );
                  })}
                <span
                  ref={topNavIndicatorRef}
                  aria-hidden="true"
                  className="od-topnav-indicator"
                />
              </nav>
            </div>
          </div>
        </header>
        {page}
      </div>
    </div>
  );
}

export function OlivaDiceApp() {
  const { t } = useI18n();
  const [view, setView] = React.useState<View>(initialView);
  const labels = React.useMemo<Record<View, string>>(
    () => ({
      dashboard: t(VIEW_LABEL_KEYS.dashboard),
      accounts: t(VIEW_LABEL_KEYS.accounts),
      settings: t(VIEW_LABEL_KEYS.settings),
      replies: t(VIEW_LABEL_KEYS.replies),
      'chance-custom': t(VIEW_LABEL_KEYS['chance-custom']),
      help: t(VIEW_LABEL_KEYS.help),
      censor: t(VIEW_LABEL_KEYS.censor),
      decks: t(VIEW_LABEL_KEYS.decks),
      backup: t(VIEW_LABEL_KEYS.backup),
      server: t(VIEW_LABEL_KEYS.server),
    }),
    [t],
  );
  return (
    <NotificationProvider
      currentPage={view}
      pageLabels={labels}
    >
      <OlivaDiceShell
        view={view}
        setView={setView}
        labels={labels}
      />
    </NotificationProvider>
  );
}

function SelectAccount({
  accounts,
  selectBot,
}: {
  accounts: Account[];
  selectBot: (bot: string) => Promise<boolean>;
}) {
  const { t, translateAccountLabel } = useI18n();
  const bots = accounts.filter(item => item.hash !== 'unity');
  return (
    <div className="od-tab-panel-enter max-w-xl overflow-hidden rounded-lg border border-border bg-card">
      <PanelBar title={t('shell.selectAccount.title')} />
      <div className="p-4 sm:p-5">
        <p className="text-sm leading-6 text-muted-foreground">{t('shell.selectAccount.detail')}</p>
        {bots.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {bots.map(item => (
              <Button
                key={item.hash}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void selectBot(item.hash)}
              >
                {translateAccountLabel(item)}
              </Button>
            ))}
          </div>
        ) : (
          <InlineAlert
            tone="warning"
            className="mt-4"
          >
            {t('shell.selectAccount.empty')}
          </InlineAlert>
        )}
      </div>
    </div>
  );
}
