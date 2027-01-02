import type { Referables } from '@adecore/agents-react/chat';
import { PromptEditor } from '@adecore/agents-react/chat/ui';
import { Button, Checkbox, Field, FieldHint, FormError, Icon, Input, ScrollArea, Segmented, Select } from '@adecore/ui';
import { freeSlug, nextDue, parseCron, type Routine, type RoutineKind, type RoutinePerRun, type RoutineSchedule, type RuntimeMode } from '@ruimte/contracts';
import clsx from 'clsx';
import { Package } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useReferables } from '@/chat/referables';
import { weekdayWords } from '@/format/weekday';
import { useLaunches } from '@/launches/state';
import { readLaunches } from '@/launches/watch';
import { useKeptMachineEntries } from '@/machines/use-machine-entries';
import { firstLine, useAgentPick, type AgentPick } from '@/routines/agent-pick';
import { dayOf } from '@/routines/days';
import type { RoutineFormRequest } from '@/routines/form-state';
import { lastOpenedProject, takesRoutines } from '@/routines/new-routine';
import { promptDraftOf, routinePicked } from '@/routines/prompt-picks';
import { useRoutineSkills } from '@/routines/prompt-skills';
import { useMachineTimeZone } from '@/routines/routine-list';
import { isRevConflict, listedRev, routineIdsTaken, saveFailureWords, saveRoutine } from '@/routines/routine-save';
import { RoutineRunSettings } from '@/routines/RoutineRunSettings';
import type { RunChange } from '@/routines/run-choice';
import { cronProblemWords, dayClockWords, everyWords } from '@/routines/words';
import { useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { listedEndpoints } from '@/state/local-machine';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useConnections } from '@/transport/status';

const DAYS = [1, 2, 3, 4, 5, 6, 7];

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

// The steps the form offers; a routine an agent set to another step keeps it as an extra choice.
const STEPS = [15, 30, 60, 120, 180, 240];

const NEXT_SHOWN = 3;

const NO_REFERABLES: Referables = { items: [], chatsOnly: false };

function nextTimes(expression: string, from: number, timeZone: string): number[] {
    const times: number[] = [];
    let cursor: number | null = from;
    while (times.length < NEXT_SHOWN) {
        cursor = nextDue({ kind: 'cron', expression }, cursor, timeZone);
        if (cursor === null) {
            break;
        }
        times.push(cursor);
    }
    return times;
}

interface RoutineFormProps {
    endpointId: string;
    request: RoutineFormRequest;

    /* In the window, which has room around the fields. */
    roomy: boolean;

    /* Moves the form to another machine, which `endpointId` then names. */
    onMachine(endpointId: string): void;

    onDone(projectId: string, routineId: string): void;
    onCancel(): void;
}

/*
 * The one form a routine is made and changed in. Saving is a person's save on the machine, which approves
 * what it writes.
 */
