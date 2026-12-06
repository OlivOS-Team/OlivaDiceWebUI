import React from 'react';
import {
  BookOpen,
  Download,
  Link2Off,
  Package,
  Plus,
  RotateCcw,
  Save,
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
  downloadFile,
  uploadFile,
  type ChanceDefault,
  type ChancePackage,
  type ChanceRule,
} from '../api';
import { ChanceEditor } from '../chanceHighlight';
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

type Tab = 'rules' | 'packages' | 'defaults';

type ChanceRuleSummary = {
  key: string;
  matchType: ChanceRule['matchType'];
  matchPlace: ChanceRule['matchPlace'];
  priority: number;
  preview: string;
};

type ChanceRuleKey = {
  key: string;
  matchType: ChanceRule['matchType'];
};

type ChanceListState = {
  available: boolean;
  writable?: boolean;
  version: string;
  dataVersion: number | null;
  revision: string;
  totalRules: number;
  filteredRules: number;
  page: number;
  pageCount: number;
  rules: ChanceRuleSummary[];
  selectedRule: ChanceRule | null;
  defaults: ChanceDefault[];
  packages: ChancePackage[];
  reason: string;
};

const PAGE_SIZE = 100;

const emptyRule = (): ChanceRule => ({
  key: '',
  division: '1',
  matchType: 'full',
  matchPlace: '3',
  priority: 0,
  value: '',
});

