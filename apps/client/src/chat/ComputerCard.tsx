import type { ToolRunCardProps, ToolRunStep } from '@adecore/agents-react';
import { useChatRow } from '@adecore/agents-react/state';
import { Button, Icon, Spinner, useTickingText } from '@adecore/ui';
import { formatDuration } from '@adecore/ui/format';
import type { ComputerControlAction, ComputerPicture, ComputerSessionMode } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronRight, CirclePause, Hourglass, Lock, Pause } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { typedBefore } from '@/chat/computer-typed';
import { openReference } from '@/chat/referables';
import { actionLine } from '@/computer/action-words';
import { appsOf, computerActions, DESKTOP_GONE, type ComputerAction, type ComputerApp } from '@/computer/actions';
import { AppIcon } from '@/computer/AppIcon';
import { useComputer, useNodeComputerApprovals } from '@/computer/computer';
import { useNodeComputerSession } from '@/computer/indicator';
import { rememberPicture, useLastPictures } from '@/computer/last-pictures';
import { computerPictureDialog, enlargePicture, useEnlarged } from '@/computer/picture-dialog';
import { pressComputer } from '@/computer/press';
import { useComputerFrame, type WindowPicture } from '@/computer/use-computer-frame';
import { WindowStage } from '@/computer/WindowStage';
import { localEndpointLabel, useEndpointLabel } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';
import { useMachineAnswers } from '@/transport/features';

/* What the machine sends for the card, wide enough to enlarge once the agent is done, and for the large view. */
const CARD_PICTURE_PX = 1_280;
const LARGE_PICTURE_PX = 1_600;
/* The actions that show while the card is closed and the agent is at work. */
const TAIL = 3;

function ActionLine({ action }: { action: ComputerAction }) {
    const { t } = useTranslation('computer');

    return (
        <li data-find-item={action.id} data-find-field="summary" className={clsx('wrap-anywhere', action.state === 'failed' && 'text-status-error')}>
            {actionLine(t, action)}
        </li>
    );
}

/* The app an action moved to, when the one before it was in another. */
function switchesTo(actions: readonly ComputerAction[], at: number): ComputerApp | null {
    const app = actions[at]!.app;
    const before = actions.slice(0, at).findLast((action) => action.app !== null)?.app;

    return app !== null && before != null && before.name !== app.name ? app : null;
}

type Aside = Extract<ToolRunStep, { kind: 'aside' }>;

/* Per step the place of the first action after it, or `end` for one with none after it. */
function nextActions(steps: readonly ToolRunStep[], places: ReadonlyMap<string, number>, end: number): number[] {
    const next: number[] = [];
    let place = end;

    for (let i = steps.length - 1; i >= 0; i--) {
        next[i] = place;
        place = places.get(steps[i]!.id) ?? place;
    }

    return next;
}

/* The actions from `first` on, with what the agent said before each, and everything between them once the card is open. */
interface ActionListProps {
    steps: readonly ToolRunStep[];
    actions: readonly ComputerAction[];
    first: number;
    /* An open card shows a thought whole, and the other work of the agent as the thread draws it. */
    expanded: boolean;
}

function ActionList({ steps, actions, first, expanded }: ActionListProps) {
    const { t } = useTranslation('computer');
    const places = new Map(actions.map((action, i) => [action.id, i]));

    const nextAfter = nextActions(steps, places, actions.length);

    return (
        <ul className="flex min-w-0 flex-col">
            {steps.map((step, index) => {
                const at = places.get(step.id);

                if (step.kind === 'aside') {
                    if (expanded) {
                        return (
                            <li key={step.id} className="py-1">
                                {step.content}
                            </li>
                        );
                    }

                    return nextAfter[index]! < first || step.said === null ? null : (
                        <li key={step.id} className="line-clamp-2 wrap-anywhere text-text">
                            {step.said}
                        </li>
                    );
                }

                if (at === undefined) {
                    return first === 0 && step.kind === 'thought' && step.text !== '' ? (
                        <li
                            key={step.id}
                            data-find-item={step.id}
                            data-find-field="text"
                            className={expanded ? 'text-text-faint' : 'line-clamp-2 text-text-faint'}
                        >
                            {step.text}
                        </li>
                    ) : null;
                }

                if (at < first) {
                    return null;
                }

                const app = switchesTo(actions, at);

                return [
                    app !== null && (
                        <li key={`${step.id}-app`} className="wrap-anywhere text-text">
                            {t('card.switched', { app: app.name })}
                        </li>
                    ),
                    <ActionLine key={step.id} action={actions[at]!} />
                ];
            })}
        </ul>
    );
}

function Elapsed({ since }: { since: number }) {
    const text = useTickingText(() => formatDuration(Date.now() - since));

    return <span ref={text} className="shrink-0 tabular-nums" />;
}

