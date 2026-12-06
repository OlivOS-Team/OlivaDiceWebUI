import React from 'react';
import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, botQuery, saveJsonFile } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { Busy, Empty, InlineAlert, PanelBar, SearchField, SectionTitle, useConfirm } from '../ui';

export type CensorFile = { name: string; lines: string[]; count: number };

export type CensorState = {
  scope: string;
  words: string[];
  count: number;
  fromFileCount: number;
  fromFileSample: string[];
  files?: CensorFile[];
  inheritedCount: number;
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

const PAGE_SIZE = 200;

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
  const [state, setState] = React.useState<CensorState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [draft, setDraft] = React.useState('');
  const [report, setReport] = React.useState<CensorReport | null>(null);
  const [editing, setEditing] = React.useState('');
  const [editDraft, setEditDraft] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [library, setLibrary] = React.useState(false);
  const [fileName, setFileName] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);
  const loadSeqRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const botRef = React.useRef(bot);
  botRef.current = bot;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = React.useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const result = await api<CensorState>(`/api/censor${botQuery(bot)}`, token);
      if (seq !== loadSeqRef.current) return;
      setState(result);
    } catch (cause) {
      if (seq === loadSeqRef.current) {
        notify((cause as Error).message, { kind: 'error' });
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bot, token, notify]);

  React.useEffect(() => {
    setState(null);
    setDraft('');
    setEditing('');
    setPage(1);
    setReport(null);
    setLibrary(false);
    setFileName('');
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  React.useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) setEditing('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, busy]);

  const words = state?.words || [];
  const files = (state?.files || []).filter(item => item && item.name);
  const activeFile = files.find(item => item.name === fileName) || files[0];
  const fileLines = activeFile?.lines || [];
  const shownFileLines = fileLines.filter(line =>
    query ? line.toLowerCase().includes(query.toLowerCase()) : true,
  );
  const filtered = words.filter(word =>
    query ? word.toLowerCase().includes(query.toLowerCase()) : true,
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const scopeHint = bot === 'unity' ? t('censor.scopeGlobal') : t('censor.scopeAccount');

  const addWords = async () => {
    const requestBot = bot;
    const lines = draft.split(/\r?\n/);
    if (!lines.some(line => line.trim())) {
      notify(t('censor.add.emptyError'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ value: CensorState & { report?: CensorReport } }>(
        '/api/censor',
        token,
        { bot: requestBot, action: 'add', words: lines },
      );
      const next = result.value;
      const summary = next.report;
      if (!summary) {
        notify(t('censor.add.submittedFallback'), { kind: 'warning' });
        if (mountedRef.current && botRef.current === requestBot) {
          setState(next);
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
      setState(next);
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
      const result = await api<{ value: CensorState }>('/api/censor', token, {
        bot: requestBot,
        action: 'replace',
        word: targetWord,
        words: { value },
      });
      notify(t('censor.edit.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setState(result.value);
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
      const result = await api<{ value: CensorState }>('/api/censor', token, {
        bot: requestBot,
        action: 'delete',
        word,
      });
      notify(t('censor.deleted'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setState(result.value);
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
      const result = await api<{ value: CensorState }>('/api/censor', token, {
        bot: requestBot,
        action: 'import',
        words: incoming,
      });
      notify(t('censor.import.done', { count: incoming.length }), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setState(result.value);
      setReport(null);
      setQuery('');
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
      const result = await api<{ value: CensorState }>('/api/censor', token, {
        bot: requestBot,
        action: 'reload',
      });
      notify(t('censor.reload.done'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setState(result.value);
      setReport(null);
      setPage(1);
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
      const result = await api<{ value: CensorState }>('/api/censor', token, {
        bot: requestBot,
        action: 'clear',
      });
      notify(t('censor.clear.done'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setState(result.value);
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
        meta={!loading ? t('censor.list.count', { count: words.length }) : undefined}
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
            disabled={busy || library || !words.length}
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
                setPage(1);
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
      ) : library && activeFile ? (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar
            title={t('censor.library.title')}
            meta={t('censor.library.countHint', { count: activeFile.count })}
          />
          <div className="space-y-3 border-b border-border bg-bar/30 p-3 sm:p-4">
            {files.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {files.map(item => {
                  const active = item.name === activeFile.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setFileName(item.name);
                        setPage(1);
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
              <p className="break-all font-mono text-xs text-muted-foreground">{activeFile.name}</p>
            )}
            <SearchField
              value={query}
              onChange={value => {
                setQuery(value);
                setPage(1);
              }}
              placeholder={t('censor.library.searchPlaceholder')}
            />
          </div>
          <div className="max-h-[380px] divide-y divide-border overflow-y-auto sm:max-h-[480px] lg:max-h-[560px]">
            {shownFileLines.length ? (
              shownFileLines.slice(0, 200).map((line, index) => (
                <div
                  key={`${activeFile.name}-${index}`}
                  className="flex items-baseline gap-3 px-4 py-1.5 text-sm text-foreground"
                >
                  <span className="w-8 shrink-0 select-none text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {index + 1}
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
            ) : (
              <Empty
                className="border-0 bg-transparent"
                title={t('censor.library.emptySearch')}
              />
            )}
          </div>
          {shownFileLines.length > 200 && (
            <p className="border-t border-border bg-bar/40 px-4 py-2 text-center font-mono text-xs text-muted-foreground">
              {t('censor.library.truncatedHint')}
            </p>
          )}
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.15fr)]">
          <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
            <PanelBar
              index="01"
              title={t('censor.list.title')}
              meta={t('censor.list.count', { count: words.length })}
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
                  disabled={busy || !words.length}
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
            <div className="max-h-[360px] divide-y divide-border overflow-y-auto lg:max-h-[520px]">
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
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={words.length ? t('censor.list.emptySearch') : t('censor.list.empty')}
                />
              )}
            </div>
            {filtered.length > PAGE_SIZE && (
              <div
                className={
                  'flex flex-wrap items-center justify-between gap-2 border-t border-border ' +
                  'bg-bar/40 px-3 py-2 font-mono text-xs tabular-nums text-muted-foreground'
                }
              >
                <span>
                  {(currentPage - 1) * PAGE_SIZE + 1}–
                  {Math.min(currentPage * PAGE_SIZE, filtered.length)} / {filtered.length}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    {t('common.prevPage')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={currentPage >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    {t('common.nextPage')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="min-w-0 space-y-3">
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <PanelBar
                index="02"
                title={t('censor.add.title')}
              />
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
              <div className="overflow-hidden rounded-lg border border-border bg-card">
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

      {editing && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4"
          onPointerDown={event => {
            if (event.target === event.currentTarget && !busy) setEditing('');
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="censor-edit-title"
            className={
              'flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-lg ' +
              'border border-border bg-card text-card-foreground'
            }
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
                {t('censor.edit.prompt', { word: editing })}
              </p>
              <Textarea
                aria-label={t('censor.edit.title')}
                className="mt-3 min-h-[120px] font-mono text-base sm:text-sm"
                value={editDraft}
                maxLength={64}
                autoFocus
                onChange={event => setEditDraft(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-border bg-bar/50 px-4 py-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing('')}
                disabled={busy}
              >
                {t('confirm.cancel')}
              </Button>
              <Button
                type="button"
                onClick={() => void saveEdit()}
                disabled={busy || !editDraft.trim()}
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
