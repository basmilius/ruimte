import { ChatScopeContext, useChatHost, useChatScope } from '@adecore/agents-react';
import { statusWordOf, stopOf, subagentTitle, useChatActions } from '@adecore/agents-react/chat';
import { StatusIcon } from '@adecore/agents-react/chat/ui';
import { AgentModelLabel, modelName } from '@adecore/agents-react/providers';
import { useChatRow } from '@adecore/agents-react/state';
import { CloseButton, Dialog, ErrorBoundary, IconButton, messageOf, ScrollArea, Tooltip } from '@adecore/ui';
import { formatMoney, formatTokens, useFormatLocale } from '@adecore/ui/format';
import { activeSubagents, taskIdOfRow, type AgentUsageResult, type ChatSubagentItem, type ChatSubagentSummary } from '@ruimte/contracts';
import clsx from 'clsx';
import { RefreshCw, Square } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { waitAskLine } from '@/attention/wait-ask';
import { useChatsById } from '@/chat-offer/chat-chooser';
import { foundTextDialog } from '@/palette/found-text';
import { focusChat } from '@/plan/plan-actions';
import { activeSteps, activeStepsLabel, planCounter } from '@/plan/plan-view';
import { usePlans } from '@/plan/plans';
import { showInChat } from '@/project/sidebar-navigation';
import { agentNode, useAgentStores, type AgentStores } from '@/sidebar/agent-node';
import { AgentMarks } from '@/sidebar/AgentRow';
import { nodeWork } from '@/state/agent-work';
import { useDocument, viewOfNode } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey, endpointOfNodeIn } from '@/state/keys';
import { nodeStop } from '@/state/node-stop';
import { nodeStatus } from '@/state/sessions';
import { useToasts } from '@/state/toasts';
import { nodesOfView } from '@/state/view-nodes';
import { agentTreeDialog } from '@/surface/agent-tree-dialog';
import type { SidebarNode } from '@/surface/sidebar-rows';
import { transportFor } from '@/transport';
import { useMachineAnswers } from '@/transport/features';
import { chatScopeOf } from '@/workspace/chat-scope';
import { agentTree, treeTotal, type TreeAgent } from './agent-tree';

const COLUMNS = 'grid min-w-0 grow grid-cols-[minmax(0,1fr)_7rem_6rem] items-center gap-3 md:grid-cols-[minmax(0,5fr)_minmax(0,2fr)_minmax(0,4fr)_7rem_6rem]';

/* Beyond this a row steps no further in, so a deep tree keeps room for its titles. */
const MAX_INDENT = 6;
const INDENT_PX = 16;

function money(amount: number): string {
    return formatMoney(amount, 'USD', amount !== 0 && amount < 0.01 ? 4 : undefined);
}

/* What the agents of one chat used, read when the dialog opens and when a person asks again, never on a clock. */
function useAgentUsage(endpointId: string, chatId: string) {
    const answers = useMachineAnswers(endpointId, 'agent.usage');
    const [attempt, setAttempt] = useState(0);
    const [usage, setUsage] = useState<AgentUsageResult | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [settled, setSettled] = useState(-1);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!answers || transport === null) {
            return;
        }

        let left = false;
        const answered = (run: () => void): void => {
            if (!left) {
                run();
                setSettled(attempt);
            }
        };

        transport.request('agent.usage', { nodeId: chatId }).then(
            (result) =>
                answered(() => {
                    setUsage(result);
                    setFailure(null);
                }),
            (e: unknown) => answered(() => setFailure(messageOf(e)))
        );

        return () => {
            left = true;
        };
    }, [endpointId, chatId, answers, attempt]);

    return { answers, usage, failure, loading: answers && settled !== attempt, refresh: () => setAttempt((count) => count + 1) };
}

