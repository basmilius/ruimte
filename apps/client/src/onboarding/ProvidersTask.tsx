import { accountStatusLine, ACCOUNT_TONE_CLASSES, CliMark } from '@adecore/agents-react/providers';
import { useProviderAccountsStore, useProviders } from '@adecore/agents-react/state';
import { Button, FormError, Icon, messageOf, Pill } from '@adecore/ui';
import { SettingsRow, SettingsSection } from '@adecore/ui/settings';
import type { AgentKind, ProviderInfo } from '@ruimte/contracts';
import { Download, LogIn, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { loginDialog } from '@/chat/dialog-state';
import { InstallCliDialog } from '@/onboarding/InstallCliDialog';
import { RowTile, TaskNote, TaskPane } from '@/onboarding/TaskPane';
import type { CliRow } from '@/onboarding/tasks';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { setMachineProviders } from '@/transport/machine-providers';
import { detectedProviders } from '@/transport/provider-detection';

interface ProvidersTaskProps {
    machine: string;
    rows: readonly CliRow[];
    missing: readonly ProviderInfo[];
    done: boolean;
    next: { label: string; go(): void };
}

async function checkAgain(): Promise<void> {
    const link = machineTransport(LOCAL_ENDPOINT_ID);
    const [{ providers }, accounts] = await Promise.all([
        detectedProviders(link),
        // The accounts are secondary: a refresh that fails keeps the providers.
        orNull('accounts.refresh', link.request('accounts.refresh', {}))
    ]);
    setMachineProviders(LOCAL_ENDPOINT_ID, providers);
    if (accounts !== null) {
        useProviderAccountsStore.getState().set(LOCAL_ENDPOINT_ID, accounts);
    }
}

export function ProvidersTask({ machine, rows, missing, done, next }: ProvidersTaskProps) {
    const { t } = useTranslation('onboarding');
    const loaded = useProviders((s) => s.loaded);
    const [checking, setChecking] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const [installing, setInstalling] = useState<AgentKind | null>(null);

    const recheck = async (): Promise<void> => {
        setChecking(true);
        setFailure(null);
        try {
            await checkAgain();
        } catch (e) {
            setFailure(messageOf(e));
        } finally {
            setChecking(false);
        }
    };

    return (
        <TaskPane
            icon={LogIn}
            title={t('tasks.providers.title')}
            subtitle={t('tasks.providers.header', { machine })}
            action={
                <Button disabled={checking} onClick={() => void recheck()}>
                    <Icon icon={RefreshCw} size={14} className={checking ? 'animate-spin' : undefined} /> {t('providers.checkAgain')}
                </Button>
            }
            footer={
                <>
                    <span className="grow text-xs text-text-faint">{done ? null : t('providers.doneWhen')}</span>
                    <Button variant="primary" onClick={next.go}>
                        {next.label}
                    </Button>
                </>
            }
        >
            <TaskNote>{t('providers.info')}</TaskNote>
            <SettingsSection>
                {!loaded && <SettingsRow label={t('providers.looking')} muted />}
                {loaded && rows.length === 0 && <SettingsRow label={t('providers.none')} muted />}
                {rows.map((row) => (
                    <CliLoginRow key={row.provider.kind} row={row} />
                ))}
                {missing.map((provider) => (
                    <SettingsRow
                        key={provider.kind}
                        muted
                        leading={
                            <RowTile>
                                <CliMark kind={provider.kind} size={16} decorative />
                            </RowTile>
                        }
                        label={provider.name}
                        description={t('agent-providers:list.missing')}
                        control={
                            <Button
                                variant="secondary"
                                aria-label={t('providers.installNamed', { name: provider.name })}
                                onClick={() => setInstalling(provider.kind)}
                            >
                                <Icon icon={Download} size={14} /> {t('providers.install')}
                            </Button>
                        }
                    />
                ))}
            </SettingsSection>
            {failure !== null && <FormError>{failure}</FormError>}
            <InstallCliDialog kind={installing} checking={checking} failure={failure} onCheck={() => void recheck()} onClose={() => setInstalling(null)} />
        </TaskPane>
    );
}

function CliLoginRow({ row }: { row: CliRow }) {
    const { t } = useTranslation('onboarding');
    const { provider, canLogIn, loggedIn, loginAccount } = row;
    const abilities = t(provider.capabilities.chat ? 'providers.chatAndTerminal' : 'providers.terminalOnly');
    const status = loginAccount?.status ?? null;

    let line: ReactNode;
    let control: ReactNode = null;
    if (loggedIn !== null) {
        const who = loggedIn.account.label ?? loggedIn.status?.email ?? null;
        line = [who, loggedIn.status?.plan ?? null, abilities].filter((part) => part !== null && part !== '').join(' · ');
        control = (
            <Pill shape="tag" tone="idle">
                {t('agent-providers:status.ready')}
            </Pill>
        );
    } else if (canLogIn && loginAccount !== null) {
        const { text, tone } = accountStatusLine(status, true);
        line = <span className={ACCOUNT_TONE_CLASSES[tone]}>{status?.state === 'signed-out' ? t('providers.notLoggedIn') : text}</span>;
        control = (
            <Button
                variant="secondary"
                onClick={() =>
                    loginDialog.set({
                        endpointId: LOCAL_ENDPOINT_ID,
                        kind: provider.kind,
                        accountId: loginAccount.id,
                        name: loginAccount.account.label ?? provider.name
                    })
                }
            >
                <Icon icon={LogIn} size={14} /> {t('agent-providers:account.login.logIn')}
            </Button>
        );
    } else {
        line = abilities;
    }

    return (
        <SettingsRow
            leading={
                <RowTile>
                    <CliMark kind={provider.kind} size={16} decorative />
                </RowTile>
            }
            label={
                <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate">{provider.name}</span>
                    {provider.version && <span className="shrink-0 font-mono text-code text-text-faint">{provider.version}</span>}
                </span>
            }
            description={line}
            control={control}
        />
    );
}
