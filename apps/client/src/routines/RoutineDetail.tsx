import { runtimeModeLabel, usePlannedAccountChoice, type ChatSendExtras } from '@adecore/agents-react/chat';
import { ComposerBox } from '@adecore/agents-react/chat/ui';
import { AccountDot, AgentModelLabel } from '@adecore/agents-react/providers';
import { Button, EmptyState, ErrorBoundary, FormError, Icon, IconButton, KeyValueList, Pill, ScrollArea, SectionLabel, Segmented, useNow } from '@adecore/ui';
import { formatDateTime } from '@adecore/ui/format';
import { isDeclined, isPastOnce, type AgentRoutine, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import clsx from 'clsx';
import { Ban, CircleCheck, Hand, SquareArrowOutUpRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MachineChatActions } from '@/chat/MachineChatActions';
import { HiddenChat } from '@/nodes/HiddenChat';
import { ArtifactOpenerContext } from '@/output/artifact-opener';
import { ArtifactView } from '@/output/ArtifactView';
import { openArtifactFrom } from '@/output/open-in-project';
import { canBeApproved, lookOfRun } from '@/routines/agenda';
import { useAgentPick } from '@/routines/agent-pick';
import { LookIcon } from '@/routines/look';
import { useRoutineApproval } from '@/routines/routine-approval';
import { useMachineTimeZone } from '@/routines/routine-list';
import { useRoutineWhat } from '@/routines/routine-what';
import { RoutinePrompt } from '@/routines/RoutinePrompt';
import { RoutineRunSettings } from '@/routines/RoutineRunSettings';
import { useRunEdit } from '@/routines/run-edit';
import { useScheduleWords } from '@/routines/schedule-words';
import { useSeesFailure } from '@/routines/sees-failure';
import { dayClockWords, dayWords, runWords, weekdayClock } from '@/routines/words';
import { useEndpointLabel } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';
import { useProject } from '@/state/project';
import { leaveRoutines, showRoutine } from '@/state/routines-stage';
import { HeldText } from '@/surface/HeldText';
import { FileToolbarSlotProvider, fixedSlot } from '@/surface/panels/file-toolbar-slot';
import { visibleText } from '@/surface/visible-text';
import { TransportError } from '@/transport-api/transport';
import { chatClientFor } from '@/workspace/connections';

const MINUTE_MS = 60_000;

interface RoutineDetailProps {
    endpointId: string;
    entry: RoutineEntry;

    /* The revision of the routine's project the entry was read at. */
    rev: number;

    runId: string | null;
    timeZone: string;
}

export function RoutineDetail({ endpointId, entry, rev, runId, timeZone }: RoutineDetailProps) {
    const { t } = useTranslation('routines');
    useSeesFailure(endpointId, entry);
    const run = entry.runs.find((candidate) => candidate.runId === runId) ?? entry.runs.find((candidate) => candidate.state !== 'skipped') ?? null;
    return (
        <div className="flex min-h-0 grow">
            <ScrollArea className="w-[440px] shrink-0 border-r border-border" viewportClassName="flex flex-col">
                <Definition endpointId={endpointId} entry={entry} rev={rev} timeZone={timeZone} />
                <RunTimeline endpointId={endpointId} entry={entry} picked={run?.runId ?? null} timeZone={timeZone} />
            </ScrollArea>
            <div className="flex min-w-0 grow flex-col">
                <ErrorBoundary label={t('detail.runFailed')} resetKeys={[run?.runId ?? null]} className="grow">
                    {run === null ? (
                        <div className="grid grow place-items-center">
                            <NoRunYet endpointId={endpointId} entry={entry} timeZone={timeZone} />
                        </div>
                    ) : (
                        <RunPane key={run.runId} endpointId={endpointId} entry={entry} run={run} timeZone={timeZone} />
                    )}
                </ErrorBoundary>
            </div>
        </div>
    );
}

function NoRunYet({ endpointId, entry, timeZone }: { endpointId: string; entry: RoutineEntry; timeZone: string }) {
    const { t } = useTranslation('routines');
    const passed = isPastOnce(entry.routine.schedule, useNow(MINUTE_MS), useMachineTimeZone(endpointId));

    if (entry.next !== null) {
        return <EmptyState>{t('detail.firstRun', { time: weekdayClock(entry.next, timeZone) })}</EmptyState>;
    }

    // Only an approved one can be run by hand; the banner of one that waits says so itself.
    return <EmptyState>{passed && entry.approved ? t('detail.timePassed') : t('detail.noRuns')}</EmptyState>;
}

function Definition({ endpointId, entry, rev, timeZone }: { endpointId: string; entry: RoutineEntry; rev: number; timeZone: string }) {
    const { t } = useTranslation('routines');
    const routine = entry.routine;
    const what = useRoutineWhat(entry);
    return (
        <section className="flex flex-col gap-3 border-b border-border p-4" aria-label={t('detail.definition')}>
            {canBeApproved(entry) && <ApprovalBanner endpointId={endpointId} entry={entry} />}
            {routine.kind === 'command' && (
                <div className="flex flex-col gap-1.5">
                    <SectionLabel render={<h3 />}>{t('form.command')}</SectionLabel>
                    <p className="font-mono text-code whitespace-pre-wrap text-text select-text">
                        {canBeApproved(entry) ? <HeldText text={routine.command} /> : visibleText(routine.command)}
                    </p>
                </div>
            )}
            {routine.kind === 'agent' ? (
                <AgentDefinition
                    key={`${entry.projectId}/${routine.id}`}
                    endpointId={endpointId}
                    entry={entry}
                    routine={routine}
                    rev={rev}
                    timeZone={timeZone}
                />
            ) : (
                <Facts endpointId={endpointId} entry={entry} timeZone={timeZone}>
                    <KeyValueList.Item>
                        <KeyValueList.Name>{t(`detail.what.${routine.kind}`)}</KeyValueList.Name>
                        <KeyValueList.Value mono>{routine.kind === 'command' ? (routine.cwd ?? '.') : what}</KeyValueList.Value>
                    </KeyValueList.Item>
                </Facts>
            )}
        </section>
    );
}

/* When and where a routine runs, with what its kind adds in `children`. */
function Facts({ endpointId, entry, timeZone, children }: { endpointId: string; entry: RoutineEntry; timeZone: string; children: ReactNode }) {
    const { t } = useTranslation('routines');
    const machine = useEndpointLabel(endpointId) ?? '';
    const schedule = useScheduleWords(endpointId, entry.routine.schedule, timeZone);

    return (
        <KeyValueList.Root>
            <KeyValueList.Item>
                <KeyValueList.Name>{t('detail.repeat')}</KeyValueList.Name>
                <KeyValueList.Value>{schedule}</KeyValueList.Value>
            </KeyValueList.Item>
            {children}
            <KeyValueList.Item>
                <KeyValueList.Name>{t('detail.runsOn')}</KeyValueList.Name>
                <KeyValueList.Value>{isThisMachine(endpointId) ? t('detail.thisMachine') : machine}</KeyValueList.Value>
            </KeyValueList.Item>
            <KeyValueList.Item>
                <KeyValueList.Name>{t('detail.kept')}</KeyValueList.Name>
                <KeyValueList.Value>{entry.shared ? t('detail.shared') : t('detail.private')}</KeyValueList.Value>
            </KeyValueList.Item>
        </KeyValueList.Root>
    );
}

interface AgentDefinitionProps {
    endpointId: string;
    entry: RoutineEntry;
    routine: AgentRoutine;
    rev: number;
    timeZone: string;
}

/*
 * The prompt of an agent and how it runs, drawn as the composer it was written in; only the pill changes it here.
 * A pick approves the routine as it stands, so one that waits on a person or was declined is only shown.
 */
function AgentDefinition({ endpointId, entry, routine, rev, timeZone }: AgentDefinitionProps) {
    const { t } = useTranslation('routines');
    const { run, failure, change } = useRunEdit(endpointId, entry, routine, rev);
    const { provider, mode } = run.routine;
    const { pickable, selection } = useAgentPick({ provider, selection: run.routine.selection });
    const account = usePlannedAccountChoice(provider, run.account);

    return (
        <>
            <div className="flex flex-col gap-1.5">
                <SectionLabel render={<h3 />}>{t('detail.instructions')}</SectionLabel>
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
                {account !== null && (
                    <KeyValueList.Item>
                        <KeyValueList.Name>{t('detail.account')}</KeyValueList.Name>
                        <KeyValueList.Value>
                            {account.current === null ? (
                                (account.currentId ?? t('detail.defaultAccount'))
                            ) : (
                                <span className="flex items-center gap-1.5">
                                    <AccountDot color={account.current.account.color} />
                                    {account.nameOf(account.current)}
                                </span>
                            )}
                        </KeyValueList.Value>
                    </KeyValueList.Item>
                )}
            </Facts>
        </>
    );
}

function RunTimeline({ endpointId, entry, picked, timeZone }: { endpointId: string; entry: RoutineEntry; picked: string | null; timeZone: string }) {
    const { t } = useTranslation('routines');
    const target = { endpointId, projectId: entry.projectId, routineId: entry.routine.id };
    return (
        <section className="flex flex-col gap-1 p-3" aria-label={t('detail.runs')}>
            <SectionLabel render={<h3 />} className="flex items-center px-1 pb-1">
                {t('detail.runs')}
                <span className="ml-auto tabular-nums">{entry.runs.length}</span>
            </SectionLabel>
            {entry.next !== null && (
                <div className="flex items-start gap-2 rounded-md px-2 py-1.5">
                    <LookIcon look="next" />
                    <span className="flex min-w-0 grow flex-col">
                        <span className="text-sm text-text">{dayClockWords(entry.next, timeZone)}</span>
                        <span className="text-xs text-text-muted">{entry.local.pausedAt === undefined ? t('detail.nextRun') : t('row.paused')}</span>
                    </span>
                    <Pill>{t('looks.next')}</Pill>
                </div>
            )}
            {entry.runs.length === 0 && <p className="px-2 text-xs text-text-muted">{t('detail.noRunsYet')}</p>}
            {entry.runs.map((run) => (
                <button
                    key={run.runId}
                    type="button"
                    aria-current={run.runId === picked ? 'true' : undefined}
                    className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-hover ${run.runId === picked ? 'bg-surface-active' : ''}`}
                    onClick={() => showRoutine(target, run.runId)}
                >
                    <span className="mt-1">
                        <LookIcon look={lookOfRun(run)} />
                    </span>
                    <span className="flex min-w-0 grow flex-col">
                        <span className="text-sm text-text">
                            {dayWords(run.at, timeZone)}{' '}
                            <span className="text-text-faint">{formatDateTime(run.at, { hour: '2-digit', minute: '2-digit', timeZone })}</span>
                        </span>
                        <span className="text-xs break-words text-text-muted">{runWords(run, timeZone)}</span>
                    </span>
                    {run.versionNumber !== undefined && <Pill>{t('detail.version', { number: run.versionNumber })}</Pill>}
                </button>
            ))}
        </section>
    );
}

/* A run of any project is answered from Home, where the action of the open project has none to send in. */
async function sendToRun(endpointId: string, chatId: string, text: string, extras: ChatSendExtras): Promise<void> {
    const chats = chatClientFor(endpointId);

    if (chats === null) {
        throw new TransportError('no-machine', 'This machine is no longer in the list');
    }

    await chats.send(chatId, text, extras);
}

function RunPane({ endpointId, entry, run, timeZone }: { endpointId: string; entry: RoutineEntry; run: RoutineRun; timeZone: string }) {
    const { t } = useTranslation('routines');
    const onHome = useProject((s) => s.current === null);
    const place = { endpointId, projectId: entry.projectId };
    const artifactId = run.artifactId ?? entry.artifactId;
    const version = artifactId !== undefined && run.versionId !== undefined ? { artifactId, versionId: run.versionId } : null;
    const sendHere = async (text: string, extras: ChatSendExtras): Promise<void> => {
        if (run.chatId !== undefined) {
            await sendToRun(endpointId, run.chatId, text, extras);
        }
    };
    const [shown, setShown] = useState<'chat' | 'output'>(run.chatId !== undefined ? 'chat' : 'output');
    const [pinned, setPinned] = useState<string | null>(null);
    // The version's own controls (versions, compare, info) land in this bar rather than in a second one under it.
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const open = (): void => {
        if (version !== null) {
            leaveRoutines();
            void openArtifactFrom(place, version.artifactId, entry.routine.title, pinned ?? version.versionId);
        }
    };
    // A version the run's chat saved opens in this run's Output tab; any other artifact leaves for Output.
    const openHere = (artifactId: string, title: string, versionId: string | null, clicked: string): void => {
        if (version !== null && artifactId === version.artifactId) {
            setPinned(clicked === version.versionId ? null : clicked);
            setShown('output');
            return;
        }
        leaveRoutines();
        void openArtifactFrom(place, artifactId, title, versionId);
    };
    const chat = run.chatId !== undefined && (
        <HiddenChat chatId={run.chatId} projectId={entry.projectId} revision={`${run.state}:${run.endedAt ?? ''}`} onSend={onHome ? sendHere : undefined} />
    );
    return (
        <div className="flex min-h-0 grow flex-col">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border-soft px-3 text-xs text-text-muted">
                <span className="min-w-0 truncate">{t('detail.runAt', { time: dayClockWords(run.at, timeZone) })}</span>
                <span className="grow" />
                {version !== null && shown === 'output' && <span ref={setSlot} className="flex shrink-0 items-center gap-1" />}
                {version !== null && run.chatId !== undefined && (
                    <Segmented
                        label={t('detail.show')}
                        size="sm"
                        value={shown}
                        onValueChange={(id) => setShown(id === 'output' ? 'output' : 'chat')}
                        options={[
                            { id: 'chat', label: t('detail.chat') },
                            { id: 'output', label: t('detail.output') }
                        ]}
                    />
                )}
                {version !== null && <IconButton icon={SquareArrowOutUpRight} size="sm" label={t('detail.openInOutput')} onClick={open} />}
            </div>
            {version !== null && shown === 'output' ? (
                <FileToolbarSlotProvider value={fixedSlot(slot)}>
                    <div className="flex min-h-0 grow flex-col">
                        <ArtifactView artifactId={version.artifactId} pin={{ version: pinned ?? version.versionId, set: setPinned }} inItsRoutine />
                    </div>
                </FileToolbarSlotProvider>
            ) : run.chatId !== undefined ? (
                <ArtifactOpenerContext value={openHere}>
                    {onHome ? <MachineChatActions endpointId={endpointId}>{chat}</MachineChatActions> : chat}
                </ArtifactOpenerContext>
            ) : (
                <div className="grid grow place-items-center">
                    <EmptyState>{runWords(run, timeZone)}</EmptyState>
                </div>
            )}
        </div>
    );
}

/* Over a routine that waits for this person's yes: it runs here only once approved as it stands. */
function ApprovalBanner({ endpointId, entry }: { endpointId: string; entry: RoutineEntry }) {
    const { t } = useTranslation('routines');
    const approval = useRoutineApproval(endpointId, entry);
    const declined = isDeclined(entry);
    return (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-raised bg-clip-padding p-3" role="status">
            <span className="flex items-center gap-2 text-sm font-medium text-text">
                <Icon icon={declined ? Ban : Hand} size={14} className={declined ? 'text-text-muted' : 'text-status-needs-you'} />
                {t(declined ? 'row.declined' : 'row.held')}
            </span>
            <span className="text-xs text-text-muted">{approval.origin}</span>
            <ApprovalActions endpointId={endpointId} entry={entry} approval={approval} />
        </div>
    );
}

interface ApprovalActionsProps {
    endpointId: string;
    entry: RoutineEntry;
    approval: ReturnType<typeof useRoutineApproval>;
    className?: string;
}

/* The foot of a card that asks a person to approve a routine: what stands in the way, and the answers. */
export function ApprovalActions({ endpointId, entry, approval: { busy, failure, approve, decline }, className }: ApprovalActionsProps) {
    const { t } = useTranslation('routines');
    const passed = isPastOnce(entry.routine.schedule, useNow(MINUTE_MS), useMachineTimeZone(endpointId));
    return (
        <>
            {passed && <span className="text-xs text-text">{t('approval.timePassed')}</span>}
            {failure !== null && <FormError className="break-words">{failure}</FormError>}
            <span className={clsx('flex items-center justify-end gap-1.5', className)}>
                {/* A denial stands until the routine changes; approving it here is the way back. */}
                {!isDeclined(entry) && (
                    <Button size="sm" disabled={busy} onClick={decline}>
                        {t('approval.deny')}
                    </Button>
                )}
                <Button size="sm" variant="secondary" disabled={busy} onClick={approve}>
                    <Icon icon={CircleCheck} size={14} />
                    {t('approval.approve')}
                </Button>
            </span>
        </>
    );
}
