import { useChatHost, useChatScope } from '@adecore/agents-react';
import { stopOf, useSubagentSupport, type SubagentStep, type SubagentTrail } from '@adecore/agents-react/chat';
import { modelName } from '@adecore/agents-react/providers';
import { useChats, useProvidersStore } from '@adecore/agents-react/state';
import { Icon, IconButton, messageOf, ScrollArea, Tooltip, useNow } from '@adecore/ui';
import { formatElapsedShort, formatMoment, formatMoney, formatNumber, useFormatLocale } from '@adecore/ui/format';
import type { AgentSpent, AgentUsageResult } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronRight, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChatsById } from '@/chat-offer/chat-chooser';
import { focusChat } from '@/plan/plan-actions';
import { showInChat } from '@/project/sidebar-navigation';
import { useDocument, viewOfNode } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useToasts } from '@/state/toasts';
import { nodesOfView } from '@/state/view-nodes';
import { waitAskLine } from '@/state/wait-ask';
import { foundTextDialog } from '@/surface/found-text';
import { machineTransport, transportFor } from '@/transport';
import { useMachineAnswers } from '@/transport/features';
import { everyAgent, isFinished, isSettled, troubleBelow, type TreeAgent } from './agent-tree';
import { AgentStateMark } from './AgentStateMark';
import { useStateWord } from './state-word';

const MINUTE_MS = 60_000;

const HOUR_MS = 60 * MINUTE_MS;

/* Beyond this a row steps no further in, so a deep tree keeps room for its titles. */
const MAX_INDENT = 4;

const INDENT_PX = 24;

const FINISHED = 'finished';

const NOTHING_ABOVE: SubagentTrail = [];

type Folds = Readonly<Record<string, boolean>>;

interface RowsProps {
    chatId: string;
    agents: readonly TreeAgent[];
    folds: Folds;
    onFolds: (folds: Folds) => void;
    onClose: () => void;
}

/* What the agents used, read each time the list opens and never on a clock. Only the tooltip shows it, so a machine that cannot say goes unmentioned. */
function useSpent(endpointId: string, chatId: string): ReadonlyMap<string, AgentSpent | null> {
    const answers = useMachineAnswers(endpointId, 'agent.usage');
    const [usage, setUsage] = useState<AgentUsageResult | null>(null);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!answers || transport === null) {
            return;
        }

        let left = false;

        transport.request('agent.usage', { nodeId: chatId }).then(
            (result) => !left && setUsage(result),
            (e: unknown) => console.warn('Could not read what the agents of a chat used', e)
        );

        return () => {
            left = true;
        };
    }, [endpointId, chatId, answers]);

    return new Map(usage?.agents.map((agent) => [agent.nodeId, agent.spent]));
}

/* Whole minutes from the first one on, so a row does not count seconds for hours. */
function elapsed(ms: number): string {
    const unit = ms < MINUTE_MS ? 1 : ms < HOUR_MS ? MINUTE_MS : HOUR_MS;

    return formatElapsedShort(Math.floor(ms / unit) * unit);
}

function timeOf(agent: TreeAgent, now: number): string {
    if (agent.state === 'paused') {
        return agent.resumesAt === null ? '' : formatMoment(agent.resumesAt, now);
    }

    if (agent.wait !== null && agent.wait.since > 0 && Number.isFinite(agent.wait.since)) {
        return elapsed(Math.max(0, now - agent.wait.since));
    }

    if (agent.startedAt <= 0 || (isSettled(agent) && agent.endedAt === null)) {
        return '';
    }

    return elapsed(Math.max(0, (agent.endedAt ?? now) - agent.startedAt));
}

