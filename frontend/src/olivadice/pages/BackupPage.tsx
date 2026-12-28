import React from 'react';
import { Archive, Download, RotateCcw, Save, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { api, readJsonFile, saveJsonFile, type BackupState } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { Busy, InlineAlert, PanelBar, SectionTitle, useConfirm } from '../ui';

type Props = {
  token: string;
  notify: NotifyFunction;
  onDirtyChange?: (dirty: boolean) => void;
};
type Draft = {
  isBackup: number;
  startDate: string;
  passDay: string;
  backupTime: string;
  maxBackupCount: string;
};

const normalize = (value: BackupState['settings']): Draft => ({
  isBackup: value.isBackup ?? 0,
  startDate: value.startDate ?? '',
  passDay: String(value.passDay ?? 1),
  backupTime: value.backupTime ?? '04:00:00',
  maxBackupCount: String(value.maxBackupCount ?? 1),
});

// OlivaDiceMaster keeps the historical inverted representation: 0 means enabled.
const backupEnabled = (value: number) => value === 0;
const backupStoredValue = (enabled: boolean) => (enabled ? 0 : 1);

export function BackupPage({ token, notify, onDirtyChange }: Props) {
  const { t, translateText } = useI18n();
  const confirm = useConfirm();
  const [state, setState] = React.useState<BackupState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft>({
    isBackup: 0,
    startDate: '',
    passDay: '1',
    backupTime: '04:00:00',
    maxBackupCount: '1',
  });
  const inputRef = React.useRef<HTMLInputElement>(null);
  const loadSeqRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = React.useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const value = await api<BackupState>('/api/backup', token);
      if (seq !== loadSeqRef.current) return;
      setState(value);
      setDraft(normalize(value.settings));
    } catch (cause) {
      if (seq !== loadSeqRef.current) return;
      const message = (cause as Error).message;
      setLoadError(message);
      notify(message, { kind: 'error' });
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [token, notify]);

  React.useEffect(() => {
    void load();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [load]);

  const save = async () => {
    const passDayRaw = draft.passDay.trim();
    const passDay = Number(passDayRaw);
    if (!/^\d+$/.test(passDayRaw) || passDay < 1 || passDay > 365) {
      notify(t('backup.error.invalidPassDay'), { kind: 'warning' });
      return;
    }
    const maxBackupCountRaw = draft.maxBackupCount.trim();
    const maxBackupCount = Number(maxBackupCountRaw);
    if (!/^\d+$/.test(maxBackupCountRaw) || maxBackupCount < 1 || maxBackupCount > 100) {
      notify(t('backup.error.invalidMaxBackupCount'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const value = await api<{ value: BackupState }>('/api/backup', token, {
        bot: 'unity',
        expected: state?.settings,
        settings: {
          ...draft,
          passDay,
          maxBackupCount,
        },
      });
      notify(t('backup.saved'), { kind: 'success' });
      if (!mountedRef.current) return;
      setState(value.value);
      setDraft(normalize(value.value.settings));
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const manage = async (action: string, data?: unknown, key?: string) => {
    setBusy(true);
    try {
      const value = await api<{ value: BackupState }>('/api/backup/manage', token, {
        bot: 'unity',
        action,
        data,
        key,
        expected: state?.settings,
      });
      notify(t('backup.updated'), { kind: 'success' });
      if (!mountedRef.current) return;
      setState(value.value);
      setDraft(normalize(value.value.settings));
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    try {
      const data = await readJsonFile(file);
      if (await confirm(t('backup.importConfirm'), { confirmLabel: t('action.import') })) {
        if (!mountedRef.current) return;
        await manage('import', data);
      }
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const resetKey = async (key: string, label: string) => {
    if (
      await confirm(t('backup.resetKeyConfirm', { label }), { confirmLabel: t('action.reset') })
    ) {
      if (!mountedRef.current) return;
      await manage('reset-key', undefined, key);
    }
  };

  const confirmManage = async (message: string, action: string, destructive = false) => {
    if (
      await confirm(message, {
        confirmLabel: action === 'reload' ? t('action.reload') : t('action.reset'),
        destructive,
      })
    ) {
      if (!mountedRef.current) return;
      await manage(action);
    }
  };

  const startDateLabel = t('backup.field.startDate');
  const backupTimeLabel = t('backup.field.backupTime');
  const passDayLabel = t('backup.field.passDay');
  const maxBackupCountLabel = t('backup.field.maxBackupCount');
  const dirty = Boolean(
    state && JSON.stringify(draft) !== JSON.stringify(normalize(state.settings)),
  );

  React.useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  return (
    <>
      <SectionTitle title={t('backup.title')} />
      {loading ? (
        <Busy />
      ) : !state && loadError ? (
        <InlineAlert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 flex-1 break-words">{translateText(loadError)}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void load()}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              {t('action.reload')}
            </Button>
          </div>
        </InlineAlert>
      ) : !state?.available ? (
        <InlineAlert tone="warning">
          <div className="flex items-start gap-2.5">
            <Archive
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'hsl(var(--status-warning))' }}
            />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-foreground">{t('backup.unavailable.title')}</div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground sm:text-sm">
                {t('backup.unavailable.detail')}
              </p>
            </div>
          </div>
        </InlineAlert>
      ) : (
        <div className="od-tab-panel-enter">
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
              onClick={() => inputRef.current?.click()}
              disabled={busy}
            >
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {t('backup.import')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => saveJsonFile(state.settings, 'olivadice-backup.json')}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {t('backup.export')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void confirmManage(t('backup.reloadConfirm'), 'reload')}
              disabled={busy}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              {t('action.refreshFromDisk')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive hover:border-destructive/50 hover:text-destructive"
              onClick={() => void confirmManage(t('backup.resetAllConfirm'), 'reset', true)}
              disabled={busy}
            >
              {t('backup.resetAll')}
            </Button>
          </div>
          <div className="max-w-2xl overflow-hidden rounded-lg border border-border bg-card">
            <PanelBar title={t('backup.title')} />
            <div className="divide-y divide-border">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                <div className="min-w-0 flex-1 text-sm font-medium text-foreground">
                  {t('backup.enable.title')}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    title={t('backup.enable.resetTitle')}
                    aria-label={t('backup.enable.resetTitle')}
                    disabled={busy}
                    onClick={() => void resetKey('isBackup', t('backup.enable.title'))}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                  <Switch
                    aria-label={t('backup.enable.title')}
                    checked={backupEnabled(draft.isBackup)}
                    disabled={busy}
                    onCheckedChange={value =>
                      setDraft(current => ({ ...current, isBackup: backupStoredValue(value) }))
                    }
                  />
                </div>
              </div>
              <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
                <Field
                  htmlFor="backup-startDate"
                  label={startDateLabel}
                  resetTitle={t('backup.field.resetTitle', { label: startDateLabel })}
                  disabled={busy}
                  reset={() => void resetKey('startDate', startDateLabel)}
                >
                  <Input
                    id="backup-startDate"
                    type="date"
                    className="font-mono tabular-nums"
                    value={draft.startDate}
                    onChange={event =>
                      setDraft(current => ({ ...current, startDate: event.target.value }))
                    }
                  />
                </Field>
                <Field
                  htmlFor="backup-backupTime"
                  label={backupTimeLabel}
                  resetTitle={t('backup.field.resetTitle', { label: backupTimeLabel })}
                  disabled={busy}
                  reset={() => void resetKey('backupTime', backupTimeLabel)}
                >
                  <Input
                    id="backup-backupTime"
                    type="time"
                    step="1"
                    className="font-mono tabular-nums"
                    value={draft.backupTime}
                    onChange={event =>
                      setDraft(current => ({
                        ...current,
                        backupTime:
                          event.target.value.length === 5
                            ? `${event.target.value}:00`
                            : event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field
                  htmlFor="backup-passDay"
                  label={passDayLabel}
                  resetTitle={t('backup.field.resetTitle', { label: passDayLabel })}
                  disabled={busy}
                  reset={() => void resetKey('passDay', passDayLabel)}
                >
                  <Input
                    id="backup-passDay"
                    type="number"
                    min={1}
                    max={365}
                    step="1"
                    className="font-mono tabular-nums"
                    value={draft.passDay}
                    onChange={event =>
                      setDraft(current => ({ ...current, passDay: event.target.value }))
                    }
                  />
                </Field>
                <Field
                  htmlFor="backup-maxBackupCount"
                  label={maxBackupCountLabel}
                  resetTitle={t('backup.field.resetTitle', { label: maxBackupCountLabel })}
                  disabled={busy}
                  reset={() => void resetKey('maxBackupCount', maxBackupCountLabel)}
                >
                  <Input
                    id="backup-maxBackupCount"
                    type="number"
                    min={1}
                    max={100}
                    step="1"
                    className="font-mono tabular-nums"
                    value={draft.maxBackupCount}
                    onChange={event =>
                      setDraft(current => ({
                        ...current,
                        maxBackupCount: event.target.value,
                      }))
                    }
                  />
                </Field>
              </div>
              <div className="flex justify-end bg-bar/40 px-4 py-3 sm:px-5">
                <Button
                  type="button"
                  onClick={() => void save()}
                  disabled={busy || !dirty}
                >
                  <Save className="mr-1.5 h-4 w-4" />
                  {t('backup.save')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Field({
  htmlFor,
  label,
  resetTitle,
  disabled,
  reset,
  children,
}: {
  htmlFor: string;
  label: string;
  resetTitle: string;
  disabled: boolean;
  reset: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label
          htmlFor={htmlFor}
          className="text-sm font-medium text-foreground"
        >
          {label}
        </label>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="shrink-0"
          title={resetTitle}
          aria-label={resetTitle}
          disabled={disabled}
          onClick={reset}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
      </div>
      {children}
    </div>
  );
}
