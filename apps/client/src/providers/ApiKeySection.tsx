import { useProvidersStore } from '@adecore/agents-react/state';
import { Button, Input, Segmented, Switch, messageOf } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import {
    MAX_OUTPUT_TOKENS_RANGE,
    NANOGPT_ROUNDS_RANGE,
    NANOGPT_RUNS_RANGE,
    type ClaudeApiSettings,
    type ClaudeApiStatus,
    type NanoGptSettings,
    type NanoGptStatus
} from '@ruimte/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsSection } from '@/machines/SettingsSection';
import { CountField } from '@/providers/CountField';
import { listProvidersAgain } from '@/providers/use-provider-installs';
import { useUi } from '@/state/ui';
import { transportFor, type Transport } from '@/transport/index';

type ClaudeApiWindow = NonNullable<ClaudeApiSettings['contextWindow']>;

const CONTEXT_WINDOWS: readonly ClaudeApiWindow[] = ['200k', '1m'];

interface KeyStatus<Settings> {
    readonly configured: boolean;
    readonly models: number;
    readonly settings?: Settings;
}

/* An empty key disconnects, no key fetches the models again, and settings alone fetch nothing. */
interface KeyPayload<Settings> {
    readonly apiKey?: string;
    readonly settings?: Partial<Settings>;
}

interface ApiKeySectionProps<Settings> {
    readonly endpointId: string;
    readonly title: string;
    readonly words: 'providers.nanogpt' | 'providers.claudeApi';
    status(link: Transport): Promise<KeyStatus<Settings>>;
    configure(link: Transport, payload: KeyPayload<Settings>): Promise<KeyStatus<Settings>>;
    settingsRows(settings: Settings, change: (next: Partial<Settings>) => void): ReactNode;
    readonly children?: ReactNode;
}

/*
 * A provider behind an API key a person made themselves. The key goes to the machine once and never comes
 * back: the field stays empty and the status only says whether one is saved. Mounted per machine (`key`), so
 * another machine starts from an empty field.
 */
function ApiKeySection<Settings>({ endpointId, title, words, status: read, configure: write, settingsRows, children }: ApiKeySectionProps<Settings>) {
    const { t } = useTranslation('settings');
    const [apiKey, setApiKey] = useState('');
    const [status, setStatus] = useState<KeyStatus<Settings> | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const link = transportFor(endpointId);

        if (!link) {
            return;
        }

        let active = true;

        read(link).then(
            (value) => {
                if (active) {
                    setStatus(value);
                }
            },
            (cause: unknown) => {
                if (active) {
                    setError(messageOf(cause));
                }
            }
        );

        return () => {
            active = false;
        };
    }, [endpointId, read]);

    const configure = async (payload: KeyPayload<Settings>): Promise<void> => {
        const link = transportFor(endpointId);

        if (!link) {
            return;
        }

        setBusy(true);
        setError('');

        try {
            setStatus(await write(link, payload));
            setApiKey('');
            await listProvidersAgain(endpointId);
        } catch (cause) {
            setError(messageOf(cause, t(`${words}.failed`)));
        } finally {
            setBusy(false);
        }
    };

    // Settings alone change no model, so the provider list stays as it is.
    const change = async (settings: Partial<Settings>): Promise<void> => {
        const link = transportFor(endpointId);

        if (!link) {
            return;
        }

        setError('');

        try {
            setStatus(await write(link, { settings }));
        } catch (cause) {
            setError(messageOf(cause, t(`${words}.failed`)));
        }
    };

    const settings = status?.settings;
    const state = busy
        ? t(`${words}.loading`)
        : status === null
          ? t(`${words}.unknown`)
          : status.configured
            ? t(`${words}.ready`, { count: status.models })
            : t(`${words}.disconnected`);

    return (
        <SettingsSection title={title} description={t(`${words}.description`)} scope="machine" footer={t(`${words}.footer`)}>
            <SettingsRow
                label={t(`${words}.key`)}
                description={t(`${words}.keyDescription`)}
                control={
                    <Input
                        type="password"
                        value={apiKey}
                        onChange={(event) => setApiKey(event.target.value)}
                        autoComplete="off"
                        aria-label={t(`${words}.key`)}
                        placeholder={status?.configured ? t(`${words}.saved`) : ''}
                        disabled={busy}
                    />
                }
            />
            <SettingsRow
                label={t(`${words}.status`)}
                description={state}
                control={
                    <div className="flex gap-2">
                        <Button disabled={busy || apiKey.trim() === ''} onClick={() => void configure({ apiKey: apiKey.trim() })}>
                            {t(`${words}.save`)}
                        </Button>
                        <Button disabled={busy || !status?.configured} onClick={() => void configure({})}>
                            {t(`${words}.refresh`)}
                        </Button>
                        <Button disabled={busy || !status?.configured} onClick={() => void configure({ apiKey: '' })}>
                            {t(`${words}.disconnect`)}
                        </Button>
                    </div>
                }
            />
            {children}
            {settings !== undefined && settingsRows(settings, (next) => void change(next))}
            {error !== '' && (
                <p role="alert" className="px-3 pb-3 break-words text-status-error">
                    {error}
                </p>
            )}
        </SettingsSection>
    );
}