function listPath(bot: string, query: string, page: number, selected: string, locate: boolean) {
  const params = new URLSearchParams({
    bot,
    q: query,
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  if (selected) params.set('selected', selected);
  if (locate) params.set('locate', '1');
  return `/api/chance-custom/list?${params.toString()}`;
}

export function ChanceCustomPage({ token, bot, notify, onDirtyChange }: Props) {
  const { t, translateChanceDefaultLabel, translateText } = useI18n();
  const confirm = useConfirm();
  const [state, setState] = React.useState<ChanceListState | null>(null);
  const [loadError, setLoadError] = React.useState('');
  const [tab, setTab] = React.useState<Tab>('rules');
  const [loading, setLoading] = React.useState(true);
  const [listLoading, setListLoading] = React.useState(false);
  const [ruleLoading, setRuleLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState('');
  const [activeRule, setActiveRule] = React.useState<ChanceRule | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState<ChanceRule>(emptyRule);
  const [priorityDraft, setPriorityDraft] = React.useState('0');
  const [defaultDraft, setDefaultDraft] = React.useState<Record<string, string>>({});
  const [packageQuery, setPackageQuery] = React.useState('');
  const [debouncedPackageQuery, setDebouncedPackageQuery] = React.useState('');
  const [packageRules, setPackageRules] = React.useState<ChanceRuleKey[]>([]);
  const [packageRulesLoading, setPackageRulesLoading] = React.useState(false);
  const [exportInfo, setExportInfo] = React.useState({
    name: '',
    author: '',
    version: '1.0',
    info: '',
  });
  const [exportKeys, setExportKeys] = React.useState<string[]>([]);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<HTMLDivElement>(null);
  const loadSeqRef = React.useRef(0);
  const ruleSeqRef = React.useRef(0);
  const keysSeqRef = React.useRef(0);
  const ruleCacheRef = React.useRef<Map<string, ChanceRule>>(new Map());
  const mountedRef = React.useRef(true);
  const botRef = React.useRef(bot);
  const selectedRef = React.useRef(selected);
  const creatingRef = React.useRef(creating);
  const ruleDirtyRef = React.useRef(false);
  const defaultsDirtyRef = React.useRef(false);
  const satisfiedListKeyRef = React.useRef('');
  botRef.current = bot;
  selectedRef.current = selected;
  creatingRef.current = creating;

  const scopeKey = `${bot}:${token}`;
  const [prevScope, setPrevScope] = React.useState(scopeKey);
  if (prevScope !== scopeKey) {
    setPrevScope(scopeKey);
    setState(null);
    setLoadError('');
    setExportKeys([]);
    setPackageRules([]);
    setSelected('');
    setActiveRule(null);
    setCreating(false);
    setDraft(emptyRule());
    setPriorityDraft('0');
    setDefaultDraft({});
    setPage(1);
    setQuery('');
    setDebouncedQuery('');
    setPackageQuery('');
    setDebouncedPackageQuery('');
    setRuleLoading(false);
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

  React.useEffect(() => {
    if (!packageQuery) {
      setDebouncedPackageQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedPackageQuery(packageQuery), 150);
    return () => window.clearTimeout(timer);
  }, [packageQuery]);

  const scrollToEditorOnMobile = () => scrollIntoViewOnMobile(editorRef.current);

  const matchTypeLabels = React.useMemo<Record<ChanceRule['matchType'], string>>(
    () => ({
      full: t('chance.matchType.full'),
      contain: t('chance.matchType.contain'),
      perfix: t('chance.matchType.perfix'),
      reg: t('chance.matchType.reg'),
    }),
    [t],
  );

  const matchPlaceLabels = React.useMemo<Record<ChanceRule['matchPlace'], string>>(
    () => ({
      '1': t('chance.matchPlace.1'),
      '2': t('chance.matchPlace.2'),
      '3': t('chance.matchPlace.3'),
    }),
    [t],
  );

  const baseRule = creating ? emptyRule() : activeRule;
  const ruleDirty = Boolean(
    baseRule &&
    (draft.key !== baseRule.key ||
      draft.division !== baseRule.division ||
      draft.matchType !== baseRule.matchType ||
      draft.matchPlace !== baseRule.matchPlace ||
      draft.value !== baseRule.value ||
      priorityDraft !== String(baseRule.priority)),
  );
  const defaultsDirty = Boolean(
    state && state.defaults.some(item => (defaultDraft[item.key] ?? '') !== item.value),
  );
  ruleDirtyRef.current = ruleDirty;
  defaultsDirtyRef.current = defaultsDirty;

  const loadList = React.useCallback(
    async (options: {
      query: string;
      page: number;
      preferredSelected?: string;
      locateSelected?: boolean;
      preserveEditor?: boolean;
      preserveDefaults?: boolean;
      initial?: boolean;
    }): Promise<ChanceListState | null> => {
      const seq = ++loadSeqRef.current;
      const requestBot = bot;
      const keepEditor = Boolean(options.preserveEditor);
      if (options.initial) setLoading(true);
      else setListLoading(true);
      setLoadError('');
      try {
        const next = await api<ChanceListState>(
          listPath(
            requestBot,
            options.query,
            options.page,
            keepEditor ? '' : (options.preferredSelected ?? ''),
            Boolean(options.locateSelected),
          ),
          token,
        );
        if (seq !== loadSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return null;
        }
        setState(next);
        satisfiedListKeyRef.current = `${requestBot}:${token}:${options.query}:${next.page}`;
        if (next.page !== options.page) {
          setPage(next.page);
        }
        if (!options.preserveDefaults) {
          setDefaultDraft(Object.fromEntries(next.defaults.map(item => [item.key, item.value])));
        }
        if (!keepEditor) {
          ruleSeqRef.current += 1;
          setRuleLoading(false);
          if (next.selectedRule) {
            ruleCacheRef.current.set(next.selectedRule.key, next.selectedRule);
            setSelected(next.selectedRule.key);
            setActiveRule(next.selectedRule);
            setDraft({ ...next.selectedRule });
            setPriorityDraft(String(next.selectedRule.priority));
          } else {
            setSelected('');
            setActiveRule(null);
            setDraft(emptyRule());
            setPriorityDraft('0');
          }
        }
        return next;
      } catch (cause) {
        if (seq !== loadSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return null;
        }
        const message = (cause as Error).message || String(cause);
        setLoadError(message);
        notify(message, { kind: 'error' });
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

  const loadRule = React.useCallback(
    async (key: string) => {
      const cached = ruleCacheRef.current.get(key);
      if (cached) {
        ruleSeqRef.current += 1;
        setRuleLoading(false);
        setActiveRule(cached);
        setDraft({ ...cached });
        setPriorityDraft(String(cached.priority));
        return;
      }
      const seq = ++ruleSeqRef.current;
      const requestBot = bot;
      setRuleLoading(true);
      setActiveRule(null);
      setDraft(emptyRule());
      setPriorityDraft('0');
      try {
        const params = new URLSearchParams({ bot: requestBot, key });
        const result = await api<{ rule: ChanceRule }>(
          `/api/chance-custom/rule?${params.toString()}`,
          token,
        );
        if (seq !== ruleSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return;
        }
        ruleCacheRef.current.set(result.rule.key, result.rule);
        setActiveRule(result.rule);
        setDraft({ ...result.rule });
        setPriorityDraft(String(result.rule.priority));
      } catch (cause) {
        if (seq === ruleSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === ruleSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setRuleLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  const loadPackageRuleKeys = React.useCallback(
    async (q: string) => {
      const seq = ++keysSeqRef.current;
      const requestBot = bot;
      setPackageRulesLoading(true);
      try {
        const params = new URLSearchParams({ bot: requestBot, q });
        const result = await api<{ rules: ChanceRuleKey[] }>(
          `/api/chance-custom/rule-keys?${params.toString()}`,
          token,
        );
        if (seq !== keysSeqRef.current || !mountedRef.current || botRef.current !== requestBot) {
          return;
        }
        setPackageRules(result.rules);
        if (!q) {
          const valid = new Set(result.rules.map(item => item.key));
          setExportKeys(current => current.filter(key => valid.has(key)));
        }
      } catch (cause) {
        if (seq === keysSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          notify((cause as Error).message, { kind: 'error' });
        }
      } finally {
        if (seq === keysSeqRef.current && mountedRef.current && botRef.current === requestBot) {
          setPackageRulesLoading(false);
        }
      }
    },
    [bot, token, notify],
  );

  React.useEffect(() => {
    ruleCacheRef.current.clear();
    satisfiedListKeyRef.current = '';
    loadSeqRef.current += 1;
    ruleSeqRef.current += 1;
    keysSeqRef.current += 1;
    return () => {
      loadSeqRef.current += 1;
      ruleSeqRef.current += 1;
      keysSeqRef.current += 1;
    };
  }, [scopeKey]);

  const initialLoadedScopeRef = React.useRef('');
  React.useEffect(() => {
    const currentKey = `${scopeKey}:${debouncedQuery}:${page}`;
    if (satisfiedListKeyRef.current === currentKey) return;
    const isInitial = initialLoadedScopeRef.current !== scopeKey;
    initialLoadedScopeRef.current = scopeKey;
    const preserveEditor = !isInitial && (creatingRef.current || ruleDirtyRef.current);
    const preserveDefaults = !isInitial && defaultsDirtyRef.current;
    void loadList({
      query: debouncedQuery,
      page,
      preferredSelected: isInitial ? '' : selectedRef.current,
      preserveEditor,
      preserveDefaults,
      initial: isInitial,
    });
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [scopeKey, debouncedQuery, page, loadList]);

  React.useEffect(() => {
    if (tab !== 'packages' || !state?.available || !state?.writable) return;
    void loadPackageRuleKeys(debouncedPackageQuery);
  }, [
    tab,
    state?.available,
    state?.writable,
    state?.revision,
    debouncedPackageQuery,
    loadPackageRuleKeys,
  ]);

  React.useEffect(() => {
    onDirtyChange(ruleDirty || defaultsDirty);
    return () => onDirtyChange(false);
  }, [ruleDirty, defaultsDirty, onDirtyChange]);

  const discardRule = async () =>
    !ruleDirty ||
    confirm(t('chance.rules.discardConfirm'), {
      confirmLabel: t('confirm.discard'),
      destructive: true,
    });

  const choose = async (key: string) => {
    if (key === selected && !creating) {
      scrollToEditorOnMobile();
      return;
    }
    if (!(await discardRule())) return;
    setCreating(false);
    setSelected(key);
    scrollToEditorOnMobile();
    void loadRule(key);
  };

  const create = async () => {
    if (!(await discardRule())) return;
    ruleSeqRef.current += 1;
    setRuleLoading(false);
    setCreating(true);
    setSelected('');
    setActiveRule(null);
    setDraft(emptyRule());
    setPriorityDraft('0');
    scrollToEditorOnMobile();
  };

  const changeTab = async (next: Tab) => {
    if (next === tab) return;
    if (
      (ruleDirty || defaultsDirty) &&
      !(await confirm(t('shell.unsaved.switchTab'), {
        confirmLabel: t('confirm.discard'),
        destructive: true,
      }))
    )
      return;
    if (defaultsDirty && state)
      setDefaultDraft(Object.fromEntries(state.defaults.map(item => [item.key, item.value])));
    if (ruleDirty) {
      setCreating(false);
      setDraft(activeRule ? { ...activeRule } : emptyRule());
      setPriorityDraft(String(activeRule ? activeRule.priority : 0));
    }
    setTab(next);
    setQuery('');
    setDebouncedQuery('');
  };

  const refresh = async () => {
    const requestBot = bot;
    if (
      (ruleDirty || defaultsDirty) &&
      !(await confirm(t('chance.reloadConfirm'), {
        confirmLabel: t('chance.reload'),
        destructive: true,
      }))
    )
      return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    ruleCacheRef.current.clear();
    if (
      await loadList({
        query: debouncedQuery,
        page,
        preferredSelected: creating ? '' : selected,
        preserveEditor: false,
        preserveDefaults: false,
        initial: false,
      })
    ) {
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setCreating(false);
      notify(t('chance.reloaded'), { kind: 'success' });
    }
  };

  const mutate = async (
    path: string,
    data: Record<string, unknown>,
    message: string,
    reloadOptions?: { preferredSelected?: string; locateSelected?: boolean; resetPage?: boolean },
  ): Promise<boolean> => {
    if (!state) return false;
    const requestBot = bot;
    setBusy(true);
    try {
      await api(path, token, { bot: requestBot, revision: state.revision, ...data });
      notify(message, { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return false;
      ruleCacheRef.current.clear();
      const targetPage = reloadOptions?.resetPage ? 1 : page;
      if (reloadOptions?.resetPage) {
        satisfiedListKeyRef.current = `${requestBot}:${token}:${debouncedQuery}:1`;
        setPage(1);
      }
      await loadList({
        query: debouncedQuery,
        page: targetPage,
        preferredSelected:
          reloadOptions?.preferredSelected ?? (creatingRef.current ? '' : selectedRef.current),
        locateSelected: Boolean(reloadOptions?.locateSelected),
        preserveEditor: false,
        preserveDefaults: false,
        initial: false,
      });
      return mountedRef.current && botRef.current === requestBot;
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      return false;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const saveRule = async () => {
    if (!draft.key.trim()) {
      notify(t('chance.rules.error.emptyKey'), { kind: 'warning' });
      return;
    }
    const trimmedPriority = priorityDraft.trim();
    if (!/^-?\d+$/.test(trimmedPriority)) {
      notify(t('chance.rules.error.invalidPriority'), { kind: 'warning' });
      return;
    }
    const priority = Number(trimmedPriority);
    if (!Number.isSafeInteger(priority)) {
      notify(t('chance.rules.error.invalidPriority'), { kind: 'warning' });
      return;
    }
    const key = draft.key.trim();
    const ok = await mutate(
      '/api/chance-custom/rules',
      {
        action: creating ? 'create' : 'update',
        originalKey: activeRule?.key,
        rule: { ...draft, key, priority },
      },
      creating ? t('chance.rules.added') : t('chance.rules.saved'),
      { preferredSelected: key, locateSelected: true },
    );
    if (ok) {
      setCreating(false);
      setSelected(key);
    }
  };

  const deleteRule = async () => {
    const requestBot = bot;
    const targetKey = activeRule?.key;
    if (
      !targetKey ||
      !state ||
      !(await confirm(t('chance.rules.deleteConfirm', { key: targetKey }), {
        confirmLabel: t('action.delete'),
        destructive: true,
      }))
    )
      return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    const ok = await mutate(
      '/api/chance-custom/rules',
      { action: 'delete', originalKey: targetKey },
      t('chance.rules.deleted'),
      { preferredSelected: '', resetPage: true },
    );
    if (ok) {
      setCreating(false);
    }
  };

  const saveDefaults = async () => {
    await mutate(
      '/api/chance-custom/defaults',
      { values: defaultDraft },
      t('chance.defaults.saved'),
    );
  };

  const uploadPackage = async (file?: File) => {
    if (!file || !state) return;
    const requestBot = bot;
    const requestRevision = state.revision;
    if (!file.name.toLowerCase().endsWith('.ccpk')) {
      notify(t('chance.packages.invalidFile'), { kind: 'warning' });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (
      !(await confirm(
        t('chance.packages.installConfirm', {
          name: file.name,
          scope: requestBot === 'unity' ? t('shell.scope.shortGlobal') : t('shell.scope.account'),
        }),
        { confirmLabel: t('action.install') },
      ))
    ) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot) {
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const path = `/api/chance-custom/packages/upload?bot=${encodeURIComponent(
        requestBot,
      )}&revision=${encodeURIComponent(requestRevision)}&name=${encodeURIComponent(file.name)}`;
      await uploadFile(path, token, file);
      notify(t('chance.packages.installed'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      ruleCacheRef.current.clear();
      await loadList({
        query: debouncedQuery,
        page,
        preferredSelected: selectedRef.current,
        preserveEditor: false,
        preserveDefaults: false,
        initial: false,
      });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const packageAction = async (name: string, action: 'uninstall' | 'unbind' | 'reinstall') => {
    const requestBot = bot;
    const messages = {
      uninstall: t('chance.packages.uninstallConfirm', { name }),
      unbind: t('chance.packages.unbindConfirm', { name }),
      reinstall: t('chance.packages.reinstallConfirm', { name }),
    };
    if (
      !(await confirm(messages[action], {
        confirmLabel:
          action === 'reinstall'
            ? t('action.reinstall')
            : action === 'unbind'
              ? t('action.unbind')
              : t('action.uninstall'),
        destructive: action === 'uninstall',
      }))
    )
      return;
    if (!mountedRef.current || botRef.current !== requestBot) return;
    await mutate(
      '/api/chance-custom/packages/manage',
      { action, name },
      action === 'reinstall'
        ? t('chance.packages.reinstalled')
        : action === 'unbind'
          ? t('chance.packages.unbound')
          : t('chance.packages.uninstalled'),
    );
  };

  const exportPackage = async () => {
    const requestBot = bot;
    if (!exportInfo.name.trim()) {
      notify(t('chance.packages.exportErrorName'), { kind: 'warning' });
      return;
    }
    if (!exportKeys.length) {
      notify(t('chance.packages.exportErrorKeys'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const filename = `${exportInfo.name.trim().replace(/[\\/:*?"<>|]/g, '_')}.ccpk`;
      await downloadFile(
        `/api/chance-custom/packages/export${botQuery(requestBot)}`,
        token,
        filename,
        {
          bot: requestBot,
          info: { ...exportInfo, name: exportInfo.name.trim() },
          keys: exportKeys,
        },
      );
      notify(t('chance.packages.exported', { count: exportKeys.length }), { kind: 'success' });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  // Same entry as the desktop ChanceCustom GUI: 「程心使用教学」 opens the official tutorial.
  const tutorialLink = (
    <Button
      asChild
      size="sm"
      variant="outline"
    >
      <a
        href="https://forum.olivos.run/p/1"
        target="_blank"
        rel="noreferrer noopener"
      >
        <BookOpen className="mr-1.5 h-3.5 w-3.5" />
        {t('chance.tutorial')}
      </a>
    </Button>
  );

  if (loading && !state) return <Busy />;
  if (!state && loadError)
    return (
      <>
        <SectionTitle
          title={t('chance.title')}
          action={tutorialLink}
        />
        <InlineAlert
          tone="error"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <span className="min-w-0 flex-1 break-words">{translateText(loadError)}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              void loadList({
                query: debouncedQuery,
                page,
                preferredSelected: '',
                initial: true,
              })
            }
            disabled={loading}
          >
            <RotateCcw className={cn('mr-1.5 h-3.5 w-3.5', loading && 'animate-spin')} />
            {t('action.reload')}
          </Button>
        </InlineAlert>
      </>
    );
  if (!state?.available)
    return (
      <>
        <SectionTitle
          title={t('chance.title')}
          action={tutorialLink}
        />
        <Empty
          title={t('chance.unavailable.title')}
          detail={state?.reason ? translateText(state.reason) : t('chance.unavailable.detail')}
        />
      </>
    );
  if (!state.writable)
    return (
      <>
        <SectionTitle
          title={t('chance.title')}
          meta={state.version ? `ChanceCustom ${state.version}` : undefined}
          action={tutorialLink}
        />
        <Empty
          title={t('chance.readOnly.title')}
          detail={state.reason ? translateText(state.reason) : undefined}
        />
      </>
    );

  const pageCount = state.pageCount;
  const currentPage = Math.min(page, pageCount);
  const pageItems = state.rules;
  const filteredTotal = state.filteredRules;

  const goToPage = async (next: number) => {
    if (next === currentPage || !(await discardRule())) return;
    setCreating(false);
    setSelected('');
    satisfiedListKeyRef.current = `${scopeKey}:${debouncedQuery}:${next}`;
    setPage(next);
    listRef.current?.scrollTo({ top: 0 });
    void loadList({
      query: debouncedQuery,
      page: next,
      preferredSelected: '',
      preserveEditor: false,
      preserveDefaults: defaultsDirty,
      initial: false,
    });
  };

  const toggleExport = (key: string) =>
    setExportKeys(current =>
      current.includes(key) ? current.filter(item => item !== key) : [...current, key],
    );

  return (
    <>
      <SectionTitle
        title={t('chance.title')}
        meta={t('chance.meta', {
          version: state.version || t('chance.unknownVersion'),
          dataVersion: state.dataVersion ?? '—',
          scope: bot === 'unity' ? t('shell.scope.shortGlobal') : t('shell.scope.shortAccount'),
        })}
        action={
          <div className="flex flex-wrap gap-1.5">
            {tutorialLink}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
              disabled={busy || listLoading}
            >
              <RotateCcw
                className={cn('mr-1.5 h-3.5 w-3.5', (loading || listLoading) && 'animate-spin')}
              />
              {t('chance.reload')}
            </Button>
          </div>
        }
      />

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:rounded-t-lg sm:border-b sm:border-border sm:bg-bar/50">
        <div
          role="tablist"
          className="flex min-w-0 overflow-x-auto overflow-y-hidden border-b border-border bg-bar/50 sm:border-b-0 sm:bg-transparent"
        >
          {(
            [
              ['rules', t('chance.tab.rules', { count: state.totalRules })],
              ['packages', t('chance.tab.packages', { count: state.packages.length })],
              ['defaults', t('chance.tab.defaults')],
            ] as const
          ).map(([id, label]) => {
            const isActive = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => void changeTab(id)}
                className={cn(
                  'shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-xs tabular-nums ' +
                    'transition-colors focus-visible:outline-none focus-visible:ring-1 ' +
                    'focus-visible:ring-inset focus-visible:ring-ring sm:text-sm',
                  isActive
                    ? 'border-b-primary bg-card font-medium text-foreground'
                    : 'border-b-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        {tab === 'rules' && (
          <div className="shrink-0 sm:px-2 sm:py-1">
            <Button
              type="button"
              size="sm"
              onClick={() => void create()}
              disabled={busy}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {t('chance.rules.create')}
            </Button>
          </div>
        )}
        {tab === 'packages' && (
          <div className="shrink-0 sm:px-2 sm:py-1">
            <input
              ref={fileRef}
              type="file"
              accept=".ccpk,application/octet-stream"
              className="hidden"
              onChange={event => void uploadPackage(event.target.files?.[0])}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {t('chance.packages.install')}
            </Button>
          </div>
        )}
      </div>

      {tab === 'rules' && (
        <div className="grid gap-3 lg:min-h-[620px] lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2 border-b border-border bg-bar/40 p-3">
              <SearchField
                value={query}
                onChange={value => {
                  setQuery(value);
                  setPage(1);
                }}
                placeholder={t('chance.rules.searchPlaceholder')}
              />
              <div className="font-mono text-xs tabular-nums text-muted-foreground">
                {t('chance.rules.count', { shown: filteredTotal, total: state.totalRules })}
              </div>
            </div>
            <div
              ref={listRef}
              className={cn(
                'max-h-[300px] flex-1 divide-y divide-border overflow-y-auto transition-opacity ' +
                  'sm:max-h-[380px] lg:max-h-[650px]',
                listLoading && 'opacity-60',
              )}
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
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-foreground sm:text-sm">
                          {item.key}
                        </span>
                        <span className="shrink-0 rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-muted-foreground">
                          P{item.priority}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="shrink-0 font-mono text-[11px]">
                          {matchTypeLabels[item.matchType]} / {matchPlaceLabels[item.matchPlace]}
                        </span>
                        <span className="min-w-0 flex-1 truncate opacity-85">
                          {item.preview || t('replies.emptyReply')}
                        </span>
                      </div>
                    </button>
                  );
                })
              ) : listLoading ? (
                <Busy />
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={t('chance.rules.empty')}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bar/40 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                {filteredTotal
                  ? `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(
                      currentPage * PAGE_SIZE,
                      filteredTotal,
                    )}`
                  : '0'}{' '}
                / {filteredTotal}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={currentPage <= 1 || listLoading}
                  onClick={() => void goToPage(currentPage - 1)}
                >
                  {t('common.prevPage')}
                </Button>
                <Select
                  ariaLabel={t('chance.rules.pageAria')}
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
                  disabled={currentPage >= pageCount || listLoading}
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
            {ruleLoading && !creating ? (
              <Busy className="min-h-[320px] flex-1" />
            ) : creating || activeRule ? (
              <>
                <PanelBar
                  title={
                    creating ? (
                      t('chance.rules.creatingTitle')
                    ) : (
                      <span className="break-all font-mono">{activeRule?.key}</span>
                    )
                  }
                  meta={creating ? t('chance.rules.creatingBadge') : t('chance.rules.editingBadge')}
                  action={
                    <span className="shrink-0 whitespace-nowrap rounded-sm border border-border bg-card px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {t('chance.rules.replyLength', { count: draft.value.length })}
                    </span>
                  }
                />
                <div className="flex flex-1 flex-col p-3.5 sm:p-4 md:p-5">
                  <div className="grid gap-3.5 md:grid-cols-2">
                    <label className="min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                      {t('chance.rules.key')}
                      <Input
                        className="mt-1.5 font-mono"
                        value={draft.key}
                        maxLength={500}
                        onChange={event =>
                          setDraft(value => ({ ...value, key: event.target.value }))
                        }
                      />
                    </label>
                    <label className="min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                      {t('chance.rules.priority')}
                      <Input
                        className="mt-1.5 font-mono tabular-nums"
                        type="text"
                        value={priorityDraft}
                        onChange={event => setPriorityDraft(event.target.value)}
                      />
                    </label>
                    <div className="min-w-0">
                      <div className="mb-1.5 text-xs font-semibold text-foreground sm:text-sm">
                        {t('chance.rules.matchType')}
                      </div>
                      <Select
                        ariaLabel={t('chance.rules.matchType')}
                        value={draft.matchType}
                        onChange={value =>
                          setDraft(item => ({
                            ...item,
                            matchType: value as ChanceRule['matchType'],
                          }))
                        }
                        options={Object.entries(matchTypeLabels).map(([value, label]) => ({
                          value,
                          label,
                        }))}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="mb-1.5 text-xs font-semibold text-foreground sm:text-sm">
                        {t('chance.rules.matchPlace')}
                      </div>
                      <Select
                        ariaLabel={t('chance.rules.matchPlace')}
                        value={draft.matchPlace}
                        onChange={value =>
                          setDraft(item => ({
                            ...item,
                            matchPlace: value as ChanceRule['matchPlace'],
                          }))
                        }
                        options={Object.entries(matchPlaceLabels).map(([value, label]) => ({
                          value,
                          label,
                        }))}
                      />
                    </div>
                  </div>
                  <label className="mt-3.5 block min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                    {t('chance.rules.division')}
                    <Input
                      className="mt-1.5 font-mono"
                      value={draft.division}
                      maxLength={4000}
                      onChange={event =>
                        setDraft(value => ({ ...value, division: event.target.value }))
                      }
                    />
                    <span className="mt-1 block text-xs font-normal text-muted-foreground">
                      {t('chance.rules.divisionHint')}
                    </span>
                  </label>
                  <div className="mt-3.5 min-w-0">
                    <label
                      htmlFor="chance-rule-content"
                      className="block text-xs font-semibold text-foreground sm:text-sm"
                    >
                      {t('chance.rules.content')}
                    </label>
                    <ChanceEditor
                      id="chance-rule-content"
                      className="min-h-[220px] sm:min-h-[260px]"
                      value={draft.value}
                      maxLength={20000}
                      onChange={next => setDraft(value => ({ ...value, value: next }))}
                    />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                    <div>
                      {!creating && activeRule && (
                        <Button
                          type="button"
                          variant="outline"
                          className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                          disabled={busy}
                          onClick={() => void deleteRule()}
                        >
                          <Trash2 className="mr-1.5 h-4 w-4" />
                          {t('chance.rules.delete')}
                        </Button>
                      )}
                    </div>
                    <Button
                      type="button"
                      onClick={() => void saveRule()}
                      disabled={busy || !ruleDirty}
                    >
                      <Save className="mr-1.5 h-4 w-4" />
                      {t('chance.rules.save')}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <Empty
                className="min-h-[320px] flex-1 border-0 bg-transparent"
                title={t('chance.rules.selectEmpty')}
              />
            )}
          </div>
        </div>
      )}

      {tab === 'defaults' && (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar title={t('chance.tab.defaults')} />
          <div className="p-3.5 sm:p-4 md:p-5">
            <div className="grid gap-4 lg:grid-cols-2">
              {state.defaults.map(item => (
                <div
                  key={item.key}
                  className="min-w-0"
                >
                  <label
                    htmlFor={`chance-default-${item.key}`}
                    className="block text-xs font-semibold text-foreground sm:text-sm"
                  >
                    {translateChanceDefaultLabel(item.key, item.label)}
                  </label>
                  <ChanceEditor
                    id={`chance-default-${item.key}`}
                    className="min-h-24"
                    value={defaultDraft[item.key] ?? ''}
                    maxLength={20000}
                    onChange={next => setDefaultDraft(value => ({ ...value, [item.key]: next }))}
                  />
                  {bot !== 'unity' && (
                    <span className="mt-1 block break-words text-xs font-normal text-muted-foreground">
                      {item.inherited
                        ? t('chance.defaults.inherited', {
                            value: item.effective || t('common.empty'),
                          })
                        : t('chance.defaults.overridden')}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-5 flex justify-end border-t border-border pt-3.5">
              <Button
                type="button"
                disabled={busy || !defaultsDirty}
                onClick={() => void saveDefaults()}
              >
                <Save className="mr-1.5 h-4 w-4" />
                {t('chance.defaults.save')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {tab === 'packages' && (
        <div className="space-y-4">
          {state.packages.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {state.packages.map(item => (
                <div
                  key={item.name}
                  className="flex min-w-0 flex-col justify-between rounded-lg border border-border bg-card p-4"
                >
                  <div>
                    <div className="flex items-start gap-2.5">
                      <Package className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="break-all text-sm font-semibold text-foreground">
                          {item.name}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          <span>{item.author || t('chance.packages.unknownAuthor')}</span>
                          <span>{item.version || t('chance.packages.noVersion')}</span>
                          <span>{t('chance.packages.ruleCount', { count: item.ruleCount })}</span>
                        </div>
                      </div>
                    </div>
                    <p className="mt-2.5 min-h-8 break-words text-xs leading-5 text-muted-foreground sm:text-sm">
                      {item.description || t('chance.packages.noDescription')}
                    </p>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border pt-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void packageAction(item.name, 'reinstall')}
                      disabled={busy}
                    >
                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                      {t('chance.packages.reinstall')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void packageAction(item.name, 'unbind')}
                      disabled={busy}
                    >
                      <Link2Off className="mr-1 h-3.5 w-3.5" />
                      {t('action.unbind')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => void packageAction(item.name, 'uninstall')}
                      disabled={busy}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      {t('action.uninstall')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title={t('chance.packages.emptyTitle')}
              detail={t('chance.packages.emptyDetail')}
            />
          )}

          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <PanelBar
              title={t('chance.packages.exportTitle')}
              meta={t('chance.packages.selectedCount', { count: exportKeys.length })}
            />
            <div className="p-3.5 sm:p-4 md:p-5">
              <div className="grid gap-3.5 md:grid-cols-3">
                <label className="min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                  {t('chance.packages.exportName')}
                  <Input
                    className="mt-1.5"
                    value={exportInfo.name}
                    maxLength={200}
                    onChange={event =>
                      setExportInfo(value => ({ ...value, name: event.target.value }))
                    }
                  />
                </label>
                <label className="min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                  {t('chance.packages.exportAuthor')}
                  <Input
                    className="mt-1.5"
                    value={exportInfo.author}
                    maxLength={200}
                    onChange={event =>
                      setExportInfo(value => ({ ...value, author: event.target.value }))
                    }
                  />
                </label>
                <label className="min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                  {t('chance.packages.exportVersion')}
                  <Input
                    className="mt-1.5 font-mono"
                    value={exportInfo.version}
                    maxLength={100}
                    onChange={event =>
                      setExportInfo(value => ({ ...value, version: event.target.value }))
                    }
                  />
                </label>
              </div>
              <label className="mt-3.5 block min-w-0 text-xs font-semibold text-foreground sm:text-sm">
                {t('chance.packages.exportDescription')}
                <Textarea
                  className="mt-1.5 min-h-20"
                  value={exportInfo.info}
                  maxLength={10000}
                  onChange={event =>
                    setExportInfo(value => ({ ...value, info: event.target.value }))
                  }
                />
              </label>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <div className="basis-full min-w-0 sm:basis-auto sm:flex-1 sm:min-w-[240px]">
                  <SearchField
                    value={packageQuery}
                    onChange={setPackageQuery}
                    placeholder={t('chance.packages.exportSearchPlaceholder')}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={packageRulesLoading}
                  onClick={() =>
                    setExportKeys(current =>
                      Array.from(new Set([...current, ...packageRules.map(item => item.key)])),
                    )
                  }
                >
                  {t('chance.packages.selectFiltered')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setExportKeys([])}
                >
                  {t('action.clear')}
                </Button>
              </div>
              <div
                className={cn(
                  'mt-3 max-h-64 divide-y divide-border overflow-y-auto rounded-sm border ' +
                    'border-border bg-background transition-opacity',
                  packageRulesLoading && 'opacity-60',
                )}
              >
                {packageRules.length ? (
                  packageRules.map(item => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent/30"
                    >
                      <Checkbox
                        className="min-w-0 flex-1 gap-2.5 text-sm"
                        checked={exportKeys.includes(item.key)}
                        onChange={() => toggleExport(item.key)}
                        label={
                          <span className="block truncate font-mono text-xs text-foreground sm:text-sm">
                            {item.key}
                          </span>
                        }
                      />
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        {matchTypeLabels[item.matchType]}
                      </span>
                    </div>
                  ))
                ) : packageRulesLoading ? (
                  <Busy className="min-h-32" />
                ) : (
                  <Empty
                    className="border-0 bg-transparent"
                    title={t('chance.rules.empty')}
                  />
                )}
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {t('chance.packages.selectedCount', { count: exportKeys.length })}
                </span>
                <Button
                  type="button"
                  disabled={busy || !exportKeys.length || !exportInfo.name.trim()}
                  onClick={() => void exportPackage()}
                >
                  <Download className="mr-1.5 h-4 w-4" />
                  {t('chance.packages.exportAction')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
