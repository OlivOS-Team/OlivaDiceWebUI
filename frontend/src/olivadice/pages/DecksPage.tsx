import React from 'react';
import { DownloadCloud, Files, FolderOpen, RotateCcw, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { api, botQuery, uploadFile, type Deck } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import {
  Busy,
  DEFAULT_PAGE_SIZE,
  Empty,
  PaginationBar,
  PanelBar,
  SearchField,
  SectionTitle,
  Select,
  scrollIntoViewOnMobile,
  useConfirm,
} from '../ui';

type Props = { token: string; bot: string; notify: NotifyFunction };
type FileEntry = {
  name: string;
  kind: string;
  size: number;
  scope: string;
  loaded: boolean;
  groupCount: number;
};
type MarketEntry = {
  name: string;
  kind: string;
  author: string;
  version: string;
  description: string;
};
type MarketListState = {
  available: boolean;
  total: number;
  filtered: number;
  page: number;
  pageCount: number;
  decks: MarketEntry[];
};

const PAGE_SIZE = DEFAULT_PAGE_SIZE;

const kindLabel: Record<string, string> = { classic: 'JSON', yaml: 'YAML', excel: 'Excel' };
const detectKind = (name: string) =>
  /\.json5?$/i.test(name)
    ? 'classic'
    : /\.ya?ml$/i.test(name)
      ? 'yaml'
      : /\.xlsx?$/i.test(name)
        ? 'excel'
        : '';

export function DecksPage({ token, bot, notify }: Props) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [tab, setTab] = React.useState<'loaded' | 'files' | 'market'>('loaded');
  const [decks, setDecks] = React.useState<Deck[]>([]);
  const [files, setFiles] = React.useState<FileEntry[]>([]);
  const [market, setMarket] = React.useState<MarketListState | null>(null);
  const [groupCount, setGroupCount] = React.useState(0);
  const [folder, setFolder] = React.useState('');
  const [scopeChoice, setScopeChoice] = React.useState<{ bot: string; scope: string } | null>(null);
  const [loadingIndex, setLoadingIndex] = React.useState(true);
  const [loadingFiles, setLoadingFiles] = React.useState(false);
  const [loadingMarket, setLoadingMarket] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [loadedPage, setLoadedPage] = React.useState(1);
  const [groupPage, setGroupPage] = React.useState(1);
  const [filesPage, setFilesPage] = React.useState(1);
  const [marketPage, setMarketPage] = React.useState(1);
  const [prevMarketQuery, setPrevMarketQuery] = React.useState('');
  const [uploadKind, setUploadKind] = React.useState<'auto' | 'classic' | 'yaml' | 'excel'>('auto');
  const [selected, setSelected] = React.useState('');
  const fileRef = React.useRef<HTMLInputElement>(null);
  const deckListRef = React.useRef<HTMLDivElement>(null);
  const detailRef = React.useRef<HTMLDivElement>(null);
  const indexSeqRef = React.useRef(0);
  const filesSeqRef = React.useRef(0);
  const marketSeqRef = React.useRef(0);
  const marketSatisfiedKeyRef = React.useRef('');
  const marketInFlightRef = React.useRef(false);
  const mountedRef = React.useRef(true);
  const botRef = React.useRef(bot);
  botRef.current = bot;

  if (prevMarketQuery !== debouncedQuery) {
    setPrevMarketQuery(debouncedQuery);
    if (marketPage !== 1) setMarketPage(1);
  }

  const scope = bot === 'unity' ? 'unity' : scopeChoice?.bot === bot ? scopeChoice.scope : bot;
  const scopeRef = React.useRef(scope);
  scopeRef.current = scope;
  const tabRef = React.useRef(tab);
  tabRef.current = tab;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!query) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  const setScope = React.useCallback((next: string) => setScopeChoice({ bot, scope: next }), [bot]);

  const scopeName = scope === 'unity' ? t('shell.scope.shortGlobal') : t('shell.scope.account');
  const deckDisplayName = (name: string) => (name === '内置牌堆' ? t('decks.builtinName') : name);

  const selectDeck = (name: string) => {
    setSelected(name);
    setGroupPage(1);
    scrollIntoViewOnMobile(detailRef.current);
  };

  const loadIndex = React.useCallback(async () => {
    const seq = ++indexSeqRef.current;
    setLoadingIndex(true);
    try {
      const result = await api<{ decks: Deck[]; groupCount: number }>(
        `/api/decks${botQuery(bot)}`,
        token,
      );
      if (seq !== indexSeqRef.current) return;
      const next = result.decks;
      setDecks(next);
      setGroupCount(result.groupCount);
      setSelected(current =>
        next.some(item => item.name === current) ? current : next[0]?.name || '',
      );
    } catch (cause) {
      if (seq === indexSeqRef.current) {
        notify((cause as Error).message, { kind: 'error' });
      }
    } finally {
      if (seq === indexSeqRef.current) setLoadingIndex(false);
    }
  }, [bot, token, notify]);

  const loadFiles = React.useCallback(
    async (target: string) => {
      const seq = ++filesSeqRef.current;
      setLoadingFiles(true);
      try {
        const [list, location] = await Promise.all([
          api<{ files: FileEntry[] }>(`/api/deck-files${botQuery(target)}`, token),
          api<{ path: string }>(`/api/deck-folder${botQuery(target)}`, token),
        ]);
        if (seq !== filesSeqRef.current) return;
        setFiles(list.files);
        setFolder(location.path);
      } catch (cause) {
        if (seq === filesSeqRef.current) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === filesSeqRef.current) setLoadingFiles(false);
      }
    },
    [token, notify],
  );

  const loadMarket = React.useCallback(
    async (options: { refresh?: boolean; query: string; page: number }) => {
      const seq = ++marketSeqRef.current;
      marketInFlightRef.current = true;
      setLoadingMarket(true);
      try {
        const params = new URLSearchParams({
          q: options.query,
          page: String(options.page),
          pageSize: String(PAGE_SIZE),
        });
        if (options.refresh) params.set('refresh', '1');
        const next = await api<MarketListState>(
          `/api/deck-market/list?${params.toString()}`,
          token,
        );
        if (seq !== marketSeqRef.current) return;
        marketSatisfiedKeyRef.current = `${options.query}:${next.page}`;
        setMarket(next);
        setMarketPage(next.page);
      } catch (cause) {
        if (seq === marketSeqRef.current) {
          marketSatisfiedKeyRef.current = '';
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === marketSeqRef.current) {
          marketInFlightRef.current = false;
          setLoadingMarket(false);
        }
      }
    },
    [token, notify],
  );

  React.useEffect(() => {
    setDecks([]);
    setGroupCount(0);
    setSelected('');
    setLoadedPage(1);
    setGroupPage(1);
    setFiles([]);
    setFolder('');
    setFilesPage(1);
    void loadIndex();
    return () => {
      indexSeqRef.current += 1;
    };
  }, [bot, loadIndex]);

  React.useEffect(() => {
    setFiles([]);
    setFolder('');
    setFilesPage(1);
    filesSeqRef.current += 1;
    if (tab !== 'files') {
      setLoadingFiles(false);
      return;
    }
    void loadFiles(scope);
    return () => {
      filesSeqRef.current += 1;
    };
  }, [tab, scope, bot, loadFiles]);

  React.useEffect(() => {
    if (tab !== 'market') {
      if (marketInFlightRef.current) {
        marketSeqRef.current += 1;
        marketInFlightRef.current = false;
        marketSatisfiedKeyRef.current = '';
        setLoadingMarket(false);
      }
      return;
    }
    const key = `${debouncedQuery}:${marketPage}`;
    if (marketSatisfiedKeyRef.current === key) return;
    void loadMarket({ query: debouncedQuery, page: marketPage });
  }, [tab, debouncedQuery, marketPage, loadMarket]);

  React.useEffect(
    () => () => {
      marketSeqRef.current += 1;
      marketInFlightRef.current = false;
    },
    [],
  );

  const refreshMarket = () => {
    marketSatisfiedKeyRef.current = `${query}:1`;
    setDebouncedQuery(query);
    setPrevMarketQuery(query);
    setMarketPage(1);
    void loadMarket({ refresh: true, query, page: 1 });
  };

  const reload = async () => {
    const requestBot = bot;
    const requestScope = scope;
    setBusy(true);
    try {
      await api('/api/decks/reload', token, { bot: requestBot });
      notify(t('decks.reloaded'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      const tasks: Promise<unknown>[] = [loadIndex()];
      if (tabRef.current === 'files' && scopeRef.current === requestScope) {
        tasks.push(loadFiles(requestScope));
      }
      await Promise.all(tasks);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const upload = async (file?: File) => {
    if (!file) return;
    const requestBot = bot;
    const requestScope = scope;
    const kind = uploadKind === 'auto' ? detectKind(file.name) : uploadKind;
    if (!kind) {
      notify(t('decks.files.invalidKind'), { kind: 'warning' });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (
      !(await confirm(t('decks.files.installConfirm', { name: file.name, scope: scopeName }), {
        confirmLabel: t('action.install'),
      }))
    ) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot || scopeRef.current !== requestScope) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const uploadQuery =
        `?bot=${encodeURIComponent(requestScope)}` +
        `&kind=${kind}&name=${encodeURIComponent(file.name)}`;
      await uploadFile(`/api/deck-files/upload${uploadQuery}`, token, file);
      notify(t('decks.files.installed'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      const tasks: Promise<unknown>[] = [loadIndex()];
      if (tabRef.current === 'files' && scopeRef.current === requestScope) {
        tasks.push(loadFiles(requestScope));
      }
      await Promise.all(tasks);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const remove = async (file: FileEntry) => {
    const requestBot = bot;
    const requestScope = scope;
    if (
      !(await confirm(t('decks.files.deleteConfirm', { scope: scopeName, name: file.name }), {
        confirmLabel: t('action.delete'),
        destructive: true,
      }))
    ) {
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot || scopeRef.current !== requestScope) {
      return;
    }
    setBusy(true);
    try {
      await api('/api/deck-files/delete', token, {
        bot: requestScope,
        kind: file.kind,
        name: file.name,
      });
      notify(t('decks.files.deleted'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      const tasks: Promise<unknown>[] = [loadIndex()];
      if (tabRef.current === 'files' && scopeRef.current === requestScope) {
        tasks.push(loadFiles(requestScope));
      }
      await Promise.all(tasks);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const installMarket = async (entry: MarketEntry) => {
    const requestBot = bot;
    const requestScope = scope;
    if (
      !(await confirm(t('decks.market.installConfirm', { name: entry.name, scope: scopeName }), {
        confirmLabel: t('action.install'),
      }))
    ) {
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot || scopeRef.current !== requestScope) {
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ groups?: string[] }>('/api/deck-market/install', token, {
        bot: requestScope,
        kind: entry.kind,
        name: entry.name,
      });
      notify(
        result.groups?.length
          ? t('decks.market.installedWithGroups', { count: result.groups.length })
          : t('decks.market.installed'),
        { kind: 'success' },
      );
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setTab('loaded');
      setQuery('');
      setDebouncedQuery('');
      setLoadedPage(1);
      await loadIndex();
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const filtered = decks.filter(deck =>
    `${deck.name} ${deckDisplayName(deck.name)} ${deck.groups.join(' ')}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const loadedPageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentLoadedPage = Math.min(loadedPage, loadedPageCount);
  const loadedPageItems = filtered.slice(
    (currentLoadedPage - 1) * PAGE_SIZE,
    currentLoadedPage * PAGE_SIZE,
  );

  const active = decks.find(deck => deck.name === selected);
  const activeGroups = active?.groups || [];
  const groupPageCount = Math.max(1, Math.ceil(activeGroups.length / PAGE_SIZE));
  const currentGroupPage = Math.min(groupPage, groupPageCount);
  const groupPageItems = activeGroups.slice(
    (currentGroupPage - 1) * PAGE_SIZE,
    currentGroupPage * PAGE_SIZE,
  );

  const filesPageCount = Math.max(1, Math.ceil(files.length / PAGE_SIZE));
  const currentFilesPage = Math.min(filesPage, filesPageCount);
  const filePageItems = files.slice(
    (currentFilesPage - 1) * PAGE_SIZE,
    currentFilesPage * PAGE_SIZE,
  );

  const marketItems = market?.decks || [];
  const marketFilteredCount = market?.filtered ?? 0;
  const marketPageCount = market?.pageCount ?? 1;
  const currentMarketPage = market?.page ?? marketPage;

  const goToLoadedPage = (nextPage: number) => {
    setLoadedPage(nextPage);
    const first = filtered[(nextPage - 1) * PAGE_SIZE];
    if (first) {
      setSelected(first.name);
      setGroupPage(1);
    }
    if (deckListRef.current) deckListRef.current.scrollTop = 0;
  };

  return (
    <>
      <SectionTitle
        title={t('decks.title')}
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void reload()}
            disabled={busy}
          >
            <RotateCcw className={cn('mr-1.5 h-3.5 w-3.5', busy && 'animate-spin')} />
            {t('decks.reload')}
          </Button>
        }
      />

      <div
        role="tablist"
        className="mb-4 flex overflow-x-auto overflow-y-hidden border-b border-border"
      >
        {(
          [
            ['loaded', t('decks.tab.loaded')],
            ['files', t('decks.tab.files')],
            ['market', t('decks.tab.market')],
          ] as const
        ).map(([id, label]) => {
          const activeTab = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab}
              onClick={() => {
                setTab(id);
                setQuery('');
                setDebouncedQuery('');
                setLoadedPage(1);
                setMarketPage(1);
              }}
              className={cn(
                'shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm transition-colors ' +
                  'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset ' +
                  'focus-visible:ring-ring',
                activeTab
                  ? 'border-b-primary bg-card font-medium text-foreground'
                  : 'border-b-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground',
              )}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab !== 'loaded' && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t('decks.scope.label')}
          </span>
          {bot === 'unity' ? (
            <span className="font-mono text-xs font-medium text-foreground">
              {t('shell.scope.shortGlobal')}
            </span>
          ) : (
            <Select
              ariaLabel={t('decks.scope.aria')}
              value={scope}
              onChange={setScope}
              className="w-52"
              size="sm"
              options={[
                { value: bot, label: t('shell.scope.account') },
                { value: 'unity', label: t('shell.scope.shortGlobal') },
              ]}
            />
          )}
        </div>
      )}

      {tab === 'loaded' &&
        (loadingIndex ? (
          <Busy />
        ) : (
          <div
            key="loaded"
            className="od-tab-panel-enter"
          >
            <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <SearchField
                value={query}
                onChange={value => {
                  setQuery(value);
                  setLoadedPage(1);
                }}
                placeholder={t('decks.loaded.searchPlaceholder')}
              />
              <div className="flex items-center px-1 font-mono text-xs tabular-nums text-muted-foreground">
                {t('decks.loaded.summary', { groups: groupCount, sources: decks.length })}
              </div>
            </div>
            <div className="grid gap-3 lg:min-h-[500px] lg:grid-cols-[300px_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
                <PanelBar
                  title={t('decks.tab.loaded')}
                  meta={
                    <span className="font-mono tabular-nums">
                      {filtered.length} / {decks.length}
                    </span>
                  }
                />
                <div
                  ref={deckListRef}
                  className="max-h-[280px] flex-1 divide-y divide-border overflow-y-auto sm:max-h-[360px] lg:max-h-[620px]"
                >
                  {loadedPageItems.length ? (
                    loadedPageItems.map(deck => {
                      const isSelected = selected === deck.name;
                      return (
                        <button
                          key={deck.name}
                          type="button"
                          onClick={() => selectDeck(deck.name)}
                          className={cn(
                            'flex w-full items-center gap-2.5 px-3 py-2.5 text-left ' +
                              'transition-colors focus-visible:outline-none focus-visible:ring-1 ' +
                              'focus-visible:ring-inset focus-visible:ring-ring',
                            isSelected
                              ? 'bg-accent text-accent-foreground'
                              : 'text-foreground hover:bg-accent/45',
                          )}
                        >
                          <Files
                            className={cn(
                              'h-3.5 w-3.5 shrink-0',
                              isSelected ? 'text-accent-foreground' : 'text-muted-foreground',
                            )}
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">
                            {deckDisplayName(deck.name)}
                          </span>
                          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                            {deck.count}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <Empty
                      className="border-0 bg-transparent"
                      title={t('decks.loaded.emptySearch')}
                    />
                  )}
                </div>
                <PaginationBar
                  page={currentLoadedPage}
                  pageCount={loadedPageCount}
                  total={filtered.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={goToLoadedPage}
                />
              </div>
              <div
                ref={detailRef}
                className="flex min-w-0 scroll-mt-28 flex-col overflow-hidden rounded-lg border border-border bg-card"
              >
                <PanelBar
                  title={active ? deckDisplayName(active.name) : t('decks.loaded.groupsTitle')}
                  meta={active ? t('decks.loaded.groupCount', { count: active.count }) : undefined}
                />
                <div className="flex-1 p-4 sm:p-5">
                  {active ? (
                    <div
                      key={active.name}
                      className="od-tab-panel-enter"
                    >
                      <div className="mb-3 text-xs font-medium text-muted-foreground">
                        {t('decks.loaded.groupsTitle')}
                      </div>
                      {groupPageItems.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {groupPageItems.map(group => (
                            <span
                              key={group}
                              className="break-all rounded-sm border border-border bg-muted/50 px-2.5 py-1 font-mono text-xs text-foreground"
                            >
                              {group}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <Empty
                          className="border-0 bg-transparent"
                          title={t('decks.loaded.noGroups')}
                        />
                      )}
                    </div>
                  ) : (
                    <Empty
                      className="border-0 bg-transparent"
                      title={t('decks.loaded.selectEmpty')}
                    />
                  )}
                </div>
                {active && (
                  <PaginationBar
                    page={currentGroupPage}
                    pageCount={groupPageCount}
                    total={activeGroups.length}
                    pageSize={PAGE_SIZE}
                    onPageChange={setGroupPage}
                  />
                )}
              </div>
            </div>
          </div>
        ))}

      {tab === 'files' &&
        (loadingFiles ? (
          <Busy />
        ) : (
          <div
            key="files"
            className="od-tab-panel-enter"
          >
            <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border/70 pb-2 text-xs">
              <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-muted-foreground">
                <FolderOpen className="h-3.5 w-3.5 text-primary" />
                {t('decks.files.folder')}
              </span>
              <code className="min-w-0 break-all font-mono text-xs text-foreground">{folder}</code>
            </div>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept={uploadKind === 'auto' ? '.json,.json5,.yaml,.yml,.xlsx,.xls' : undefined}
                className="hidden"
                onChange={event => void upload(event.target.files?.[0])}
              />
              <Select
                ariaLabel={t('decks.files.kindAria')}
                value={uploadKind}
                onChange={value => setUploadKind(value as typeof uploadKind)}
                size="sm"
                className="w-full sm:w-48"
                options={[
                  { value: 'auto', label: t('decks.files.kindAuto') },
                  { value: 'classic', label: t('decks.files.kindClassic') },
                  { value: 'yaml', label: t('decks.files.kindYaml') },
                  { value: 'excel', label: t('decks.files.kindExcel') },
                ]}
              />
              <Button
                type="button"
                size="sm"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                {t('decks.files.install')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void loadFiles(scope)}
                disabled={busy}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                {t('decks.files.refresh')}
              </Button>
            </div>
            {filePageItems.length ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="divide-y divide-border">
                  {filePageItems.map(file => (
                    <div
                      key={`${file.kind}:${file.name}`}
                      className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/35"
                    >
                      <Files className="h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="break-all font-mono text-sm font-medium text-foreground">
                          {file.name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          <span>{kindLabel[file.kind] || file.kind}</span>
                          <span>{(file.size / 1024).toFixed(1)} KiB</span>
                          <span
                            className="font-medium"
                            style={{
                              color: file.loaded
                                ? 'hsl(var(--status-success))'
                                : 'hsl(var(--status-warning))',
                            }}
                          >
                            {file.loaded
                              ? t('decks.files.loadedStatus', { count: file.groupCount })
                              : t('decks.files.unloadedStatus')}
                          </span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t('decks.files.deleteAria', { name: file.name })}
                        disabled={busy}
                        onClick={() => void remove(file)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                <PaginationBar
                  page={currentFilesPage}
                  pageCount={filesPageCount}
                  total={files.length}
                  pageSize={PAGE_SIZE}
                  onPageChange={setFilesPage}
                />
              </div>
            ) : (
              <Empty
                title={t('decks.files.emptyTitle')}
                detail={t('decks.files.emptyDetail')}
              />
            )}
          </div>
        ))}

      {tab === 'market' &&
        (loadingMarket && !market ? (
          <Busy />
        ) : !market?.available ? (
          <Empty
            title={t('decks.market.unavailableTitle')}
            detail={t('decks.market.unavailableDetail')}
          />
        ) : (
          <div
            key="market"
            className="od-tab-panel-enter"
          >
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <SearchField
                  value={query}
                  onChange={setQuery}
                  placeholder={t('decks.market.searchPlaceholder')}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 self-start sm:self-auto"
                onClick={refreshMarket}
                disabled={busy || loadingMarket}
              >
                <RotateCcw className={cn('mr-1.5 h-3.5 w-3.5', loadingMarket && 'animate-spin')} />
                {t('decks.market.refresh')}
              </Button>
            </div>
            {marketItems.length ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div
                  className={cn(
                    'divide-y divide-border transition-opacity',
                    loadingMarket && 'opacity-60',
                  )}
                >
                  {marketItems.map(entry => (
                    <div
                      key={`${entry.kind}:${entry.name}`}
                      className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-muted/35 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <DownloadCloud className="h-4 w-4 shrink-0 text-primary" />
                          <span className="break-all text-sm font-semibold text-foreground">
                            {entry.name}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">
                            {kindLabel[entry.kind] || entry.kind}
                          </span>
                          {entry.author && (
                            <span className="break-words font-mono text-xs text-muted-foreground">
                              {entry.author}
                            </span>
                          )}
                          {entry.version && (
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {entry.version}
                            </span>
                          )}
                        </div>
                        {entry.description && (
                          <p className="mt-1.5 line-clamp-2 break-words text-xs leading-5 text-muted-foreground sm:text-sm">
                            {entry.description}
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0 self-start"
                        disabled={busy}
                        onClick={() => void installMarket(entry)}
                      >
                        {t('decks.market.installTo', { scope: scopeName })}
                      </Button>
                    </div>
                  ))}
                </div>
                <PaginationBar
                  page={currentMarketPage}
                  pageCount={marketPageCount}
                  total={marketFilteredCount}
                  pageSize={PAGE_SIZE}
                  disabled={loadingMarket}
                  onPageChange={setMarketPage}
                />
              </div>
            ) : loadingMarket ? (
              <Busy />
            ) : (
              <Empty title={t('decks.market.empty')} />
            )}
          </div>
        ))}
    </>
  );
}