/* The agents of a chat, the ones they started under them, and what each used. */
export function AgentTree() {
    const { t } = useTranslation('shell');
    const requested = agentTreeDialog.useRequest();
    // The last one asked for, so its rows stay drawn while the dialog closes.
    const [shown, setShown] = useState(requested);

    if (requested !== null && requested !== shown) {
        setShown(requested);
    }

    // The agents of one project are none of the next one's.
    useEffect(() => () => agentTreeDialog.set(null), []);

    return (
        <Dialog.Root open={requested !== null} onOpenChange={(next) => !next && agentTreeDialog.set(null)}>
            <Dialog.Popup className="flex max-h-[min(760px,calc(100dvh-80px))] w-[min(1040px,94vw)] flex-col overflow-hidden p-0">
                {shown !== null && (
                    <ErrorBoundary label={t('agentTree.failedToDraw')} resetKeys={[shown]}>
                        <ChatScopeContext.Provider value={chatScopeOf(shown.endpointId)}>
                            <TreeBody key={endpointKey(shown.endpointId, shown.chatId)} endpointId={shown.endpointId} chatId={shown.chatId} />
                        </ChatScopeContext.Provider>
                    </ErrorBoundary>
                )}
            </Dialog.Popup>
        </Dialog.Root>
    );
}

function TreeBody({ endpointId, chatId }: { endpointId: string; chatId: string }) {
    const { t } = useTranslation(['shell', 'common']);
    useFormatLocale();
    const stores = useAgentStores();
    const endpoints = useEndpoints((state) => state.endpoints);
    const chatsById = useChatsById();
    const { answers, usage, failure, loading, refresh } = useAgentUsage(endpointId, chatId);
    const tasks = stores.tasks[endpointId];
    const agents = agentTree(chatId, tasks, usage);
    const total = treeTotal(agents);

    const rows = agents.map((agent) => {
        const node = rowNode(
            agent,
            chatsById.get(agent.id)?.title,
            stores,
            endpointId,
            endpointOfNodeIn(endpoints, { machine: agent.task?.machine }, endpointId)
        );

        return { agent, node, own: ownSubagents(node, stores) };
    });

    const count = rows.reduce((sum, { own }) => sum + own.length, rows.length - 1);
    const chatTitle = chatsById.get(chatId)?.title || t('agentTree.untitledChat');

    return (
        <>
            <header className="flex shrink-0 items-center gap-2 border-b border-border py-2 pr-2 pl-4">
                <div className="min-w-0 grow">
                    <Dialog.Title className="truncate">{t('agentTree.title', { chat: chatTitle })}</Dialog.Title>
                    <p role="status" className="truncate text-xs text-text-muted tabular-nums">
                        {[t('agentTree.count', { count }), ...summaryOf(total, loading, t)].join(' · ')}
                    </p>
                </div>
                {answers && <IconButton icon={RefreshCw} label={t('agentTree.refresh')} disabled={loading} onClick={refresh} />}
                <CloseButton label={t('common:action.close')} onClick={() => agentTreeDialog.set(null)} />
            </header>
            {failure !== null && (
                <p role="alert" className="shrink-0 border-b border-border px-4 py-2 text-sm text-status-error">
                    {t('agentTree.failed')}: {failure}
                </p>
            )}
            <div aria-hidden="true" className="flex shrink-0 px-4 pt-2 pb-1 text-xs text-text-faint">
                <div className={COLUMNS}>
                    <span>{t('agentTree.columns.agent')}</span>
                    <span className="hidden md:block">{t('agentTree.columns.model')}</span>
                    <span className="hidden md:block">{t('agentTree.columns.now')}</span>
                    <span className="text-right">{t('agentTree.columns.cost')}</span>
                    <span>{t('agentTree.columns.status')}</span>
                </div>
                <span className="w-7 shrink-0" />
            </div>
            <ScrollArea className="min-h-0" viewportClassName="px-2 pb-2">
                <ul>
                    {rows.map(({ agent, node, own }) => (
                        <AgentLines key={agent.id} agent={agent} node={node} own={own} rootId={chatId} endpointId={endpointId} stores={stores} />
                    ))}
                </ul>
                {count === 0 && !loading && <p className="px-2 py-3 text-sm text-text-muted">{t('agentTree.none')}</p>}
            </ScrollArea>
            <footer className="shrink-0 space-y-1 border-t border-border px-4 py-2 text-xs text-text-faint">
                <p>{t(answers ? 'agentTree.estimate' : 'agentTree.older')}</p>
                {total?.shared === true && <p>{t('agentTree.shared')}</p>}
            </footer>
        </>
    );
}

