import type { ToolRunCardProps, ToolRunStep } from '@adecore/agents-react';
import { Button, Dialog, Icon, Spinner, useTickingText } from '@adecore/ui';
import { formatDuration } from '@adecore/ui/format';
import type { ComputerControlAction, ComputerPicture, ComputerSessionMode } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronRight, CirclePause, Hourglass, Lock, Pause } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { openReference } from '@/chat/referables';
import { appsOf, computerActions, DESKTOP_GONE, type ComputerAction, type ComputerApp } from '@/computer/actions';
import { AppIcon } from '@/computer/AppIcon';
import { useComputer, useNodeComputerApprovals } from '@/computer/computer';
import { useNodeComputerSession } from '@/computer/indicator';
import { rememberPicture, useLastPictures } from '@/computer/last-pictures';
import { pressComputer } from '@/computer/press';
import type { ComputerVerb } from '@/computer/tools';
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

/* The verbs that say what they were aimed at. */
const AIMED = ['open', 'click', 'type', 'key', 'setValue', 'drag', 'menu', 'read'] as const satisfies readonly ComputerVerb[];

/* Refusals with words of their own; every other one only says that it did not work. */
const REASONS = [
    'awaiting-approval',
    'busy',
    'paused',
    'taken-over',
    'stopped',
    'stale-state',
    'desktop-unavailable',
    'desktop-changed',
    'timeout',
    'declined',
    'needs-front',
    'terminal',
    'unknown-app',
    'app-refused'
] as const;

type Reason = (typeof REASONS)[number] | 'other';

function reasonOf(code: string | null): Reason {
    return REASONS.find((reason) => reason === code) ?? 'other';
}

/* What one action reads as: what it does while it runs, what it did, or what it could not do. */
function useActionWords(): (action: ComputerAction) => string {
    const { t } = useTranslation('computer');

    return ({ verb, object, state }) => {
        const tense = state === 'running' ? 'now' : state === 'done' ? 'done' : 'failed';

        const aimed = object === null ? undefined : AIMED.find((candidate) => candidate === verb);

        return aimed === undefined ? t(`card.actions.${verb}.${tense}`) : t(`card.actions.${aimed}.${tense}On`, { object });
    };
}

function ActionLine({ action }: { action: ComputerAction }) {
    const { t } = useTranslation('computer');
    const words = useActionWords()(action);

    if (action.state === 'done' || action.state === 'running') {
        return <li className="wrap-anywhere">{words}</li>;
    }

    return (
        <li className={clsx('wrap-anywhere', action.state === 'failed' && 'text-status-error')}>
            {words}. {t(`card.reasons.${reasonOf(action.code)}`)}
        </li>
    );
}

/* The app an action moved to, when the one before it was in another. */
function switchesTo(actions: readonly ComputerAction[], at: number): ComputerApp | null {
    const app = actions[at]!.app;
    const before = actions.slice(0, at).findLast((action) => action.app !== null)?.app;

    return app !== null && before != null && before.name !== app.name ? app : null;
}

