import { runtimeModeHint, runtimeModeLabel, usePlannedAccountChoice } from '@adecore/agents-react/chat';
import { ComposerBox } from '@adecore/agents-react/chat/ui';
import { AccountDot, AgentModelLabel } from '@adecore/agents-react/providers';
import { Button, FormError, Icon, KeyValueList, SectionLabel, useNow } from '@adecore/ui';
import { isDeclined, isPastOnce, type AgentRoutine, type RoutineEntry } from '@ruimte/contracts';
import { CircleCheck, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAgentPick } from '@/routines/agent-pick';
import { openRoutineForm } from '@/routines/form-state';
import { useRoutineApproval } from '@/routines/routine-approval';
import { useMachineTimeZone } from '@/routines/routine-list';
import { RoutinePrompt } from '@/routines/RoutinePrompt';
import { RoutineRunSettings } from '@/routines/RoutineRunSettings';
import { useRunEdit } from '@/routines/run-edit';
import { useScheduleWords } from '@/routines/schedule-words';
import { useEndpointLabel } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';

const MINUTE_MS = 60_000;

interface RoutineSettingsProps {
    endpointId: string;
    entry: RoutineEntry;

    /* The revision of the routine's project the entry was read at. */
    rev: number;

    timeZone: string;

    /* Where no menu stands right over it. */
    edit?: boolean;
}

/* What a routine runs, when and how. For one that is not approved as it stands it is the question whether it may, with everything that answer covers. */
export function RoutineSettings({ edit = false, ...props }: RoutineSettingsProps) {
    const { t } = useTranslation('routines');
    const { endpointId, entry } = props;
    const asks = entry.held !== undefined || isDeclined(entry);

    return (
        <div className="flex flex-col gap-4">
            {asks && <h3 className="text-base font-semibold text-text">{t(isDeclined(entry) ? 'card.denied' : 'card.mayRun')}</h3>}
            <Definition {...props} />
            {asks ? (
                <Approval endpointId={endpointId} entry={entry} />
            ) : (
                edit && (
                    <Button
                        size="sm"
                        variant="secondary"
                        className="self-start"
                        onClick={() => openRoutineForm({ endpointId, projectId: entry.projectId, editing: entry })}
                    >
                        <Icon icon={Pencil} size={14} />
                        {t('actions.edit')}
                    </Button>
                )
            )}
        </div>
    );
}

function Definition({ endpointId, entry, rev, timeZone }: RoutineSettingsProps) {
    const { t } = useTranslation('routines');
    const { routine } = entry;

    if (routine.kind === 'agent') {
        return (
            <AgentDefinition key={`${entry.projectId}/${routine.id}`} endpointId={endpointId} entry={entry} routine={routine} rev={rev} timeZone={timeZone} />
        );
    }

    return (
        <>
            {routine.kind === 'command' && (
                <div className="flex flex-col gap-1.5">
                    <SectionLabel render={<h4 />}>{t('form.command')}</SectionLabel>
                    <p className="rounded-lg bg-surface-sunken px-3 py-2.5 font-mono text-code break-words whitespace-pre-wrap text-text select-text">
                        {routine.command}
                    </p>
                </div>
            )}
            <Facts endpointId={endpointId} entry={entry} timeZone={timeZone}>
                <Fact name={t(`detail.what.${routine.kind}`)} mono>
                    {routine.kind === 'command' ? (routine.cwd ?? '.') : routine.launchId}
                </Fact>
            </Facts>
        </>
    );
}

function Fact({ name, mono, children }: { name: string; mono?: boolean; children: ReactNode }) {
    return (
        <KeyValueList.Item>
            <KeyValueList.Name>{name}</KeyValueList.Name>
            <KeyValueList.Value mono={mono}>{children}</KeyValueList.Value>
        </KeyValueList.Item>
    );
}