type Translate = ReturnType<typeof useTranslation<['shell', 'common']>>['t'];

/* The total and what it leaves out, so it never reads as complete when it is not. */
function summaryOf(total: ReturnType<typeof treeTotal>, loading: boolean, t: Translate): string[] {
    if (total === null) {
        return loading ? [t('agentTree.loading')] : [];
    }

    const amount =
        total.costUsd === null
            ? t('agentTree.tokens', { tokens: formatTokens(total.tokens) })
            : t(total.partial ? 'agentTree.costFrom' : 'agentTree.cost', { amount: money(total.costUsd) });

    return [
        amount,
        ...(total.unpriced > 0 ? [t('agentTree.unpriced', { count: total.unpriced })] : []),
        ...(total.unknown > 0 ? [t('agentTree.unknownCost', { count: total.unknown })] : [])
    ];
}

/* The agent as every list draws it, from what the machine it runs on says of it. */
function rowNode(agent: TreeAgent, title: string | undefined, stores: AgentStores, endpointId: string, machine: string): SidebarNode {
    const { sessions, chats, tasks } = stores;
    const kind = sessions[endpointKey(machine, agent.id)] !== undefined && chats[endpointKey(machine, agent.id)] === undefined ? 'terminal' : 'chat';
    const node = { id: agent.id, kind, ...(agent.task?.machine === undefined ? {} : { machine: agent.task.machine }) } as const;
    const info = chats[endpointKey(machine, agent.id)]?.info;

    return agentNode(
        { ...node, title: title || agent.task?.title || agent.title, provider: info?.provider ?? sessions[endpointKey(machine, agent.id)]?.agent?.kind },
        {
            status: nodeStatus(node, sessions, chats, endpointId) ?? null,
            stop: nodeStop(node, chats, endpointId),
            work: nodeWork(node, sessions, chats, endpointId, tasks[machine])
        },
        stores,
        endpointId,
        machine
    );
}

/* The sub-agents the CLI of a chat runs itself, which have no chat of their own and stand in its cost. */
function ownSubagents(node: SidebarNode, { chats }: AgentStores): ChatSubagentSummary[] {
    const subagents = chats[endpointKey(node.endpointId ?? '', node.id)]?.info.subagents ?? [];

    return subagents.filter((subagent) => subagent.childId === undefined && taskIdOfRow(subagent) === null) as ChatSubagentSummary[];
}

function AgentLines({
    agent,
    node,
    own,
    rootId,
    endpointId,
    stores
}: {
    agent: TreeAgent;
    node: SidebarNode;
    own: readonly ChatSubagentSummary[];
    rootId: string;
    endpointId: string;
    stores: AgentStores;
}) {
    const { t } = useTranslation(['shell', 'common']);
    const root = agent.id === rootId;
    const machine = node.endpointId ?? endpointId;
    const title = root ? t('agentTree.thisChat') : node.title || t(`nodeKinds.${node.kind}`);
    const now = useNowLine(agent, node);
    const open = useOpenAgent(agent, endpointId);
    const items = useRootItems(rootId);

    return (
        <>
            <TreeLine
                depth={agent.depth}
                title={title}
                model={<AgentModel agent={agent} node={node} stores={stores} />}
                now={now}
                cost={<AgentCost agent={agent} remote={machine !== endpointId} />}
                status={<AgentMarks node={node} endpointId={endpointId} />}
                open={open?.run}
                openLabel={open?.reads === 'result' ? t('agentTree.openResult', { title }) : undefined}
                stop={root ? null : <StopAgent chatId={rootId} item={items.find((item) => item.childId === agent.id)} />}
            />
            {own.map((subagent) => {
                const name = subagent.title || t('agentTree.columns.agent');
                const word = statusWordOf(subagent, null);

                return (
                    <TreeLine
                        key={subagent.toolUseId}
                        depth={agent.depth + ownDepth(subagent, own)}
                        title={name}
                        model={null}
                        now={null}
                        cost={
                            <Tooltip label={t('agentTree.ownSubagent')}>
                                <span className="text-text-faint">{t('agentTree.withChat')}</span>
                            </Tooltip>
                        }
                        status={
                            <>
                                <StatusIcon word={word} />
                                <span className="sr-only">{t(`common:status.${word}`)}</span>
                            </>
                        }
                        open={() => {
                            agentTreeDialog.set(null);
                            showInChat(machine, agent.id, { toolUseId: subagent.toolUseId, description: subagent.title });
                            focusChat(agent.id);
                        }}
                        stop={root ? <StopAgent chatId={rootId} item={items.find((item) => item.toolUseId === subagent.toolUseId)} /> : null}
                    />
                );
            })}
        </>
    );
}

