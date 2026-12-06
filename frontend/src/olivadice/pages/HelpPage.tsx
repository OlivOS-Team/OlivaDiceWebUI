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
  Empty,
  InlineAlert,
  PanelBar,
  SearchField,
  SectionTitle,
  scrollIntoViewOnMobile,
  useConfirm,
} from '../ui';

type StatusFilter = 'all' | 'modified' | 'unmodified' | 'custom';

type Props = {
  token: string;
  bot: string;
  notify: NotifyFunction;
  onDirtyChange: (dirty: boolean) => void;
  masterHash?: string;
  pageOnlyMaster?: boolean;
  returnAccountLabel?: string;
};

const DISPLAY_CAP = 200;
const HELP_LIMIT = 20000;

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
  const [docs, setDocs] = React.useState<HelpDoc[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [query, setQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [selected, setSelected] = React.useState('');
  const [newKey, setNewKey] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [loadVersion, setLoadVersion] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<HTMLDivElement>(null);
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

  const scrollToEditorOnMobile = () => scrollIntoViewOnMobile(editorRef.current);

  const load = React.useCallback(async (): Promise<HelpDoc[] | null> => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const next = (await api<{ docs: HelpDoc[] }>(`/api/help${botQuery(bot)}`, token)).docs;
      if (seq !== loadSeqRef.current) return null;
      setDocs(next);
      setSelected(current =>
        next.some(item => item.key === current) ? current : next[0]?.key || '',
      );
      setLoadVersion(version => version + 1);
      return next;
    } catch (cause) {
      if (seq !== loadSeqRef.current) return null;
      notify((cause as Error).message, { kind: 'error' });
      return null;
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bot, token, notify]);

  React.useEffect(() => {
    setDocs([]);
    setSelected('');
    setCreating(false);
    setNewKey('');
    setDraft('');
    setStatusFilter('all');
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  const active = docs.find(doc => doc.key === selected);

  React.useEffect(() => {
    if (!creating) setDraft(active?.value || '');
  }, [active?.key, active?.value, creating, loadVersion]);

  const hasDraft = creating ? Boolean(newKey || draft) : Boolean(active && draft !== active.value);

  React.useEffect(() => {
    onDirtyChange(hasDraft);
    return () => onDirtyChange(false);
  }, [hasDraft, onDirtyChange]);

  const matchesStatus = (doc: HelpDoc, filter: StatusFilter) => {
    if (filter === 'all') return true;
    if (filter === 'custom') return doc.custom;
    return doc.modified === (filter === 'modified');
  };

  const filtered = docs.filter(
    doc =>
      matchesStatus(doc, statusFilter) &&
      `${doc.key} ${doc.value}`.toLowerCase().includes(query.toLowerCase()),
  );

  const updateFilter = (nextQuery: string, nextStatusFilter: StatusFilter) => {
    const next = docs.filter(
      doc =>
        matchesStatus(doc, nextStatusFilter) &&
        `${doc.key} ${doc.value}`.toLowerCase().includes(nextQuery.toLowerCase()),
    );
    if (!creating && !hasDraft && !next.some(doc => doc.key === selected))
      setSelected(next[0]?.key || '');
    setQuery(nextQuery);
    setStatusFilter(nextStatusFilter);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const discard = async () =>
    !hasDraft ||
    confirm(t('help.discardConfirm'), {
      confirmLabel: t('confirm.discard'),
      destructive: true,
    });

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
    setSelected('');
    setNewKey('');
    setDraft('');
    setCreating(true);
    scrollToEditorOnMobile();
  };

  const refresh = async () => {
    const requestBot = bot;
    if (!(await discard())) return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    const next = await load();
    if (next && mountedRef.current && botRef.current === requestBot) {
      setCreating(false);
      setNewKey('');
    }
  };

  const save = async () => {
    const requestBot = bot;
    const key = creating ? newKey.trim() : active?.key;
    if (!key) {
      notify(t('help.error.emptyKey'), { kind: 'warning' });
      return;
    }
    if (creating && docs.some(doc => doc.key === key)) {
      notify(t('help.error.duplicateKey'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      await api('/api/help', token, { bot: requestBot, key, value: draft });
      notify(t('help.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setCreating(false);
      setNewKey('');
      setSelected(key);
      await load();
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const remove = async () => {
    const requestBot = bot;
    const targetKey = active?.key;
    if (
      !active?.custom ||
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
      await api('/api/help', token, { bot: requestBot, key: targetKey, action: 'delete' });
      notify(t('help.deleted'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setSelected('');
      await load();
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
          await api('/api/help/manage', token, { bot: requestBot, action: 'import', data });
          notify(t('help.imported'), { kind: 'success' });
          if (!mountedRef.current || botRef.current !== requestBot) return;
          await load();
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
              disabled={busy}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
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
                onChange={value => updateFilter(value, statusFilter)}
                placeholder={t('help.searchPlaceholder')}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">
                  {t('help.count', { shown: filtered.length, total: docs.length })}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'modified'}
                    onChange={checked => updateFilter(query, checked ? 'modified' : 'all')}
                    label={t('help.filter.modified')}
                  />
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'unmodified'}
                    onChange={checked => updateFilter(query, checked ? 'unmodified' : 'all')}
                    label={t('help.filter.unmodified')}
                  />
                  <Checkbox
                    className="gap-1.5 text-xs text-muted-foreground"
                    checked={statusFilter === 'custom'}
                    onChange={checked => updateFilter(query, checked ? 'custom' : 'all')}
                    label={t('help.filter.custom')}
                  />
                </div>
              </div>
            </div>
            <div
              ref={listRef}
              className="max-h-[300px] flex-1 divide-y divide-border overflow-y-auto sm:max-h-[380px] lg:max-h-[620px]"
            >
              {filtered.length ? (
                filtered.slice(0, DISPLAY_CAP).map(doc => {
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
                          ? 'bg-accent/60 font-medium text-foreground'
                          : 'text-foreground hover:bg-accent/30',
                      )}
                    >
                      <span className="min-w-0 truncate">{doc.key}</span>
                      {doc.modified && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-[1px] bg-primary"
                        />
                      )}
                    </button>
                  );
                })
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={t('help.emptySearch')}
                />
              )}
            </div>
            {filtered.length > DISPLAY_CAP && (
              <div className="border-t border-border bg-bar/40 px-3 py-2 text-center text-xs text-muted-foreground">
                {t('help.truncatedHint')}
              </div>
            )}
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
                      t('help.badge.creating')
                    ) : (
                      <span className="break-all">{active?.key}</span>
                    )
                  }
                  meta={
                    !creating
                      ? active?.default === null
                        ? t('help.badge.custom')
                        : t('help.badge.builtin')
                      : undefined
                  }
                  action={
                    <span className="shrink-0 whitespace-nowrap rounded-sm border border-border bg-card px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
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
                    <Textarea
                      id="help-content"
                      className="min-h-[240px] flex-1 resize-y leading-6 sm:min-h-[350px]"
                      value={draft}
                      maxLength={HELP_LIMIT}
                      onChange={event => setDraft(event.target.value)}
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                    <div>
                      {active?.custom && !creating && (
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
                      disabled={busy || (!creating && draft === active?.value)}
                    >
                      <Save className="mr-1.5 h-4 w-4" />
                      {t('help.save')}
                    </Button>
                  </div>
                </div>
              </>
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
