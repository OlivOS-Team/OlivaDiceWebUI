import React from 'react';
import {
  ChevronDown,
  Download,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  api,
  botQuery,
  readJsonFile,
  saveJsonFile,
  type Reply,
  type RepliesResponse,
  type ReplyTool,
} from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { ReplyEditor } from '../replyHighlight';
import type { EditorSelection, SyntaxEditorControl } from '../syntaxEditor';
import {
  Busy,
  Checkbox,
  Empty,
  PanelBar,
  SearchField,
  SectionTitle,
  Select,
  scrollIntoViewOnMobile,
  useConfirm,
} from '../ui';

type Props = {
  token: string;
  bot: string;
  notify: NotifyFunction;
  onDirtyChange: (dirty: boolean) => void;
};

const PAGE_SIZE = 100;
const REPLY_LIMIT = 20000;

export function RepliesPage({ token, bot, notify, onDirtyChange }: Props) {
  const { t, translateReplyTool } = useI18n();
  const confirm = useConfirm();
  const [items, setItems] = React.useState<Reply[]>([]);
  const [tools, setTools] = React.useState<ReplyTool[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [query, setQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'all' | 'modified' | 'unmodified'>('all');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [newKey, setNewKey] = React.useState('');
  const [draft, setDraft] = React.useState('');
  const [modules, setModules] = React.useState<string[]>([]);
  const [modulesDraft, setModulesDraft] = React.useState('');
  const [modulesOpen, setModulesOpen] = React.useState(false);
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set());
  const [loadVersion, setLoadVersion] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<SyntaxEditorControl>(null);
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

  const limitExceeded = React.useCallback(
    () => notify(t('replies.error.limitExceeded', { limit: REPLY_LIMIT }), { kind: 'warning' }),
    [notify, t],
  );
  const scrollToEditorOnMobile = () => scrollIntoViewOnMobile(editorRef.current);

  const load = React.useCallback(async (): Promise<Reply[] | null> => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const [replies, recover] = await Promise.all([
        api<RepliesResponse>(`/api/replies${botQuery(bot)}`, token),
        api<{ modules: string[] }>(`/api/recover-modules${botQuery(bot)}`, token),
      ]);
      if (seq !== loadSeqRef.current) return null;
      setItems(replies.replies);
      setTools(replies.reply_tools);
      setSelected(current =>
        replies.replies.some(item => item.key === current)
          ? current
          : replies.replies[0]?.key || '',
      );
      setModules(recover.modules);
      setModulesDraft(recover.modules.join('\n'));
      setLoadVersion(version => version + 1);
      return replies.replies;
    } catch (cause) {
      if (seq !== loadSeqRef.current) return null;
      notify((cause as Error).message, { kind: 'error' });
      return null;
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bot, token, notify]);

  React.useEffect(() => {
    setItems([]);
    setTools([]);
    setModules([]);
    setModulesDraft('');
    setSelected('');
    setCreating(false);
    setNewKey('');
    setDraft('');
    setPage(1);
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  const active = items.find(item => item.key === selected);
  const metadata = creating ? undefined : active?.field_metadata;
  const fields = React.useMemo(
    () => [...new Map(metadata?.fields.map(field => [field.name, field])).values()],
    [metadata],
  );
  const fieldNames = React.useMemo(() => new Set(fields.map(field => field.name)), [fields]);
  const visibleTools = React.useMemo(() => {
    if (creating || !metadata) return tools;
    return tools.filter(tool =>
      tool.requires.every(capability => metadata.capabilities.includes(capability)),
    );
  }, [creating, metadata, tools]);

  React.useEffect(() => {
    setExpandedIds(new Set());
  }, [creating, selected]);

  const toggleExpanded = (id: string) => {
    setExpandedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const insert = (text: string, selection?: EditorSelection) => {
    if (busy || loading) return;
    const result = contentRef.current?.insertText(text, selection);
    if (result === 'too-long') limitExceeded();
    else if (result === 'composing') notify(t('replies.error.composing'), { kind: 'warning' });
    else if (result !== 'inserted') notify(t('replies.error.insertFailed'), { kind: 'warning' });
  };

  React.useEffect(() => {
    if (!creating) setDraft(active?.value || '');
  }, [active?.key, active?.value, creating, loadVersion]);

  const hasDraft = creating ? Boolean(newKey || draft) : Boolean(active && draft !== active.value);
  const modulesDirty = modulesDraft !== modules.join('\n');

  React.useEffect(() => {
    onDirtyChange(hasDraft || modulesDirty);
    return () => onDirtyChange(false);
  }, [hasDraft, modulesDirty, onDirtyChange]);

  const filtered = items.filter(
    item =>
      (statusFilter === 'all' || item.modified === (statusFilter === 'modified')) &&
      `${item.key} ${item.note} ${item.value}`.toLowerCase().includes(query.toLowerCase()),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const updateFilter = (nextQuery: string, nextStatusFilter: 'all' | 'modified' | 'unmodified') => {
    const next = items.filter(
      item =>
        (nextStatusFilter === 'all' || item.modified === (nextStatusFilter === 'modified')) &&
        `${item.key} ${item.note} ${item.value}`.toLowerCase().includes(nextQuery.toLowerCase()),
    );
    if (!creating && !hasDraft && !next.some(item => item.key === selected))
      setSelected(next[0]?.key || '');
    setQuery(nextQuery);
    setStatusFilter(nextStatusFilter);
    setPage(1);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const discard = async () =>
    !hasDraft ||
    confirm(t('replies.discardConfirm'), {
      confirmLabel: t('confirm.discard'),
      destructive: true,
    });

  const goToPage = async (nextPage: number) => {
    if (nextPage === currentPage || !(await discard())) return;
    setPage(nextPage);
    setCreating(false);
    setSelected(filtered[(nextPage - 1) * PAGE_SIZE]?.key || '');
    if (listRef.current) listRef.current.scrollTop = 0;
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
  };

  const create = async () => {
    if (!(await discard())) return;
    setCreating(true);
    setSelected('');
    setNewKey('');
    setDraft('');
    scrollToEditorOnMobile();
  };

  const manage = async (action: string, data?: unknown, key?: string, value?: string) => {
    const requestBot = bot;
    setBusy(true);
    try {
      await api('/api/replies/manage', token, { bot: requestBot, action, data, key, value });
      notify(t('replies.updated'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return null;
      if (action === 'delete') setPage(1);
      if (action === 'reload') {
        setCreating(false);
        setNewKey('');
      }
      return await load();
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      throw cause;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const save = async () => {
    const requestBot = bot;
    if (draft.length > REPLY_LIMIT) {
      notify(t('replies.error.limitSave', { limit: REPLY_LIMIT }), { kind: 'warning' });
      return;
    }
    if (creating) {
      if (!newKey.trim()) {
        notify(t('replies.error.emptyKey'), { kind: 'warning' });
        return;
      }
      try {
        const key = newKey.trim();
        const updated = await manage('add', undefined, key, draft);
        if (!mountedRef.current || botRef.current !== requestBot) return;
        setQuery('');
        setStatusFilter('all');
        setPage(
          Math.floor(
            Math.max(
              0,
              (updated || items).findIndex(item => item.key === key),
            ) / PAGE_SIZE,
          ) + 1,
        );
        setCreating(false);
        setNewKey('');
        setSelected(key);
      } catch {
        /* shown by manage */
      }
      return;
    }
    if (!active) return;
    const targetKey = active.key;
    const targetDefault = active.default;
    setBusy(true);
    try {
      const result = await api<{ value: string }>('/api/replies', token, {
        bot: requestBot,
        key: targetKey,
        value: draft,
      });
      notify(t('replies.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setItems(current =>
        current.map(item =>
          item.key === targetKey
            ? {
                ...item,
                value: result.value,
                modified: targetDefault === null ? true : result.value !== targetDefault,
              }
            : item,
        ),
      );
      setDraft(result.value);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const resetOne = async () => {
    if (!active) return;
    const requestBot = bot;
    const targetKey = active.key;
    setBusy(true);
    try {
      const result = await api<{ value: string }>('/api/replies', token, {
        bot: requestBot,
        key: targetKey,
        action: 'reset',
      });
      notify(t('replies.resetDone'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setItems(current =>
        current.map(item =>
          item.key === targetKey ? { ...item, value: result.value, modified: false } : item,
        ),
      );
      setDraft(result.value);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const exportJson = async () => {
    const requestBot = bot;
    try {
      const result = await api<{ replies: Record<string, string> }>(
        `/api/replies/export${botQuery(requestBot)}`,
        token,
      );
      saveJsonFile(result.replies, `olivadice-replies-${requestBot}.json`);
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
      if (
        await confirm(t('replies.importConfirm', { count: Object.keys(data).length }), {
          confirmLabel: t('action.import'),
        })
      ) {
        if (!mountedRef.current || botRef.current !== requestBot) return;
        try {
          await manage('import', data);
        } catch {
          /* error already shown by manage */
        }
      }
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const saveModules = async () => {
    const requestBot = bot;
    const next = modulesDraft
      .split('\n')
      .map(name => name.trim())
      .filter(Boolean);
    setBusy(true);
    try {
      await api('/api/recover-modules', token, { bot: requestBot, modules: next });
      notify(t('replies.modules.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      await load();
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const confirmManage = async (message: string, action: string, key?: string) => {
    const requestBot = bot;
    if (
      await confirm(message, {
        confirmLabel:
          action === 'delete'
            ? t('action.delete')
            : action === 'reload'
              ? t('action.reload')
              : t('action.reset'),
        destructive: action !== 'reload',
      })
    ) {
      if (!mountedRef.current || botRef.current !== requestBot) return;
      try {
        await manage(action, undefined, key);
      } catch {
        /* error already shown by manage */
      }
    }
  };

  const renderInsertItem = (
    itemId: string,
    descriptionId: string,
    code: string,
    label: string,
    description: string,
    onInsert: () => void,
  ) => {
    const open = expandedIds.has(itemId);
    return (
      <div
        key={itemId}
        className="min-w-0 space-y-1"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            disabled={busy}
            aria-label={t('replies.insertAria', { label, code })}
            onClick={onInsert}
            className={
              'inline-flex min-h-6 max-w-full shrink-0 items-center rounded-sm border border-border ' +
              'bg-card px-2 py-0.5 text-left font-mono text-xs text-foreground ' +
              'transition-colors hover:border-primary hover:bg-accent ' +
              'hover:text-accent-foreground focus-visible:outline-none ' +
              'focus-visible:ring-1 focus-visible:ring-ring ' +
              'disabled:pointer-events-none disabled:opacity-50'
            }
          >
            <span className="break-all">{code}</span>
          </button>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={descriptionId}
            onClick={() => toggleExpanded(itemId)}
            className={
              'inline-flex min-w-0 items-center gap-1 px-1 py-0.5 text-left text-xs ' +
              'text-foreground transition-colors hover:text-primary ' +
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
            }
          >
            <span className="break-words font-medium">{label}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-normal text-muted-foreground">
              {t('replies.expandDescription')}
              <ChevronDown
                className={cn('h-3 w-3 shrink-0 transition-transform', open && 'rotate-180')}
              />
            </span>
          </button>
        </div>
        {open && (
          <p
            id={descriptionId}
            className="break-words rounded-sm bg-card/70 px-2 py-1 text-xs leading-5 text-muted-foreground"
          >
            {description}
          </p>
        )}
      </div>
    );
  };

  const showFieldsSection = !creating && fields.length > 0;
  const hasInsertItems = showFieldsSection || visibleTools.length > 0;

  return (
    <>
      <SectionTitle
        title={t('replies.title')}
        action={
          <Button
            type="button"
            size="sm"
            onClick={() => void create()}
            disabled={busy}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t('replies.create')}
          </Button>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={event => void importJson(event.target.files?.[0])}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          <Upload className="mr-1.5 h-3.5 w-3.5" />
          {t('replies.import')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void exportJson()}
          disabled={busy}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          {t('replies.export')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void confirmManage(t('replies.reloadConfirm'), 'reload')}
          disabled={busy}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          {t('action.refreshFromDisk')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={modulesOpen ? 'secondary' : 'outline'}
          className={modulesOpen ? 'border border-primary text-primary' : undefined}
          onClick={() => setModulesOpen(current => !current)}
        >
          <Settings2 className="mr-1.5 h-3.5 w-3.5" />
          {t('replies.modules')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
          onClick={() => void confirmManage(t('replies.resetModulesConfirm'), 'reset')}
          disabled={busy}
        >
          {t('replies.resetModules')}
        </Button>
      </div>

      {modulesOpen && (
        <div className="mb-3 overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar title={t('replies.modules.title')} />
          <div className="p-3 sm:p-4">
            <p className="text-xs leading-5 text-muted-foreground">{t('replies.modules.hint')}</p>
            <Textarea
              className="mt-2.5 min-h-28 font-mono text-base sm:text-sm"
              value={modulesDraft}
              onChange={event => setModulesDraft(event.target.value)}
              aria-label={t('replies.modules.title')}
            />
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                size="sm"
                onClick={() => void saveModules()}
                disabled={busy || !modulesDirty}
              >
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {t('replies.modules.save')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <Busy />
      ) : (
        <div className="grid gap-3 lg:min-h-[600px] lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2.5 border-b border-border bg-bar/40 p-3">
              <SearchField
                value={query}
                onChange={value => updateFilter(value, statusFilter)}
                placeholder={t('replies.searchPlaceholder')}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                  {t('replies.count', { shown: filtered.length, total: items.length })}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'modified'}
                    onChange={checked => updateFilter(query, checked ? 'modified' : 'all')}
                    label={t('replies.filter.modified')}
                  />
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'unmodified'}
                    onChange={checked => updateFilter(query, checked ? 'unmodified' : 'all')}
                    label={t('replies.filter.unmodified')}
                  />
                </div>
              </div>
            </div>
            <div
              ref={listRef}
              className="max-h-[300px] flex-1 divide-y divide-border overflow-y-auto sm:max-h-[380px] lg:max-h-[620px]"
            >
              {pageItems.length ? (
                pageItems.map(item => {
                  const isSelected = selected === item.key && !creating;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void choose(item.key)}
                      className={cn(
                        'block w-full px-3 py-2.5 text-left transition-colors ' +
                          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset ' +
                          'focus-visible:ring-ring',
                        isSelected ? 'bg-accent/60 text-foreground' : 'hover:bg-accent/30',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-xs font-medium text-foreground sm:text-sm">
                          {item.key}
                        </span>
                        {item.modified && (
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 shrink-0 rounded-[1px] bg-primary"
                          />
                        )}
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {item.note || item.value || t('replies.emptyReply')}
                      </p>
                    </button>
                  );
                })
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={t('replies.emptySearch')}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bar/40 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                {filtered.length
                  ? `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(
                      currentPage * PAGE_SIZE,
                      filtered.length,
                    )}`
                  : '0'}{' '}
                / {filtered.length}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPage <= 1}
                  onClick={() => void goToPage(currentPage - 1)}
                >
                  {t('common.prevPage')}
                </Button>
                <Select
                  ariaLabel={t('replies.pageAria')}
                  size="sm"
                  className="min-w-[5.75rem] w-auto font-mono tabular-nums sm:min-w-[6rem]"
                  placement="top"
                  value={String(currentPage)}
                  onChange={value => void goToPage(Number(value))}
                  options={Array.from({ length: pageCount }, (_, index) => ({
                    value: String(index + 1),
                    label: `${index + 1} / ${pageCount}`,
                  }))}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPage >= pageCount}
                  onClick={() => void goToPage(currentPage + 1)}
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            </div>
          </div>

          <div
            ref={editorRef}
            className="flex min-w-0 scroll-mt-28 flex-col overflow-hidden rounded-lg border border-border bg-card"
          >
            {creating || active ? (
              <>
                <PanelBar
                  title={
                    creating ? (
                      t('replies.badge.creating')
                    ) : (
                      <span className="break-all font-mono">{active?.key}</span>
                    )
                  }
                  meta={
                    !creating
                      ? active?.default === null
                        ? t('replies.badge.custom')
                        : t('replies.badge.builtin')
                      : undefined
                  }
                  action={
                    <span className="shrink-0 whitespace-nowrap rounded-sm border border-border bg-card px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {t('common.unit.charsLimit', { count: draft.length, limit: REPLY_LIMIT })}
                    </span>
                  }
                />
                <div className="flex flex-1 flex-col p-3.5 sm:p-4 md:p-5">
                  {creating && (
                    <Input
                      className="mb-2.5 max-w-sm font-mono"
                      aria-label={t('replies.newKeyPlaceholder')}
                      placeholder={t('replies.newKeyPlaceholder')}
                      value={newKey}
                      onChange={event => setNewKey(event.target.value)}
                      maxLength={200}
                    />
                  )}
                  <p className="break-words whitespace-pre-line text-xs leading-5 text-muted-foreground">
                    {active?.note || t('replies.noteFallback')}
                  </p>
                  <div className="mt-3.5">
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                      <label
                        htmlFor="reply-content"
                        className="text-xs font-semibold text-foreground sm:text-sm"
                      >
                        {t('replies.contentLabel')}
                      </label>
                      {hasInsertItems && (
                        <span className="text-xs text-muted-foreground">
                          {t('replies.insertHint')}
                        </span>
                      )}
                    </div>
                    <div
                      className={cn(
                        'overflow-hidden rounded-sm border border-border bg-background',
                        hasInsertItems &&
                          'md:grid md:grid-cols-[minmax(0,1fr)_270px] xl:grid-cols-[minmax(0,1fr)_310px]',
                      )}
                    >
                      <div className="min-w-0">
                        <ReplyEditor
                          key={creating ? 'new' : selected}
                          id="reply-content"
                          className="min-h-[240px] border-transparent focus-visible:ring-inset sm:min-h-[320px] md:h-[460px]"
                          value={draft}
                          maxLength={REPLY_LIMIT}
                          onChange={setDraft}
                          fields={fieldNames}
                          controlRef={contentRef}
                          onLimitExceeded={limitExceeded}
                          disabled={busy}
                        />
                      </div>
                      {hasInsertItems && (
                        <div className="min-w-0 border-t border-border bg-bar/35 md:border-t-0 md:border-l">
                          <div className="space-y-4 p-3 md:h-[460px] md:overflow-y-auto">
                            {showFieldsSection && (
                              <section
                                className="space-y-2"
                                aria-labelledby="reply-fields-title"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-1.5">
                                  <h4
                                    id="reply-fields-title"
                                    className="text-xs font-semibold text-foreground"
                                  >
                                    {t('replies.fieldsTitle')}
                                  </h4>
                                  {metadata?.owner && (
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      {metadata.owner}
                                    </span>
                                  )}
                                </div>
                                <div className="space-y-1.5">
                                  {fields.map((field, index) =>
                                    renderInsertItem(
                                      `field:${field.name}`,
                                      `reply-field-${index}-desc`,
                                      `{${field.name}}`,
                                      field.label,
                                      field.description,
                                      () => insert(`{${field.name}}`),
                                    ),
                                  )}
                                </div>
                              </section>
                            )}
                            {visibleTools.length > 0 && (
                              <section
                                className={cn(
                                  'space-y-2',
                                  showFieldsSection && 'border-t border-border pt-3',
                                )}
                                aria-labelledby="reply-tools-title"
                              >
                                <h4
                                  id="reply-tools-title"
                                  className="border-b border-border pb-1.5 text-xs font-semibold text-foreground"
                                >
                                  {t('replies.toolsTitle')}
                                </h4>
                                <div className="space-y-1.5">
                                  {visibleTools.map((tool, index) => {
                                    const localized = translateReplyTool(tool);
                                    return renderInsertItem(
                                      `tool:${tool.id}`,
                                      `reply-tool-${index}-desc`,
                                      tool.text,
                                      localized.label,
                                      localized.description,
                                      () => insert(tool.text, tool.selection),
                                    );
                                  })}
                                </div>
                              </section>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                    <div>
                      {active?.default === null && !creating && (
                        <Button
                          type="button"
                          variant="outline"
                          className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                          disabled={busy}
                          onClick={() =>
                            void confirmManage(
                              t('replies.deleteConfirm', { key: active.key }),
                              'delete',
                              active.key,
                            )
                          }
                        >
                          <Trash2 className="mr-1.5 h-4 w-4" />
                          {t('action.delete')}
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {active?.default !== null && active?.modified && !creating && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void resetOne()}
                          disabled={busy}
                        >
                          <RotateCcw className="mr-1.5 h-4 w-4" />
                          {t('action.resetDefault')}
                        </Button>
                      )}
                      <Button
                        type="button"
                        onClick={() => void save()}
                        disabled={busy || (!creating && draft === active?.value)}
                      >
                        <Save className="mr-1.5 h-4 w-4" />
                        {creating ? t('replies.add') : t('replies.save')}
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <Empty
                className="min-h-[320px] flex-1 border-0 bg-transparent"
                title={t('replies.selectEmpty')}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
