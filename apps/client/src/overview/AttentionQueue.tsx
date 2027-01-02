import { ChatScopeContext } from '@adecore/agents-react';
import { Button, Dialog, IconButton, ScrollArea, Segmented } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useAskingNode } from '@/attention/asking-node';
import { WaitingPrompt } from '@/attention/NeedsYouCard';
import { closeAttentionQueue, setQueueScope, useAttentionQueue, type QueueScope } from '@/attention/queue';
import { openSidebarTarget } from '@/project/sidebar-navigation';
import { revealNode } from '@/project/views';
import { HeldRoutines } from '@/routines/HeldRoutines';
import { useActiveProject } from '@/sidebar/active-project';
import { useAgentStores } from '@/sidebar/agent-node';
import { AgentMarks, AgentTitle, ICON_SLOT, RowIcon } from '@/sidebar/AgentRow';
import { IncompleteSources } from '@/sidebar/IncompleteSources';
import { useSidebarGroups } from '@/sidebar/sidebar-groups';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { projectNodes } from '@/state/view-nodes';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { describedByAlerts } from '@/surface/sidebar-rows';
import { useMediaQuery } from '@/surface/useMediaQuery';
import { chatScopeOf } from '@/workspace/chat-scope';
import { QUEUE_GROUPS, queueEntries, type QueueEntry, type QueueGroup, type QueueProject } from './queue-entries';

/* How many rows a group shows before a person asks for the rest. */
const GROUP_ROWS = 8;

const NOTHING_EXPANDED: ReadonlySet<string> = new Set();

/* The groups whose rows are done or stand still until somebody looks at them. */
const LEFT: readonly QueueGroup[] = ['waiting', 'failed', 'finished'];

/* What a routine that runs a command or a launch says: it has no chat to read or to answer. */
function RunDetail({ title, error, onOpen }: { title: string; error: string | null; onOpen(): void }) {
    const { t } = useTranslation('shell');

    return (
        <div className="space-y-3 p-3">
            <h3 className="min-w-0 break-words text-sm font-medium text-text">{title}</h3>
            {error !== null && <p className="break-words text-sm text-text-muted">{error}</p>}
            <Button onClick={onOpen}>{t('attention.openRoutine')}</Button>
        </div>
    );
}

function EntryDetail({ entry, onOpen, onFocusEmpty, onSent }: { entry: QueueEntry; onOpen: (() => void) | undefined; onFocusEmpty(): void; onSent(): void }) {
    const { node, group } = entry;
    const machine = node.endpointId ?? entry.endpointId;
    const waits = group === 'waiting';
    const child = useAskingNode(machine, node);
    const asking = waits ? child : { endpointId: machine, node };

    if (node.run?.answers === false) {
        return <RunDetail title={node.title} error={node.run.error} onOpen={() => onOpen?.()} />;
    }

    return (
        <ChatScopeContext.Provider value={chatScopeOf(asking.endpointId)}>
            <WaitingPrompt
                key={endpointKey(asking.endpointId, asking.node.id)}
                endpointId={asking.endpointId}
                node={asking.node}
                onOpen={onOpen}
                onFocusEmpty={onFocusEmpty}
                onSent={onSent}
                summary
                completed={!waits}
                preferredKind={node.status === 'needs-you' ? node.wait?.kind : undefined}
            />
        </ChatScopeContext.Provider>
    );
}

function useQueue(scope: QueueScope) {
    const stores = useAgentStores();
    const active = useActiveProject(stores);
    const endpointId = useEndpointId();
    const projectId = useProject((state) => state.current?.projectId ?? '');
    const { groups, incomplete } = useSidebarGroups(scope === 'all', active, NOTHING_EXPANDED, stores);
    const machines = new Set(groups.map((group) => group.endpointId));
    const projects: QueueProject[] =
        scope === 'project'
            ? [{ key: endpointKey(endpointId, projectId), endpointId, projectId, place: null, project: active }]
            : groups
                  // What a machine said before it went away is not what its agents do now.
                  .filter((group) => group.state === 'ready')
                  .map((group) => ({
                      key: group.key,
                      endpointId: group.endpointId,
                      projectId: group.summary.projectId,
                      place: machines.size > 1 ? `${group.summary.name} · ${group.machineLabel}` : group.summary.name,
                      project: group.project
                  }));

    return {
        entries: queueEntries(projects, stores),
        incomplete,
        machines: scope === 'project' ? [endpointId] : [...machines],
        isHere: (entry: QueueEntry): boolean => entry.endpointId === endpointId && entry.target?.projectId === projectId
    };
}

