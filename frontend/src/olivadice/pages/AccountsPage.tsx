import React from 'react';
import { Download, Plus, Trash2, Unlink2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  api,
  botQuery,
  downloadFile,
  uploadFile,
  type Account,
  type Master,
  type Relations,
} from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { Busy, Empty, InlineAlert, PanelBar, SectionTitle, Select, useConfirm } from '../ui';

type Props = {
  token: string;
  bot: string;
  accounts: Account[];
  selectBot: (hash: string) => void;
  notify: NotifyFunction;
};

export function AccountsPage({ token, bot, accounts, selectBot, notify }: Props) {
  const { t, translateAccountLabel, translateText } = useI18n();
  const confirm = useConfirm();
  const [masters, setMasters] = React.useState<Master[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [newId, setNewId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [relations, setRelations] = React.useState<Relations>({
    available: false,
    accountHashes: [],
    relations: [],
  });
  const [masterBot, setMasterBot] = React.useState('');
  const [slaveBot, setSlaveBot] = React.useState('');
  const [sourceBot, setSourceBot] = React.useState('');
  const [zipFile, setZipFile] = React.useState<File | null>(null);
  const [zipSource, setZipSource] = React.useState('');
  const zipInputRef = React.useRef<HTMLInputElement>(null);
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

  const botAccounts = accounts.filter(account => account.hash !== 'unity');
  const current = accounts.find(account => account.hash === bot);
  const copyCandidates = botAccounts.filter(account => account.hash !== bot);
  const validSourceBot = copyCandidates.some(account => account.hash === sourceBot)
    ? sourceBot
    : '';

  const relationOptions = Array.from(
    new Set([...botAccounts.map(account => account.hash), ...relations.accountHashes]),
  ).map(hash => {
    const account = accounts.find(item => item.hash === hash);
    return {
      value: hash,
      label: account
        ? translateAccountLabel(account)
        : t('accounts.relations.disconnectedOption', { hash }),
    };
  });
  const validMasterBot = relationOptions.some(option => option.value === masterBot)
    ? masterBot
    : '';
  const validSlaveBot = relationOptions.some(option => option.value === slaveBot) ? slaveBot : '';

  const load = React.useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (bot === 'unity') {
      setMasters([]);
      setLoading(false);
      return;
    }
    setMasters([]);
    setLoading(true);
    try {
      const result = await api<{ masters: Master[] }>(`/api/masters${botQuery(bot)}`, token);
      if (seq !== loadSeqRef.current) return;
      setMasters(result.masters);
    } catch (cause) {
      if (seq === loadSeqRef.current) {
        notify((cause as Error).message, { kind: 'error' });
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bot, token, notify]);

  React.useEffect(() => {
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  React.useEffect(() => {
    setZipFile(null);
    setZipSource('');
    if (zipInputRef.current) zipInputRef.current.value = '';
  }, [bot]);

  React.useEffect(() => {
    let active = true;
    void api<Relations>('/api/relations', token)
      .then(value => {
        if (active) setRelations(value);
      })
      .catch(cause => {
        if (active) notify((cause as Error).message, { kind: 'error' });
      });
    return () => {
      active = false;
    };
  }, [token, notify]);

  const change = async (action: 'add' | 'remove', id: string) => {
    const requestBot = botRef.current;
    setBusy(true);
    try {
      const result = await api<{ value: Master[] }>('/api/masters', token, {
        bot: requestBot,
        action,
        id,
      });
      notify(action === 'add' ? t('accounts.masters.added') : t('accounts.masters.removed'), {
        kind: 'success',
      });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setMasters(result.value);
      setNewId('');
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const changeRelation = async (action: 'link' | 'unlink', slave: string, master?: string) => {
    setBusy(true);
    try {
      const result = await api<{ value: Relations }>('/api/relations', token, {
        bot: 'unity',
        action,
        slave,
        master,
      });
      notify(
        action === 'link' ? t('accounts.relations.linked') : t('accounts.relations.unlinked'),
        {
          kind: 'success',
        },
      );
      if (!mountedRef.current) return;
      setRelations(result.value);
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const copyData = async () => {
    const requestBot = bot;
    const source = validSourceBot;
    if (
      !source ||
      requestBot === 'unity' ||
      !(await confirm(t('accounts.migration.copyConfirm'), {
        confirmLabel: t('action.copy'),
      }))
    ) {
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      const result = await api<{ value: string }>('/api/account/copy', token, {
        bot: requestBot,
        source,
        target: requestBot,
      });
      notify(result.value, { kind: 'success' });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const exportData = async () => {
    const requestBot = bot;
    if (requestBot === 'unity') return;
    setBusy(true);
    try {
      await downloadFile(
        `/api/account/export${botQuery(requestBot)}`,
        token,
        `account_export_${requestBot}.zip`,
      );
      notify(t('accounts.migration.exported'), { kind: 'success' });
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const importData = async () => {
    const requestBot = bot;
    const file = zipFile;
    const source = zipSource;
    if (
      !file ||
      !source ||
      requestBot === 'unity' ||
      !(await confirm(t('accounts.migration.importConfirm'), {
        confirmLabel: t('action.import'),
      }))
    ) {
      return;
    }
    if (!mountedRef.current || botRef.current !== requestBot) return;
    setBusy(true);
    try {
      const query = `?bot=${encodeURIComponent(requestBot)}&source=${encodeURIComponent(source)}`;
      const result = await uploadFile<{ value: string }>(
        `/api/account/import${query}`,
        token,
        file,
      );
      notify(result.value, { kind: 'success' });
      if (!mountedRef.current || botRef.current !== requestBot) return;
      setZipFile(null);
      if (zipInputRef.current) zipInputRef.current.value = '';
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const removeMaster = async (id: string) => {
    const requestBot = bot;
    if (
      await confirm(t('accounts.masters.removeConfirm', { id }), {
        confirmLabel: t('action.remove'),
        destructive: true,
      })
    ) {
      if (!mountedRef.current || botRef.current !== requestBot) return;
      await change('remove', id);
    }
  };

  const unlink = async (slave: string) => {
    if (
      await confirm(t('accounts.relations.unlinkConfirm'), {
        confirmLabel: t('accounts.relations.unlink'),
        destructive: true,
      })
    ) {
      if (!mountedRef.current) return;
      await changeRelation('unlink', slave);
    }
  };

  const relationLabel = (hash: string, online: boolean | undefined) => {
    if (online === false) return t('accounts.relations.unknownAccount', { hash: hash.slice(0, 8) });
    const account = accounts.find(item => item.hash === hash);
    return account ? translateAccountLabel(account) : hash;
  };

  return (
    <>
      <SectionTitle title={t('accounts.title')} />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar
            title={t('accounts.title')}
            meta={t('common.unit.items', { count: botAccounts.length })}
          />
          {botAccounts.length ? (
            <div className="divide-y divide-border">
              {botAccounts.map(account => {
                const active = bot === account.hash;
                const muted = bot === 'unity';
                return (
                  <div
                    key={account.hash}
                    className={cn(
                      'flex flex-wrap items-center gap-3 px-4 py-3 transition-colors',
                      active
                        ? 'bg-accent/60'
                        : muted
                          ? 'opacity-75 hover:bg-muted/40 hover:opacity-100'
                          : 'hover:bg-accent/25',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3
                          className={cn(
                            'min-w-0 break-words text-sm font-semibold',
                            muted ? 'text-muted-foreground' : 'text-foreground',
                          )}
                        >
                          {translateAccountLabel(account)}
                        </h3>
                        {active && (
                          <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium text-primary">
                            {t('accounts.currentBadge')}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 break-all font-mono text-xs text-muted-foreground">
                        <span>{account.model || t('shell.account.unspecifiedModel')}</span>
                        <span className="opacity-75">{account.hash}</span>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="shrink-0"
                      variant={active ? 'secondary' : 'outline'}
                      onClick={() => selectBot(account.hash)}
                    >
                      {active ? t('accounts.managing') : t('accounts.manage')}
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty
              className="border-0 bg-transparent"
              title={t('accounts.empty.title')}
              detail={t('accounts.empty.detail')}
            />
          )}
        </div>

        <div className="h-fit min-w-0 overflow-hidden rounded-lg border border-border bg-card">
          <PanelBar
            title={t('accounts.masters.title')}
            meta={
              bot !== 'unity' && !loading
                ? t('common.unit.items', { count: masters.length })
                : undefined
            }
          />
          <div className="break-all border-b border-border bg-bar/40 px-4 py-2 font-mono text-xs text-muted-foreground">
            {current && bot !== 'unity'
              ? translateAccountLabel(current)
              : t('accounts.masters.selectPrompt')}
          </div>
          {loading ? (
            <Busy />
          ) : bot === 'unity' ? (
            <Empty
              className="border-0 bg-transparent"
              title={t('accounts.masters.selectEmpty')}
            />
          ) : (
            <>
              <form
                className="flex gap-2 border-b border-border p-3"
                onSubmit={event => {
                  event.preventDefault();
                  if (busy || !/^[A-Za-z0-9]+$/.test(newId.trim())) return;
                  void change('add', newId.trim());
                }}
              >
                <Input
                  aria-label={t('accounts.masters.inputPlaceholder')}
                  className="min-w-0 flex-1 font-mono"
                  pattern="[A-Za-z0-9]+"
                  maxLength={32}
                  placeholder={t('accounts.masters.inputPlaceholder')}
                  value={newId}
                  onChange={event => setNewId(event.target.value)}
                />
                <Button
                  type="submit"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  disabled={busy || !/^[A-Za-z0-9]+$/.test(newId.trim())}
                >
                  <Plus className="h-4 w-4" />
                  <span className="sr-only">{t('accounts.masters.addAria')}</span>
                </Button>
              </form>
              {masters.length ? (
                <div className="divide-y divide-border">
                  {masters.map(master => (
                    <div
                      key={master.id}
                      className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/20"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="break-all font-mono text-sm font-medium text-foreground">
                          {master.id}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {translateText(master.platform)}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t('accounts.masters.removeAria', { id: master.id })}
                        onClick={() => void removeMaster(master.id)}
                        disabled={busy}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty
                  className="border-0 bg-transparent"
                  title={t('accounts.masters.emptyTitle')}
                  detail={t('accounts.masters.emptyDetail')}
                />
              )}
            </>
          )}
        </div>
      </div>

      <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
        <PanelBar
          title={t('accounts.relations.title')}
          meta={
            relations.available
              ? t('common.unit.items', { count: relations.relations.length })
              : undefined
          }
        />
        <div className="border-b border-border bg-bar/40 px-4 py-2 text-xs text-muted-foreground">
          {t('accounts.relations.hint')}
        </div>
        {!relations.available ? (
          <div className="p-4">
            <InlineAlert tone="warning">{t('accounts.relations.unavailable')}</InlineAlert>
          </div>
        ) : (
          <>
            <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:p-4">
              <Select
                ariaLabel={t('accounts.relations.masterAria')}
                value={validMasterBot}
                onChange={setMasterBot}
                placeholder={t('accounts.relations.masterPlaceholder')}
                options={[
                  { value: '', label: t('accounts.relations.masterPlaceholder') },
                  ...relationOptions,
                ]}
              />
              <Select
                ariaLabel={t('accounts.relations.slaveAria')}
                value={validSlaveBot}
                onChange={setSlaveBot}
                placeholder={t('accounts.relations.slavePlaceholder')}
                options={[
                  { value: '', label: t('accounts.relations.slavePlaceholder') },
                  ...relationOptions,
                ]}
              />
              <Button
                type="button"
                className="w-full sm:w-auto"
                disabled={
                  busy || !validMasterBot || !validSlaveBot || validMasterBot === validSlaveBot
                }
                onClick={() => void changeRelation('link', validSlaveBot, validMasterBot)}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {t('accounts.relations.link')}
              </Button>
            </div>
            {relations.relations.length ? (
              <div className="divide-y divide-border">
                {relations.relations.map(item => (
                  <div
                    key={`${item.master}:${item.slave}`}
                    className={
                      'flex flex-wrap items-center gap-x-2.5 gap-y-2 px-4 py-2.5 text-sm ' +
                      'transition-colors hover:bg-accent/20'
                    }
                  >
                    <span
                      className="break-all font-medium text-foreground"
                      title={item.master}
                    >
                      {relationLabel(item.master, item.masterOnline)}
                    </span>
                    {!item.masterOnline && <OfflineBadge label={t('common.offline')} />}
                    <ArrowRelation label={t('accounts.relations.arrow')} />
                    <span
                      className="break-all font-medium text-foreground"
                      title={item.slave}
                    >
                      {relationLabel(item.slave, item.slaveOnline)}
                    </span>
                    {!item.slaveOnline && <OfflineBadge label={t('common.offline')} />}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="ml-auto shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={busy}
                      onClick={() => void unlink(item.slave)}
                    >
                      <Unlink2 className="mr-1.5 h-3.5 w-3.5" />
                      {t('accounts.relations.unlink')}
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                className="border-0 bg-transparent"
                title={t('accounts.relations.empty')}
              />
            )}
          </>
        )}
      </div>

      <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
        <PanelBar
          title={t('accounts.migration.title')}
          meta={current && bot !== 'unity' ? translateAccountLabel(current) : undefined}
        />
        <div className="border-b border-border bg-bar/40 px-4 py-2 text-xs text-muted-foreground">
          {t('accounts.migration.hint')}
        </div>
        {bot === 'unity' ? (
          <Empty
            className="border-0 bg-transparent"
            title={t('accounts.migration.selectTarget')}
          />
        ) : (
          <div className="grid divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            <div className="flex min-w-0 flex-col justify-between gap-3 p-4">
              <div className="space-y-3">
                <div className="text-sm font-semibold text-foreground">
                  {t('accounts.migration.copyTitle')}
                </div>
                <Select
                  ariaLabel={t('accounts.migration.sourceAria')}
                  value={validSourceBot}
                  onChange={setSourceBot}
                  placeholder={t('accounts.migration.sourcePlaceholder')}
                  options={[
                    { value: '', label: t('accounts.migration.sourcePlaceholder') },
                    ...copyCandidates.map(account => ({
                      value: account.hash,
                      label: translateAccountLabel(account),
                    })),
                  ]}
                />
              </div>
              <div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !validSourceBot || !relations.available}
                  onClick={() => void copyData()}
                >
                  {t('accounts.migration.copyAction')}
                </Button>
              </div>
            </div>

            <div className="flex min-w-0 flex-col justify-between gap-3 p-4">
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-foreground">
                  {t('accounts.migration.exportTitle')}
                </div>
                <div className="break-all font-mono text-xs text-muted-foreground">{bot}</div>
              </div>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !relations.available}
                  onClick={() => void exportData()}
                >
                  <Download className="mr-1.5 h-4 w-4" />
                  {t('accounts.migration.exportAction')}
                </Button>
              </div>
            </div>

            <div className="flex min-w-0 flex-col justify-between gap-3 p-4">
              <div className="space-y-2.5">
                <div className="text-sm font-semibold text-foreground">
                  {t('accounts.migration.importTitle')}
                </div>
                <Input
                  ref={zipInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  aria-label={t('accounts.migration.zipAria')}
                  className="min-w-0 text-base file:mr-2 file:text-xs sm:text-xs"
                  onChange={event => {
                    const file = event.target.files?.[0] || null;
                    setZipFile(file);
                    const match = file?.name.match(
                      /^account_(?:export_|import_)?([a-zA-Z0-9_-]+)\.zip$/,
                    );
                    if (match) setZipSource(match[1]);
                  }}
                />
                <Input
                  aria-label={t('accounts.migration.sourceHashPlaceholder')}
                  placeholder={t('accounts.migration.sourceHashPlaceholder')}
                  className="font-mono text-base sm:text-xs"
                  value={zipSource}
                  onChange={event => setZipSource(event.target.value)}
                />
              </div>
              <div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !relations.available || !zipFile || !zipSource}
                  onClick={() => void importData()}
                >
                  <Upload className="mr-1.5 h-4 w-4" />
                  {t('accounts.migration.importAction')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function OfflineBadge({ label }: { label: string }) {
  return (
    <span
      className={
        'shrink-0 whitespace-nowrap rounded-sm border border-border bg-muted px-1.5 py-0.5 ' +
        'font-mono text-[11px] font-medium leading-none text-muted-foreground'
      }
    >
      {label}
    </span>
  );
}

function ArrowRelation({ label }: { label: string }) {
  return (
    <span className="shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">
      {label}
    </span>
  );
}