function useAppNames(): (apps: readonly ComputerApp[]) => string {
    const { t } = useTranslation('computer');

    return ([app, other, ...more]) => {
        if (app === undefined) {
            return t('card.label');
        }

        if (other === undefined) {
            return app.name;
        }

        return more.length === 0 ? t('card.twoApps', { app: app.name, other: other.name }) : t('card.moreApps', { app: app.name, count: more.length + 1 });
    };
}

interface SmallPictureProps {
    endpointId: string;
    app: ComputerApp | null;
    picture: WindowPicture | null;
    run: string;
}

/* The place of the window, with the app's own icon while its picture has yet to come. */
function SmallPicture({ endpointId, app, picture, run }: SmallPictureProps) {
    const { t } = useTranslation('computer');

    if (picture === null || picture.frame === null || (picture.frame.picture === null && !picture.frame.locked)) {
        return (
            <span className="grid h-20 w-32 shrink-0 place-items-center rounded-md bg-surface-sunken">
                <AppIcon endpointId={endpointId} app={app} size={28} />
            </span>
        );
    }

    return (
        <button
            type="button"
            aria-label={t('card.enlarge')}
            disabled={picture.frame.picture === null}
            className="h-20 w-32 shrink-0 cursor-zoom-in overflow-hidden rounded-md focus-visible:outline-2 focus-visible:outline-accent-on-surface disabled:cursor-default"
            onClick={() => enlargePicture(run, picture)}
        >
            <WindowStage picture={picture} small className="size-full" />
        </button>
    );
}

interface CardProps {
    label?: string;
    /* Left out where there is none and none will come. */
    picture?: ReactNode;
    /* How the agent stands, before the name; the app, once it is done and nothing shows its window. */
    mark?: ReactNode;
    name: string;
    detail: ReactNode;
    side?: ReactNode;
    open: boolean;
    onToggle: (() => void) | null;
    children: ReactNode;
}

/* The picture on the left, and the words beside it, which go under it where they no longer fit. */
function Card({ label, picture, mark, name, detail, side, open, onToggle, children }: CardProps) {
    const head = (
        <>
            {mark !== undefined && <span className="grid size-5 shrink-0 place-items-center">{mark}</span>}
            <span className="flex min-w-0 grow items-baseline gap-2 leading-5">
                <span className="max-w-3/5 shrink-0 truncate font-medium text-text">{name}</span>
                <span className="min-w-0 truncate tabular-nums" aria-live={label === undefined ? undefined : 'polite'}>
                    {detail}
                </span>
            </span>
            {side !== undefined && <span className="flex h-5 shrink-0 items-center gap-2">{side}</span>}
            {onToggle !== null && (
                <span className="grid h-5 shrink-0 place-items-center text-text-faint group-hover/head:text-text">
                    <Icon icon={ChevronRight} size={12} className={clsx('transition-transform', open && 'rotate-90')} />
                </span>
            )}
        </>
    );

    return (
        <div
            className="flex flex-wrap items-start gap-x-3.5 gap-y-2 rounded-lg bg-ui-tile p-2.5 text-xs text-text-muted"
            role={label === undefined ? undefined : 'group'}
            aria-label={label}
        >
            {picture}
            <div className="flex min-w-48 flex-1 flex-col gap-1">
                {onToggle === null ? (
                    <div className="flex items-start gap-2">{head}</div>
                ) : (
                    <button type="button" aria-expanded={open} className="group/head flex w-full items-start gap-2 text-left" onClick={onToggle}>
                        {head}
                    </button>
                )}
                {children}
            </div>
        </div>
    );
}

interface FinishedRunProps {
    endpointId: string;
    run: string;
    steps: readonly ToolRunStep[];
    actions: readonly ComputerAction[];
    expanded: boolean;
    onToggle(): void;
}

/* A run that is over: the last picture of its window, if this page saw one, and the last thing it did, with everything it did behind that. */
function FinishedRun({ endpointId, run, steps, actions, expanded, onToggle }: FinishedRunProps) {
    const { t } = useTranslation('computer');
    const names = useAppNames();
    const picture = useLastPictures((s) => s.byRun[run] ?? null);
    const apps = appsOf(actions);
    // The apps are in the order they were first used, and the run may have ended in an earlier one.
    const lastName = actions.findLast((action) => action.app !== null)?.app?.name;
    const app = apps.find(({ name }) => name === lastName) ?? null;
    const asides = steps.filter((step): step is Aside => step.kind === 'aside');
    const others = asides.reduce((sum, aside) => sum + aside.calls, 0);
    const failed = actions.filter((action) => action.state === 'failed').length + asides.reduce((sum, aside) => sum + aside.failed, 0);

    return (
        <Card
            picture={picture === null ? undefined : <SmallPicture endpointId={endpointId} app={app} picture={picture} run={run} />}
            mark={picture === null ? <AppIcon endpointId={endpointId} app={app} size={16} /> : undefined}
            name={names(apps)}
            detail={[t('card.count', { count: actions.length }), ...(others === 0 ? [] : [t('card.others', { count: others })])].join(', ')}
            side={failed === 0 ? undefined : <span className="text-status-error tabular-nums">{t('card.failed', { count: failed })}</span>}
            open={expanded}
            onToggle={onToggle}
        >
            <ActionList steps={steps} actions={actions} first={expanded ? 0 : actions.length - 1} expanded={expanded} />
        </Card>
    );
}