export function RoutineForm({ endpointId, request, roomy, onMachine, onDone, onCancel }: RoutineFormProps) {
    const { t } = useTranslation('routines');
    const titleField = useRef<HTMLInputElement>(null);
    const editing = request.editing?.routine;
    const allProjects = useProjectList((s) => s.projects);
    const projects = allProjects
        .filter((row) => row.endpointId === endpointId)
        .sort((left, right) => Number(right.summary.projectId === request.projectId) - Number(left.summary.projectId === request.projectId));
    const [projectId, setProjectId] = useState(request.projectId);
    const [title, setTitle] = useState(editing?.title ?? '');
    const [kind, setKind] = useState<RoutineKind>(editing?.kind ?? 'agent');
    const [promptDraft, setPromptDraft] = useState(() =>
        editing?.kind === 'agent' ? promptDraftOf(editing.prompt, editing.picked) : promptDraftOf('', undefined)
    );
    const prompt = promptDraft.text;
    const [pick, setPick] = useState<AgentPick | null>(editing?.kind === 'agent' ? { provider: editing.provider, selection: editing.selection } : null);
    const [mode, setMode] = useState<RuntimeMode>(editing?.kind === 'agent' ? editing.mode : 'supervised');
    const [account, setAccount] = useState(request.editing?.local.account);
    const [perRun, setPerRun] = useState<RoutinePerRun>(editing?.kind === 'agent' ? editing.perRun : 'new');
    const [command, setCommand] = useState(editing?.kind === 'command' ? editing.command : '');
    const [cwd, setCwd] = useState(editing?.kind === 'command' ? (editing.cwd ?? '') : '');
    const [launchId, setLaunchId] = useState<string | null>(editing?.kind === 'launch' ? editing.launchId : null);
    const schedule: RoutineSchedule = editing?.schedule ?? { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' };
    const [repeat, setRepeat] = useState<RoutineSchedule['kind']>(schedule.kind);
    const [pickedDate, setPickedDate] = useState(schedule.kind === 'once' ? schedule.date : null);
    const [days, setDays] = useState<number[]>(schedule.kind === 'once' || schedule.kind === 'cron' ? [1, 2, 3, 4, 5] : schedule.days);
    const [time, setTime] = useState(schedule.kind === 'interval' ? schedule.from : schedule.kind === 'cron' ? '09:00' : schedule.time);
    const [expression, setExpression] = useState(schedule.kind === 'cron' ? schedule.expression : '0 9 * * 1-5');
    // The moment the next runs of a cron and the first date are counted from; the form is open for minutes at most.
    const [openedAt] = useState(() => Date.now());
    const [every, setEvery] = useState(schedule.kind === 'interval' ? schedule.every : 60);
    const [until, setUntil] = useState(schedule.kind === 'interval' ? schedule.to : '17:00');
    const [shared, setShared] = useState(request.editing?.shared ?? false);
    const [openedRev] = useState(() => listedRev(endpointId, request.projectId));
    const [failure, setFailure] = useState<{ words: string; changedElsewhere: boolean } | null>(null);
    const [busy, setBusy] = useState(false);

    const endpoints = listedEndpoints(useEndpoints((s) => s.endpoints));
    const connections = useConnections();
    // One that is away cannot save a routine, and one without an open project has nowhere to put it.
    const machines = endpoints.filter(
        ({ id }) => id === endpointId || (takesRoutines(connections[id]) && lastOpenedProject(allProjects, endpoints, [id]) !== null)
    );
    // Also with nothing to choose, since saving approves what the routine runs there.
    const namesMachine = useKeptMachineEntries().length > 1 && request.pickMachine === true;
    const machineLabel = useEndpointLabel(endpointId) ?? '';
    const connected = connections[endpointId]?.status === 'open';
    const launches = useLaunches((s) => s.documents[endpointKey(endpointId, projectId)]?.launches ?? null);
    const { pickable, provider, selection } = useAgentPick(pick);
    const providerInfo = pickable.find((entry) => entry.kind === provider);
    const skills = useRoutineSkills(endpointId, projectId, kind === 'agent' ? provider : null, account);
    const openProjectId = useProject((s) => s.current?.projectId ?? null);
    const openReferables = useReferables(endpointId, '');
    // `#` reaches the views of the project open here; another project's views this window does not know.
    const referables = openProjectId === projectId ? openReferables : null;
    const folder = projects.find((row) => row.summary.projectId === projectId)?.summary.folder ?? null;
    const shownTitle = title.trim() !== '' ? title.trim() : kind === 'agent' ? firstLine(prompt) : kind === 'command' ? firstLine(command) : '';
    const cron = parseCron(expression);
    const timeZone = useMachineTimeZone(endpointId);
    // The machine's own today, which may not be the day it is here, once its time zone is in.
    const date = pickedDate ?? dayOf(openedAt, timeZone);

    const scheduleReady =
        repeat === 'cron'
            ? cron.ok
            : CLOCK.test(time) &&
              (repeat === 'once' ? /^\d{4}-\d{2}-\d{2}$/.test(date) : days.length > 0) &&
              (repeat !== 'interval' || (CLOCK.test(until) && until > time));
    const ready =
        shownTitle !== '' &&
        scheduleReady &&
        (kind === 'agent' ? prompt.trim() !== '' && provider !== null : kind === 'command' ? command.trim() !== '' : launchId !== null);

    // The card may stand there already, so its popup moves no focus for the form that takes its place.
    useEffect(() => {
        titleField.current?.focus({ preventScroll: true });
    }, []);

    // Nothing else reads the launches of a project that is not on screen.
    useEffect(() => {
        if (kind === 'launch') {
            readLaunches(endpointId, projectId);
        }
    }, [endpointId, projectId, kind]);

    // A launch is known only within its project, and two projects may name one alike.
    const changeProject = (next: string): void => {
        setProjectId(next);
        setLaunchId(null);
    };

    // The agents, their models and the accounts are those of the machine.
    const changeMachine = (next: string): void => {
        const project = lastOpenedProject(allProjects, endpoints, [next]);

        if (project === null) {
            return;
        }

        changeProject(project.summary.projectId);
        setPick(null);
        setAccount(undefined);
        onMachine(next);
    };

    const changeRun = (change: RunChange): void => {
        const nextProvider = change.provider ?? provider;

        if (change.selection !== undefined && nextProvider !== null) {
            setPick({ provider: nextProvider, selection: change.selection });
        }

        if (change.mode !== undefined) {
            setMode(change.mode);
        }

        if (change.account !== undefined) {
            setAccount(change.account ?? undefined);
        }
    };

    const scheduleOf = (): RoutineSchedule => {
        const sorted = [...days].sort();
        if (repeat === 'once') {
            return { kind: 'once', date, time };
        }
        if (repeat === 'cron') {
            return { kind: 'cron', expression: expression.trim().split(/\s+/).join(' ') };
        }
        return repeat === 'interval' ? { kind: 'interval', days: sorted, every, from: time, to: until } : { kind: 'weekly', days: sorted, time };
    };

    const build = (): Routine => {
        const id = editing?.id ?? freeSlug(shownTitle, 'routine', routineIdsTaken(endpointId, projectId));
        const base = {
            id,
            title: shownTitle,
            schedule: scheduleOf(),
            outputKey: editing?.outputKey ?? id
        };
        // What a newer release stored on the routine rides along unchanged.
        const kept = editing?.kind === kind ? editing : {};
        if (kind === 'agent') {
            const picked = routinePicked(promptDraft, referables);
            // A routine that names no model runs on the preferred one, and keeps doing so until a person picks one.
            const written = pick === null ? selection : pick.selection;
            const routine: Routine = {
                ...kept,
                ...base,
                kind,
                prompt: prompt.trim(),
                provider: provider!,
                ...(written === undefined ? {} : { selection: written }),
                mode,
                perRun,
                picked
            };
            // Absent rather than empty, so a routine without picks keeps the approval it had.
            if (picked === undefined) {
                delete routine.picked;
            }
            return routine;
        }
        if (kind === 'command') {
            const routine: Routine = { ...kept, ...base, kind, command: command.trim(), cwd: cwd.trim() };
            // Absent is the project folder.
            if (routine.cwd === '') {
                delete routine.cwd;
            }
            return routine;
        }
        return { ...kept, ...base, kind, launchId: launchId! };
    };

    const save = async (baseRev: number): Promise<void> => {
        if (!ready || !connected || busy) {
            return;
        }

        setBusy(true);
        setFailure(null);

        try {
            const routine = build();
            await saveRoutine(endpointId, baseRev, { projectId, routine, shared, account: kind === 'agent' ? account : undefined });
            onDone(projectId, routine.id);
        } catch (e) {
            const changedElsewhere = editing !== undefined && isRevConflict(e);
            setFailure({ words: changedElsewhere ? t('form.changedElsewhere') : saveFailureWords(e), changedElsewhere });
            setBusy(false);
        }
    };

    const submit = (event: FormEvent): void => {
        event.preventDefault();
        // A new routine replaces nothing, so what changed since the form opened does not matter to it.
        void save(editing === undefined ? listedRev(endpointId, projectId) : openedRev);
    };

    return (
        <form className="flex min-h-0 grow flex-col" onSubmit={submit} aria-label={editing ? t('form.editTitle') : t('form.newTitle')}>
            <ScrollArea className="min-h-0 grow" viewportClassName={clsx('flex flex-col', roomy ? 'gap-5 px-8 py-6' : 'gap-4 p-4')}>
                <Field label={t('form.title')}>
                    <Input
                        ref={titleField}
                        value={title}
                        placeholder={shownTitle === '' ? t('form.titlePlaceholder') : shownTitle}
                        onChange={(e) => setTitle(e.target.value)}
                    />
                </Field>
                {namesMachine && (
                    <Field label={t('form.machine')} group>
                        {machines.length > 1 ? (
                            <Select
                                label={t('form.machine')}
                                value={endpointId}
                                onValueChange={changeMachine}
                                items={machines.map(({ id, label }) => ({ value: id, label }))}
                            />
                        ) : (
                            <span className="text-sm break-words text-text">{machines[0]?.label}</span>
                        )}
                    </Field>
                )}
                {request.pickProject === true && (projects.length > 1 || namesMachine) && (
                    <Field label={t('form.project')} group>
                        <Select
                            label={t('form.project')}
                            value={projectId}
                            onValueChange={changeProject}
                            items={projects.map((row) => ({ value: row.summary.projectId, label: row.summary.name }))}
                        />
                    </Field>
                )}
                <Segmented
                    label={t('form.kind')}
                    size="sm"
                    value={kind}
                    onValueChange={setKind}
                    options={[
                        { id: 'agent', label: t('kinds.agent') },
                        { id: 'command', label: t('kinds.command') },
                        { id: 'launch', label: t('kinds.launch') }
                    ]}
                />
                {kind === 'agent' && (
                    <>
                        <Field label={t('form.prompt')} group hint={t('form.promptHint')}>
                            <PromptEditor
                                value={promptDraft}
                                onChange={setPromptDraft}
                                label={t('form.prompt')}
                                placeholder={t('form.promptPlaceholder')}
                                skills={skills}
                                slashCommands={skills.map((skill) => skill.name)}
                                goals={providerInfo?.capabilities.goals !== undefined}
                                cwd={providerInfo?.capabilities.mentions === false ? null : folder}
                                referables={referables ?? NO_REFERABLES}
                                providerName={providerInfo?.name}
                                footer={
                                    pickable.length === 0 ? (
                                        <FieldHint>{t('form.noAgent')}</FieldHint>
                                    ) : (
                                        provider !== null &&
                                        selection !== undefined && (
                                            <RoutineRunSettings
                                                endpointId={endpointId}
                                                projectId={projectId}
                                                providers={pickable}
                                                provider={provider}
                                                selection={selection}
                                                mode={mode}
                                                account={account}
                                                onChange={changeRun}
                                            />
                                        )
                                    )
                                }
                            />
                        </Field>
                        <Field label={t('form.perRun')} group>
                            <Segmented
                                label={t('form.perRun')}
                                size="sm"
                                value={perRun}
                                onValueChange={setPerRun}
                                options={[
                                    { id: 'new', label: t('perRun.new') },
                                    { id: 'continue', label: t('perRun.continue') }
                                ]}
                            />
                        </Field>
                    </>
                )}
                {kind === 'command' && (
                    <>
                        <Field label={t('form.command')}>
                            <Input mono value={command} spellCheck={false} onChange={(e) => setCommand(e.target.value)} />
                        </Field>
                        <Field label={t('form.folder')} hint={t('form.folderHint')}>
                            <Input mono value={cwd} spellCheck={false} placeholder="." onChange={(e) => setCwd(e.target.value)} />
                        </Field>
                    </>
                )}
                {kind === 'launch' && (
                    <Field label={t('form.launch')} group hint={launches?.length === 0 ? t('form.noLaunches') : undefined}>
                        <Select
                            label={t('form.launch')}
                            value={launchId}
                            placeholder={t('form.launchPlaceholder')}
                            disabled={launches === null || launches.length === 0}
                            onValueChange={setLaunchId}
                            items={(launches ?? []).map((launch) => ({ value: launch.id, label: launch.name }))}
                        />
                    </Field>
                )}
                <Field label={t('form.repeat')} group>
                    <div className="flex flex-col gap-2">
                        <Segmented
                            label={t('form.repeat')}
                            size="sm"
                            value={repeat}
                            onValueChange={setRepeat}
                            options={[
                                { id: 'once', label: t('form.once') },
                                { id: 'weekly', label: t('form.weekly') },
                                { id: 'interval', label: t('form.interval') },
                                { id: 'cron', label: t('form.cron') }
                            ]}
                        />
                        {repeat === 'cron' ? (
                            <Field
                                label={t('form.cronExpression')}
                                hint={cron.ok ? t('form.cronHint') : undefined}
                                error={cron.ok ? undefined : cronProblemWords(cron.problem)}
                            >
                                <Input
                                    mono
                                    size="sm"
                                    value={expression}
                                    spellCheck={false}
                                    placeholder="0 9 * * 1-5"
                                    onChange={(e) => setExpression(e.target.value)}
                                />
                            </Field>
                        ) : repeat === 'once' ? (
                            <Input type="date" size="sm" aria-label={t('form.date')} value={date} onChange={(e) => setPickedDate(e.target.value)} />
                        ) : (
                            <div className="flex flex-wrap gap-1" role="group" aria-label={t('form.days')}>
                                {DAYS.map((day) => {
                                    const on = days.includes(day);
                                    return (
                                        <Button
                                            key={day}
                                            size="xs"
                                            variant={on ? 'secondary' : 'ghost'}
                                            aria-pressed={on}
                                            onClick={() => setDays(on ? days.filter((entry) => entry !== day) : [...days, day])}
                                        >
                                            {weekdayWords(day)}
                                        </Button>
                                    );
                                })}
                            </div>
                        )}
                        {repeat === 'cron' ? (
                            cron.ok && (
                                <p className="text-xs text-text-muted tabular-nums" data-cron-next>
                                    {t('form.cronNext', {
                                        times: nextTimes(expression, openedAt, timeZone)
                                            .map((at) => dayClockWords(at, timeZone))
                                            .join(', ')
                                    })}
                                </p>
                            )
                        ) : repeat === 'interval' ? (
                            <div className="flex flex-wrap items-center gap-2">
                                <Select
                                    label={t('form.every')}
                                    size="sm"
                                    value={String(every)}
                                    onValueChange={(value) => setEvery(Number(value))}
                                    items={[...new Set([...STEPS, every])]
                                        .sort((left, right) => left - right)
                                        .map((minutes) => ({ value: String(minutes), label: everyWords(minutes) }))}
                                />
                                <span className="text-xs text-text-muted">{t('form.from')}</span>
                                <Input
                                    type="time"
                                    size="sm"
                                    className="w-28"
                                    aria-label={t('form.fromTime')}
                                    value={time}
                                    onChange={(e) => setTime(e.target.value)}
                                />
                                <span className="text-xs text-text-muted">{t('form.to')}</span>
                                <Input
                                    type="time"
                                    size="sm"
                                    className="w-28"
                                    aria-label={t('form.toTime')}
                                    value={until}
                                    onChange={(e) => setUntil(e.target.value)}
                                />
                                <span className="text-xs text-text-muted">{t('form.machineClock')}</span>
                            </div>
                        ) : (
                            <div className="flex items-center gap-2">
                                <Input
                                    type="time"
                                    size="sm"
                                    className="w-28"
                                    aria-label={t('form.time')}
                                    value={time}
                                    onChange={(e) => setTime(e.target.value)}
                                />
                                <span className="text-xs text-text-muted">{t('form.machineClock')}</span>
                            </div>
                        )}
                    </div>
                </Field>
                <label className="flex items-start gap-2 text-sm text-text">
                    <Checkbox className="mt-0.5" checked={shared} onCheckedChange={setShared} label={t('form.shared')} />
                    <span className="flex flex-col">
                        <span>{t('form.shared')}</span>
                        <span className="text-xs text-text-muted">{t('form.sharedHint')}</span>
                    </span>
                </label>
                <p className="flex items-start gap-2 text-xs text-text-muted">
                    <Icon icon={Package} size={14} className="mt-0.5 shrink-0" />
                    <span>{t(kind === 'agent' ? 'form.outputAgent' : 'form.outputPrinted')}</span>
                </p>
                {!connected && <FormError>{t('form.machineAway', { machine: machineLabel })}</FormError>}
                {failure !== null && (
                    <FormError className="flex items-center gap-2">
                        <span className="min-w-0 grow break-words">{failure.words}</span>
                        {failure.changedElsewhere && (
                            <Button variant="ghost" size="xs" className="shrink-0" onClick={() => void save(listedRev(endpointId, projectId))}>
                                {t('form.saveAnyway')}
                            </Button>
                        )}
                    </FormError>
                )}
            </ScrollArea>
            <footer className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-border px-4">
                <Button onClick={onCancel}>{t('common:action.cancel')}</Button>
                <Button type="submit" variant="primary" disabled={!ready || !connected || busy}>
                    {editing ? t('form.save') : t('form.create')}
                </Button>
            </footer>
        </form>
    );
}