function QueueBody({
    projectName,
    initialFocus,
    fallbackFocus
}: {
    projectName: string;
    initialFocus: RefObject<HTMLButtonElement | null>;
    fallbackFocus: RefObject<HTMLButtonElement | null>;
}) {
    const { t } = useTranslation('shell');
    useFormatLocale();
    const scope = useAttentionQueue((state) => state.scope);
    const { entries, incomplete, machines, isHere } = useQueue(scope);
    const [selected, setSelected] = useState<string | null>(null);
    const [answered, setAnswered] = useState<string | null>(null);
    const [unfolded, setUnfolded] = useState<readonly QueueGroup[]>([]);
    const wide = useMediaQuery('(min-width: 768px)');
    const listId = useId();
    const rows = useRef(new Map<string, HTMLButtonElement>());
    const back = useRef<HTMLButtonElement | null>(null);
    const detail = useRef<HTMLDivElement | null>(null);
    const detailRequested = useRef(false);
    const restoreRow = useRef<string | null>(null);
    const previous = useRef<{ id: string | null; wide: boolean }>({ id: null, wide });

    const left = entries.filter((entry) => LEFT.includes(entry.group)).length;
    const active = entries.find((entry) => entry.key === selected) ?? entries[0] ?? null;
    const activeKey = active?.key ?? null;

    useLayoutEffect(() => {
        const before = previous.current;
        const removed = before.id !== null && !rows.current.has(before.id);
        const layoutChanged = before.wide !== wide;
        const displaced = removed && (document.activeElement === document.body || detail.current?.contains(document.activeElement) === true);

        if (restoreRow.current !== null) {
            rows.current.get(restoreRow.current)?.focus();
            restoreRow.current = null;
        } else if (!wide && selected !== null && (detailRequested.current || layoutChanged || displaced)) {
            (activeKey === null ? fallbackFocus.current : back.current)?.focus();
        } else if (displaced || (wide && layoutChanged && selected !== null)) {
            (activeKey === null ? fallbackFocus.current : rows.current.get(activeKey))?.focus();
        }

        detailRequested.current = false;
        previous.current = { id: activeKey, wide };
    }, [activeKey, fallbackFocus, selected, wide]);

    const openEntry = (entry: QueueEntry): void => {
        const { target, node } = entry;

        if (target === null) {
            return;
        }

        if (node.run || !isHere(entry)) {
            closeAttentionQueue();
            void openSidebarTarget(target);
        } else if (projectNodes().some((candidate) => candidate.id === node.id)) {
            closeAttentionQueue();
            revealNode(node.id);
            bringPromptToFront(node.id);
        }
    };

    const row = (entry: QueueEntry) => {
        const { key, node } = entry;
        // A list of ids is split on spaces, and a key may hold one.
        const alertsId = `${listId}-${encodeURIComponent(key)}`;

        return (
            <Button
                key={key}
                ref={(element) => {
                    if (element === null) {
                        rows.current.delete(key);
                    } else {
                        rows.current.set(key, element);
                    }

                    if (activeKey === key) {
                        initialFocus.current = element;
                    }
                }}
                className={clsx('w-full justify-start gap-2 px-3 text-left', activeKey === key && 'bg-surface-hover text-text')}
                aria-pressed={activeKey === key}
                aria-describedby={describedByAlerts(node, alertsId)}
                onClick={() => {
                    detailRequested.current = true;
                    setAnswered(null);
                    setSelected(key);
                }}
            >
                <span className={ICON_SLOT}>
                    <RowIcon id={node.id} kind={node.kind} provider={node.provider} run={node.run !== undefined} />
                </span>
                <AgentTitle node={node} place={entry.place} />
                <span className="flex shrink-0 items-center gap-2">
                    <AgentMarks node={node} endpointId={entry.endpointId} alertsId={alertsId} timed />
                </span>
            </Button>
        );
    };

    const section = (group: QueueGroup) => {
        const all = entries.filter((entry) => entry.group === group);
        const shown = unfolded.includes(group) ? all : all.slice(0, GROUP_ROWS);

        if (all.length === 0) {
            return null;
        }

        return (
            <section key={group}>
                <p className="flex justify-between gap-2 px-3 py-2 text-xs font-medium text-text-muted">
                    <span>{t(`attention.${group}`)}</span>
                    <span className="tabular-nums">{formatNumber(all.length)}</span>
                </p>
                {shown.map(row)}
                {shown.length < all.length && (
                    <Button className="w-full justify-start px-3 text-text-muted" onClick={() => setUnfolded([...unfolded, group])}>
                        {t('attention.showRest', { count: all.length - shown.length, shown: formatNumber(all.length - shown.length) })}
                    </Button>
                )}
            </section>
        );
    };

    const everything = scope === 'all';
    const description = everything
        ? t(left === 0 ? 'attention.all' : 'attention.allLeft', { count: formatNumber(left) })
        : t(left === 0 ? 'attention.project' : 'attention.projectLeft', { project: projectName, count: formatNumber(left) });

    return (
        <>
            <HeldRoutines endpointIds={machines} />
            <Dialog.Description className="px-5 pb-4">{description}</Dialog.Description>
            <IncompleteSources className="px-5 pb-4" sources={incomplete} />
            {active === null ? (
                // A list that lacks a machine cannot say that nothing waits.
                incomplete.length === 0 && <p className="px-5 pb-5 pt-2 text-sm text-text-muted">{t('attention.empty')}</p>
            ) : (
                <div className="grid min-h-0 grow border-t border-border md:h-[28rem] md:grid-cols-[24rem_minmax(0,1fr)]">
                    <ScrollArea
                        className={clsx('max-h-60 border-border md:max-h-none md:border-r', selected !== null && 'hidden md:flex')}
                        viewportClassName="p-2"
                    >
                        {QUEUE_GROUPS.map(section)}
                        {answered !== null && (
                            <p role="status" className="px-3 py-2 text-xs text-text-muted">
                                {t('attention.answered', { title: answered })}
                            </p>
                        )}
                    </ScrollArea>
                    <ScrollArea viewportRef={detail} className={selected === null ? 'hidden md:flex' : ''}>
                        <Button
                            ref={back}
                            className="m-2 md:hidden"
                            onClick={() => {
                                restoreRow.current = active.key;
                                setSelected(null);
                            }}
                        >
                            {t('attention.backToList')}
                        </Button>
                        <EntryDetail
                            key={active.key}
                            entry={active}
                            onOpen={active.target === null ? undefined : () => openEntry(active)}
                            onFocusEmpty={() => (wide ? rows.current.get(active.key) : back.current)?.focus()}
                            onSent={() => setAnswered(active.node.title)}
                        />
                    </ScrollArea>
                </div>
            )}
        </>
    );
}

