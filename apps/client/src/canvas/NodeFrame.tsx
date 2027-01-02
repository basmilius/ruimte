import { useSubagentTrail } from '@adecore/agents-react/chat';
import { SubagentTitleCrumb } from '@adecore/agents-react/chat/ui';
import { AgentIcon } from '@adecore/agents-react/providers';
import { ButtonGroup, ErrorBoundary, Pill, messageOf, Tooltip, FileIcon, Icon, IconButton, ContextMenu } from '@adecore/ui';
import { accentStrengthOf, notePaperOf, type CanvasNodeKind, type ProjectNode } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, CirclePower, CircleX, Crosshair, GitBranch, Hand, Shrink, X, type LucideIcon } from 'lucide-react';
import { memo, useDeferredValue, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { renameNodeAction } from '@/action-port/person-actions';
import { BackgroundMark } from '@/attention/BackgroundMark';
import { EndMark } from '@/attention/StopMark';
import { ChildWaitLabel } from '@/attention/WaitLabel';
import { WorkingMark } from '@/attention/WorkingMark';
import { useBrowserDisplayTitle } from '@/browser/title';
import {
    accentColor,
    accentHeaderStyle,
    accentShades,
    boldHeaderStyle,
    noteHeaderStyle,
    notePaperBorder,
    notePaperClass,
    notePaperFill
} from '@/canvas-model/accents';
import { boldFrameOf } from '@/canvas-model/bold-frame';
import type { Point, Rect } from '@/canvas-model/math';
import { useHeldWhileVisible, useRenderZoom } from '@/canvas/culling';
import { deleteSelectionAsking } from '@/canvas/delete-selection';
import { useGhostLanding } from '@/canvas/ghost-landing';
import { NodeMenuPopup } from '@/canvas/NodeMenu';
import { NotePreviewLock } from '@/canvas/nodes/NoteNode';
import { useRemoteNodeState } from '@/canvas/remote-node-state';
import { useUntakenTask, useWaitingMachines } from '@/canvas/remote-wait';
import { RemoteNodeOffline } from '@/canvas/RemoteNodeOffline';
import { useBodyTurn, useNodeTurn } from '@/canvas/turns';
import { useHiddenNeedsYou } from '@/canvas/use-group-waits';
import { useShownChatOfNode } from '@/chat/focused-chat';
import { useWaitingOn } from '@/chat/waiting-on';
import { markPeerLapsed, usePeerLapse } from '@/clients/project/peer-lapse';
import { linkToPeer } from '@/clients/project/peer-linker';
import { useGroupWorktrees, useWorktreeOf } from '@/controllers/worktrees';
import { nodeInfoOf } from '@/extensions/slots';
import { NodeHeaderSlot, SlotRow } from '@/extensions/SlotSurfaces';
import { remoteNodeDialog } from '@/machine-ui/dialogs';
import { useMachineIcon } from '@/machines/machine-icon';
import { nameOf } from '@/machines/machine-list';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { useMachineEntry } from '@/machines/use-machine-entry';
import { ProcessAlertMark } from '@/processes/ProcessAlertMark';
import { useNodeAlerts } from '@/processes/use-node-alerts';
import { FlagMarkOf } from '@/project/FlagMark';
import { nodeKindRegistry } from '@/registry/node-kinds';
import type { AgentWork } from '@/state/agent-work';
import { useUnseen } from '@/state/attention';
import { GROUP_HEADER_PX, isNodeActive, maximizedNodeOf, useCanvas, useCanvasCamera, useCanvasStore, type AgentStatus } from '@/state/canvas';
import { useChildWait, useNodeStatus, useNodeStop, useNodeWork } from '@/state/chats';
import { useEndpointId } from '@/state/current-endpoint';
import { useCellHasFocus } from '@/state/document';
import { useEndpointIdOfMachine } from '@/state/endpoints';
import { useEndpointOfNode } from '@/state/keys';
import { useNodeInViewport } from '@/state/node-in-view';
import { useProject } from '@/state/project';
import { selectedIds } from '@/state/selection';
import { useChildTask } from '@/state/tasks';
import { useTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { KindIcon } from '@/surface/canvas/KindIcon';
import { NODE_KIND_ICONS } from '@/surface/canvas/node-icons';
import { Favicon } from '@/surface/Favicon';
import { resetTitle } from '@/surface/nodes/node-host';
import { fixedSlot, FileToolbarSlotProvider } from '@/surface/panels/file-toolbar-slot';
import { useUnsavedStoredPath } from '@/surface/panels/use-unsaved';
import { RenameInput } from '@/surface/RenameInput';
import { SnoozeMenuItems } from '@/surface/Snooze';
import { StatusDot } from '@/surface/StatusDot';
import { showsTaskMark } from '@/tasks/task-mark';
import { TaskMark } from '@/tasks/TaskMark';
import { useWorkspace } from '@/workspace/connections';
import { NodeMachineScope } from '@/workspace/node-machine';
import { workFolderOf } from '@/worktree-rules/worktree-rows';

/* A node at rest carries no mark. Work is `WorkingMark`, and only while an agent works, since an attached shell reads running too. */
const STATUS_MARK: Partial<Record<AgentStatus, { icon: LucideIcon; className: string }>> = {
    'needs-you': { icon: Hand, className: 'text-status-needs-you' },
    error: { icon: CircleX, className: 'text-status-error' },
    exited: { icon: CirclePower, className: 'text-text-faint' }
};

/* The edge of every node but a bold one, whose frame `.node-bold` draws; a utility here would win over it. */
const EDGE = 'rounded-xl border';

/* A group is a frame under its nodes: a faint tint of its accent, never a surface of its own. It darkens
   from `hoverGroupId` and not from `:hover`, since a node in the group is its sibling in the DOM. */
const GROUP_FRAME = 'border-dashed bg-[color-mix(in_srgb,var(--group-accent,var(--text-faint))_7%,transparent)]';
const GROUP_FRAME_HOVER = 'border-dashed bg-[color-mix(in_srgb,var(--group-accent,var(--text-faint))_10%,transparent)]';

function StatusMark({ status, work, chatId, endpointId }: { status: AgentStatus; work: AgentWork | null; chatId?: string; endpointId?: string }) {
    const { t } = useTranslation('canvas');
    if (status === 'running' || status === 'idle') {
        if (work === 'background') {
            return <BackgroundMark chatId={chatId} endpointId={endpointId} />;
        }
        return work === null || work === 'held' ? null : <WorkingMark delegating={work === 'delegating'} chatId={chatId} endpointId={endpointId} />;
    }
    const mark = STATUS_MARK[status];
    if (mark === undefined) {
        return null;
    }
    return (
        <Tooltip label={t(`status.${status}`)}>
            <span role="img" aria-label={t(`status.${status}`)} className={clsx('inline-flex shrink-0', mark.className)}>
                <Icon icon={mark.icon} size={12} />
            </span>
        </Tooltip>
    );
}

/* What a chat waits on, muted beside its mark, so a canvas tells why a chat is quiet without opening it. */
function WaitingOnLine({ chatId, endpointId, bold }: { chatId: string; endpointId: string; bold: boolean }) {
    const waitingOn = useWaitingOn(chatId, endpointId);
    if (waitingOn === null) {
        return null;
    }
    // The softer ink of a bold header is for its icons; words stay in the full one.
    return <span className={clsx('max-w-60 min-w-0 shrink truncate text-xs', bold ? 'text-text' : 'text-text-muted')}>{waitingOn}</span>;
}

/*
 * What stands in a header in colors of its own: its signs, its pills, a favicon. On a bold header they get a plate of the
 * surface, or orange is lost on orange, and `data-theme` gives them the tokens of the theme back from under
 * `boldHeaderStyle`. On any other header it is no box at all, and it stays the same element so a pick remounts nothing.
 */
function HeaderPlate({ bold, pills = false, children }: { bold: boolean; pills?: boolean; children: ReactNode }) {
    const theme = useTheme((s) => s.resolved);
    return (
        <span
            data-theme={bold ? theme : undefined}
            data-header-plate={bold ? '' : undefined}
            className={
                bold
                    ? clsx(
                          'inline-flex shrink-0 items-center rounded-md bg-surface text-text-muted empty:hidden',
                          pills ? 'gap-1 has-data-session-ports:max-w-1/2' : 'h-5 gap-1.5 px-1'
                      )
                    : 'contents'
            }
        >
            {children}
        </span>
    );
}

function WorktreePill({ worktree }: { worktree: { path: string; branch: string } }) {
    return (
        <Tooltip label={worktree.path}>
            <Pill mono icon={<Icon icon={GitBranch} size={12} />}>
                {worktree.branch}
            </Pill>
        </Tooltip>
    );
}

/* Under this wide a header keeps the glyph of the machine and leaves its name to the tooltip. */
const MACHINE_PILL_MIN_WIDTH = 380;

/*
 * Which machine a node runs on, for a node that is not on the workspace's own. A canvas of one
 * machine draws none.
 */
function MachinePill({ machineId, endpointId, narrow }: { machineId: string; endpointId: string; narrow: boolean }) {
    const { t } = useTranslation('canvas');
    const entry = useMachineEntry(endpointId);
    const icon = useMachineIcon(entry);
    const name = nameOf(entry);
    const workspace = useWorkspace();
    // The link between the machines is kept under the id the machine mints, which is not the key of its row on this computer.
    const lapsed = usePeerLapse((state) => state.lapsed[machineId] === true);
    const linkAgain = (): void => {
        if (workspace === null) {
            return;
        }
        void linkToPeer(machineId, workspace.connection.transport)
            .then(() => markPeerLapsed(machineId, false))
            .catch((e: unknown) =>
                useToasts.getState().show({ kind: 'error', title: t('remote.linkAgainFailed', { machine: name }), description: messageOf(e) })
            );
    };
    const label = lapsed ? t('remote.pillLapsed', { machine: name }) : t('remote.pill', { machine: name });
    return (
        <Tooltip label={label}>
            <Pill
                icon={<MachineGlyph icon={icon} size={12} />}
                className="max-w-40"
                aria-label={label}
                {...(lapsed ? { tone: 'error' as const, onClick: linkAgain } : {})}
            >
                {narrow ? null : name}
            </Pill>
        </Tooltip>
    );
}

/* A parent whose task was given to a machine that does not answer yet: the task starts there by itself once it does. */
function RemoteWaitPill({ machine, count }: { machine: string; count: number }) {
    const { t } = useTranslation('canvas');
    const entry = useMachineEntry(useEndpointIdOfMachine(machine));
    const icon = useMachineIcon(entry);
    const name = nameOf(entry);
    const label = t('remote.waitTooltip', { machine: name, count });
    return (
        <Tooltip label={label}>
            <Pill icon={<MachineGlyph icon={icon} size={12} />} className="max-w-48" aria-label={label}>
                {t('remote.waiting', { machine: name })}
            </Pill>
        </Tooltip>
    );
}

function Title({ id, title, editing, muted, onDone }: { id: string; title: string; editing: boolean; muted: boolean; onDone: () => void }) {
    if (editing) {
        return <TitleField id={id} title={title} onDone={onDone} />;
    }

    // A crumb on the way back from a sub-agent gives the emphasis to the step on screen.
    return <span className={clsx('truncate text-xs font-medium', muted ? 'text-text-muted hover:text-text' : 'text-text')}>{title}</span>;
}

function TitleField({ id, title, onDone }: { id: string; title: string; onDone: () => void }) {
    const canvasStore = useCanvasStore();

    return (
        <RenameInput
            value={title}
            className="font-medium"
            onPointerDown={(e) => e.stopPropagation()}
            onDone={(next) => {
                if (next) {
                    renameNodeAction(canvasStore.getState().viewId, id, next);
                } else if (next === null) {
                    // An empty field is not a name: it hands the node back to whatever named it before.
                    resetTitle(id);
                }
                onDone();
            }}
        />
    );
}

/*
 * Where a maximized node stands: over the whole canvas at actual size. It stays inside the camera's
 * transform and undoes it, since moving it out would remount its session or its page.
 */
function useMaximizedPlace(id: string): CSSProperties | null {
    const camera = useCanvasCamera((s) => (maximizedNodeOf(s) === id ? s.camera : null));
    const viewport = useCanvas((s) => (maximizedNodeOf(s) === id ? s.viewport : null));
    if (camera === null || viewport === null) {
        return null;
    }
    return {
        left: -camera.x / camera.zoom,
        top: -camera.y / camera.zoom,
        width: viewport.w,
        height: viewport.h,
        transform: `scale(${1 / camera.zoom})`
    };
}

/*
 * The rev is read here and not in the frame, so a save re-renders one boundary per node and not
 * every frame; the children it hands through are the same elements and React skips them.
 */
function NodeBodyBoundary({ kind, children }: { kind: CanvasNodeKind; children: ReactNode }) {
    const { t } = useTranslation('canvas');
    const rev = useProject((s) => s.rev);
    return (
        <ErrorBoundary label={t('node.failed')} resetKeys={[rev, kind]} compact>
            {children}
        </ErrorBoundary>
    );
}

/*
 * A node that runs on another machine is drawn from that machine: everything in its frame reads
 * the transport, the rows and the prompts of the machine it names. Kept in `memo` by hand: a row of a
 * long list. With `waits` it shows a plain sheet until its turn (`turns.ts`).
 */
export const NodeFrame = memo(function NodeFrame({ id, z, waits }: { id: string; z: number; waits: boolean }) {
    const machine = useCanvas((s) => s.nodes[id]?.machine);
    // What a person works in or looks at alone never waits.
    const inUse = useCanvas((s) => isNodeActive(s.bodyFocusId, id) || maximizedNodeOf(s) === id);
    const turn = useNodeTurn(useCanvasStore(), id, !waits || inUse);

    if (!turn) {
        return <NodeSheet id={id} z={z} />;
    }

    return (
        <NodeMachineScope machine={machine}>
            <NodeFrameContent id={id} z={z} />
        </NodeMachineScope>
    );
});

function placeOf({ x, y, w, h }: Rect): CSSProperties {
    return { left: x, top: y, width: w, height: h };
}

/* The color and the edge a node has before anything is drawn in it. A maximized one has no edge, so no bold frame either. */
function frameLook(node: ProjectNode, maximized = false): { className: string; style: CSSProperties; framed?: true } {
    const accent = accentColor(node.accent);
    const shadow = !maximized && 'shadow-node';

    if (node.kind === 'group') {
        return {
            className: accent ? 'border-(--group-accent)' : 'border-border-strong',
            style: accent ? ({ '--group-accent': accent } as CSSProperties) : {}
        };
    }

    // A note is colored the way a colored node's header is, all over; only the neutral paper keeps a sheet of its own.
    if (node.kind === 'note') {
        const paper = notePaperOf(node);
        const noteAccent = accentColor(paper ?? 'yellow');

        return {
            className: clsx('border-border', shadow, noteAccent ? 'bg-clip-padding' : notePaperClass(paper)),
            style: noteAccent ? { borderColor: notePaperBorder(noteAccent), backgroundColor: notePaperFill(paper) } : {}
        };
    }

    if (accent && !maximized && accentStrengthOf(node) === 'bold') {
        return { framed: true, className: 'node-bold', style: { ...placeOf(boldFrameOf(node)), '--node-accent': accent } as CSSProperties };
    }

    return { className: clsx('border-border bg-surface', shadow), style: accent ? { borderColor: accentShades(accent).frameBorder } : {} };
}

/* Where a node goes, in its own color, until it is drawn. It carries the node's id, so a press on it selects and drags the node. */
function NodeSheet({ id, z }: { id: string; z: number }) {
    const node = useCanvas((s) => s.nodes[id]);
    const hidden = useCanvas((s) => s.hidden.has(id));

    if (!node || hidden) {
        return null;
    }

    const look = frameLook(node);

    return (
        <div
            data-node-id={id}
            data-surface="node"
            className={clsx('absolute', !look.framed && EDGE, node.kind === 'group' && GROUP_FRAME, look.className)}
            style={{ ...placeOf(node), zIndex: z, ...look.style }}
        />
    );
}

function NodeFrameContent({ id, z }: { id: string; z: number }) {
    const { t } = useTranslation('canvas');
    const canvasStore = useCanvasStore();
    // The delete question asks about the project's worktrees, which are the workspace's whichever machine the node runs on.
    const transport = useWorkspace()?.connection.transport ?? null;
    const node = useCanvas((s) => s.nodes[id]);
    const selected = useCanvas((s) => selectedIds(s.selection).has(id));
    /* The line being drawn would land here: the node that is about to be connected says so, never the
       one the line is being pulled from. */
    const linkTarget = useCanvas((s) => s.linkDraft?.over === id);
    /* The keyboard is in this node's content. It is not what the ring shows: a node is selected to be
       moved, resized or removed, and it has the focus to be typed in. */
    const active = useCanvas((s) => isNodeActive(s.bodyFocusId, id));
    /* Every cell's canvas keeps an active node of its own; only the one in the focused cell may take
       the keyboard, or a node remounting beside it pulls the grid's focus over. */
    const cellHasFocus = useCellHasFocus();
    // A card beside the node holds the keys while its owner counts as active, so the node's own content does not take them back.
    const onOwnCard = useCanvas((s) => s.navigationId !== null && s.derivedCards[s.navigationId]?.owner === id);
    const takesKeyboard = active && cellHasFocus && !onOwnCard;
    const resizing = useCanvas((s) => s.resizing === id);
    const maximizedPlace = useMaximizedPlace(id);
    const maximized = maximizedPlace !== null;
    const inViewport = useNodeInViewport(id);
    const live = useHeldWhileVisible(inViewport || maximized);
    const renderBody = useRenderZoom() || maximized;
    const sessionNode = node?.kind === 'chat' || node?.kind === 'terminal';
    const sessionLive = useHeldWhileVisible(!sessionNode || (inViewport && renderBody) || maximized || active);
    /* A body goes live in a render after the frames and on its turn (`turns.ts`), so a canvas that opens
       is on screen before its bodies fill and a pan goes on while they do. The node a person types in does
       not wait, so a new chat has the keyboard at once. */
    const immediate = active || maximized;
    const turn = useBodyTurn(canvasStore, id, immediate);
    const deferredLive = useDeferredValue(live, false) && turn;
    const deferredRenderBody = useDeferredValue(renderBody, false) && turn;
    const deferredSessionLive = useDeferredValue(sessionLive, false) && turn;
    const [renaming, setRenaming] = useState(false);
    // Where a right-click landed on a group, in the canvas's own coordinates, for what its menu adds there.
    const menuPoint = useRef<Point>({ x: 0, y: 0 });
    // A design wears the pills of the chat it shows, which is a chat of its own once a person picks a later one.
    const chatId = useShownChatOfNode(node) ?? id;
    const subagentTrail = useSubagentTrail(chatId).trail;
    /* Where a file node's controls go: its own header, so the body draws no second bar under it.
       Every other node hands its body an empty slot, which keeps the canvas out of the window's. */
    const [fileControls, setFileControls] = useState<HTMLElement | null>(null);
    const toolbarSlot = fixedSlot(fileControls);
    const status = useNodeStatus(node);
    const work = useNodeWork(node);
    const stop = useNodeStop(node);
    const childWait = useChildWait(node);
    const endpointId = useEndpointId();
    const workspaceId = useWorkspace()?.connection.endpointId;
    const nodeEndpointId = useEndpointOfNode(node, '');
    // A node of another machine draws a card for that machine in place of its body while the machine is away.
    const remote = useRemoteNodeState(node?.machine, workspaceId);
    const unseen = useUnseen(id);
    const processAlerts = useNodeAlerts(id);
    const task = useChildTask(id);
    const waitingFor = useWaitingMachines(id);
    const unstarted = useUntakenTask(id, node?.machine);
    const nodeWorktree = useWorktreeOf(node === undefined ? undefined : workFolderOf(node, chatId));
    const groupWorktrees = useGroupWorktrees(node?.kind === 'group' && !node.worktree ? id : null);
    const hidden = useCanvas((s) => s.hidden.has(id));
    const hovered = useCanvas((s) => s.hoverGroupId === id);
    const hiddenNeedsYou = useHiddenNeedsYou(node?.kind === 'group' && node.collapsed === true ? id : null);
    const browserTitle = useBrowserDisplayTitle(id, node?.title ?? '', node?.titleSource);
    const unsavedFile = useUnsavedStoredPath(node?.kind === 'file' ? (node.path ?? null) : null);
    const landingFrame = useGhostLanding();
    const kinds = nodeKindRegistry.useAll();

    if (!node || hidden) {
        return null;
    }

    const accent = accentColor(node.accent);
    const isChat = node.kind === 'chat' || node.kind === 'design';
    const inSubagents = isChat && subagentTrail.length > 0;
    const isGroup = node.kind === 'group';
    const isNote = node.kind === 'note';
    const frameAccent = !isGroup && !isNote ? accent : undefined;
    const noteAccent = isNote ? accentColor(notePaperOf(node) ?? 'yellow') : undefined;
    const look = frameLook(node, maximized);
    const bold = accentStrengthOf(node) === 'bold';
    // A newer Ruimte's node: it moves, resizes and goes away like any other, and nothing else about it is this version's to change.
    const isUnknown = node.kind === 'unknown';
    const kind = kinds.find((candidate) => candidate.id === node.kind);
    const bodyProps = {
        id,
        live: immediate ? live : deferredLive,
        renderBody: immediate ? renderBody : deferredRenderBody,
        focused: takesKeyboard,
        active,
        sessionLive: immediate ? sessionLive : deferredSessionLive,
        sessionWanted: sessionLive
    };
    const headerProps = { id, chatId, narrow: node.w < MACHINE_PILL_MIN_WIDTH, renaming };
    const collapsed = isGroup && node.collapsed === true;
    // Any other node folded to its header: its body stays mounted at the height it had, under the header and out of reach.
    const folded = !isGroup && node.collapsed === true;
    const visibleTitle = node.kind === 'browser' && !renaming ? browserTitle : node.title;
    const remove = (): void => {
        canvasStore.getState().select([id]);
        void deleteSelectionAsking(canvasStore, transport);
    };
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<div />}
                ref={landingFrame}
                data-node-id={id}
                data-surface="node"
                data-paper={isNote ? (notePaperOf(node) ?? 'yellow') : undefined}
                data-node-active={active || maximized ? '' : undefined}
                className={clsx(
                    // isolate: xterm's layers carry z-indexes; without a stacking context they would paint over a node added later.
                    'absolute isolate flex flex-col overflow-hidden contain-[layout_style] focus-visible:outline-none',
                    maximized ? 'origin-top-left' : !look.framed && EDGE,
                    isGroup && (hovered ? GROUP_FRAME_HOVER : GROUP_FRAME),
                    (selected || linkTarget) && !maximized && 'node-selected',
                    /* Never a transparent border: a surface clips to its padding box, so that would show a line of
                       bare canvas. A group's border is its color, which tells one group from another. */
                    look.className
                )}
                style={{
                    ...placeOf(node),
                    ...maximizedPlace,
                    zIndex: z,
                    ...look.style
                }}
                tabIndex={0}
                // The node's own menu answers the right-click; the canvas must not open its menu as well.
                onContextMenu={(e) => {
                    e.stopPropagation();

                    if (isGroup) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const zoom = canvasStore.getState().camera.zoom;
                        menuPoint.current = { x: node.x + (e.clientX - rect.left) / zoom, y: node.y + (e.clientY - rect.top) / zoom };
                    }
                }}
                onKeyDown={(e) => {
                    // Tab reaches the frame; Enter makes it the selection, so a node is usable without a pointer.
                    if (e.key === 'Enter' && e.target === e.currentTarget && !isGroup) {
                        e.preventDefault();
                        canvasStore.getState().activateNode(id);
                    }
                }}
            >
                <header
                    data-node-header
                    data-bold={bold ? '' : undefined}
                    className={clsx(
                        'group/header flex h-[39px] shrink-0 items-center gap-2 pr-1 text-text-muted',
                        // The collapse button carries 6px of optical padding, so 4px puts its glyph in the column of a node's kind icon.
                        isGroup ? 'pl-1' : 'pl-2.5',
                        isGroup
                            ? 'bg-transparent'
                            : isNote
                              ? // A note is its color all over, so the divider is a shade of the text and fits every note color.
                                'border-b border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent'
                              : 'border-b border-border bg-surface-raised'
                    )}
                    style={
                        frameAccent
                            ? bold
                                ? boldHeaderStyle(frameAccent)
                                : accentHeaderStyle(frameAccent)
                            : noteAccent
                              ? noteHeaderStyle(noteAccent)
                              : undefined
                    }
                    onDoubleClick={(e) => {
                        // Only the empty part of the bar: the title renames, and every button and pill keeps its own press.
                        const target = e.target as HTMLElement;
                        if (target === e.currentTarget || target.hasAttribute('data-header-space')) {
                            canvasStore.getState().goToNode(id, { fit: true });
                        }
                    }}
                >
                    {isGroup && (
                        <IconButton
                            icon={collapsed ? ChevronRight : ChevronDown}
                            size="sm"
                            label={collapsed ? t('group.expand') : t('group.collapse')}
                            onClick={() => canvasStore.getState().toggleCollapse(id)}
                        />
                    )}
                    <KindIcon
                        toggle={
                            isGroup
                                ? null
                                : {
                                      folded,
                                      label: folded ? t('node.expand') : t('node.collapse'),
                                      onToggle: () => canvasStore.getState().toggleCollapse(id)
                                  }
                        }
                    >
                        {node.provider ? (
                            <AgentIcon kind={node.provider} />
                        ) : node.kind === 'browser' ? (
                            <HeaderPlate bold={bold}>
                                <Favicon id={id} />
                            </HeaderPlate>
                        ) : node.kind === 'file' && node.path ? (
                            <HeaderPlate bold={bold}>
                                <FileIcon path={node.path} size={14} />
                            </HeaderPlate>
                        ) : (
                            <Icon icon={NODE_KIND_ICONS[node.kind]} size={14} />
                        )}
                    </KindIcon>
                    <span className="flex min-w-0 grow items-center" data-header-space>
                        <span className={clsx('flex min-w-0 items-center', renaming && 'grow')} onDoubleClick={() => setRenaming(!isUnknown)}>
                            {isChat && !renaming ? (
                                <SubagentTitleCrumb chatId={chatId}>
                                    <Title id={id} title={visibleTitle} editing={false} muted={inSubagents && !bold} onDone={() => setRenaming(false)} />
                                </SubagentTitleCrumb>
                            ) : (
                                <Title id={id} title={visibleTitle} editing={renaming} muted={false} onDone={() => setRenaming(false)} />
                            )}
                        </span>
                    </span>
                    <HeaderPlate bold={bold}>{!renaming && <FlagMarkOf id={id} />}</HeaderPlate>
                    <HeaderPlate bold={bold} pills>
                        {collapsed && <Pill className="tabular-nums">{t('group.inside', { count: node.memberIds?.length ?? 0 })}</Pill>}
                        {hiddenNeedsYou && <StatusDot status="needs-you" />}
                        {kind?.afterTitle && <kind.afterTitle {...headerProps} />}
                        {node.machine !== undefined && nodeEndpointId !== workspaceId && !renaming && (
                            <MachinePill machineId={node.machine} endpointId={nodeEndpointId} narrow={node.w < MACHINE_PILL_MIN_WIDTH} />
                        )}
                        {!renaming && waitingFor.map(({ machine, count }) => <RemoteWaitPill key={machine} machine={machine} count={count} />)}
                        {nodeWorktree && !renaming && <WorktreePill worktree={nodeWorktree} />}
                        {isGroup && !node.worktree && groupWorktrees.length > 0 && (
                            <Tooltip label={groupWorktrees.map((worktree) => worktree.branch).join(', ')}>
                                <Pill className="tabular-nums" icon={<Icon icon={GitBranch} size={12} />}>
                                    {t('group.worktrees', { count: groupWorktrees.length })}
                                </Pill>
                            </Tooltip>
                        )}
                        {isGroup && node.worktree && <WorktreePill worktree={node.worktree} />}
                        {kind?.beforeStatus && <kind.beforeStatus {...headerProps} />}
                    </HeaderPlate>
                    {/* The child's own label already says that it waits, so the line only speaks without one. */}
                    {isChat && !childWait && !renaming && <WaitingOnLine chatId={chatId} endpointId={nodeEndpointId} bold={bold} />}
                    <HeaderPlate bold={bold}>
                        {childWait && !renaming && <ChildWaitLabel wait={childWait} />}
                        {status && !renaming && <StatusMark status={status} work={work} chatId={isChat ? chatId : undefined} endpointId={nodeEndpointId} />}
                        {task && !renaming && showsTaskMark(task, work, unseen) && <TaskMark task={task} />}
                        {/* Looking clears it, so this is for a canvas zoomed out and a window beside another app. */}
                        {/* A paused chat says so in the pill of its limit. */}
                        {stop?.state !== 'paused' && !renaming && <EndMark status={status} stop={stop} finished={unseen && work === null} />}
                        {!renaming && <ProcessAlertMark alerts={processAlerts} />}
                    </HeaderPlate>
                    {unsavedFile && (
                        <Tooltip label={t('file.unsaved')}>
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-muted" />
                        </Tooltip>
                    )}
                    {kind?.controls === 'buttons' && <ButtonGroup ref={setFileControls} render={<span />} className="shrink-0" />}
                    {kind?.controls === 'row' && (
                        <HeaderPlate bold={bold} pills>
                            <span ref={setFileControls} className="flex shrink-0 items-center gap-1.5 in-data-header-plate:p-0.5" />
                        </HeaderPlate>
                    )}
                    <HeaderPlate bold={bold} pills>
                        {kind?.toolbar && <kind.toolbar {...headerProps} />}
                    </HeaderPlate>
                    <NodeHeaderSlot nodeId={id} />
                    {isNote && <SlotRow place="noteToolbar" context={() => ({ node: nodeInfoOf(id) })} />}
                    <ButtonGroup className="shrink-0">
                        {isNote && <NotePreviewLock id={id} />}
                        {maximized ? (
                            <IconButton icon={Shrink} size="sm" label={t('node.restore')} onClick={() => canvasStore.getState().toggleMaximizedNode(id)} />
                        ) : (
                            <IconButton
                                icon={Crosshair}
                                size="sm"
                                label={t('node.zoomTo')}
                                onClick={() => canvasStore.getState().goToNode(id, { fit: true })}
                            />
                        )}
                        <IconButton icon={X} size="sm" label={t('node.close')} onClick={remove} />
                    </ButtonGroup>
                </header>
                {kind?.strip && !collapsed && <kind.strip id={id} />}
                {isGroup ? (
                    // No body attribute: a press anywhere on the frame drags it, together with what it holds.
                    <div className="grow" />
                ) : (
                    <div
                        data-node-body
                        className={clsx(
                            // isolate: a body's own z-indexes, like a chat's composer at z-10, stay under the size readout.
                            'relative isolate min-h-0 contain-[layout_style_paint]',
                            /* Out of sight the browser leaves a mounted body out of its layers, which a pan works out
                               again every frame. A body with a page in it stays: Chromium never captures a hidden guest. */
                            'not-has-[webview]:[content-visibility:auto]',
                            folded ? 'shrink-0' : 'grow',
                            kind?.bodyClass
                        )}
                        /* Folded, the body keeps the height it had under the header, where the frame cuts it off:
                           a terminal keeps its rows and its session, a chat its thread and its place in it. */
                        style={folded ? { height: Math.max(0, (node.expandedHeight ?? node.h) - GROUP_HEADER_PX - 2) } : undefined}
                        inert={folded ? true : undefined}
                    >
                        {/* Around the body only, so the header, the menu, a drag and a resize keep working. */}
                        <NodeBodyBoundary kind={node.kind}>
                            {(remote !== 'ready' || unstarted !== null) && node.machine !== undefined ? (
                                <RemoteNodeOffline
                                    machine={nodeEndpointId}
                                    state={remote === 'ready' ? 'unstarted' : remote}
                                    task={unstarted?.title}
                                    onLinkAgain={() =>
                                        remoteNodeDialog.set({
                                            machineId: node.machine!,
                                            kind: node.kind === 'terminal' || node.kind === 'device' ? node.kind : 'chat',
                                            viewId: null,
                                            at: null,
                                            relink: true
                                        })
                                    }
                                />
                            ) : (
                                <>
                                    {kind &&
                                        (kind.controls === undefined ? (
                                            <kind.body {...bodyProps} />
                                        ) : (
                                            <FileToolbarSlotProvider value={toolbarSlot}>
                                                <kind.body {...bodyProps} />
                                            </FileToolbarSlotProvider>
                                        ))}
                                </>
                            )}
                        </NodeBodyBoundary>
                    </div>
                )}
                {resizing && (
                    <div className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-accent px-2 py-0.5 font-mono text-xs tabular-nums text-accent-text shadow-float">
                        {Math.round(node.w)} × {Math.round(node.h)}
                    </div>
                )}
            </ContextMenu.Trigger>

            <NodeMenuPopup
                id={id}
                onRename={() => setRenaming(true)}
                snooze={<SnoozeMenuItems endpointId={endpointId} nodeId={id} needsYou={status === 'needs-you'} />}
                movable
                {...(isGroup ? { createAt: () => menuPoint.current } : {})}
            />
        </ContextMenu.Root>
    );
}