/* The buttons over an agent at work, or nothing while no session is there to press. */
function Controls({ endpointId, chatId, mode, away }: { endpointId: string; chatId: string; mode: ComputerSessionMode; away: boolean }) {
    const { t } = useTranslation('computer');
    const views = useMachineAnswers(endpointId, 'computer.frame');
    // Only here the window can come to the person, and `takeOver` came with the picture. On the screen for agents a button of its own brings it.
    const offersTakeOver = mode !== 'takenOver' && !away && views && isThisMachine(endpointId);
    const press = (action: ComputerControlAction) => () => pressComputer(endpointId, chatId, action);

    return (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {mode === 'running' ? (
                <Button size="xs" variant="secondary" onClick={press('pause')}>
                    {t('indicator.pause')}
                </Button>
            ) : (
                <Button size="xs" variant="primary" onClick={press('resume')}>
                    {t('indicator.resume')}
                </Button>
            )}
            {offersTakeOver && (
                <Button size="xs" variant="secondary" onClick={press('takeOver')}>
                    {t('card.takeOver')}
                </Button>
            )}
            <Button size="xs" variant="danger-outline" onClick={press('stop')}>
                {t('card.stop')}
            </Button>
        </div>
    );
}

/* Where the window stands when the person does not see it there, and the way between that screen and theirs. */
function WindowPlace({ endpointId, chatId, picture }: { endpointId: string; chatId: string; picture: ComputerPicture }) {
    const { t } = useTranslation('computer');
    const offered = useComputer((s) => {
        const screen = s.statuses[endpointId]?.agentScreen;

        return screen?.enabled === true && screen.problem === null;
    });
    const away = picture.agentScreen === true;

    if (!away && !picture.still) {
        return null;
    }

    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{t(away ? 'card.agentScreen' : 'card.still')}</span>
            {away && isThisMachine(endpointId) && (
                <Button size="xs" variant="ghost" onClick={() => pressComputer(endpointId, chatId, 'takeOver')}>
                    {t('card.bringHere')}
                </Button>
            )}
            {!away && offered && (
                <Button size="xs" variant="ghost" onClick={() => pressComputer(endpointId, chatId, 'toAgentScreen')}>
                    {t('card.toAgentScreen')}
                </Button>
            )}
        </div>
    );
}

/* Why the agent waits for an app, and the chat that has it, which opens on a click. */
function HeldApp({ endpointId, app, holder }: { endpointId: string; app: string; holder: { nodeId: string; title: string | null } | null }) {
    const { t } = useTranslation('computer');

    if (holder === null || holder.title === null) {
        return <p>{t('card.heldByOther', { app })}</p>;
    }

    return (
        <p>
            <button type="button" className="font-medium text-text underline underline-offset-2" onClick={() => openReference(endpointId, holder.nodeId)}>
                {holder.title}
            </button>{' '}
            {t('card.heldBy', { app })}
        </p>
    );
}

/*
 * Everything an agent did in the apps of a Mac in one stretch of a turn, with what it said and did besides. The last
 * card of the chat follows its window while it is at work and has the buttons to stop it.
 */