function ownDepth(subagent: ChatSubagentSummary, own: readonly ChatSubagentSummary[]): number {
    const seen = new Set<string>();
    let depth = 1;

    for (let at = subagent.parentToolUseId; at !== undefined && !seen.has(at); depth++) {
        const above = own.find((candidate) => candidate.toolUseId === at);

        if (above === undefined) {
            break;
        }

        seen.add(at);
        at = above.parentToolUseId;
    }

    return depth;
}

function TreeLine({
    depth,
    title,
    model,
    now,
    cost,
    status,
    open,
    openLabel,
    stop
}: {
    depth: number;
    title: string;
    model: ReactNode;
    now: string | null;
    cost: ReactNode;
    status: ReactNode;
    open: (() => void) | undefined;
    openLabel?: string;
    stop: ReactNode;
}) {
    const cells = (
        <>
            <span className="truncate text-sm text-text" style={{ paddingLeft: Math.min(depth, MAX_INDENT) * INDENT_PX }}>
                {title}
            </span>
            <span className="hidden min-w-0 text-xs text-text-muted md:block">{model}</span>
            <span className="hidden truncate text-xs text-text-muted md:block">{now}</span>
            <span className="truncate text-right text-xs text-text-muted tabular-nums">{cost}</span>
            <span className="flex min-w-0 items-center gap-1.5">{status}</span>
        </>
    );

    // The stop is a button of its own beside the line, since a button cannot hold another.
    return (
        <li aria-level={depth + 1} className={clsx('flex items-center rounded-md', open && 'hover:bg-surface-hover')}>
            {open === undefined ? (
                <div className={clsx(COLUMNS, 'min-h-9 px-2 py-1.5')}>{cells}</div>
            ) : (
                <button type="button" aria-label={openLabel} className={clsx(COLUMNS, 'min-h-9 rounded-md px-2 py-1.5 text-left')} onClick={open}>
                    {cells}
                </button>
            )}
            <span className="grid w-7 shrink-0 place-items-center">{stop}</span>
        </li>
    );
}

function AgentModel({ agent, node, stores }: { agent: TreeAgent; node: SidebarNode; stores: AgentStores }) {
    const info = stores.chats[endpointKey(node.endpointId ?? '', node.id)]?.info;

    if (node.provider !== null) {
        return <AgentModelLabel provider={node.provider} model={info?.model ?? info?.selection.model} scopeId={node.endpointId} />;
    }

    // A chat that is gone only says which models it was counted for.
    const model = agent.spent?.models[0];

    return model === undefined ? null : <span className="block truncate">{modelName(model, undefined)}</span>;
}

