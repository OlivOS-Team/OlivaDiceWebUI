import React from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, botQuery, readJsonFile, saveJsonFile, type Setting } from '../api';
import { useI18n, type TranslationKey } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { Busy, Empty, PanelBar, SearchField, SectionTitle, useConfirm } from '../ui';

type Props = { token: string; bot: string; notify: NotifyFunction };

const ALL_SECTIONS = '__all__';

const LIST_CONFIGS: readonly { key: string; labelKey: TranslationKey }[] = [
  { key: 'noticeGroupList', labelKey: 'settings.lists.noticeGroupList' },
  { key: 'pulseUrlList', labelKey: 'settings.lists.pulseUrlList' },
];

function SettingRow({
  item,
  disabled = false,
  save,
  reset,
}: {
  item: Setting;
  disabled?: boolean;
  save: (key: string, value: number) => Promise<void>;
  reset: (key: string) => Promise<void>;
}) {
  const { t, translateSwitch } = useI18n();
  const confirm = useConfirm();
  const [draft, setDraft] = React.useState(String(item.value));
  const [busy, setBusy] = React.useState(false);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => setDraft(String(item.value)), [item.value]);

  const localized = translateSwitch(item);
  const locked = busy || disabled;
  const valid =
    draft.trim() !== '' &&
    Number.isInteger(Number(draft)) &&
    Number(draft) >= item.min &&
    Number(draft) <= item.max;

  const apply = async (value: number) => {
    setBusy(true);
    try {
      await save(item.key, value);
    } catch {
      if (mountedRef.current) setDraft(String(item.value));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const resetActionTitle = item.custom
    ? t('settings.row.deleteTitle', { label: localized.label })
    : t('settings.row.resetTitle', { label: localized.label });

  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 sm:pr-4">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="break-words text-sm font-medium text-foreground">{localized.label}</span>
          <code className="break-all font-mono text-[11px] text-muted-foreground">{item.key}</code>
        </div>
        {localized.description && (
          <div className="mt-1 whitespace-pre-line break-words text-xs leading-5 text-muted-foreground">
            {localized.description}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-2 sm:shrink-0">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="shrink-0 text-muted-foreground hover:text-foreground"
          title={resetActionTitle}
          aria-label={resetActionTitle}
          disabled={locked}
          onClick={() =>
            void (async () => {
              if (
                await confirm(
                  item.custom
                    ? t('settings.row.deleteConfirm', { label: localized.label })
                    : t('settings.row.resetConfirm', { label: localized.label }),
                  {
                    confirmLabel: item.custom ? t('action.delete') : t('action.reset'),
                    destructive: item.custom,
                  },
                )
              ) {
                if (!mountedRef.current) return;
                setBusy(true);
                try {
                  await reset(item.key);
                } catch {
                  /* Error already reported by apply(). */
                } finally {
                  if (mountedRef.current) setBusy(false);
                }
              }
            })()
          }
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
        {item.min === 0 && item.max === 1 ? (
          <Switch
            aria-label={localized.label}
            checked={item.value === 1}
            disabled={locked}
            onCheckedChange={checked => void apply(checked ? 1 : 0)}
          />
        ) : (
          <form
            className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none"
            onSubmit={event => {
              event.preventDefault();
              if (!locked && valid) void apply(Number(draft));
            }}
          >
            <Input
              aria-label={localized.label}
              type="number"
              min={item.min}
              max={item.max}
              step="1"
              disabled={locked}
              className={
                'h-8 w-full max-w-[8rem] min-w-0 bg-background text-right font-mono ' +
                'tabular-nums sm:w-28'
              }
              value={draft}
              onChange={event => setDraft(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              className="shrink-0"
              variant={Number(draft) === item.value ? 'outline' : 'default'}
              disabled={locked || !valid || Number(draft) === item.value}
            >
              {t('action.save')}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

export function SettingsPage({ token, bot, notify }: Props) {
  const { t, translateSwitch } = useI18n();
  const confirm = useConfirm();
  const [items, setItems] = React.useState<Setting[]>([]);
  const [config, setConfig] = React.useState<Record<string, unknown>>({});
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [section, setSection] = React.useState(ALL_SECTIONS);
  const [draftLists, setDraftLists] = React.useState<Record<string, string>>({});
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
      const [settings, data] = await Promise.all([
        api<{ switches: Setting[] }>(`/api/switches${botQuery(bot)}`, token),
        api<{ config: Record<string, unknown> }>(`/api/config${botQuery(bot)}`, token),
      ]);
      if (seq !== loadSeqRef.current) return;
      setItems(settings.switches);
      setConfig(data.config);
      setDraftLists(
        Object.fromEntries(
          LIST_CONFIGS.map(({ key }) => [key, JSON.stringify(data.config[key] || [], null, 2)]),
        ),
      );
      setLoaded(true);
    } catch (cause) {
      if (seq === loadSeqRef.current) {
        notify((cause as Error).message, { kind: 'error' });
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bot, token, notify]);

  React.useEffect(() => {
    setItems([]);
    setConfig({});
    setDraftLists({});
    setLoaded(false);
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  const apply = async (action: string, data?: unknown, key?: string) => {
    const requestBot = bot;
    setBusy(true);
    try {
      await api('/api/config', token, { bot: requestBot, action, data, key, expected: config });
      notify(t('settings.updated'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      await load();
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      throw cause;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const save = async (key: string, value: number) => {
    const requestBot = bot;
    try {
      await api('/api/switches', token, {
        bot: requestBot,
        key,
        value,
        expected: items.find(item => item.key === key)?.value,
      });
      notify(t('settings.saved'), { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setItems(current => current.map(item => (item.key === key ? { ...item, value } : item)));
      setConfig(current => ({ ...current, [key]: value }));
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      throw cause;
    }
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    const requestBot = bot;
    let data: Record<string, unknown>;
    try {
      data = await readJsonFile(file);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    try {
      if (
        await confirm(t('settings.importConfirm', { count: Object.keys(data).length }), {
          confirmLabel: t('action.import'),
        })
      ) {
        if (!mountedRef.current || botRef.current !== requestBot) return;
        await apply('import', data);
      }
    } catch {
      /* Error already reported by apply(). */
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const confirmApply = async (message: string, action: string, destructive = false) => {
    const requestBot = bot;
    if (
      await confirm(message, {
        confirmLabel: action === 'reload' ? t('action.reload') : t('action.reset'),
        destructive,
      })
    ) {
      if (!mountedRef.current || botRef.current !== requestBot) return;
      try {
        await apply(action);
      } catch {
        /* Error already reported by apply(). */
      }
    }
  };

  const exportFile = () => saveJsonFile(config, `olivadice-config-${bot}.json`);

  const rawSections = React.useMemo(() => [...new Set(items.map(item => item.section))], [items]);

  const sectionLabels = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.section)) {
        map.set(item.section, translateSwitch(item).section);
      }
    }
    return map;
  }, [items, translateSwitch]);

  const activeSection =
    section === ALL_SECTIONS || rawSections.includes(section) ? section : ALL_SECTIONS;

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = items.filter(item => {
    if (activeSection !== ALL_SECTIONS && item.section !== activeSection) return false;
    if (!normalizedQuery) return true;
    const localized = translateSwitch(item);
    return `${item.key} ${item.label} ${item.description} ${item.section} ${localized.label} ${localized.description} ${localized.section}`
      .toLowerCase()
      .includes(normalizedQuery);
  });

  const visibleSections = [...new Set(filtered.map(item => item.section))];

  const saveList = async (key: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draftLists[key] ?? '[]');
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
      return;
    }
    try {
      await apply('set-list', parsed, key);
    } catch {
      /* Error already reported by apply(). */
    }
  };

  return (
    <>
      <SectionTitle
        title={t('settings.title')}
        meta={!loading && loaded ? t('common.unit.items', { count: items.length }) : undefined}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={event => void importFile(event.target.files?.[0])}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="mr-1.5 h-4 w-4" />
          {t('settings.import')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || loading || !loaded}
          onClick={exportFile}
        >
          <Download className="mr-1.5 h-4 w-4" />
          {t('settings.export')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void confirmApply(t('settings.reloadConfirm'), 'reload')}
        >
          <RotateCcw className="mr-1.5 h-4 w-4" />
          {t('action.refreshFromDisk')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive hover:border-destructive/50 hover:text-destructive"
          disabled={busy}
          onClick={() => void confirmApply(t('settings.resetAllConfirm'), 'reset', true)}
        >
          {t('settings.resetAll')}
        </Button>
      </div>

      <div className="mb-4 grid gap-3 xl:grid-cols-[minmax(240px,1fr)_minmax(0,auto)]">
        <div className="min-w-0">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('settings.searchPlaceholder')}
          />
        </div>
        <div
          className={
            'flex min-w-0 max-w-full divide-x divide-border overflow-x-auto rounded-sm border ' +
            'border-border bg-bar/50'
          }
        >
          {[ALL_SECTIONS, ...rawSections].map(raw => {
            const active = activeSection === raw;
            const label = raw === ALL_SECTIONS ? t('common.all') : (sectionLabels.get(raw) ?? raw);
            return (
              <button
                key={raw}
                type="button"
                aria-pressed={active}
                onClick={() => setSection(raw)}
                className={cn(
                  'shrink-0 whitespace-nowrap px-3 py-1.5 text-xs font-medium transition-colors ' +
                    'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset ' +
                    'focus-visible:ring-ring',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <Busy />
      ) : !filtered.length ? (
        <Empty
          title={t('settings.emptyTitle')}
          detail={t('settings.emptyDetail')}
        />
      ) : (
        <div
          key={activeSection}
          className="od-tab-panel-enter space-y-3"
        >
          {visibleSections.map(rawSection => {
            const sectionItems = filtered.filter(item => item.section === rawSection);
            const localizedSection = sectionLabels.get(rawSection) ?? rawSection;
            return (
              <div
                key={rawSection}
                className="overflow-hidden rounded-lg border border-border bg-card"
              >
                <PanelBar
                  title={localizedSection}
                  meta={t('common.unit.items', { count: sectionItems.length })}
                />
                <div className="divide-y divide-border">
                  {sectionItems.map(item => (
                    <SettingRow
                      key={`${bot}:${item.key}`}
                      item={item}
                      disabled={busy}
                      save={save}
                      reset={key => apply('reset-key', undefined, key)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && loaded && (
        <div className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar title={t('settings.lists.title')} />
          <div className="border-b border-border bg-bar/40 px-4 py-2 text-xs text-muted-foreground">
            {t('settings.lists.hint')}
          </div>
          <div className="divide-y divide-border">
            {LIST_CONFIGS.map(({ key, labelKey }) => {
              const label = t(labelKey);
              const draftValue = draftLists[key] ?? '[]';
              const savedValue = JSON.stringify(config[key] || [], null, 2);
              return (
                <div
                  key={key}
                  className="p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-foreground">{label}</div>
                      <code className="break-all font-mono text-xs text-muted-foreground">
                        {key}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="shrink-0"
                      disabled={busy || draftValue === savedValue}
                      onClick={() => void saveList(key)}
                    >
                      {t('settings.lists.save')}
                    </Button>
                  </div>
                  <Textarea
                    className="mt-3 min-h-28 font-mono text-base sm:text-xs"
                    value={draftValue}
                    onChange={event =>
                      setDraftLists(current => ({ ...current, [key]: event.target.value }))
                    }
                    aria-label={label}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