function firstLine(text: string | null): string | null {
    return (
        text
            ?.split('\n')
            .map((line) => line.replace(/^[#>*\s-]+/, '').trim())
            .find((line) => line !== '') ?? null
    );
}

/* The agents that still go on or went wrong, and one line at the end that holds the finished ones. */
export function AgentTreeRows({ chatId, agents, folds, onFolds, onClose }: RowsProps) {
    const { t } = useTranslation('shell');
    const { id: endpointId } = useChatScope();
    useFormatLocale();
    const now = useNow(
        1000,
        everyAgent(agents).some((agent) => !isSettled(agent))
    );
    const spent = useSpent(endpointId, chatId);
    const listed = useChatsById();
    const finished = agents.filter(isFinished);
    const rest = agents.filter((agent) => !isFinished(agent));
    const showsFinished = folds[FINISHED] ?? rest.length === 0;
    const stopped = finished.filter(({ state }) => state === 'cancelled').length;

    const words = [
        finished.length > stopped && t('agentTree.finished', { count: finished.length - stopped }),
        stopped > 0 && t('agentTree.stopped', { count: stopped })
    ];

    const fold = (id: string, open: boolean, byItself: boolean): void => {
        const { [id]: _was, ...others } = folds;

        onFolds(open === byItself ? others : { ...others, [id]: open });
    };

    const branch = (agent: TreeAgent, depth: number) => (
        <AgentBranch
            key={agent.id}
            agent={agent}
            above={NOTHING_ABOVE}
            depth={depth}
            now={now}
            chatId={chatId}
            spent={spent}
            listed={listed}
            folds={folds}
            onFold={fold}
            onClose={onClose}
        />
    );

    return (
        <ScrollArea className="max-h-94">
            <ul>
                {rest.map((agent) => branch(agent, 0))}
                {finished.length > 0 && (
                    <li>
                        <button
                            type="button"
                            aria-expanded={showsFinished}
                            className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs text-text-muted hover:bg-surface-hover"
                            onClick={() => fold(FINISHED, !showsFinished, rest.length === 0)}
                        >
                            <Icon icon={ChevronRight} size={14} className={clsx('shrink-0 text-text-faint', showsFinished && 'rotate-90')} />
                            {words.filter(Boolean).join(', ')}
                        </button>
                        {showsFinished && <ul>{finished.map((agent) => branch(agent, 0))}</ul>}
                    </li>
                )}
            </ul>
        </ScrollArea>
    );
}

interface BranchProps {
    agent: TreeAgent;
    /* The agents of the CLI it stands under, down from the chat whose conversation they are read in. */
    above: SubagentTrail;
    depth: number;
    now: number;
    chatId: string;
    spent: ReadonlyMap<string, AgentSpent | null>;
    listed: ReturnType<typeof useChatsById>;
    folds: Folds;
    onFold: (id: string, open: boolean, byItself: boolean) => void;
    onClose: () => void;
}

function AgentBranch(props: BranchProps) {
    const { agent, above, depth, folds } = props;
    const trouble = troubleBelow(agent);
    const open = agent.agents.length > 0 && (folds[agent.id] ?? trouble !== null);

    return (
        <li>
            <AgentLine {...props} open={open} trouble={open ? null : trouble} opensByItself={trouble !== null} />
            {open && (
                <ul>
                    {agent.agents.map((child) => (
                        <AgentBranch
                            key={child.id}
                            {...props}
                            agent={child}
                            above={agent.ownChat ? NOTHING_ABOVE : [...above, stepOf(agent)]}
                            depth={depth + 1}
                        />
                    ))}
                </ul>
            )}
        </li>
    );
}

function AgentLine({
    agent,
    above,
    depth,
    now,
    chatId,
    spent,
    listed: chats,
    onFold,
    onClose,
    open,
    trouble,
    opensByItself
}: BranchProps & { open: boolean; trouble: TreeAgent | null; opensByItself: boolean }) {
    const { t } = useTranslation(['shell', 'agent-chat', 'canvas']);
    const stateWord = useStateWord();
    const listed = chats.get(agent.id);
    const title = listed?.title || agent.title || t('agentTree.untitled');
    const opens = useOpenAgent(agent, above, chatId, listed !== undefined);
    const spentHint = useSpentHint(agent, spent.get(agent.id));
    const titleText = useRef<HTMLSpanElement>(null);
    const [titleCut, setTitleCut] = useState(false);
    const branches = agent.agents.length > 0;
    const below = everyAgent(agent.agents).length;
    const state = trouble === null || agent.state === 'waiting' ? agent.state : trouble.state;
    const time = timeOf(agent, now);
    const stop = useStopOf(agent);
    const inset = Math.min(depth, MAX_INDENT) * INDENT_PX;

    const reason =
        agent.wait !== null
            ? agent.wait.ask === null
                ? t('canvas:status.needs-you')
                : waitAskLine(agent.wait.ask)
            : agent.state === 'failed'
              ? (firstLine(agent.failure) ?? t('attention.failedTurn'))
              : null;

    const body = (
        <>
            <AgentStateMark state={state} wait={agent.wait ?? trouble?.wait ?? null} className={clsx(reason !== null && 'mt-1 self-start')} />
            <span className="flex min-w-0 grow flex-col">
                <span className="flex min-w-0 items-baseline gap-1.5">
                    <span ref={titleText} className="truncate text-sm text-text">
                        {title}
                    </span>
                    {branches && !open && <span className="sr-only">, {t('agent-chat:activity.subagents', { count: below })}</span>}
                    <span className="sr-only">, {stateWord(state)}</span>
                </span>
                {reason !== null && <span className="truncate text-xs text-text-muted">{reason}</span>}
            </span>
        </>
    );

    // Stretched over the whole row, so a click beside the title opens the agent as well.
    const row = {
        className:
            'flex min-h-9 min-w-0 grow items-center gap-2.5 py-1.5 text-left after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-1 focus-visible:after:outline-accent-on-surface',
        style: { paddingLeft: 10 + inset }
    };

    const line =
        opens === null ? (
            <div {...row}>{body}</div>
        ) : (
            <button
                type="button"
                {...row}
                onClick={() => {
                    onClose();
                    opens();
                }}
            >
                {body}
            </button>
        );

    const hint = (
        <>
            {titleCut && <span className="block">{title}</span>}
            {spentHint}
        </>
    );

    // Only a row somebody points at has a tooltip to fill, so the title is measured then.
    const measureTitle = (): void => {
        const element = titleText.current;

        setTitleCut(element !== null && element.scrollWidth > element.clientWidth);
    };

    // The count and the stop are buttons of their own beside the line and after it, so they lie over its stretch: a button cannot hold another.
    return (
        <div
            // The stop button takes the place of the time, and would cover the title in a row without one.
            className={clsx('group relative flex items-center rounded-md hover:bg-surface-hover', time === '' && stop !== null ? 'pr-9' : 'pr-2.5')}
            onPointerEnter={measureTitle}
            onFocus={measureTitle}
        >
            <Tooltip label={hint} disabled={!titleCut && spentHint === null}>
                {line}
            </Tooltip>
            {branches && (
                <button
                    type="button"
                    aria-expanded={open}
                    aria-label={t('agentTree.branch', { title })}
                    className={clsx(
                        'group/count relative ml-2 grid h-6 min-w-6 shrink-0 place-items-center rounded-md focus-visible:-outline-offset-1',
                        reason !== null && 'mt-1.25 self-start'
                    )}
                    onClick={() => onFold(agent.id, !open, opensByItself)}
                >
                    <span className="flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-md bg-text/9 px-1 text-2xs text-text-muted tabular-nums group-hover/count:bg-text/16 group-hover/count:text-text">
                        {!open && <span className="pl-0.5 font-medium text-text">+{formatNumber(below)}</span>}
                        <Icon icon={ChevronRight} size={12} className={clsx(open && 'rotate-90')} />
                    </span>
                </button>
            )}
            {time !== '' && (
                <span
                    className={clsx(
                        'ml-2.5 shrink-0 text-xs text-text-faint tabular-nums',
                        reason !== null && 'mt-1.75 self-start',
                        stop !== null && 'group-hover:invisible group-has-focus-visible:invisible pointer-coarse:invisible'
                    )}
                >
                    {time}
                </span>
            )}
            {stop !== null && <StopAgent agent={agent} stop={stop} title={title} onClose={onClose} />}
        </div>
    );
}

/* The model and the cost of an agent, for the tooltip of its row; null when neither is known. */
function useSpentHint(agent: TreeAgent, spent: AgentSpent | null | undefined): string | null {
    const { t } = useTranslation('shell');
    const slug = agent.model ?? spent?.models[0];
    const models = useProvidersStore((state) => state.byScope[agent.machine]?.providers.find(({ kind }) => kind === agent.provider)?.models);
    const model = slug === undefined || slug === null ? null : modelName(slug, models);

    if (spent === undefined) {
        return model;
    }

    if (spent === null || spent.costUsd === null) {
        return [model, t(spent === null ? 'agentTree.costUnknown' : 'agentTree.noPrice')].filter(Boolean).join(' · ');
    }

    const amount = formatMoney(spent.costUsd, 'USD', spent.costUsd !== 0 && spent.costUsd < 0.01 ? 4 : undefined);

    return [model, t(spent.partial ? 'agentTree.costFrom' : 'agentTree.cost', { amount })].filter(Boolean).join(' · ');
}

/* One the CLI runs itself goes by the call that started it. */
function stepOf(agent: TreeAgent): SubagentStep {
    return { toolUseId: agent.id, description: agent.title };
}

/* The chat of an agent where it stands, a hidden one over the window; for one that was cleaned up, the result it left. */
function useOpenAgent(agent: TreeAgent, above: SubagentTrail, chatId: string, listed: boolean): (() => void) | null {
    const placed = useDocument((state) => viewOfNode(state.views, nodesOfView, agent.id) !== null);
    const refused = useSubagentSupport((state) => state.unsupported[agent.openerMachine] === true);
    const { task, call } = agent;

    if (!agent.ownChat) {
        if (call === null || (refused && call.native === undefined)) {
            return null;
        }

        return () => {
            showInChat(agent.openerMachine, agent.openedBy, [...above, stepOf(agent)]);

            if (agent.openedBy !== chatId) {
                focusChat(agent.openedBy);
            }
        };
    }

    if (listed || placed) {
        return () => focusChat(agent.id);
    }

    // A task that is done may be listed without its result, which the dialog then asks for.
    if (task === null || (task.result === null && task.status !== 'done')) {
        return null;
    }

    return () => foundTextDialog.set({ kind: 'result', endpointId: agent.openerMachine, taskId: task.id });
}

interface AgentStop {
    kind: NonNullable<ReturnType<typeof stopOf>>;
    toolUseId: string;
}

/* What a stop of this agent goes by; null for one that settled and one nothing can stop now. */
function useStopOf(agent: TreeAgent): AgentStop | null {
    const { call, openedBy, openerMachine } = agent;
    const turnRunning = useChats((state) => (state.statusByKey[endpointKey(openerMachine, openedBy)]?.info.activeTurnId ?? null) !== null);
    const kind = call === null || isSettled(agent) ? null : stopOf(call, turnRunning);

    return call === null || kind === null ? null : { kind, toolUseId: call.toolUseId };
}

function StopAgent({ agent, stop, title, onClose }: { agent: TreeAgent; stop: AgentStop; title: string; onClose: () => void }) {
    const { t } = useTranslation('shell');
    const host = useChatHost();
    const { openedBy, openerMachine, machine } = agent;

    const send = (): void => {
        // Straight to the machine of the chat that started it: the action finds a chat's machine by its node, which a hidden one has not.
        machineTransport(openerMachine)
            .request('chat.stopSubagent', { chatId: openedBy, toolUseId: stop.toolUseId, ...(stop.kind === 'task' ? { childId: agent.id } : {}) })
            .catch((e: unknown) => {
                useToasts.getState().show({ kind: 'error', title: t('agentTree.stopFailed', { title }), description: messageOf(e) });
            });
    };

    const run = (): void => {
        if (stop.kind === 'task') {
            // A popup lies over every dialog, so the open list would cover the question.
            onClose();
            host.confirm.stopTask(machine, agent.id, title, send);

            return;
        }

        send();
    };

    return (
        <span className="absolute top-1.5 right-1.5 grid size-6 place-items-center opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 pointer-coarse:opacity-100">
            <IconButton icon={Square} size="xs" label={t('agentTree.stop', { title })} onClick={run} />
        </span>
    );
}
