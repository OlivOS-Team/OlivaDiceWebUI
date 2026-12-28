import React from 'react';
import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, botQuery, saveJsonFile } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import {
  Busy,
  DEFAULT_PAGE_SIZE,
  Empty,
  InlineAlert,
  PaginationBar,
  PanelBar,
  SearchField,
  SectionTitle,
  useAnimatedPresence,
  useConfirm,
} from '../ui';

export type CensorFileSummary = { name: string; count: number };

export type CensorListState = {
  revision: string;
  scope: string;
  count: number;
  filtered: number;
  page: number;
  pageCount: number;
  words: string[];
  fromFileCount: number;
  inheritedCount: number;
  fileSummaries: CensorFileSummary[];
};

export type CensorFileView = {
  name: string;
  count: number;
  matched: number;
  page: number;
  pageCount: number;
  truncated: boolean;
  lines: string[];
};

export type CensorFailure = { line: number; text: string; reason: string };

export type CensorReport = {
  total: number;
  success: number;
  failed: number;
  failures: CensorFailure[];
};

type Props = {
  token: string;
  bot: string;
  notify: NotifyFunction;
};

const PAGE_SIZE = DEFAULT_PAGE_SIZE;

function toWordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter(item => typeof item === 'string') as string[];
  }
  if (typeof raw === 'string') {
    return raw.split(/\r?\n/);
  }
  if (raw && typeof raw === 'object') {
    const list = (raw as { censorList?: unknown }).censorList;
    if (Array.isArray(list)) {
      return list.filter(item => typeof item === 'string') as string[];
    }
  }
  return [];
}

function pendingCount(text: string) {
  return text.split(/\r?\n/).filter(line => line.trim()).length;
}