function AgentCost({ agent: { spent }, remote }: { agent: TreeAgent; remote: boolean }) {
    const { t } = useTranslation('shell');

    if (spent === undefined) {
        return null;
    }

    if (spent === null) {
        return (
            <Tooltip label={t(remote ? 'agentTree.otherMachine' : 'agentTree.noUsage')}>
                <span className="text-text-faint">{t('agentTree.unknown')}</span>
            </Tooltip>
        );
    }

    const { costUsd, partial, shared } = spent;
    const tokens = t('agentTree.tokens', { tokens: formatTokens(spent.tokens) });

    if (costUsd === null) {
        return (
            <Tooltip label={t('agentTree.noPrice')}>
                <span>{tokens}</span>
            </Tooltip>
        );
    }

    const notes = [`${tokens}.`, t('agentTree.estimate'), partial && t('agentTree.partPriced'), shared === true && t('agentTree.shared')];

    return (
        <Tooltip label={notes.filter(Boolean).join(' ')}>
            <span>{t(partial ? 'agentTree.costFrom' : 'agentTree.cost', { amount: money(costUsd) })}</span>
        </Tooltip>
    );
}

/* What an agent does now, as far as anything says so without opening its chat, or what came of its task. */
function useNowLine(agent: TreeAgent, node: SidebarNode): string | null {
    const { t } = useTranslation('shell');
    const plans = usePlans((state) => state.byChat[endpointKey(node.endpointId ?? '', node.id)]);
    const plan = plans?.find((candidate) => activeSteps(candidate).length > 0);

    if (node.wait?.ask) {
        return waitAskLine(node.wait.ask);
    }

    if (node.work != null && plan !== undefined) {
        return t('agentTree.step', { done: planCounter(plan), step: activeStepsLabel(activeSteps(plan)) });
    }

    if (node.stop?.state === 'failed') {
        return t('attention.failedTurn');
    }

    return node.work == null ? firstLine(agent.task?.result?.text) : null;
}

function firstLine(text: string | undefined): string | null {
    return (
        text
            ?.split('\n')
            .map((line) => line.replace(/^[#>*\s-]+/, '').trim())
            .find((line) => line !== '') ?? null
    );
}

/* The chat of an agent where it stands, a hidden one over the window; for one that was cleaned up, the result it left. */
function useOpenAgent({ id, task }: TreeAgent, endpointId: string): { run: () => void; reads: 'chat' | 'result' } | null {
    const hidden = useChatsById().has(id);
    const placed = useDocument((state) => viewOfNode(state.views, nodesOfView, id) !== null);

    if (hidden || placed) {
        return {
            reads: 'chat',
            run: () => {
                agentTreeDialog.set(null);
                focusChat(id);
            }
        };
    }

    if (task?.result == null) {
        return null;
    }

    return {
        reads: 'result',
        run: () => {
            agentTreeDialog.set(null);
            foundTextDialog.set({ kind: 'result', endpointId, taskId: task.id });
        }
    };
}

/* The rows of the chat's own thread, which hold what stopping an agent needs. */
function useRootItems(chatId: string): ChatSubagentItem[] {
    const order = useChatRow(chatId, (row) => row?.order);
    const before = useChatRow(chatId, (row) => row?.subagentsBefore);
    const structure = useChatRow(chatId, (row) => row?.structure);

    return structure === undefined ? [] : activeSubagents([...(before ?? []), ...(order ?? [])].flatMap((id) => structure[id] ?? []));
}

function StopAgent({ chatId, item }: { chatId: string; item: ChatSubagentItem | undefined }) {
    const { t } = useTranslation('shell');
    const host = useChatHost();
    const { stopSubagent } = useChatActions();
    const { id: endpointId } = useChatScope();
    const turnRunning = useChatRow(chatId, (row) => (row?.info.activeTurnId ?? null) !== null);
    const stop = item === undefined ? null : stopOf(item, turnRunning);

    if (item === undefined || stop === null) {
        return null;
    }

    const title = subagentTitle(item);

    const send = (): void => {
        stopSubagent(chatId, item.toolUseId).catch((e: unknown) => {
            useToasts.getState().show({ kind: 'error', title: t('agentTree.stopFailed', { title }), description: messageOf(e) });
        });
    };

    const run = (): void => {
        if (stop === 'task' && item.childId !== undefined) {
            host.confirm.stopTask(endpointId, item.childId, title, send);

            return;
        }

        send();
    };

    return <IconButton icon={Square} size="xs" label={t('agentTree.stop', { title })} onClick={run} />;
}
