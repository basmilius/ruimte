import type { ToolRunCardProps, ToolRunStep } from '@adecore/agents-react';
import { Button, Dialog, Icon, IconButton, useMeasuredWidth, useTickingText } from '@adecore/ui';
import { formatClockDuration } from '@adecore/ui/format';
import type { ComputerControlAction, ComputerPicture, ComputerSessionMode } from '@ruimte/contracts';
import clsx from 'clsx';
import {
    AppWindow,
    Brain,
    ChevronRight,
    Eye,
    Hourglass,
    Keyboard,
    LayoutGrid,
    ListChecks,
    Maximize2,
    MessageSquare,
    MousePointer2,
    Move,
    MoveVertical,
    Pause,
    Play,
    SquareMenu,
    TextCursorInput,
    X,
    type LucideIcon
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { openReference } from '@/chat/referables';
import { appsOf, computerActions, DESKTOP_GONE, type ComputerAction, type ComputerApp } from '@/computer/actions';
import { AppIcon } from '@/computer/AppIcon';
import { useComputer, useNodeComputerApprovals } from '@/computer/computer';
import { useNodeComputerSession } from '@/computer/indicator';
import { pressComputer } from '@/computer/press';
import type { ComputerVerb } from '@/computer/tools';
import { useComputerFrame, type WindowPicture } from '@/computer/use-computer-frame';
import { WindowStage } from '@/computer/WindowStage';
import { localEndpointLabel, useEndpointLabel } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';
import { useMachineAnswers } from '@/transport/features';

/* Below this the window and the list no longer fit side by side, and a whole window is too small to read. */
const SIDE_BY_SIDE_PX = 600;
const WIDE_PICTURE_PX = 1_280;
/* Read at nearly its own size, so all the pixels of a sharp screen. */
const CLOSE_UP_PICTURE_PX = 1_600;
/* The actions that fit beside the window, and below it. */
const TAIL = { wide: 10, narrow: 3 } as const;

const VERB_ICONS: Record<ComputerVerb, LucideIcon> = {
    look: Eye,
    apps: LayoutGrid,
    open: AppWindow,
    click: MousePointer2,
    type: TextCursorInput,
    key: Keyboard,
    setValue: TextCursorInput,
    scroll: MoveVertical,
    drag: Move,
    menu: SquareMenu,
    read: Eye,
    wait: Hourglass,
    fill: ListChecks
};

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

type Tone = 'running' | 'needs-you' | 'idle';

const DOT: Record<Tone, string> = { running: 'bg-status-running', 'needs-you': 'bg-status-needs-you', idle: 'bg-status-idle' };

/* What one action reads as: what it does while it runs, what it did, or what it could not do. */
function useActionWords(): (action: ComputerAction) => string {
    const { t } = useTranslation('computer');

    return ({ verb, object, state }) => {
        const tense = state === 'running' ? 'now' : state === 'done' ? 'done' : 'failed';

        const aimed = object === null ? undefined : AIMED.find((candidate) => candidate === verb);

        return aimed === undefined ? t(`card.actions.${verb}.${tense}`) : t(`card.actions.${aimed}.${tense}On`, { object });
    };
}

function Row({ icon, children }: { icon: LucideIcon; children: ReactNode }) {
    return (
        <li className="flex min-w-0 items-start gap-2 py-1 text-xs text-text-muted">
            <Icon icon={icon} size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{children}</span>
        </li>
    );
}

function ActionRow({ action }: { action: ComputerAction }) {
    const { t } = useTranslation('computer');
    const words = useActionWords()(action);

    if (action.state !== 'failed') {
        return (
            <Row icon={VERB_ICONS[action.verb]}>
                {words}
                {action.state === 'held' && <span className="block text-text-faint">{t(`card.reasons.${reasonOf(action.code)}`)}</span>}
            </Row>
        );
    }

    return (
        <li className="-mx-2 my-0.5 flex min-w-0 items-start gap-2 rounded-md bg-status-error/10 px-2 py-1 text-xs text-text">
            <Icon icon={X} size={14} className="mt-0.5 shrink-0 text-status-error" />
            <span className="min-w-0 break-words">
                {words}
                <span className="block text-status-error">{t(`card.reasons.${reasonOf(action.code)}`)}</span>
            </span>
        </li>
    );
}

/* The app an action moved to, when the one before it was in another. */
function switchesTo(actions: readonly ComputerAction[], at: number): ComputerApp | null {
    const app = actions[at]!.app;
    const before = actions.slice(0, at).findLast((action) => action.app !== null)?.app;

    return app !== null && before != null && before.name !== app.name ? app : null;
}

interface ActionListProps {
    endpointId: string;
    steps: readonly ToolRunStep[];
    actions: readonly ComputerAction[];
    /* How many of the last actions show while the list is closed. */
    tail: number;
    expanded: boolean;
    onToggle: (() => void) | null;
}

function ActionList({ endpointId, steps, actions, tail, expanded, onToggle }: ActionListProps) {
    const { t } = useTranslation('computer');
    const first = expanded ? 0 : Math.max(0, actions.length - tail);
    const places = new Map(actions.map((action, i) => [action.id, i]));

    return (
        <ul className="flex min-w-0 flex-col">
            {onToggle !== null && actions.length > tail && (
                <li>
                    <button
                        type="button"
                        aria-expanded={expanded}
                        className="flex items-center gap-2 py-1 text-xs text-text-muted hover:text-text"
                        onClick={onToggle}
                    >
                        <Icon icon={ChevronRight} size={14} className={clsx('shrink-0', expanded && 'rotate-90')} />
                        {expanded ? t('card.fewer') : t('card.earlier', { count: first })}
                    </button>
                </li>
            )}
            {steps.map((step) => {
                const at = places.get(step.id);

                if (at === undefined) {
                    return expanded && step.kind === 'thought' && step.text !== '' ? (
                        <Row key={step.id} icon={Brain}>
                            <span className="line-clamp-2">{step.text}</span>
                        </Row>
                    ) : null;
                }

                if (at < first) {
                    return null;
                }

                const app = switchesTo(actions, at);

                return [
                    app !== null && (
                        <li key={`${step.id}-app`} className="flex min-w-0 items-center gap-2 py-1 text-xs font-medium text-text">
                            <AppIcon endpointId={endpointId} app={app} size={16} />
                            <span className="truncate">{t('card.switched', { app: app.name })}</span>
                        </li>
                    ),
                    <ActionRow key={step.id} action={actions[at]!} />
                ];
            })}
        </ul>
    );
}

function Elapsed({ since }: { since: number }) {
    const text = useTickingText(() => formatClockDuration(Date.now() - since));

    return <span ref={text} className="shrink-0 text-xs text-text-faint tabular-nums" />;
}

function useUsedWords(): (apps: readonly ComputerApp[]) => string {
    const { t } = useTranslation('computer');

    return ([app, other, ...more]) => {
        if (app === undefined) {
            return t('card.usedNone');
        }

        if (other === undefined) {
            return t('card.usedOne', { app: app.name });
        }

        return more.length === 0 ? t('card.usedTwo', { app: app.name, other: other.name }) : t('card.usedMore', { app: app.name, count: more.length + 1 });
    };
}

/* A run that is over, as one line that opens into everything it did. */
function FinishedRun({ endpointId, steps, actions, expanded, onToggle }: Omit<ActionListProps, 'tail' | 'onToggle'> & { onToggle(): void }) {
    const { t } = useTranslation('computer');
    const words = useActionWords();
    const used = useUsedWords();
    const apps = appsOf(actions);
    const last = actions.at(-1);

    return (
        <div className="overflow-hidden rounded-xl border border-border bg-surface-raised bg-clip-padding">
            <button
                type="button"
                aria-expanded={expanded}
                className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left text-xs hover:bg-surface-hover"
                onClick={onToggle}
            >
                <span className="flex shrink-0 -space-x-1">
                    {(apps.length === 0 ? [null] : apps.slice(0, 3)).map((app) => (
                        <AppIcon key={app?.name ?? ''} endpointId={endpointId} app={app} size={16} />
                    ))}
                </span>
                <span className="min-w-0 grow">
                    <span className="block truncate">
                        <span className="font-medium text-text">{used(apps)}</span>{' '}
                        <span className="text-text-muted">{t('card.count', { count: actions.length })}</span>
                    </span>
                    {last?.state === 'failed' && (
                        <span className="block truncate text-status-error">
                            {words(last)}. {t(`card.reasons.${reasonOf(last.code)}`)}
                        </span>
                    )}
                </span>
                <Icon icon={ChevronRight} size={14} className={clsx('shrink-0 text-text-faint', expanded && 'rotate-90')} />
            </button>
            {expanded && (
                <div className="border-t border-border px-3 py-2">
                    <ActionList endpointId={endpointId} steps={steps} actions={actions} tail={actions.length} expanded onToggle={null} />
                </div>
            )}
        </div>
    );
}

interface ControlsProps {
    endpointId: string;
    chatId: string;
    mode: ComputerSessionMode;
    /* The window stands on the screen for agents, whose own button brings it here. */
    away: boolean;
    narrow: boolean;
}

function Controls({ endpointId, chatId, mode, away, narrow }: ControlsProps) {
    const { t } = useTranslation('computer');
    const views = useMachineAnswers(endpointId, 'computer.frame');
    // Only here the window can come to the person, and `takeOver` came with the picture.
    const offersTakeOver = mode !== 'takenOver' && !away && views && isThisMachine(endpointId);
    const press = (action: ComputerControlAction) => () => pressComputer(endpointId, chatId, action);
    const wide = narrow ? 'grow' : undefined;

    return (
        <div className={clsx('flex shrink-0 items-center gap-1.5', narrow && 'border-t border-border p-2')}>
            {mode === 'running' ? (
                <Button size="sm" variant="secondary" className={wide} onClick={press('pause')}>
                    <Icon icon={Pause} size={14} />
                    {t('indicator.pause')}
                </Button>
            ) : (
                <Button size="sm" variant="primary" className={wide} onClick={press('resume')}>
                    <Icon icon={Play} size={14} />
                    {t('indicator.resume')}
                </Button>
            )}
            {offersTakeOver && (
                <Button size="sm" variant="secondary" className={wide} onClick={press('takeOver')}>
                    {t('card.takeOver')}
                </Button>
            )}
            <Button size="sm" variant="danger-outline" className={wide} onClick={press('stop')}>
                {t('card.stop')}
            </Button>
        </div>
    );
}

/* Where the window stands when the person does not see it there, and the way between that screen and theirs. */
function AgentScreenPlace({ endpointId, chatId, picture }: { endpointId: string; chatId: string; picture: ComputerPicture }) {
    const { t } = useTranslation('computer');
    const offered = useComputer((s) => {
        const screen = s.statuses[endpointId]?.agentScreen;

        return screen?.enabled === true && screen.problem === null;
    });

    if (picture.agentScreen === true) {
        return (
            <>
                <span className="shrink-0 text-text-faint">{t('card.agentScreen')}</span>
                {isThisMachine(endpointId) && (
                    <Button size="sm" variant="ghost" onClick={() => pressComputer(endpointId, chatId, 'takeOver')}>
                        {t('card.bringHere')}
                    </Button>
                )}
            </>
        );
    }

    return offered && picture.still ? (
        <Button size="sm" variant="ghost" onClick={() => pressComputer(endpointId, chatId, 'toAgentScreen')}>
            {t('card.toAgentScreen')}
        </Button>
    ) : null;
}

/* The window under the header, with its title and a larger view of it. */
function WindowPane({
    endpointId,
    chatId,
    picture,
    narrow,
    enlarged,
    onEnlarge
}: {
    endpointId: string;
    chatId: string;
    picture: WindowPicture;
    narrow: boolean;
    enlarged: boolean;
    onEnlarge(open: boolean): void;
}) {
    const { t } = useTranslation('computer');
    const { frame } = picture;
    const title = frame?.picture?.title ?? null;

    return (
        <div className="min-w-0 grow">
            <WindowStage picture={picture} closeUp={narrow} className={narrow ? 'h-52' : 'h-80'} />
            <div className="flex h-9 items-center gap-2 border-t border-border pr-1 pl-3 text-xs text-text-muted">
                <span className="min-w-0 grow truncate">{title}</span>
                {frame?.picture != null && !frame.locked && <AgentScreenPlace endpointId={endpointId} chatId={chatId} picture={frame.picture} />}
                <IconButton icon={Maximize2} label={t('card.enlarge')} size="sm" disabled={frame?.picture == null} onClick={() => onEnlarge(true)} />
            </div>
            <Dialog.Root open={enlarged} onOpenChange={onEnlarge}>
                <Dialog.Popup className="flex h-[min(860px,calc(100dvh-64px))] w-[min(1320px,calc(100vw-64px))] flex-col overflow-hidden p-0">
                    <Dialog.Title className="shrink-0 truncate border-b border-border px-4 py-3">{title ?? t('card.window')}</Dialog.Title>
                    <WindowStage picture={picture} closeUp={false} className="min-h-0 grow" />
                </Dialog.Popup>
            </Dialog.Root>
        </div>
    );
}

/* Why the agent waits for an app, and the chat that has it, which opens on a click. */
function HeldApp({ endpointId, app, holder }: { endpointId: string; app: string; holder: { nodeId: string; title: string | null } | null }) {
    const { t } = useTranslation('computer');

    return (
        <p className="flex items-start gap-2 border-t border-border px-3 py-2.5 text-xs text-text-muted">
            <Icon icon={MessageSquare} size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0">
                {holder === null || holder.title === null ? (
                    t('card.heldByOther', { app })
                ) : (
                    <>
                        <button
                            type="button"
                            className="font-medium text-text underline underline-offset-2"
                            onClick={() => openReference(endpointId, holder.nodeId)}
                        >
                            {holder.title}
                        </button>{' '}
                        {t('card.heldBy', { app })}
                    </>
                )}
            </span>
        </p>
    );
}

/*
 * Everything an agent did in the apps of a Mac between two of its replies. While it is at work the last
 * card of the chat shows its window and how to stop it; every other one is a line.
 */
export function ComputerCard({ scopeId: endpointId, chatId, steps, latest, expanded, onToggle }: ToolRunCardProps) {
    const { t } = useTranslation('computer');
    const words = useActionWords();
    const [measure, width] = useMeasuredWidth();
    const [enlarged, setEnlarged] = useState(false);
    const session = useNodeComputerSession(endpointId, chatId);
    const sessionApp = useComputer((s) => s.statuses[endpointId]?.sessions?.find((entry) => entry.nodeId === chatId)?.app ?? null);
    const place = useComputer((s) => s.statuses[endpointId]?.waitingFor?.find((entry) => entry.nodeId === chatId) ?? null);
    const approval = useNodeComputerApprovals(endpointId, chatId)[0] ?? null;
    const machine = useEndpointLabel(endpointId) ?? localEndpointLabel();
    const views = useMachineAnswers(endpointId, 'computer.frame');

    const actions = computerActions(steps);
    const last = actions.at(-1);
    const narrow = width < SIDE_BY_SIDE_PX;
    const waits = approval !== null || place !== null;
    const atWork = latest && (session !== null || waits || last?.state === 'running');
    // A lock ends the session, so the agent's last answer is what says the card should look at the machine.
    const mayBeLocked = latest && last?.code != null && DESKTOP_GONE.has(last.code);
    const pictureWidth = enlarged || narrow ? CLOSE_UP_PICTURE_PX : WIDE_PICTURE_PX;
    const picture = useComputerFrame(endpointId, chatId, width === 0 ? 0 : pictureWidth, views && !waits && (session !== null || mayBeLocked));
    const { frame } = picture;
    const locked = mayBeLocked && frame?.locked === true;

    if (!atWork && !locked) {
        return (
            <div ref={measure}>
                <FinishedRun endpointId={endpointId} steps={steps} actions={actions} expanded={expanded} onToggle={onToggle} />
            </div>
        );
    }

    const lastApp = actions.findLast((action) => action.app !== null)?.app ?? null;
    const app = approval?.app ?? (lastApp !== null && lastApp.bundleId === null && sessionApp?.name === lastApp.name ? sessionApp : (lastApp ?? sessionApp));
    const appName = app?.name ?? t('card.anApp');
    const tone: Tone = approval !== null ? 'needs-you' : place !== null || locked || (session !== null && session !== 'running') ? 'idle' : 'running';
    const step = last?.state === 'running' ? words(last) : t('card.thinking');
    const now =
        approval !== null
            ? t('card.permission')
            : place !== null
              ? t('card.waiting', { app: appName })
              : locked
                ? t('card.lockedShort')
                : session === 'paused'
                  ? t('indicator.paused')
                  : session === 'takenOver'
                    ? t(narrow ? 'indicator.takenOver' : 'card.takenOver')
                    : step;
    const controls =
        session === null ? null : (
            <Controls endpointId={endpointId} chatId={chatId} mode={session} away={frame?.picture?.agentScreen === true} narrow={narrow} />
        );

    return (
        <div
            ref={measure}
            className="overflow-hidden rounded-xl border border-border bg-surface-raised bg-clip-padding"
            role="group"
            aria-label={t('card.label')}
        >
            <div className="flex min-w-0 items-center gap-2.5 py-2.5 pr-2.5 pl-3">
                <span className="relative shrink-0">
                    <AppIcon endpointId={endpointId} app={app} size={28} />
                    <span className={clsx('absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-surface-raised', DOT[tone])} />
                </span>
                <span className="min-w-0 grow">
                    <span className="block truncate text-sm font-semibold text-text">{appName}</span>
                    <span className="block truncate text-xs text-text-muted" aria-live="polite">
                        {now}
                    </span>
                </span>
                {steps[0] !== undefined && <Elapsed since={steps[0].createdAt} />}
                {!narrow && controls}
            </div>
            {place !== null && approval === null && <HeldApp endpointId={endpointId} app={appName} holder={place.holder} />}
            {!waits && (
                <div className={clsx('flex border-t border-border', narrow ? 'flex-col' : 'items-stretch')}>
                    {views && (session !== null || locked) && (
                        <WindowPane endpointId={endpointId} chatId={chatId} picture={picture} narrow={narrow} enlarged={enlarged} onEnlarge={setEnlarged} />
                    )}
                    <div
                        className={clsx(
                            'min-w-0 overflow-y-auto px-3 py-2',
                            narrow
                                ? 'max-h-80 border-t border-border first:border-t-0'
                                : 'max-h-[356px] w-60 shrink-0 border-l border-border first:w-full first:border-l-0'
                        )}
                    >
                        {!views && <p className="pb-1 text-xs text-text-muted">{t('card.older', { machine })}</p>}
                        <ActionList
                            endpointId={endpointId}
                            steps={steps}
                            actions={actions}
                            tail={narrow ? TAIL.narrow : TAIL.wide}
                            expanded={expanded}
                            onToggle={onToggle}
                        />
                    </div>
                </div>
            )}
            {narrow && controls}
        </div>
    );
}
