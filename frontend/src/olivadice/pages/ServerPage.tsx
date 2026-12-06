import React from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { NotifyFunction } from '../notifications';
import { Busy, InlineAlert, PanelBar, SectionTitle } from '../ui';

type Network = { bind: string; port: number; publicOrigin: string };
type NetworkState = {
  active: Network;
  saved: Network;
  afterRestart: Network;
  environmentOverrides: Record<keyof Network, boolean>;
  restartRequired: boolean;
};
type Draft = { bind: string; port: string; publicOrigin: string };
type Props = {
  token: string;
  notify: NotifyFunction;
  onDirtyChange: (dirty: boolean) => void;
};

const toDraft = (value: Network): Draft => ({ ...value, port: String(value.port) });
const address = (value: Network) =>
  value.publicOrigin ||
  `http://${value.bind === '0.0.0.0' ? '127.0.0.1' : value.bind}:${value.port}`;

export function ServerPage({ token, notify, onDirtyChange }: Props) {
  const { t, translateText } = useI18n();
  const [state, setState] = React.useState<NetworkState | null>(null);
  const [draft, setDraft] = React.useState<Draft>({
    bind: '127.0.0.1',
    port: '8765',
    publicOrigin: '',
  });
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState('');
  const [reloadKey, setReloadKey] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const changed = Boolean(state && JSON.stringify(draft) !== JSON.stringify(toDraft(state.saved)));

  React.useEffect(() => {
    onDirtyChange(changed);
    return () => onDirtyChange(false);
  }, [changed, onDirtyChange]);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    void api<NetworkState>('/api/server-config', token)
      .then(value => {
        if (!active) return;
        setState(value);
        setDraft(toDraft(value.saved));
      })
      .catch(cause => {
        if (!active) return;
        const message = (cause as Error).message;
        setLoadError(message);
        notify(message, { kind: 'error' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, notify, reloadKey]);

  const save = async () => {
    const port = Number(draft.port);
    if (!/^\d+$/.test(draft.port) || port < 1 || port > 65535) {
      notify(t('server.error.invalidPort'), { kind: 'warning' });
      return;
    }
    setBusy(true);
    try {
      const value = await api<NetworkState>('/api/server-config', token, {
        bind: draft.bind.trim(),
        port,
        publicOrigin: draft.publicOrigin.trim(),
      });
      notify(value.restartRequired ? t('server.savedRestart') : t('server.saved'), {
        kind: 'success',
      });
      if (!mountedRef.current) return;
      setState(value);
      setDraft(toDraft(value.saved));
    } catch (cause) {
      notify((cause as Error).message, { kind: 'error' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const hasEnvOverride = Boolean(state && Object.values(state.environmentOverrides).some(Boolean));

  const field = (key: keyof Network, title: string, hint: string, control: React.ReactNode) => (
    <div className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <label
          htmlFor={`server-${key}`}
          className="text-sm font-medium text-foreground"
        >
          {title}
        </label>
        {state?.environmentOverrides[key] && (
          <span
            style={{
              color: 'hsl(var(--status-warning))',
              borderColor: 'hsl(var(--status-warning) / 0.45)',
              backgroundColor: 'hsl(var(--status-warning) / 0.08)',
            }}
            className="rounded-sm border px-1.5 py-0.5 font-mono text-[11px] font-medium"
          >
            {t('server.envOverride')}
          </span>
        )}
      </div>
      {control}
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{hint}</p>
    </div>
  );

  return (
    <>
      <SectionTitle title={t('server.title')} />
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
              onClick={() => setReloadKey(current => current + 1)}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              {t('action.reload')}
            </Button>
          </div>
        </InlineAlert>
      ) : (
        state && (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
            <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
              <PanelBar title={t('server.title')} />
              <div className="space-y-5 p-4 sm:p-5">
                {field(
                  'bind',
                  t('server.bind.label'),
                  t('server.bind.hint'),
                  <Input
                    id="server-bind"
                    value={draft.bind}
                    onChange={event =>
                      setDraft(current => ({ ...current, bind: event.target.value }))
                    }
                    placeholder="127.0.0.1"
                    className="font-mono"
                  />,
                )}
                {field(
                  'port',
                  t('server.port.label'),
                  t('server.port.hint'),
                  <Input
                    id="server-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.port}
                    onChange={event =>
                      setDraft(current => ({ ...current, port: event.target.value }))
                    }
                    className="font-mono tabular-nums"
                  />,
                )}
                {field(
                  'publicOrigin',
                  t('server.publicOrigin.label'),
                  t('server.publicOrigin.hint'),
                  <Input
                    id="server-publicOrigin"
                    type="url"
                    value={draft.publicOrigin}
                    onChange={event =>
                      setDraft(current => ({ ...current, publicOrigin: event.target.value }))
                    }
                    placeholder="https://dice.example.com"
                    className="font-mono"
                  />,
                )}
              </div>
              <div className="flex justify-end border-t border-border bg-bar/40 px-4 py-3 sm:px-5">
                <Button
                  type="button"
                  disabled={busy || !changed}
                  onClick={() => void save()}
                >
                  <Save className="mr-1.5 h-4 w-4" />
                  {t('server.save')}
                </Button>
              </div>
            </div>

            <div className="min-w-0 space-y-3">
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <PanelBar
                  index="01"
                  title={t('server.active.title')}
                />
                <div className="divide-y divide-border text-xs sm:text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5">
                    <span className="shrink-0 text-muted-foreground">
                      {t('server.listenLabel')}
                    </span>
                    <code className="break-all font-mono tabular-nums text-foreground">
                      {state.active.bind}:{state.active.port}
                    </code>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5">
                    <span className="shrink-0 text-muted-foreground">
                      {t('server.accessLabel')}
                    </span>
                    <code className="break-all font-mono tabular-nums text-foreground">
                      {address(state.active)}
                    </code>
                  </div>
                </div>
              </div>

              <div
                style={
                  state.restartRequired
                    ? { borderColor: 'hsl(var(--status-warning) / 0.55)' }
                    : undefined
                }
                className="overflow-hidden rounded-lg border border-border bg-card"
              >
                <PanelBar
                  index="02"
                  title={t('server.afterRestart.title')}
                />
                <div className="divide-y divide-border text-xs sm:text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5">
                    <span className="shrink-0 text-muted-foreground">
                      {t('server.listenLabel')}
                    </span>
                    <code className="break-all font-mono tabular-nums text-foreground">
                      {state.afterRestart.bind}:{state.afterRestart.port}
                    </code>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5">
                    <span className="shrink-0 text-muted-foreground">
                      {t('server.accessLabel')}
                    </span>
                    <code className="break-all font-mono tabular-nums text-foreground">
                      {address(state.afterRestart)}
                    </code>
                  </div>
                  <div className="px-4 py-3 text-xs leading-5 text-muted-foreground">
                    <p
                      style={
                        state.restartRequired ? { color: 'hsl(var(--status-warning))' } : undefined
                      }
                    >
                      {state.restartRequired
                        ? t('server.status.restartRequired')
                        : t('server.status.inSync')}
                    </p>
                    {hasEnvOverride && (
                      <p className="mt-1.5 text-muted-foreground">
                        {t('server.status.envPrecedence')}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      )}
    </>
  );
}
