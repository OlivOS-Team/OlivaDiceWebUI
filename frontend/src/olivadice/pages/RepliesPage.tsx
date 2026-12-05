import React from 'react';
import {
  ChevronDown,
  Download,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  api,
  botQuery,
  readJsonFile,
  saveJsonFile,
  type Reply,
  type RepliesResponse,
  type ReplyTool,
} from '../api';
import { ReplyEditor } from '../replyHighlight';
import type { EditorSelection, SyntaxEditorControl } from '../syntaxEditor';
import {
  Busy,
  Empty,
  SearchField,
  SectionTitle,
  Select,
  scrollIntoViewOnMobile,
  useConfirm,
} from '../ui';

type Props = {
  token: string;
  bot: string;
  notify: (message: string, error?: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
};
const PAGE_SIZE = 100;
const REPLY_LIMIT = 20000;
export function RepliesPage({ token, bot, notify, onDirtyChange }: Props) {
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
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<SyntaxEditorControl>(null);
  const limitExceeded = React.useCallback(
    () => notify(`回复内容不能超过 ${REPLY_LIMIT} 字，已取消本次输入，未截断内容。`, true),
    [notify],
  );
  const scrollToEditorOnMobile = () => scrollIntoViewOnMobile(editorRef.current);
  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [replies, recover] = await Promise.all([
        api<RepliesResponse>(`/api/replies${botQuery(bot)}`, token),
        api<{ modules: string[] }>(`/api/recover-modules${botQuery(bot)}`, token),
      ]);
      setItems(replies.replies);
      setTools(replies.reply_tools);
      setSelected(current =>
        replies.replies.some(item => item.key === current)
          ? current
          : replies.replies[0]?.key || '',
      );
      setModules(recover.modules);
      setModulesDraft(recover.modules.join('\n'));
      return replies.replies;
    } catch (cause) {
      notify((cause as Error).message, true);
    } finally {
      setLoading(false);
    }
  }, [bot, token, notify]);
  React.useEffect(() => {
    setSelected('');
    setCreating(false);
    setPage(1);
    void load();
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
    else if (result === 'composing') notify('请先完成输入法选字，再插入字段或工具。', true);
    else if (result !== 'inserted') notify('浏览器未能插入内容，请在编辑器中手工输入。', true);
  };
  React.useEffect(() => {
    if (!creating) setDraft(active?.value || '');
  }, [active?.key, active?.value, creating]);
  React.useEffect(() => {
    onDirtyChange(
      creating
        ? Boolean(newKey || draft)
        : Boolean(active && draft !== active.value) ||
            (modulesOpen && modulesDraft !== modules.join('\n')),
    );
    return () => onDirtyChange(false);
  }, [active, creating, newKey, draft, modulesOpen, modulesDraft, modules, onDirtyChange]);
  const filtered = items.filter(
    item =>
      (statusFilter === 'all' || item.modified === (statusFilter === 'modified')) &&
      `${item.key} ${item.note} ${item.value}`.toLowerCase().includes(query.toLowerCase()),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const hasDraft = creating ? Boolean(newKey || draft) : Boolean(active && draft !== active.value);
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
    confirm('当前回复尚未保存，确定放弃修改吗？', { confirmLabel: '放弃修改', destructive: true });
  const goToPage = async (nextPage: number) => {
    if (nextPage === currentPage || !(await discard())) return;
    setPage(nextPage);
    setCreating(false);
    setSelected(filtered[(nextPage - 1) * PAGE_SIZE]?.key || '');
    if (listRef.current) listRef.current.scrollTop = 0;
  };
  const choose = async (key: string) => {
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
    setBusy(true);
    try {
      await api('/api/replies/manage', token, { bot, action, data, key, value });
      const updated = await load();
      if (action === 'delete') setPage(1);
      notify('回复词已更新');
      return updated;
    } catch (cause) {
      notify((cause as Error).message, true);
      throw cause;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (draft.length > REPLY_LIMIT) {
      notify(`回复内容不能超过 ${REPLY_LIMIT} 字，请缩短后再保存。`, true);
      return;
    }
    if (creating) {
      if (!newKey.trim()) {
        notify('请输入回复键', true);
        return;
      }
      try {
        const key = newKey.trim();
        const updated = await manage('add', undefined, key, draft);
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
        setSelected(key);
      } catch {
        /* shown by manage */
      }
      return;
    }
    if (!active) return;
    setBusy(true);
    try {
      const result = await api<{ value: string }>('/api/replies', token, {
        bot,
        key: active.key,
        value: draft,
      });
      setItems(current =>
        current.map(item =>
          item.key === active.key
            ? {
                ...item,
                value: result.value,
                modified: active.default === null ? true : result.value !== active.default,
              }
            : item,
        ),
      );
      setDraft(result.value);
      notify('回复已保存');
    } catch (cause) {
      notify((cause as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const resetOne = async () => {
    if (!active) return;
    setBusy(true);
    try {
      const result = await api<{ value: string }>('/api/replies', token, {
        bot,
        key: active.key,
        action: 'reset',
      });
      setItems(current =>
        current.map(item =>
          item.key === active.key ? { ...item, value: result.value, modified: false } : item,
        ),
      );
      setDraft(result.value);
      notify('已恢复默认回复');
    } catch (cause) {
      notify((cause as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const exportJson = async () => {
    try {
      const result = await api<{ replies: Record<string, string> }>(
        `/api/replies/export${botQuery(bot)}`,
        token,
      );
      saveJsonFile(result.replies, `olivadice-replies-${bot}.json`);
    } catch (cause) {
      notify((cause as Error).message, true);
    }
  };
  const importJson = async (file?: File) => {
    if (!file) return;
    try {
      const data = await readJsonFile(file);
      if (
        await confirm(
          `将导入 ${Object.keys(data).length} 条回复；文件中的同名回复会覆盖当前值，继续吗？`,
          { confirmLabel: '导入' },
        )
      )
        await manage('import', data);
    } catch (cause) {
      notify((cause as Error).message, true);
    }
    if (inputRef.current) inputRef.current.value = '';
  };
  const saveModules = async () => {
    const next = modulesDraft
      .split('\n')
      .map(name => name.trim())
      .filter(Boolean);
    setBusy(true);
    try {
      await api('/api/recover-modules', token, { bot, modules: next });
      await load();
      notify('恢复模块列表已保存');
    } catch (cause) {
      notify((cause as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const confirmManage = async (message: string, action: string, key?: string) => {
    if (
      await confirm(message, {
        confirmLabel: action === 'delete' ? '删除' : action === 'reload' ? '重新加载' : '恢复',
        destructive: action !== 'reload',
      })
    )
      await manage(action, undefined, key);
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-7 max-w-full shrink-0 whitespace-normal px-2.5 py-1 text-left font-mono text-xs"
            disabled={busy}
            aria-label={`插入 ${label} ${code}`}
            onClick={onInsert}
          >
            <span className="break-all">{code}</span>
          </Button>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={descriptionId}
            onClick={() => toggleExpanded(itemId)}
            className="inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left text-xs text-foreground transition-colors hover:text-brand-600 dark:hover:text-brand-300"
          >
            <span className="break-words font-medium">{label}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-normal text-muted-foreground">
              说明
              <ChevronDown
                className={`h-3 w-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
              />
            </span>
          </button>
        </div>
        {open && (
          <p
            id={descriptionId}
            className="break-words pl-1 text-xs leading-5 text-muted-foreground"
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
        eyebrow="CUSTOM REPLIES"
        title="回复词列表"
        description="按键名或内容定位回复；覆盖值与恢复模块按账号保存。"
      />
      <div className="mb-5 flex flex-wrap gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={event => void importJson(event.target.files?.[0])}
        />
        <Button
          size="sm"
          variant="outline"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          <Upload className="mr-2 h-4 w-4" />
          导入回复
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void exportJson()}
          disabled={busy}
        >
          <Download className="mr-2 h-4 w-4" />
          导出回复
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void confirmManage('从磁盘重新加载回复词？未保存的修改将被覆盖。', 'reload')
          }
          disabled={busy}
        >
          <RotateCcw className="mr-2 h-4 w-4" />
          从磁盘刷新
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setModulesOpen(current => !current)}
        >
          <Settings2 className="mr-2 h-4 w-4" />
          恢复模块
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="text-rose-600"
          onClick={() =>
            void confirmManage('恢复当前账号已加载模块的默认回复？已有自定义键会保留。', 'reset')
          }
          disabled={busy}
        >
          恢复模块默认
        </Button>
        <Button
          size="sm"
          onClick={() => void create()}
        >
          <Plus className="mr-2 h-4 w-4" />
          新增回复
        </Button>
      </div>
      {modulesOpen && (
        <Card className="mb-5 border-brand-200 bg-brand-50/40">
          <CardContent className="p-5">
            <div className="font-medium">恢复模块列表</div>
            <p className="mt-1 text-xs text-slate-500">
              每行一个插件命名空间；恢复默认时，从已加载模块读取默认回复。清空后保存会恢复标准列表。
            </p>
            <Textarea
              className="mt-3 min-h-28 font-mono text-sm"
              value={modulesDraft}
              onChange={event => setModulesDraft(event.target.value)}
              aria-label="恢复模块列表"
            />
            <div className="mt-3 flex justify-end">
              <Button
                size="sm"
                onClick={() => void saveModules()}
                disabled={busy || modulesDraft === modules.join('\n')}
              >
                保存模块列表
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {loading ? (
        <Busy />
      ) : (
        <div className="grid gap-4 lg:min-h-[600px] lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
          <Card className="flex min-h-0 min-w-0 flex-col overflow-hidden border-slate-200 shadow-sm">
            <div className="space-y-3 border-b p-3.5 sm:p-4">
              <SearchField
                value={query}
                onChange={value => updateFilter(value, statusFilter)}
                placeholder="搜索键名或回复内容"
              />
              <div
                className={
                  'flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500'
                }
              >
                <span>
                  {filtered.length} / {items.length} 条回复
                </span>
                <div className="flex flex-wrap gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={statusFilter === 'modified'}
                      onChange={event =>
                        updateFilter(query, event.target.checked ? 'modified' : 'all')
                      }
                    />
                    仅看已修改
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={statusFilter === 'unmodified'}
                      onChange={event =>
                        updateFilter(query, event.target.checked ? 'unmodified' : 'all')
                      }
                    />
                    仅看未修改
                  </label>
                </div>
              </div>
            </div>
            <div
              ref={listRef}
              className="max-h-[300px] flex-1 overflow-y-auto p-2 sm:max-h-[380px] lg:max-h-[620px]"
            >
              {pageItems.length ? (
                pageItems.map(item => (
                  <button
                    key={item.key}
                    onClick={() => void choose(item.key)}
                    className={
                      `mb-1 w-full rounded-lg px-3 py-2.5 text-left transition-colors sm:py-3 ` +
                      `${
                        selected === item.key && !creating
                          ? 'bg-brand-50 text-brand-800 ring-1 ring-brand-200'
                          : 'hover:bg-slate-50'
                      }`
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-medium">{item.key}</span>
                      {item.modified && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      {item.note || item.value || '空回复'}
                    </p>
                  </button>
                ))
              ) : (
                <Empty title="没有匹配的回复" />
              )}
            </div>
            <div
              className={
                'flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 ' +
                'text-xs text-slate-500'
              }
            >
              <span>
                {filtered.length
                  ? `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(
                      currentPage * PAGE_SIZE,
                      filtered.length,
                    )}`
                  : '0'}{' '}
                / {filtered.length}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage <= 1}
                  onClick={() => void goToPage(currentPage - 1)}
                >
                  上一页
                </Button>
                <Select
                  ariaLabel="回复词页码"
                  size="sm"
                  className="w-20 sm:w-24"
                  placement="top"
                  value={String(currentPage)}
                  onChange={value => void goToPage(Number(value))}
                  options={Array.from({ length: pageCount }, (_, index) => ({
                    value: String(index + 1),
                    label: `${index + 1} / ${pageCount}`,
                  }))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage >= pageCount}
                  onClick={() => void goToPage(currentPage + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </Card>
          <Card
            ref={editorRef}
            className="min-w-0 scroll-mt-28 border-slate-200 shadow-sm"
          >
            <CardContent className="p-4 sm:p-5 md:p-6">
              {creating || active ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div
                        className={
                          'mb-2 flex items-center gap-2 text-xs font-medium text-brand-600'
                        }
                      >
                        <Sparkles className="h-4 w-4 shrink-0" />
                        {creating
                          ? '新增自定义回复'
                          : active?.default === null
                            ? '自定义回复'
                            : '当前词条'}
                      </div>
                      {creating ? (
                        <Input
                          className="mt-2 max-w-sm font-mono"
                          placeholder="新回复键，例如 strMyReply"
                          value={newKey}
                          onChange={event => setNewKey(event.target.value)}
                          maxLength={200}
                        />
                      ) : (
                        <h3
                          className={
                            'break-all font-mono text-base font-semibold text-slate-900 sm:text-xl'
                          }
                        >
                          {active?.key}
                        </h3>
                      )}
                      <p className="mt-2 break-words whitespace-pre-line text-xs text-slate-500">
                        {active?.note || '保留原有模板变量写法'}
                      </p>
                    </div>
                    <span
                      className={
                        'shrink-0 whitespace-nowrap rounded-full bg-slate-100 px-3 py-1 ' +
                        'text-xs text-slate-600'
                      }
                    >
                      {draft.length} / {REPLY_LIMIT} 字
                    </span>
                  </div>
                  <div className="mt-5">
                    <label
                      htmlFor="reply-content"
                      className="mb-2 block text-sm font-medium"
                    >
                      回复内容
                    </label>
                    {hasInsertItems && (
                      <p className="mb-2 text-xs text-muted-foreground">
                        点击右侧按钮在光标处插入；插入后仍需手动保存。
                      </p>
                    )}
                    <div
                      className={
                        hasInsertItems
                          ? 'grid gap-4 md:grid-cols-[minmax(0,1fr)_270px] xl:grid-cols-[minmax(0,1fr)_316px]'
                          : ''
                      }
                    >
                      <div className="min-w-0">
                        <ReplyEditor
                          key={creating ? 'new' : selected}
                          id="reply-content"
                          className="min-h-[240px] sm:min-h-[320px] md:h-[460px]"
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
                        <div
                          className={
                            'min-w-0 space-y-4 rounded-xl border border-border/70 bg-muted/25 p-3.5 ' +
                            'md:h-[460px] md:overflow-y-auto'
                          }
                        >
                          {showFieldsSection && (
                            <section
                              className="space-y-2.5"
                              aria-labelledby="reply-fields-title"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h4
                                  id="reply-fields-title"
                                  className="text-sm font-medium"
                                >
                                  当前回复字段
                                </h4>
                                {metadata?.owner && (
                                  <span className="text-[11px] text-muted-foreground">
                                    {metadata.owner}
                                  </span>
                                )}
                              </div>
                              <div className="space-y-2">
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
                              className={
                                showFieldsSection
                                  ? 'space-y-2.5 border-t border-border/60 pt-3.5'
                                  : 'space-y-2.5'
                              }
                              aria-labelledby="reply-tools-title"
                            >
                              <h4
                                id="reply-tools-title"
                                className="text-sm font-medium"
                              >
                                通用语法与图片
                              </h4>
                              <div className="space-y-2">
                                {visibleTools.map((tool, index) =>
                                  renderInsertItem(
                                    `tool:${tool.id}`,
                                    `reply-tool-${index}-desc`,
                                    tool.text,
                                    tool.label,
                                    tool.description,
                                    () => insert(tool.text, tool.selection),
                                  ),
                                )}
                              </div>
                            </section>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      {active?.default === null && !creating && (
                        <Button
                          variant="outline"
                          className="text-rose-600"
                          disabled={busy}
                          onClick={() =>
                            void confirmManage(
                              `删除自定义回复「${active.key}」？`,
                              'delete',
                              active.key,
                            )
                          }
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          删除
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {active?.default !== null && active?.modified && !creating && (
                        <Button
                          variant="outline"
                          onClick={() => void resetOne()}
                          disabled={busy}
                        >
                          <RotateCcw className="mr-2 h-4 w-4" />
                          恢复默认
                        </Button>
                      )}
                      <Button
                        onClick={() => void save()}
                        disabled={busy || (!creating && draft === active?.value)}
                      >
                        <Save className="mr-2 h-4 w-4" />
                        {creating ? '添加回复' : '保存回复'}
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <Empty title="选择左侧回复词或新增" />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