/* The actions from `first` on, with the thoughts between them once the whole run shows. */
function ActionList({ steps, actions, first }: { steps: readonly ToolRunStep[]; actions: readonly ComputerAction[]; first: number }) {
    const { t } = useTranslation('computer');
    const places = new Map(actions.map((action, i) => [action.id, i]));

    return (
        <ul className="flex min-w-0 flex-col">
            {steps.map((step) => {
                const at = places.get(step.id);

                if (at === undefined) {
                    return first === 0 && step.kind === 'thought' && step.text !== '' ? (
                        <li key={step.id} className="line-clamp-2 text-text-faint">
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
    enlarged: boolean;
    onEnlarge(open: boolean): void;
}

/* The place of the window, with the app's own icon where nothing is known of how it looks. */
function SmallPicture({ endpointId, app, picture, enlarged, onEnlarge }: SmallPictureProps) {
    const { t } = useTranslation('computer');
    const title = picture?.frame?.picture?.title ?? t('card.window');

    if (picture === null || picture.frame === null) {
        return (
            <span className="grid h-20 w-32 shrink-0 place-items-center rounded-md bg-surface-sunken">
                <AppIcon endpointId={endpointId} app={app} size={28} />
            </span>
        );
    }

    return (
        <>
            <button
                type="button"
                aria-label={t('card.enlarge')}
                disabled={picture.frame.picture === null}
                className="h-20 w-32 shrink-0 cursor-zoom-in overflow-hidden rounded-md focus-visible:outline-2 focus-visible:outline-accent-on-surface disabled:cursor-default"
                onClick={() => onEnlarge(true)}
            >
                <WindowStage picture={picture} small className="size-full" />
            </button>
            <Dialog.Root open={enlarged} onOpenChange={onEnlarge}>
                <Dialog.Popup className="flex h-[min(860px,calc(100dvh-64px))] w-[min(1320px,calc(100vw-64px))] flex-col overflow-hidden p-0">
                    <Dialog.Title className="shrink-0 truncate border-b border-border px-4 py-3">{title}</Dialog.Title>
                    <WindowStage picture={picture} className="min-h-0 grow" />
                </Dialog.Popup>
            </Dialog.Root>
        </>
    );
}

interface CardProps {
    label?: string;
    picture: ReactNode;
    /* How the agent stands, before the name; nothing once it is done. */
    mark?: ReactNode;
    name: string;
    detail: string;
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
    enlarged: boolean;
    onToggle(): void;
    onEnlarge(open: boolean): void;
}

/* A run that is over: the last picture of its window and the last thing it did, and everything it did behind that. */
function FinishedRun({ endpointId, run, steps, actions, expanded, enlarged, onToggle, onEnlarge }: FinishedRunProps) {
    const { t } = useTranslation('computer');
    const names = useAppNames();
    const picture = useLastPictures((s) => s.byRun[run] ?? null);
    const apps = appsOf(actions);
    // The apps are in the order they were first used, and the run may have ended in an earlier one.
    const lastName = actions.findLast((action) => action.app !== null)?.app?.name;
    const failed = actions.filter((action) => action.state === 'failed').length;

    return (
        <Card
            picture={
                <SmallPicture
                    endpointId={endpointId}
                    app={apps.find(({ name }) => name === lastName) ?? null}
                    picture={picture}
                    enlarged={enlarged}
                    onEnlarge={onEnlarge}
                />
            }
            name={names(apps)}
            detail={t('card.count', { count: actions.length })}
            side={failed === 0 ? undefined : <span className="text-status-error tabular-nums">{t('card.failed', { count: failed })}</span>}
            open={expanded}
            onToggle={onToggle}
        >
            <ActionList steps={steps} actions={actions} first={expanded ? 0 : actions.length - 1} />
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
 * Everything an agent did in the apps of a Mac between two of its replies. The last card of the chat follows
 * its window while it is at work and has the buttons to stop it.
 */
export function ComputerCard({ scopeId: endpointId, chatId, steps, latest, expanded, onToggle }: ToolRunCardProps) {
    const { t } = useTranslation('computer');
    const words = useActionWords();
    const [enlarged, setEnlarged] = useState(false);
    const session = useNodeComputerSession(endpointId, chatId);
    const sessionApp = useComputer((s) => s.statuses[endpointId]?.sessions?.find((entry) => entry.nodeId === chatId)?.app ?? null);
    const place = useComputer((s) => s.statuses[endpointId]?.waitingFor?.find((entry) => entry.nodeId === chatId) ?? null);
    const approval = useNodeComputerApprovals(endpointId, chatId)[0] ?? null;
    const machine = useEndpointLabel(endpointId) ?? localEndpointLabel();
    const views = useMachineAnswers(endpointId, 'computer.frame');

    const run = `${endpointId}\n${chatId}\n${steps[0]?.id ?? ''}`;
    const actions = computerActions(steps);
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

    // A wait takes the picture away, and the large one must not come back by itself after the answer.
    if (latest && waits && enlarged) {
        setEnlarged(false);
    }

    if (!atWork && !locked) {
        return (
            <FinishedRun
                endpointId={endpointId}
                run={run}
                steps={steps}
                actions={actions}
                expanded={expanded}
                enlarged={enlarged}
                onToggle={onToggle}
                onEnlarge={setEnlarged}
            />
        );
    }

    const lastApp = actions.findLast((action) => action.app !== null)?.app ?? null;
    const app = approval?.app ?? (lastApp !== null && lastApp.bundleId === null && sessionApp?.name === lastApp.name ? sessionApp : (lastApp ?? sessionApp));
    const appName = app?.name ?? t('card.anApp');
    const step = last?.state === 'running' ? words(last) : t('card.thinking');
    // The one it is at now is in the line of the card.
    const past = last?.state === 'running' ? actions.slice(0, -1) : actions;
    const first = expanded ? 0 : Math.max(0, past.length - TAIL);

    const { mark, now }: { mark: ReactNode; now: string } =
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
            picture={<SmallPicture endpointId={endpointId} app={app} picture={watches ? picture : null} enlarged={enlarged} onEnlarge={setEnlarged} />}
            mark={mark}
            name={appName}
            detail={now}
            side={steps[0] !== undefined && <Elapsed since={steps[0].createdAt} />}
            open={expanded}
            onToggle={waits || past.length <= TAIL ? null : onToggle}
        >
            {place !== null && approval === null && <HeldApp endpointId={endpointId} app={appName} holder={place.holder} />}
            {!waits && (
                <>
                    {!locked && session === 'takenOver' && <p>{t('card.takenOver')}</p>}
                    {!views && <p>{t('card.older', { machine })}</p>}
                    {first > 0 && <p className="text-text-faint tabular-nums">{t('card.earlier', { count: first })}</p>}
                    <ActionList steps={steps} actions={past} first={first} />
                    {frame?.picture != null && !frame.locked && <WindowPlace endpointId={endpointId} chatId={chatId} picture={frame.picture} />}
                </>
            )}
            {session !== null && <Controls endpointId={endpointId} chatId={chatId} mode={session} away={frame?.picture?.agentScreen === true} />}
        </Card>
    );
}