export function CensorPage({ token, bot, notify }: Props) {
  const { t, translateText } = useI18n();
  const confirm = useConfirm();
  const [state, setState] = React.useState<CensorListState | null>(null);
  const [fileView, setFileView] = React.useState<CensorFileView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [listLoading, setListLoading] = React.useState(false);
  const [fileLoading, setFileLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [draft, setDraft] = React.useState('');
  const [report, setReport] = React.useState<CensorReport | null>(null);
  const [editing, setEditing] = React.useState('');
  const [displayEditing, setDisplayEditing] = React.useState('');
  const [editDraft, setEditDraft] = React.useState('');
  const editPresence = useAnimatedPresence(Boolean(editing), 140);

  React.useEffect(() => {
    if (editing) setDisplayEditing(editing);
  }, [editing]);

  const activeEditing = editing || (editPresence.rendered ? displayEditing : '');
  const [page, setPage] = React.useState(1);
  const [filePage, setFilePage] = React.useState(1);
  const [library, setLibrary] = React.useState(false);
  const [fileName, setFileName] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);
  const loadSeqRef = React.useRef(0);
  const fileSeqRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const botRef = React.useRef(bot);
  const libraryRef = React.useRef(library);
  const fileNameRef = React.useRef(fileName);
  const satisfiedListKeyRef = React.useRef('');
  botRef.current = bot;
  libraryRef.current = library;
  fileNameRef.current = fileName;

  const scopeKey = `${bot}:${token}`;
  const [prevScope, setPrevScope] = React.useState(scopeKey);
  if (prevScope !== scopeKey) {
    setPrevScope(scopeKey);
    setState(null);
    setFileView(null);
    setDraft('');
    setEditing('');
    setQuery('');
    setDebouncedQuery('');
    setPage(1);
    setFilePage(1);
    setReport(null);
    setLibrary(false);
    setFileName('');
    setLoading(true);
  }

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

  const loadList = React.useCallback(
    async (nextQuery: string, nextPage: number, initial: boolean) => {
      const seq = ++loadSeqRef.current;
      const requestBot = bot;
      if (initial) setLoading(true);
      else setListLoading(true);
      try {
        const params = new URLSearchParams({
          bot: requestBot,
          q: nextQuery,
          page: String(nextPage),
          pageSize: String(PAGE_SIZE),
        });
        const result = await api<CensorListState>(`/api/censor/list?${params.toString()}`, token);
        if (seq !== loadSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return;
        }
        setState(result);
        satisfiedListKeyRef.current = `${requestBot}:${token}:${nextQuery}:${result.page}`;
        if (result.page !== nextPage) setPage(result.page);
      } catch (cause) {
        if (seq === loadSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === loadSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setLoading(false);
          setListLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  const loadFile = React.useCallback(
    async (targetName: string, nextQuery: string, nextPage: number) => {
      const seq = ++fileSeqRef.current;
      const requestBot = bot;
      setFileLoading(true);
      try {
        const params = new URLSearchParams({
          bot: requestBot,
          name: targetName,
          q: nextQuery,
          page: String(nextPage),
          pageSize: String(PAGE_SIZE),
        });
        const result = await api<CensorFileView>(`/api/censor/file?${params.toString()}`, token);
        if (seq !== fileSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return;
        }
        setFileView(result);
        if (result.name && result.name !== targetName) setFileName(result.name);
        if (result.page !== nextPage) setFilePage(result.page);
      } catch (cause) {
        if (seq === fileSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === fileSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setFileLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  React.useEffect(() => {
    satisfiedListKeyRef.current = '';
    loadSeqRef.current += 1;
    fileSeqRef.current += 1;
    return () => {
      loadSeqRef.current += 1;
      fileSeqRef.current += 1;
    };
  }, [scopeKey]);

  const initialLoadedScopeRef = React.useRef('');
  React.useEffect(() => {
    if (library) return;
    const currentKey = `${scopeKey}:${debouncedQuery}:${page}`;
    if (satisfiedListKeyRef.current === currentKey) return;
    const isInitial = initialLoadedScopeRef.current !== scopeKey;
    initialLoadedScopeRef.current = scopeKey;
    void loadList(debouncedQuery, page, isInitial);
  }, [scopeKey, library, debouncedQuery, page, loadList]);

  React.useEffect(() => {
    if (!library) return;
    void loadFile(fileName, debouncedQuery, filePage);
  }, [scopeKey, library, fileName, debouncedQuery, filePage, loadFile]);

  React.useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) setEditing('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, busy]);

  const totalCount = state?.count ?? 0;
  const filteredCount = state?.filtered ?? 0;
  const pageCount = state?.pageCount ?? 1;
  const currentPage = state?.page ?? page;
  const pageItems = state?.words ?? [];
  const files = state?.fileSummaries ?? [];
  const activeFileSummary = files.find(item => item.name === fileName) || files[0];
  const scopeHint = bot === 'unity' ? t('censor.scopeGlobal') : t('censor.scopeAccount');

  const compactParams = (overrideQuery = debouncedQuery, overridePage = page) => ({
    compact: true,
    revision: state?.revision,
    q: overrideQuery,
    page: overridePage,
    pageSize: PAGE_SIZE,
  });

  const addWords = async () => {
    const requestBot = bot;
    const lines = draft.split(/\r?\n/);
    if (!lines.some(line => line.trim())) {
      notify(t('censor.add.emptyError'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ value: CensorListState & { report?: CensorReport } }>(
        '/api/censor',
        token,
        { bot: requestBot, action: 'add', words: lines, ...compactParams() },
      );
      const next = result.value;
      const summary = next.report;
      if (!summary) {
        notify(t('censor.add.submittedFallback'), { kind: 'warning' });
        if (mountedRef.current && botRef.current === requestBot) {
          satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:${next.page}`;
          setState(next);
          setPage(next.page);
        }
        return;
      }
      const kind =
        summary.failed > 0 && summary.success === 0
          ? 'error'
          : summary.failed > 0
            ? 'warning'
            : 'success';
      notify(
        t('censor.add.summary', {
          total: summary.total,
          success: summary.success,
          failed: summary.failed,
        }),
        { kind },
      );
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:${next.page}`;
      setState(next);
      setPage(next.page);
      setReport(summary);
      if (summary.success) setDraft('');
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const saveEdit = async () => {
    const requestBot = bot;
    const targetWord = editing;
    const value = editDraft.trim();
    if (!value || value === targetWord) {
      setEditing('');
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ value: CensorListState }>('/api/censor', token, {
        bot: requestBot,
        action: 'replace',
        word: targetWord,
        words: { value },
        ...compactParams(),
      });
      notify(t('censor.edit.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:${result.value.page}`;
      setState(result.value);
      setPage(result.value.page);
      setEditing('');
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const deleteWord = async (word: string) => {
    const requestBot = bot;
    const ok = await confirm(t('censor.deleteConfirm', { word }), {
      confirmLabel: t('action.delete'),
      destructive: true,
    });
    if (!ok || !mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      const result = await api<{ value: CensorListState }>('/api/censor', token, {
        bot: requestBot,
        action: 'delete',
        word,
        ...compactParams(),
      });
      notify(t('censor.deleted'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:${result.value.page}`;
      setState(result.value);
      setPage(result.value.page);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const exportWords = async () => {
    const requestBot = bot;
    try {
      const result = await api<{ words: string[] }>(
        `/api/censor/export${botQuery(requestBot)}`,
        token,
      );
      saveJsonFile({ censorList: result.words }, `olivadice-censor-${requestBot}.json`);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    }
  };

  const importWords = async (file?: File) => {
    if (!file) return;
    const requestBot = bot;
    try {
      const text = await file.text();
      if (!mountedRef.current || botRef.current !== requestBot) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
      const incoming = toWordList(parsed);
      if (!incoming.length) {
        notify(t('censor.import.emptyError'), { kind: 'warning' });
        return;
      }
      const ok = await confirm(t('censor.import.confirm', { count: incoming.length }), {
        confirmLabel: t('action.import'),
      });
      if (!ok || !mountedRef.current || botRef.current !== requestBot) return;
      setBusy(true);
      const result = await api<{ value: CensorListState }>('/api/censor', token, {
        bot: requestBot,
        action: 'import',
        words: incoming,
        ...compactParams('', 1),
      });
      notify(t('censor.import.done', { count: incoming.length }), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}::1`;
      setState(result.value);
      setReport(null);
      setQuery('');
      setDebouncedQuery('');
      setPage(1);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const reloadFromDisk = async () => {
    const requestBot = bot;
    const ok = await confirm(t('censor.reload.confirm'), {
      confirmLabel: t('action.reload'),
    });
    if (!ok || !mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      const result = await api<{ value: CensorListState }>('/api/censor', token, {
        bot: requestBot,
        action: 'reload',
        ...compactParams(debouncedQuery, 1),
      });
      notify(t('censor.reload.done'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:1`;
      setState(result.value);
      setReport(null);
      setPage(1);
      if (libraryRef.current) {
        const nextFiles = result.value.fileSummaries;
        if (!nextFiles.length) {
          setLibrary(false);
          setFileView(null);
          setFileName('');
        } else {
          const nextName = nextFiles.some(item => item.name === fileNameRef.current)
            ? fileNameRef.current
            : nextFiles[0].name;
          setFileName(nextName);
          setFilePage(1);
          void loadFile(nextName, debouncedQuery, 1);
        }
      }
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const clearAll = async () => {
    const requestBot = bot;
    const ok = await confirm(t('censor.clear.confirm'), {
      confirmLabel: t('action.clear'),
      destructive: true,
    });
    if (!ok || !mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      const result = await api<{ value: CensorListState }>('/api/censor', token, {
        bot: requestBot,
        action: 'clear',
        ...compactParams(debouncedQuery, 1),
      });
      notify(t('censor.clear.done'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:1`;
      setState(result.value);
      setPage(1);
      setReport(null);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <>
      <SectionTitle
        title={t('censor.title')}
        meta={!loading ? t('censor.list.count', { count: totalCount }) : undefined}
      />

      <InlineAlert
        tone="info"
        className="mb-4"
      >
        {scopeHint}
      </InlineAlert>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".json,.txt,application/json,text/plain"
            className="hidden"
            onChange={event => void importWords(event.target.files?.[0])}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => inputRef.current?.click()}
            disabled={busy || library}
          >
            <Upload className="mr-1.5 h-4 w-4" />
            {t('censor.import')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void exportWords()}
            disabled={busy || library || !totalCount}
          >
            <Download className="mr-1.5 h-4 w-4" />
            {t('censor.export')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void reloadFromDisk()}
            disabled={busy}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" />
            {t('action.refreshFromDisk')}
          </Button>
        </div>

        {!loading && files.length > 0 && (
          <div className="flex w-fit max-w-full divide-x divide-border overflow-hidden rounded-sm border border-border bg-bar/50">
            <button
              type="button"
              aria-pressed={!library}
              onClick={() => {
                setLibrary(false);
                setQuery('');
                setDebouncedQuery('');
                setPage(1);
              }}
              className={cn(
                'px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none ' +
                  'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm',
                library
                  ? 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  : 'bg-primary text-primary-foreground',
              )}
            >
              {t('censor.tab.custom')}
            </button>
            <button
              type="button"
              aria-pressed={library}
              onClick={() => {
                setLibrary(true);
                setQuery('');
                setDebouncedQuery('');
                setPage(1);
                setFilePage(1);
                setFileName(current => current || files[0].name);
              }}
              className={cn(
                'px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none ' +
                  'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm',
                library
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {t('censor.tab.library')}
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <Busy />
      ) : library && activeFileSummary ? (
        <div
          key="library"
          className="od-tab-panel-enter overflow-hidden rounded-lg border border-border bg-card"
        >
          <PanelBar
            title={t('censor.library.title')}
            meta={t('censor.library.countHint', { count: activeFileSummary.count })}
          />
          <div className="space-y-3 border-b border-border bg-bar/30 p-3 sm:p-4">
            {files.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {files.map(item => {
                  const active = item.name === activeFileSummary.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setFileName(item.name);
                        setFilePage(1);
                      }}
                      className={cn(
                        'max-w-full break-all rounded-sm border px-2.5 py-1 text-left font-mono text-xs ' +
                          'transition-colors focus-visible:outline-none focus-visible:ring-1 ' +
                          'focus-visible:ring-inset focus-visible:ring-ring',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card text-muted-foreground hover:border-primary/50 ' +
                              'hover:bg-accent hover:text-foreground',
                      )}
                    >
                      <span>{item.name}</span>
                      <span
                        className={cn(
                          'ml-1.5 tabular-nums',
                          active ? 'text-primary-foreground/80' : 'text-muted-foreground/80',
                        )}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {files.length === 1 && (
              <p className="break-all font-mono text-xs text-muted-foreground">
                {activeFileSummary.name}
              </p>
            )}
            <SearchField
              value={query}
              onChange={value => {
                setQuery(value);
                setFilePage(1);
              }}
              placeholder={t('censor.library.searchPlaceholder')}
            />
          </div>
          <div className="max-h-[380px] divide-y divide-border overflow-y-auto sm:max-h-[480px] lg:max-h-[560px]">
            {fileLoading && !fileView ? (
              <Busy />
            ) : fileView && fileView.lines.length ? (
              fileView.lines.map((line, index) => (
                <div
                  key={`${fileView.name}-${fileView.page}-${index}`}
                  className={cn(
                    'flex items-baseline gap-3 px-4 py-1.5 text-sm text-foreground transition-opacity',
                    fileLoading && 'opacity-60',
                  )}
                >
                  <span className="w-10 shrink-0 select-none text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {(fileView.page - 1) * PAGE_SIZE + index + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-all font-mono text-xs sm:text-sm">
                    {line || (
                      <span className="italic text-muted-foreground/60">
                        {t('censor.library.emptyLine')}
                      </span>
                    )}
                  </span>
                </div>
              ))
            ) : fileLoading ? (
              <Busy />
            ) : (
              <Empty
                className="border-0 bg-transparent"
                title={t('censor.library.emptySearch')}
              />
            )}
          </div>
          <PaginationBar
            page={fileView?.page ?? filePage}
            pageCount={fileView?.pageCount ?? 1}
            total={fileView?.matched ?? 0}
            pageSize={PAGE_SIZE}
            disabled={fileLoading}
            onPageChange={setFilePage}
          />
        </div>
      ) : (
        <div
          key="custom"
          className="od-tab-panel-enter grid items-start gap-3 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.15fr)]"
        >
          <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
            <PanelBar
              title={t('censor.list.title')}
              meta={t('censor.list.count', { count: totalCount })}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className={
                    'h-7 px-2 text-xs text-muted-foreground hover:bg-destructive/10 ' +
                    'hover:text-destructive'
                  }
                  onClick={() => void clearAll()}
                  disabled={busy || !totalCount}
                >
                  {t('action.clear')}
                </Button>
              }
            />
            <div className="border-b border-border bg-bar/30 p-3">
              <SearchField
                value={query}
                onChange={value => {
                  setQuery(value);
                  setPage(1);
                }}
                placeholder={t('censor.list.searchPlaceholder')}
              />
            </div>
            <div
              className={cn(
                'max-h-[360px] divide-y divide-border overflow-y-auto transition-opacity lg:max-h-[520px]',
                listLoading && 'opacity-60',
              )}
            >
              {pageItems.length ? (
                pageItems.map(word => (
                  <div
                    key={word}
                    className="flex items-center gap-2 px-3 py-2 transition-colors hover:bg-accent/20"
                  >
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-sm text-foreground"
                      title={word}
                    >
                      {word}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2 text-xs"
                      onClick={() => {
                        setEditing(word);
                        setEditDraft(word);
                      }}
                      disabled={busy}
                    >
                      {t('action.edit')}
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label={t('censor.list.deleteAria', { word })}
                      className={
                        'h-7 w-7 shrink-0 text-destructive hover:border-destructive/50 ' +
                        'hover:bg-destructive/10 hover:text-destructive'
                      }
                      onClick={() => void deleteWord(word)}
                      disabled={busy}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))
              ) : listLoading ? (
                <Busy />
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={totalCount ? t('censor.list.emptySearch') : t('censor.list.empty')}
                />
              )}
            </div>
            <PaginationBar
              page={currentPage}
              pageCount={pageCount}
              total={filteredCount}
              pageSize={PAGE_SIZE}
              disabled={listLoading}
              onPageChange={setPage}
            />
          </div>

          <div className="min-w-0 space-y-3">
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <PanelBar title={t('censor.add.title')} />
              <div className="p-4">
                <p className="text-xs leading-5 text-muted-foreground">{t('censor.add.hint')}</p>
                <Textarea
                  aria-label={t('censor.add.title')}
                  className="mt-3 min-h-[180px] resize-y font-mono text-base leading-6 sm:min-h-[220px] sm:text-sm"
                  placeholder={t('censor.add.placeholder')}
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {t('censor.add.pending', { count: pendingCount(draft) })}
                  </span>
                  <Button
                    type="button"
                    onClick={() => void addWords()}
                    disabled={busy || !draft.trim()}
                  >
                    <Plus className="mr-1.5 h-4 w-4" />
                    {t('censor.add.submit')}
                  </Button>
                </div>
              </div>
            </div>

            {report && (
              <div className="od-disclosure-enter overflow-hidden rounded-lg border border-border bg-card">
                <div className="grid grid-cols-3 divide-x divide-border border-b border-border bg-background text-center">
                  <div className="px-2 py-3 sm:px-3">
                    <div className="font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                      {report.total}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t('censor.report.total')}
                    </div>
                  </div>
                  <div className="px-2 py-3 sm:px-3">
                    <div
                      className="font-mono text-xl font-semibold tabular-nums sm:text-2xl"
                      style={{ color: 'hsl(var(--status-success))' }}
                    >
                      {report.success}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t('censor.report.success')}
                    </div>
                  </div>
                  <div className="px-2 py-3 sm:px-3">
                    <div
                      className="font-mono text-xl font-semibold tabular-nums sm:text-2xl"
                      style={{ color: 'hsl(var(--status-error))' }}
                    >
                      {report.failed}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t('censor.report.failed')}
                    </div>
                  </div>
                </div>
                {report.failures.length ? (
                  <ul className="max-h-48 divide-y divide-border overflow-y-auto text-xs leading-5 sm:text-sm">
                    {report.failures.map(item => (
                      <li
                        key={`${item.line}-${item.text}-${item.reason}`}
                        style={{ backgroundColor: 'hsl(var(--status-error) / 0.06)' }}
                        className="break-all px-3 py-2 font-mono text-foreground"
                      >
                        {t('censor.report.failureLine', {
                          line: item.line,
                          text: item.text,
                          reason: translateText(item.reason),
                        })}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p
                    className="px-4 py-3 text-xs font-medium sm:text-sm"
                    style={{ color: 'hsl(var(--status-success))' }}
                  >
                    {t('censor.report.allSuccess')}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {editPresence.rendered && activeEditing && (
        <div
          aria-hidden={editPresence.closing || undefined}
          className={cn(
            'fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4',
            editPresence.closing ? 'od-dialog-backdrop-out' : 'od-dialog-backdrop-in',
          )}
          onPointerDown={event => {
            if (!editPresence.closing && event.target === event.currentTarget && !busy) {
              setEditing('');
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="censor-edit-title"
            className={cn(
              'flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-lg ' +
                'border border-border bg-card text-card-foreground',
              editPresence.closing ? 'od-dialog-out' : 'od-dialog-in',
            )}
          >
            <div className="border-b border-border bg-bar px-4 py-2.5">
              <h2
                id="censor-edit-title"
                className="text-sm font-semibold tracking-tight text-bar-foreground"
              >
                {t('censor.edit.title')}
              </h2>
            </div>
            <div className="overflow-y-auto p-4 sm:p-5">
              <p className="break-all text-xs leading-6 text-muted-foreground sm:text-sm">
                {t('censor.edit.prompt', { word: activeEditing })}
              </p>
              <Textarea
                aria-label={t('censor.edit.title')}
                className="mt-3 min-h-[120px] font-mono text-base sm:text-sm"
                value={editDraft}
                maxLength={64}
                readOnly={editPresence.closing}
                autoFocus
                onChange={event => setEditDraft(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-border bg-bar/50 px-4 py-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing('')}
                disabled={busy || editPresence.closing}
              >
                {t('confirm.cancel')}
              </Button>
              <Button
                type="button"
                onClick={() => void saveEdit()}
                disabled={busy || editPresence.closing || !editDraft.trim()}
              >
                {t('action.save')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