export function ComputerCard({ scopeId: endpointId, chatId, steps, latest, expanded, onToggle }: ToolRunCardProps) {
    const { t } = useTranslation('computer');
    const session = useNodeComputerSession(endpointId, chatId);
    const sessionApp = useComputer((s) => s.statuses[endpointId]?.sessions?.find((entry) => entry.nodeId === chatId)?.app ?? null);
    const place = useComputer((s) => s.statuses[endpointId]?.waitingFor?.find((entry) => entry.nodeId === chatId) ?? null);
    const approval = useNodeComputerApprovals(endpointId, chatId)[0] ?? null;
    const machine = useEndpointLabel(endpointId) ?? localEndpointLabel();
    const views = useMachineAnswers(endpointId, 'computer.frame');

    const run = `${endpointId}\n${chatId}\n${steps[0]?.id ?? ''}`;
    const enlarged = useEnlarged(run);
    const typed = useChatRow(
        chatId,
        useShallow((row) => typedBefore(row, steps[0]?.id))
    );
    const actions = computerActions(steps, typed);
    const last = actions.at(-1);
    const waits = approval !== null || place !== null;
    const atWork = latest && (session !== null || waits || last?.state === 'running');
    // A lock ends the session, so the agent's last answer is what says the card should look at the machine.
    const mayBeLocked = latest && last?.code != null && DESKTOP_GONE.has(last.code);
    const watches = latest && views && !waits && (session !== null || mayBeLocked);
    const picture = useComputerFrame(endpointId, chatId, enlarged ? LARGE_PICTURE_PX : CARD_PICTURE_PX, watches);
    const { frame, video } = picture;
    const locked = mayBeLocked && frame?.locked === true;

    useEffect(() => {
        if (watches && frame !== null && frame.picture !== null && !frame.locked && (video !== null || frame.picture.image !== null)) {
            rememberPicture(run, { frame, video });
        }
    }, [run, watches, frame, video]);

    // The large picture follows this one, and keeps the last of them once the card is gone.
    useEffect(() => {
        if (enlarged && watches && frame !== null && frame.picture !== null) {
            enlargePicture(run, { frame, video });
        }
    }, [run, enlarged, watches, frame, video]);

    // A wait takes the picture away, and the large one must not come back by itself after the answer.
    const closes = latest && waits && enlarged;

    useEffect(() => {
        if (closes) {
            computerPictureDialog.set(null);
        }
    }, [closes]);

    if (!atWork && !locked) {
        return <FinishedRun endpointId={endpointId} run={run} steps={steps} actions={actions} expanded={expanded} onToggle={onToggle} />;
    }

    const lastApp = actions.findLast((action) => action.app !== null)?.app ?? null;
    const app = approval?.app ?? (lastApp !== null && lastApp.bundleId === null && sessionApp?.name === lastApp.name ? sessionApp : (lastApp ?? sessionApp));
    const appName = app?.name ?? t('card.anApp');
    const step =
        last?.state === 'running' ? (
            <span data-find-item={last.id} data-find-field="summary">
                {actionLine(t, last)}
            </span>
        ) : (
            t('card.thinking')
        );
    // A wait folds the actions away, except where a person has them open or find opened them.
    const lists = !waits || expanded;
    const held = waits || locked || session === 'paused' || session === 'takenOver';
    // The one it is at now is in the line of the card. That line says what holds it up instead, so the list has it then.
    const past = last?.state === 'running' && !held ? actions.slice(0, -1) : actions;
    const first = expanded ? 0 : Math.max(0, past.length - TAIL);
    // What the agent said and did besides stands only in an open card, also while the card waits.
    const gathered = steps.some((step) => step.kind === 'aside');

    const { mark, now }: { mark: ReactNode; now: ReactNode } =
        approval !== null
            ? { mark: <Icon icon={CirclePause} size={14} className="text-status-needs-you" />, now: t('card.permission') }
            : place !== null
              ? { mark: <Icon icon={Hourglass} size={14} />, now: t('card.waiting', { app: appName }) }
              : locked
                ? { mark: <Icon icon={Lock} size={14} />, now: t('card.lockedShort') }
                : session === 'paused'
                  ? { mark: <Icon icon={Pause} size={14} />, now: t('indicator.paused') }
                  : session === 'takenOver'
                    ? { mark: <Icon icon={Pause} size={14} />, now: t('indicator.takenOver') }
                    : { mark: <Spinner size={14} className="text-status-running" />, now: step };

    return (
        <Card
            label={t('card.label')}
            picture={views ? <SmallPicture endpointId={endpointId} app={app} picture={watches ? picture : null} run={run} /> : undefined}
            mark={mark}
            name={appName}
            detail={now}
            side={steps[0] !== undefined && <Elapsed since={steps[0].createdAt} />}
            open={expanded}
            onToggle={gathered || (waits ? expanded : past.length > TAIL) ? onToggle : null}
        >
            {place !== null && approval === null && <HeldApp endpointId={endpointId} app={appName} holder={place.holder} />}
            {lists && (
                <>
                    {!locked && session === 'takenOver' && <p>{t('card.takenOver')}</p>}
                    {!views && <p>{t('card.older', { machine })}</p>}
                    {first > 0 && <p className="text-text-faint tabular-nums">{t('card.earlier', { count: first })}</p>}
                    <ActionList steps={steps} actions={past} first={first} expanded={expanded} />
                    {watches && frame?.picture != null && !frame.locked && <WindowPlace endpointId={endpointId} chatId={chatId} picture={frame.picture} />}
                </>
            )}
            {session !== null && <Controls endpointId={endpointId} chatId={chatId} mode={session} away={frame?.picture?.agentScreen === true} />}
        </Card>
    );
}
