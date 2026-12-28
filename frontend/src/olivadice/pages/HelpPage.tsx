import React from 'react';
import { Download, Plus, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, botQuery, readJsonFile, saveJsonFile, type HelpDoc } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import {
  Busy,
  Checkbox,
  DEFAULT_PAGE_SIZE,
  Empty,
  InlineAlert,
  PaginationBar,
  PanelBar,
  SearchField,
  SectionTitle,
  scrollIntoViewOnMobile,
  useConfirm,
} from '../ui';

type StatusFilter = 'all' | 'modified' | 'unmodified' | 'custom';

type HelpSummary = {
  key: string;
  custom: boolean;
  modified: boolean;
  builtin: boolean;
};

type HelpListResponse = {
  revision: string;
  total: number;
  shown: number;
  page: number;
  pageCount: number;
  items: HelpSummary[];
  selectedItem: HelpDoc | null;
};

type Props = {
  token: string;
  bot: string;
  notify: NotifyFunction;
  onDirtyChange: (dirty: boolean) => void;
  masterHash?: string;
  pageOnlyMaster?: boolean;
  returnAccountLabel?: string;
};

const PAGE_SIZE = DEFAULT_PAGE_SIZE;
const HELP_LIMIT = 20000;

function listPath(
  bot: string,
  query: string,
  status: StatusFilter,
  page: number,
  selected: string,
  locate: boolean,
) {
  const params = new URLSearchParams({
    bot,
    q: query,
    status,
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  if (selected) params.set('selected', selected);
  if (locate) params.set('locate', '1');
  return `/api/help/list?${params.toString()}`;
}

export function HelpPage({
  token,
  bot,
  notify,
  onDirtyChange,
  masterHash = '',
  pageOnlyMaster = false,
  returnAccountLabel = '',
}: Props) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const [items, setItems] = React.useState<HelpSummary[]>([]);
  const [total, setTotal] = React.useState(0);
  const [shown, setShown] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [pageCount, setPageCount] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [listLoading, setListLoading] = React.useState(false);
  const [itemLoading, setItemLoading] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [selected, setSelected] = React.useState('');
  const [activeDoc, setActiveDoc] = React.useState<HelpDoc | null>(null);
  const [newKey, setNewKey] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const loadSeqRef = React.useRef(0);
  const itemSeqRef = React.useRef(0);
  const itemCacheRef = React.useRef<Map<string, HelpDoc>>(new Map());
  const [revision, setRevision] = React.useState('');
  const mountedRef = React.useRef(true);
  const botRef = React.useRef(bot);
  const selectedRef = React.useRef(selected);
  const creatingRef = React.useRef(creating);
  const hasDraftRef = React.useRef(false);
  const satisfiedListKeyRef = React.useRef('');
  botRef.current = bot;
  selectedRef.current = selected;
  creatingRef.current = creating;

  const hasDraft = creating
    ? Boolean(newKey || draft)
    : Boolean(activeDoc && draft !== activeDoc.value);
  hasDraftRef.current = hasDraft;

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

  const scrollToEditorOnMobile = () => scrollIntoViewOnMobile(editorRef.current);

  const loadList = React.useCallback(
    async (options: {
      query: string;
      status: StatusFilter;
      page: number;
      preferredSelected?: string;
      locateSelected?: boolean;
      preserveEditor?: boolean;
      initial?: boolean;
    }): Promise<HelpListResponse | null> => {
      const seq = ++loadSeqRef.current;
      const requestBot = bot;
      const keepEditor = Boolean(options.preserveEditor);
      if (options.initial) setLoading(true);
      else setListLoading(true);
      try {
        const result = await api<HelpListResponse>(
          listPath(
            requestBot,
            options.query,
            options.status,
            options.page,
            keepEditor ? '' : (options.preferredSelected ?? ''),
            Boolean(options.locateSelected),
          ),
          token,
        );
        if (seq !== loadSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return null;
        }
        itemCacheRef.current.clear();
        setRevision(result.revision);
        setItems(result.items);
        setTotal(result.total);
        setShown(result.shown);
        setPageCount(result.pageCount);
        satisfiedListKeyRef.current = `${requestBot}:${token}:${options.query}:${options.status}:${result.page}`;
        if (result.page !== options.page) setPage(result.page);
        if (!keepEditor) {
          itemSeqRef.current += 1;
          setItemLoading(false);
          if (result.selectedItem) {
            itemCacheRef.current.set(result.selectedItem.key, result.selectedItem);
            setSelected(result.selectedItem.key);
            setActiveDoc(result.selectedItem);
            setDraft(result.selectedItem.value);
          } else {
            setSelected('');
            setActiveDoc(null);
            setDraft('');
          }
        }
        return result;
      } catch (cause) {
        if (seq === loadSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
        return null;
      } finally {
        if (seq === loadSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setLoading(false);
          setListLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  const loadItem = React.useCallback(
    async (key: string) => {
      const cached = itemCacheRef.current.get(key);
      if (cached) {
        itemSeqRef.current += 1;
        setItemLoading(false);
        setActiveDoc(cached);
        setDraft(cached.value);
        return;
      }
      const seq = ++itemSeqRef.current;
      const requestBot = bot;
      setItemLoading(true);
      setActiveDoc(null);
      setDraft('');
      try {
        const params = new URLSearchParams({ bot: requestBot, key });
        const result = await api<{ doc: HelpDoc }>(`/api/help/item?${params.toString()}`, token);
        if (seq !== itemSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return;
        }
        itemCacheRef.current.set(result.doc.key, result.doc);
        setActiveDoc(result.doc);
        setDraft(result.doc.value);
      } catch (cause) {
        if (seq === itemSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === itemSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setItemLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  const scopeKey = `${bot}:${token}`;
  const [prevScope, setPrevScope] = React.useState(scopeKey);
  if (prevScope !== scopeKey) {
    setPrevScope(scopeKey);
    setItems([]);
    setTotal(0);
    setShown(0);
    setPage(1);
    setPageCount(1);
    setSelected('');
    setActiveDoc(null);
    setCreating(false);
    setNewKey('');
    setDraft('');
    setQuery('');
    setDebouncedQuery('');
    setStatusFilter('all');
    setItemLoading(false);
    setLoading(true);
  }

  React.useEffect(() => {
    itemCacheRef.current.clear();
    satisfiedListKeyRef.current = '';
    loadSeqRef.current += 1;
    itemSeqRef.current += 1;
    return () => {
      loadSeqRef.current += 1;
      itemSeqRef.current += 1;
    };
  }, [scopeKey]);

  const initialLoadedScopeRef = React.useRef('');
  React.useEffect(() => {
    const currentKey = `${scopeKey}:${debouncedQuery}:${statusFilter}:${page}`;
    if (satisfiedListKeyRef.current === currentKey) return;
    const isInitial = initialLoadedScopeRef.current !== scopeKey;
    initialLoadedScopeRef.current = scopeKey;
    const preserveEditor = !isInitial && (creatingRef.current || hasDraftRef.current);
    void loadList({
      query: debouncedQuery,
      status: statusFilter,
      page,
      preferredSelected: isInitial ? '' : selectedRef.current,
      preserveEditor,
      initial: isInitial,
    });
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [scopeKey, debouncedQuery, statusFilter, page, loadList]);

  React.useEffect(() => {
    onDirtyChange(hasDraft);
    return () => onDirtyChange(false);
  }, [hasDraft, onDirtyChange]);

  const currentPage = Math.min(page, pageCount);

  const discard = async () =>
    !hasDraft ||
    confirm(t('help.discardConfirm'), {
      confirmLabel: t('confirm.discard'),
      destructive: true,
    });

  const goToPage = async (nextPage: number): Promise<boolean> => {
    if (nextPage === currentPage || !(await discard())) return false;
    setCreating(false);
    setSelected('');
    satisfiedListKeyRef.current = `${scopeKey}:${debouncedQuery}:${statusFilter}:${nextPage}`;
    setPage(nextPage);
    if (listRef.current) listRef.current.scrollTop = 0;
    void loadList({
      query: debouncedQuery,
      status: statusFilter,
      page: nextPage,
      preferredSelected: '',
      preserveEditor: false,
      initial: false,
    });
    return true;
  };

  const choose = async (key: string) => {
    if (key === selected && !creating) {
      scrollToEditorOnMobile();
      return;
    }
    if (!(await discard())) return;
    setCreating(false);
    setSelected(key);
    scrollToEditorOnMobile();
    void loadItem(key);
  };

  const create = async () => {
    if (!(await discard())) return;
    itemSeqRef.current += 1;
    setItemLoading(false);
    setSelected('');
    setActiveDoc(null);
    setNewKey('');
    setDraft('');
    setCreating(true);
    scrollToEditorOnMobile();
  };

  const refresh = async () => {
    const requestBot = bot;
    if (!(await discard())) return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    itemCacheRef.current.clear();
    const next = await loadList({
      query: debouncedQuery,
      status: statusFilter,
      page,
      preferredSelected: creating ? '' : selected,
      preserveEditor: false,
      initial: false,
    });
    if (next && mountedRef.current && botRef.current === requestBot) {
      setCreating(false);
      setNewKey('');
    }
  };

  const save = async () => {
    const requestBot = bot;
    const isCreating = creating;
    const key = isCreating ? newKey.trim() : activeDoc?.key;
    if (!key) {
      notify(t('help.error.emptyKey'), { kind: 'warning' });
      return;
    }
    if (isCreating && items.some(doc => doc.key === key)) {
      notify(t('help.error.duplicateKey'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      await api('/api/help', token, {
        bot: requestBot,
        key,
        value: draft,
        ...(isCreating ? { create: true } : { expected: activeDoc?.value }),
      });
      notify(t('help.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      itemCacheRef.current.delete(key);
      setCreating(false);
      setNewKey('');
      setSelected(key);
      if (isCreating) {
        satisfiedListKeyRef.current = `${requestBot}:${token}::all:1`;
        setQuery('');
        setDebouncedQuery('');
        setStatusFilter('all');
        setPage(1);
      }
      await loadList({
        query: isCreating ? '' : debouncedQuery,
        status: isCreating ? 'all' : statusFilter,
        page: isCreating ? 1 : page,
        preferredSelected: key,
        locateSelected: isCreating,
        preserveEditor: false,
        initial: false,
      });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const remove = async () => {
    const requestBot = bot;
    const targetKey = activeDoc?.key;
    if (
      !activeDoc?.custom ||
      !targetKey ||
      !(await confirm(t('help.deleteConfirm', { key: targetKey }), {
        confirmLabel: t('action.delete'),
        destructive: true,
      }))
    )
      return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      await api('/api/help', token, {
        bot: requestBot,
        key: targetKey,
        action: 'delete',
        expected: activeDoc.value,
      });
      notify(t('help.deleted'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      itemCacheRef.current.delete(targetKey);
      setSelected('');
      setActiveDoc(null);
      await loadList({
        query: debouncedQuery,
        status: statusFilter,
        page,
        preferredSelected: '',
        preserveEditor: false,
        initial: false,
      });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const exportJson = async () => {
    const requestBot = bot;
    try {
      const result = await api<{ docs: Record<string, string> }>(
        `/api/help/export${botQuery(requestBot)}`,
        token,
      );
      saveJsonFile({ helpdoc: result.docs }, `olivadice-help-${requestBot}.json`);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    }
  };

  const importJson = async (file?: File) => {
    if (!file) return;
    const requestBot = bot;
    try {
      let data: Record<string, unknown>;
      try {
        data = await readJsonFile(file);
      } catch (cause) {
        notify((cause as Error).message, { kind: 'error' });
        return;
      }
      if (!mountedRef.current || botRef.current !== requestBot) return;
      const incoming =
        data.helpdoc && typeof data.helpdoc === 'object' && !Array.isArray(data.helpdoc)
          ? (data.helpdoc as Record<string, unknown>)
          : data;
      if (
        await confirm(t('help.importConfirm', { count: Object.keys(incoming).length }), {
          confirmLabel: t('action.import'),
        })
      ) {
        if (!mountedRef.current || botRef.current !== requestBot) return;
        setBusy(true);
        try {
          await api('/api/help/manage', token, {
            bot: requestBot,
            action: 'import',
            data,
            revision,
          });
          notify(t('help.imported'), { kind: 'success' });
          if (!mountedRef.current || botRef.current !== requestBot) return;
          itemCacheRef.current.clear();
          await loadList({
            query: debouncedQuery,
            status: statusFilter,
            page,
            preferredSelected: creating ? '' : selected,
            preserveEditor: false,
            initial: false,
          });
        } catch (cause) {
          notify((cause as Error).message, { kind: 'error' });
        } finally {
          if (mountedRef.current) setBusy(false);
        }
      }
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={event => void importJson(event.target.files?.[0])}
      />
      <SectionTitle
        title={t('help.title')}
        action={
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
            >
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {t('help.import')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void exportJson()}
              disabled={busy}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t('help.export')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
              disabled={busy || listLoading}
            >
              <RotateCcw className={cn('mr-1.5 h-3.5 w-3.5', listLoading && 'animate-spin')} />
              {t('action.refresh')}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void create()}
              disabled={busy}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t('help.create')}
            </Button>
          </div>
        }
      />

      {pageOnlyMaster && (
        <InlineAlert
          tone="warning"
          className="mb-3 break-words"
        >
          {t('help.pageOnlyMasterNotice', {
            account: returnAccountLabel || t('help.fallbackAccount'),
          })}
        </InlineAlert>
      )}
      {!pageOnlyMaster && masterHash && (
        <InlineAlert
          tone="warning"
          className="mb-3 break-words"
        >
          {t('help.slaveReadOnlyNotice')}
        </InlineAlert>
      )}

      {loading ? (
        <Busy />
      ) : (
        <div className="grid gap-3 lg:min-h-[600px] lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2.5 border-b border-border bg-bar/40 p-3">
              <SearchField
                value={query}
                onChange={value => {
                  setQuery(value);
                  setPage(1);
                }}
                placeholder={t('help.searchPlaceholder')}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">{t('help.count', { shown, total })}</span>
                <div className="flex flex-wrap items-center gap-3">
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'modified'}
                    onChange={checked => {
                      setStatusFilter(checked ? 'modified' : 'all');
                      setPage(1);
                    }}
                    label={t('help.filter.modified')}
                  />
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'unmodified'}
                    onChange={checked => {
                      setStatusFilter(checked ? 'unmodified' : 'all');
                      setPage(1);
                    }}
                    label={t('help.filter.unmodified')}
                  />
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'custom'}
                    onChange={checked => {
                      setStatusFilter(checked ? 'custom' : 'all');
                      setPage(1);
                    }}
                    label={t('help.filter.custom')}
                  />
                </div>
              </div>
            </div>
            <div
              ref={listRef}
              className={cn(
                'max-h-[300px] flex-1 divide-y divide-border overflow-y-auto transition-opacity ' +
                  'sm:max-h-[380px] lg:max-h-[620px]',
                listLoading && 'opacity-60',
              )}
            >
              {items.length ? (
                items.map(doc => {
                  const isSelected = selected === doc.key && !creating;
                  return (
                    <button
                      key={doc.key}
                      type="button"
                      onClick={() => void choose(doc.key)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 px-3 ' +
                          'py-2.5 text-left text-sm transition-colors ' +
                          'focus-visible:outline-none focus-visible:ring-1 ' +
                          'focus-visible:ring-inset focus-visible:ring-ring',
                        isSelected
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-foreground hover:bg-accent/45',
                      )}
                    >
                      <span className="min-w-0 truncate">{doc.key}</span>
                      {doc.modified && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </button>
                  );
                })
              ) : listLoading ? (
                <Busy />
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={t('help.emptySearch')}
                />
              )}
            </div>
            <PaginationBar
              page={currentPage}
              pageCount={pageCount}
              total={shown}
              pageSize={PAGE_SIZE}
              disabled={listLoading}
              onPageChange={goToPage}
            />
          </div>

          <div
            ref={editorRef}
            className="flex min-w-0 scroll-mt-28 flex-col overflow-hidden rounded-lg border border-border bg-card"
          >
            {itemLoading && !creating ? (
              <Busy className="min-h-[320px] flex-1" />
            ) : creating || activeDoc ? (
              <div
                key={creating ? 'new' : activeDoc?.key}
                className="od-tab-panel-enter flex flex-1 flex-col"
              >
                <PanelBar
                  title={
                    creating ? (
                      t('help.badge.creating')
                    ) : (
                      <span className="break-all">{activeDoc?.key}</span>
                    )
                  }
                  meta={
                    !creating
                      ? activeDoc?.default === null
                        ? t('help.badge.custom')
                        : t('help.badge.builtin')
                      : undefined
                  }
                  action={
                    <span className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">
                      {t('common.unit.charsLimit', { count: draft.length, limit: HELP_LIMIT })}
                    </span>
                  }
                />
                <div className="flex flex-1 flex-col p-3.5 sm:p-4 md:p-5">
                  {creating && (
                    <div className="mb-4">
                      <label
                        htmlFor="help-key"
                        className="mb-1.5 block text-xs font-semibold text-foreground sm:text-sm"
                      >
                        {t('help.keyLabel')}
                      </label>
                      <Input
                        id="help-key"
                        maxLength={100}
                        value={newKey}
                        onChange={event => setNewKey(event.target.value)}
                        placeholder={t('help.keyPlaceholder')}
                      />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col">
                    <label
                      htmlFor="help-content"
                      className="mb-1.5 block text-xs font-semibold text-foreground sm:text-sm"
                    >
                      {t('help.contentLabel')}
                    </label>
                    {activeDoc?.readOnly && (
                      <p className="mb-2 text-xs text-muted-foreground">{t('help.generated')}</p>
                    )}
                    <Textarea
                      id="help-content"
                      readOnly={activeDoc?.readOnly}
                      className="min-h-[240px] flex-1 resize-y leading-6 sm:min-h-[350px]"
                      value={draft}
                      maxLength={HELP_LIMIT}
                      onChange={event => setDraft(event.target.value)}
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                    <div>
                      {activeDoc?.custom && !activeDoc.readOnly && !creating && (
                        <Button
                          type="button"
                          variant="outline"
                          className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => void remove()}
                          disabled={busy}
                        >
                          <Trash2 className="mr-1.5 h-4 w-4" />
                          {t('action.delete')}
                        </Button>
                      )}
                    </div>
                    <Button
                      type="button"
                      onClick={() => void save()}
                      disabled={
                        busy || activeDoc?.readOnly || (!creating && draft === activeDoc?.value)
                      }
                    >
                      <Save className="mr-1.5 h-4 w-4" />
                      {t('help.save')}
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <Empty
                className="min-h-[320px] flex-1 border-0 bg-transparent"
                title={t('help.selectEmpty')}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