function RunRows({ settings, change }: { settings: NanoGptSettings; change(next: Partial<NanoGptSettings>): void }) {
    const { t } = useTranslation('settings');

    return (
        <>
            <SettingsRow
                label={t('providers.nanogpt.continue.label')}
                description={t('providers.nanogpt.continue.description')}
                control={
                    <Switch
                        checked={settings.autoContinue}
                        onCheckedChange={(autoContinue) => change({ autoContinue })}
                        label={t('providers.nanogpt.continue.label')}
                    />
                }
            />
            <SettingsRow
                label={t('providers.nanogpt.rounds.label')}
                description={t('providers.nanogpt.rounds.description')}
                control={
                    <CountField
                        value={settings.roundsPerRun}
                        min={NANOGPT_ROUNDS_RANGE.min}
                        max={NANOGPT_ROUNDS_RANGE.max}
                        label={t('providers.nanogpt.rounds.label')}
                        disabled={false}
                        onCommit={(roundsPerRun) => change({ roundsPerRun })}
                    />
                }
            />
            <SettingsRow
                label={t('providers.nanogpt.runs.label')}
                description={t('providers.nanogpt.runs.description')}
                control={
                    <CountField
                        value={settings.runs}
                        min={NANOGPT_RUNS_RANGE.min}
                        max={NANOGPT_RUNS_RANGE.max}
                        label={t('providers.nanogpt.runs.label')}
                        disabled={!settings.autoContinue}
                        onCommit={(runs) => change({ runs })}
                    />
                }
            />
        </>
    );
}

function nanoGptStatus(link: Transport): Promise<NanoGptStatus> {
    return link.request('nanogpt.status', {});
}

function configureNanoGpt(link: Transport, payload: KeyPayload<NanoGptSettings>): Promise<NanoGptStatus> {
    return link.request('nanogpt.configure', payload);
}

function claudeApiStatus(link: Transport): Promise<ClaudeApiStatus> {
    return link.request('anthropic.status', {});
}

function configureClaudeApi(link: Transport, payload: KeyPayload<ClaudeApiSettings>): Promise<ClaudeApiStatus> {
    return link.request('anthropic.configure', payload);
}

export function NanoGptSection({ endpointId }: { endpointId: string }) {
    return (
        <ApiKeySection
            endpointId={endpointId}
            title="NanoGPT"
            words="providers.nanogpt"
            status={nanoGptStatus}
            configure={configureNanoGpt}
            settingsRows={(settings, change) => <RunRows settings={settings} change={change} />}
        />
    );
}

/* No run rows, though its settings carry them: Claude Code cuts its own runs, so the rounds a plain API counts mean nothing here. */
export function ClaudeApiSection({ endpointId }: { endpointId: string }) {
    const { t } = useTranslation('settings');
    const row = useProvidersStore((s) => s.byScope[endpointId]);
    const claude = row?.loaded ? row.providers.find((provider) => provider.kind === 'claude') : undefined;

    return (
        <ApiKeySection
            endpointId={endpointId}
            title="Claude API"
            words="providers.claudeApi"
            status={claudeApiStatus}
            configure={configureClaudeApi}
            settingsRows={(settings, change) => (
                <>
                    <SettingsRow
                        label={t('providers.claudeApi.window.label')}
                        description={t('providers.claudeApi.window.description')}
                        control={
                            <Segmented
                                value={settings.contextWindow ?? '200k'}
                                options={CONTEXT_WINDOWS.map((id) => ({ id, label: t(`providers.claudeApi.window.options.${id}`) }))}
                                label={t('providers.claudeApi.window.label')}
                                onValueChange={(contextWindow) => change({ contextWindow })}
                            />
                        }
                    />
                    <SettingsRow
                        label={t('providers.claudeApi.tokens.label')}
                        description={t('providers.claudeApi.tokens.description')}
                        control={
                            <CountField
                                value={settings.maxOutputTokens}
                                min={MAX_OUTPUT_TOKENS_RANGE.min}
                                max={MAX_OUTPUT_TOKENS_RANGE.max}
                                label={t('providers.claudeApi.tokens.label')}
                                disabled={false}
                                onCommit={(maxOutputTokens) => change({ maxOutputTokens })}
                            />
                        }
                    />
                </>
            )}
        >
            {claude !== undefined && !claude.installed && (
                <SettingsRow
                    label={claude.name}
                    description={t('providers.claudeApi.cli.missing')}
                    control={
                        <Button onClick={() => useUi.getState().setSettings({ open: true, section: 'providers', target: 'providers.install.claude' })}>
                            {t('providers.claudeApi.cli.install')}
                        </Button>
                    }
                />
            )}
        </ApiKeySection>
    );
}
