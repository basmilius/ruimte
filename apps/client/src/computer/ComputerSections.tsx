import { Switch, Button, ErrorBoundary, FormError } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import type { ComputerGrant, ComputerUseStatus } from '@ruimte/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ComputerAppGrants } from '@/computer/ComputerAppGrants';
import { GrantRows, SetupLine } from '@/computer/ComputerSetupRows';
import { canSwitch, showsGrants, type ComputerSetup } from '@/computer/setup';
import { useComputerMachine } from '@/computer/use-computer-machine';
import { desktop, isDesktop } from '@/desktop/bridge';
import { WithReason } from '@/machine-ui/MachineSettings';
import { SetUpMachineDialog } from '@/machine-ui/SetUpMachineDialog';
import { useListedMachines } from '@/machines/machine-list';
import { SettingsSection } from '@/machines/SettingsSection';
import type { Endpoint } from '@/state/endpoints';
import { hasLocalMachine } from '@/state/local-machine';
import { useMachineInSentence } from '@/state/server';

/* Computer use, a tab of Agents: it is something an agent may do, held to by the machine that runs it. */
export function ComputerSections() {
    const { t } = useTranslation('settings');
    return (
        <ErrorBoundary label={t('computer.failed')} className="relative" compact>
            <ComputerSection />
        </ErrorBoundary>
    );
}

/* A block per machine, like every setting an agent is held to: the machine enforces it, so each keeps its own. */
function ComputerSection() {
    const ordered = useListedMachines();
    // Computer use acts on the computer its machine runs on, so a Mac whose app runs none has nothing to switch on.
    const thisMac = isDesktop() && !hasLocalMachine() && desktop()?.platform === 'darwin';
    return (
        <>
            {thisMac && <ThisMacUnavailable />}
            {ordered.map((endpoint, index) => (
                <ComputerMachine key={endpoint.id} endpoint={endpoint} first={index === 0 && !thisMac} />
            ))}
        </>
    );
}

function ThisMacUnavailable() {
    const { t } = useTranslation('settings');
    const [confirming, setConfirming] = useState(false);
    return (
        <SettingsSection title={t('computer.title')} description={t('computer.description')}>
            <SettingsRow
                searchId="computer.enable"
                muted
                label={t('computer.thisMac.label')}
                description={t('computer.thisMac.description')}
                control={
                    <span className="flex items-center gap-2">
                        <Button variant="secondary" onClick={() => setConfirming(true)}>
                            {t('computer.thisMac.setUp')}
                        </Button>
                        <WithReason reason={t('computer.thisMac.reason')}>
                            <Switch checked={false} disabled label={t('computer.thisMac.label')} onCheckedChange={() => undefined} />
                        </WithReason>
                    </span>
                }
            />
            <SetUpMachineDialog open={confirming} onOpenChange={setConfirming} />
        </SettingsSection>
    );
}

function ComputerMachine({ endpoint, first }: { endpoint: Endpoint; first: boolean }) {
    const { t } = useTranslation('settings');

    const { connected, status, grants, setup, local, busy, error, setEnabled, setAgentScreen, openGrant, checkAgain, revoke } = useComputerMachine(endpoint.id);
    const enable = t('computer.enable', { machine: useMachineInSentence(endpoint.id, endpoint.label) });

    return (
        <>
            <SettingsSection title={t('computer.title')} description={t('computer.description')}>
                <SettingsRow
                    searchId={first ? 'computer.enable' : undefined}
                    label={enable}
                    description={connected ? <SetupLine setup={setup} /> : t('computer.machine.notConnected')}
                    control={
                        <Switch
                            checked={status?.enabled === true}
                            label={enable}
                            disabled={!connected || busy || !canSwitch(setup)}
                            onCheckedChange={setEnabled}
                        />
                    }
                >
                    {(error ?? status?.problem) && <FormError>{error ?? status?.problem}</FormError>}
                </SettingsRow>
                {connected && status?.enabled === true && status.agentScreen !== undefined && (
                    <AgentScreenRow screen={status.agentScreen} busy={busy} searchable={first} onChange={setAgentScreen} />
                )}
            </SettingsSection>
            {connected && showsGrants(setup) && (
                <GrantSection setup={setup} local={local} busy={busy} machine={endpoint.label} first={first} onOpen={openGrant} onCheck={checkAgain} />
            )}
            {connected && status?.enabled === true && grants !== null && <ComputerAppGrants grants={grants} busy={busy} onRevoke={revoke} />}
        </>
    );
}

interface AgentScreenRowProps {
    screen: NonNullable<ComputerUseStatus['agentScreen']>;
    busy: boolean;
    searchable: boolean;
    onChange(enabled: boolean): void;
}

/* A machine that can have no such screen says why, and its switch still turns off. */
function AgentScreenRow({ screen, busy, searchable, onChange }: AgentScreenRowProps) {
    const { t } = useTranslation('settings');

    return (
        <SettingsRow
            searchId={searchable ? 'computer.agentScreen' : undefined}
            label={t('computer.agentScreen.label')}
            description={
                screen.problem === null
                    ? t('computer.agentScreen.description')
                    : t(`computer.agentScreen.problem.${screen.problem === 'shared-spaces' ? 'sharedSpaces' : 'unsupported'}`)
            }
            control={
                <Switch
                    checked={screen.enabled}
                    label={t('computer.agentScreen.label')}
                    disabled={busy || (screen.problem !== null && !screen.enabled)}
                    onCheckedChange={onChange}
                />
            }
        />
    );
}

interface GrantSectionProps {
    setup: ComputerSetup;
    // This Mac, whose System Settings the shell can open.
    local: boolean;
    busy: boolean;
    machine: string;
    first: boolean;
    onOpen(grant: ComputerGrant): void;
    onCheck(): void;
}

function GrantSection({ setup, local, busy, machine, first, onOpen, onCheck }: GrantSectionProps) {
    const { t } = useTranslation('settings');
    const restart = setup.screenRecording === 'missing';
    const footer = !local && setup.phase !== 'ready' ? t('computer.remote', { machine }) : local && restart ? t('computer.restartNote') : undefined;
    return (
        <SettingsSection
            title={t('computer.permissions')}
            footer={footer}
            action={
                restart && (
                    <Button disabled={busy} onClick={onCheck}>
                        {t('computer.checkAgain')}
                    </Button>
                )
            }
        >
            <GrantRows setup={setup} local={local} busy={busy} searchable={first} onOpen={onOpen} />
        </SettingsSection>
    );
}