/* When and where a routine runs, with what its kind adds in `children`. */
function Facts({ endpointId, entry, timeZone, children }: { endpointId: string; entry: RoutineEntry; timeZone: string; children: ReactNode }) {
    const { t } = useTranslation('routines');
    const machine = useEndpointLabel(endpointId) ?? '';
    const schedule = useScheduleWords(endpointId, entry.routine.schedule, timeZone);

    return (
        <KeyValueList.Root>
            <Fact name={t('detail.repeat')}>{schedule}</Fact>
            {children}
            <Fact name={t('detail.project')}>{entry.projectName}</Fact>
            <Fact name={t('detail.runsOn')}>{isThisMachine(endpointId) ? t('detail.thisMachine') : machine}</Fact>
            <Fact name={t('detail.kept')}>{entry.shared ? t('detail.shared') : t('detail.private')}</Fact>
        </KeyValueList.Root>
    );
}

/*
 * The prompt of an agent and how it runs, drawn as the composer it was written in; only the pill changes it here.
 * A pick approves the routine as it stands, so one that waits on a person or was declined is only shown.
 */
function AgentDefinition({ endpointId, entry, routine, rev, timeZone }: RoutineSettingsProps & { routine: AgentRoutine }) {
    const { t } = useTranslation('routines');
    const { run, failure, change } = useRunEdit(endpointId, entry, routine, rev);
    const { provider, mode } = run.routine;
    const { pickable, selection } = useAgentPick({ provider, selection: run.routine.selection });
    const account = usePlannedAccountChoice(provider, run.account);

    return (
        <>
            <div className="flex flex-col gap-1.5">
                <SectionLabel render={<h4 />}>{t('detail.instructions')}</SectionLabel>
                <ComposerBox
                    role="group"
                    aria-label={t('detail.instructions')}
                    footer={
                        selection === undefined ? (
                            <span className="text-xs text-text-muted">
                                <AgentModelLabel scopeId={endpointId} provider={provider} /> · {runtimeModeLabel(mode)}
                            </span>
                        ) : (
                            <RoutineRunSettings
                                endpointId={endpointId}
                                projectId={entry.projectId}
                                providers={pickable}
                                provider={provider}
                                selection={selection}
                                mode={mode}
                                account={run.account}
                                disabled={!entry.approved}
                                onChange={change}
                            />
                        )
                    }
                >
                    {/* The inset of the composer's text. */}
                    <div className="pt-4.5 pr-3.5 pb-1.5 pl-5 text-text select-text">
                        <RoutinePrompt endpointId={endpointId} entry={entry} />
                    </div>
                </ComposerBox>
                {failure !== null && <FormError className="break-words">{failure}</FormError>}
            </div>
            <Facts endpointId={endpointId} entry={entry} timeZone={timeZone}>
                <Fact name={t('card.mayDo')}>
                    {runtimeModeLabel(mode)}. {runtimeModeHint(mode)}
                </Fact>
                <Fact name={t('form.perRun')}>{t(`perRun.${routine.perRun}`)}</Fact>
                {account !== null && (
                    <Fact name={t('detail.account')}>
                        {account.current === null ? (
                            (account.currentId ?? t('detail.defaultAccount'))
                        ) : (
                            <span className="flex items-center gap-1.5">
                                <AccountDot color={account.current.account.color} />
                                {account.nameOf(account.current)}
                            </span>
                        )}
                    </Fact>
                )}
            </Facts>
        </>
    );
}

/* Where the routine came from, what stands in the way, and the answers. */
function Approval({ endpointId, entry }: { endpointId: string; entry: RoutineEntry }) {
    const { t } = useTranslation('routines');
    const { origin, busy, failure, approve, decline } = useRoutineApproval(endpointId, entry);
    const passed = isPastOnce(entry.routine.schedule, useNow(MINUTE_MS), useMachineTimeZone(endpointId));

    return (
        <div className="flex flex-col gap-2">
            <span className="text-xs text-text-muted">{origin}</span>
            {passed && <span className="text-xs text-text">{t('approval.timePassed')}</span>}
            {failure !== null && <FormError className="break-words">{failure}</FormError>}
            <span className="flex items-center justify-end gap-1.5">
                {/* A denial stands until the routine changes; approving it here is the way back. */}
                {!isDeclined(entry) && (
                    <Button size="sm" disabled={busy} onClick={decline}>
                        {t('approval.deny')}
                    </Button>
                )}
                <Button size="sm" variant="primary" disabled={busy} onClick={approve}>
                    <Icon icon={CircleCheck} size={14} />
                    {t('approval.approve')}
                </Button>
            </span>
        </div>
    );
}