export function AttentionQueue() {
    const { t } = useTranslation('shell');
    const projectKey = useAttentionQueue((state) => state.projectKey);
    const scope = useAttentionQueue((state) => state.scope);
    const project = useProject((state) => state.current);
    const endpointId = useEndpointId();
    const initialFocus = useRef<HTMLButtonElement | null>(null);
    const closeButton = useRef<HTMLButtonElement | null>(null);
    const currentKey = project === null ? null : endpointKey(endpointId, project.projectId);
    const open = projectKey !== null && projectKey === currentKey;

    useEffect(() => {
        if (projectKey !== currentKey) {
            closeAttentionQueue();
        }
    }, [projectKey, currentKey]);

    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && closeAttentionQueue()}>
            <Dialog.Popup
                initialFocus={initialFocus}
                className="flex max-h-[calc(100dvh-2rem)] w-[920px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
            >
                <div className="flex items-center gap-3 px-5 pt-5 pb-1">
                    <Dialog.Title size="lg" className="grow">
                        {t('attention.title')}
                    </Dialog.Title>
                    <Segmented
                        size="sm"
                        label={t('attention.scope')}
                        value={scope}
                        onValueChange={setQueueScope}
                        options={[
                            { id: 'project', label: t('attention.scopeProject') },
                            { id: 'all', label: t('attention.scopeAll') }
                        ]}
                    />
                    <IconButton ref={closeButton} icon={X} label={t('common:action.close')} onClick={closeAttentionQueue} />
                </div>
                {open && <QueueBody projectName={project?.name ?? ''} initialFocus={initialFocus} fallbackFocus={closeButton} />}
            </Dialog.Popup>
        </Dialog.Root>
    );
}
