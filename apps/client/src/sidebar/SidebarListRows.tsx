import { statusLookOf, useSubagentView } from '@adecore/agents-react/chat';
import { Tooltip, Icon, Kbd, KEY_SHORTCUTS, ListRow, ContextMenu, Menu, SectionLabel, isApplePlatform } from '@adecore/ui';
import clsx from 'clsx';
import { ChevronRight, Clock, Globe, PanelTop, Pencil, PictureInPicture2, Plus, SquareArrowOutUpRight, Trash, Users } from 'lucide-react';
import { createContext, useContext, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { renameNodeAction, renameViewAction } from '@/action-port/person-actions';
import { WaitingCount } from '@/attention/WaitingCount';
import { ChildWaitLabel } from '@/attention/WaitLabel';
import { useBrowserDisplayTitle } from '@/browser/title';
import { NodeMenuPopup } from '@/canvas/NodeMenu';
import type { ProjectMenuRow } from '@/clients/project/list';
import { nodeInfoOf } from '@/extensions/slots';
import { SlotRow } from '@/extensions/SlotSurfaces';
import { wantsNewTab } from '@/layout/tab-drop';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { renamingView } from '@/project/dialogs';
import { FlagMark } from '@/project/FlagMark';
import { newChatOn } from '@/project/new-chat';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { openSidebarTarget, showInChat, showSidebarProject } from '@/project/sidebar-navigation';
import { separatorKey, useSidebarProjects, type SidebarSeparator } from '@/project/sidebar-projects';
import { ViewGlyph } from '@/project/ViewGlyph';
import { askViewSettings, revealNode, showView } from '@/project/views';
import { useCanvas } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useServers } from '@/state/server';
import { CellViewContext } from '@/state/workspace-stores';
import { FoldChevron } from '@/surface/FoldChevron';
import { resetTitle } from '@/surface/nodes/node-host';
import { useUnsavedStoredPath } from '@/surface/panels/use-unsaved';
import { ignorePortalContextMenu } from '@/surface/portal-context-menu';
import { RenameInput } from '@/surface/RenameInput';
import {
    alertsAmong,
    describedByAlerts,
    heaviestWork,
    snoozeTargetOf,
    viewNameOf,
    type SidebarGroup,
    type SidebarNode,
    type SidebarNodeRow,
    type SidebarSubagentRow,
    type SidebarViewRow
} from '@/surface/sidebar-rows';
import { SnoozeButton, SnoozeMenuItems } from '@/surface/Snooze';
import { ViewMenuItems } from '@/view-menu/ViewMenuItems';
import { canMoveToNewWindow, moveViewToNewWindow } from '@/view-windows/commands';
import { NewViewItems } from '@/views/NewViewMenu';
import { AgentMarks, AgentTitle, ICON_SLOT, RowIcon } from './AgentRow';

const ROW = 'w-full gap-2 text-left text-sm';

const ROW_PLAIN = 'text-text-muted hover:bg-surface-hover hover:text-text';
/* A row that is there only because it waits on a person. */
const ROW_WAITING = 'text-text hover:bg-surface-hover';
/* A row with `selected` gets its background from `ListRow`, so only the text is left to set. */
const ROW_IDLE = 'text-text-muted hover:text-text';
const SEPARATOR = 'focus-ring flex w-full cursor-default';
/* A row a selection dragged off a canvas would land on (`surface/node-drag.ts`). */
const NODE_DROP_LOOK = 'data-[node-drop]:bg-accent/10 data-[node-drop]:text-text';

/* Where every project has a heading, its rows sit one step in under it, as a node sits under its view. */
const ProjectRowsInset = createContext(false);
export const InsetProjectRows = ProjectRowsInset.Provider;

function useInset(nested: boolean): string | false {
    const inset = useContext(ProjectRowsInset);
    return nested ? (inset ? 'pl-10' : 'pl-6') : inset && 'pl-6';
}

/* A line takes back the padding of the list around it, and in under a heading starts where the icons do. */
function useLineInset(): string {
    return useContext(ProjectRowsInset) ? 'ml-6' : '-mx-2';
}

interface RowProps {
    /* The one row Tab reaches: the list is a single stop and the arrows move inside it. */
    tabbable: boolean;
}

function MaybeTooltip({ label, children }: { label: string | null | undefined; children: ReactElement<Record<string, unknown>> }) {
    if (!label) {
        return children;
    }
    return (
        <Tooltip label={label} side="right">
            {children}
        </Tooltip>
    );
}

/* What a "Needs you" row keeps at its right edge, and gives up to the snooze while the pointer is on it. */
const SNOOZE_MARKS = 'flex shrink-0 items-center gap-2 group-hover/snooze:invisible group-has-[[data-popup-open]]/snooze:invisible';

/* Whether a person can put it aside: a parent whose sub-agent waits too, which takes it out of "Needs you" and the count. */
function needsYouOf(node: SidebarNode): boolean {
    return node.status === 'needs-you' || node.childWait?.kind === 'needs-you';
}

function SnoozableRow({ endpointId, nodeId, children }: { endpointId: string; nodeId: string; children: ReactNode }) {
    return (
        <div className="group/snooze relative">
            {children}
            <span className="absolute inset-y-0 right-1 flex items-center opacity-0 group-hover/snooze:opacity-100 has-[[data-popup-open]]:opacity-100">
                <SnoozeButton endpointId={endpointId} nodeId={nodeId} tabIndex={-1} />
            </span>
        </div>
    );
}

export function NodeRow({ row, tabbable, snoozable }: RowProps & { row: SidebarNodeRow; snoozable: boolean }) {
    const { node } = row;
    const alertsId = useId();
    const currentEndpointId = useEndpointId();
    const endpointId = row.target?.endpointId ?? currentEndpointId;
    const title = useBrowserDisplayTitle(node.id, node.title, node.titleSource);
    const picked = useCanvas((s) => s.selection.includes(node.id));
    // The selection belongs to the canvas store, so the row pairs on the view that store holds, not
    // on the active one, which flips a tick before the canvas follows.
    const onScreen = useCanvas((s) => s.viewId === row.viewId);
    const selected = picked && onScreen;
    const [renaming, setRenaming] = useState(false);
    // The menu's Rename swaps this row for the field, which then has the keyboard.
    const renamedFromMenu = useRef(false);
    const nestedInset = useInset(true);
    const flatInset = useInset(false);
    const inset = row.viewName === null ? nestedInset : flatInset;
    if (renaming) {
        return (
            <ListRow variant="inset" className={clsx(ROW, inset)}>
                <span className={ICON_SLOT}>
                    <RowIcon id={node.id} kind={node.kind} provider={node.provider} className="text-text-muted" />
                </span>
                <RenameInput
                    className="text-sm"
                    value={node.title}
                    onDone={(next) => {
                        if (next) {
                            renameNodeAction(row.viewId, node.id, next);
                        } else if (next === null) {
                            resetTitle(node.id, row.viewId);
                        }
                        setRenaming(false);
                    }}
                />
            </ListRow>
        );
    }
    const needsYou = needsYouOf(node);
    const snooze = needsYou || node.snoozedUntil ? <SnoozeMenuItems endpointId={endpointId} nodeId={snoozeTargetOf(node)} needsYou={needsYou} /> : undefined;
    const menu = (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<ListRow variant="inset" selected={selected} render={<button />} />}
                data-sidebar-row={row.rowId}
                aria-describedby={describedByAlerts(node, alertsId)}
                tabIndex={tabbable ? 0 : -1}
                className={clsx(ROW, inset, selected ? 'text-text' : ROW_IDLE)}
                onClick={() => (row.target ? void openSidebarTarget(row.target) : revealNode(node.id))}
                onDoubleClick={() => {
                    if (node.chatOf === undefined) {
                        setRenaming(true);
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'F2' && node.chatOf === undefined) {
                        e.preventDefault();
                        setRenaming(true);
                    }
                }}
            >
                <span className={ICON_SLOT}>
                    <RowIcon id={node.id} kind={node.kind} provider={node.provider} />
                </span>
                <AgentTitle node={node} title={node.kind === 'browser' ? title : node.title} place={viewNameOf(row)} />
                <span className={SNOOZE_MARKS}>
                    <AgentMarks node={node} endpointId={endpointId} alertsId={alertsId}>
                        <SlotRow place="sidebarRow" context={{ node: nodeInfoOf(node.id) }} />
                    </AgentMarks>
                </span>
            </ContextMenu.Trigger>
            {node.chatOf !== undefined ? (
                snooze && <ContextMenu.Popup>{snooze}</ContextMenu.Popup>
            ) : (
                <CellViewContext.Provider value={row.viewId}>
                    <NodeMenuPopup
                        id={node.id}
                        viewId={row.viewId}
                        onRename={() => {
                            renamedFromMenu.current = true;
                            setRenaming(true);
                        }}
                        finalFocus={() => {
                            const renamed = renamedFromMenu.current;
                            renamedFromMenu.current = false;
                            return !renamed;
                        }}
                        snooze={snooze}
                    />
                </CellViewContext.Provider>
            )}
        </ContextMenu.Root>
    );
    return snoozable ? (
        <SnoozableRow endpointId={endpointId} nodeId={node.id}>
            {menu}
        </SnoozableRow>
    ) : (
        menu
    );
}

/* A sub-agent under its chat, with its state where another row has its mark. A click shows its conversation in the chat's place. */
export function SubagentRow({ row, tabbable }: RowProps & { row: SidebarSubagentRow }) {
    const { t } = useTranslation(['shell', 'common']);
    const { subagent, target, viewId } = row;
    const currentEndpointId = useEndpointId();
    const endpointId = target?.endpointId ?? currentEndpointId;
    const inset = useInset(true);
    const inFront = useSubagentView((s) => s.trails[endpointKey(endpointId, viewId)]?.[0]?.toolUseId === subagent.toolUseId);
    const onScreen = useDocument((s) => s.activeViewId === viewId);
    const selected = inFront && onScreen;
    const look = statusLookOf(subagent.word);

    const open = (): void => {
        if (target) {
            void openSidebarTarget(target);
            return;
        }

        showView(viewId);
        showInChat(endpointId, viewId, [{ toolUseId: subagent.toolUseId, description: subagent.title }]);
    };

    return (
        <ListRow
            variant="inset"
            selected={selected}
            render={<button type="button" />}
            data-sidebar-row={row.rowId}
            tabIndex={tabbable ? 0 : -1}
            className={clsx(ROW, inset, selected ? 'text-text' : ROW_IDLE)}
            onClick={open}
        >
            <span className={ICON_SLOT}>
                <Icon icon={look.icon} size={14} className={clsx(look.tone, look.spins && 'animate-spin')} />
            </span>
            <span className="min-w-0 truncate">{subagent.title || t('sidebar.subagent')}</span>
            <span className="sr-only"> {t(`common:status.${subagent.word}`)}</span>
            <span className="grow" />
            {subagent.wait && <ChildWaitLabel wait={subagent.wait} />}
        </ListRow>
    );
}

interface ViewRowProps extends RowProps {
    row: SidebarViewRow;
    onToggle(): void;
    onDelete(): void;
    onDrag(id: string | null, transfer?: DataTransfer): void;
}

function DeleteRowMenu({ onDelete }: { onDelete(): void }) {
    const { t } = useTranslation('common');
    return (
        <ContextMenu.Popup>
            <ContextMenu.Item className="text-status-error" onClick={onDelete}>
                <Icon icon={Trash} size={14} /> {t('action.delete')}
            </ContextMenu.Item>
        </ContextMenu.Popup>
    );
}

/*
 * A separator is a line, not a place: it never opens, but drags and reorders like any other row. With
 * a heading right under it the line sits at the bottom of a shorter row, so rule and heading read as one.
 */
export function SeparatorRow({ row, tabbable, onDelete, onDrag }: Omit<ViewRowProps, 'onToggle'>) {
    const { t } = useTranslation(['shell', 'common']);
    const { view } = row;
    const lineInset = useLineInset();
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<div />}
                draggable
                role="separator"
                aria-label={t('viewKinds.separator')}
                data-sidebar-row={row.rowId}
                data-view-index={row.index}
                tabIndex={tabbable ? 0 : -1}
                className={clsx(SEPARATOR, row.headingBelow ? 'h-3 items-end' : 'h-4 items-center')}
                onDragStart={(event) => onDrag(view.id, event.dataTransfer)}
                onDragEnd={() => onDrag(null)}
            >
                <span className={clsx(lineInset, 'h-px grow bg-border-soft')} />
            </ContextMenu.Trigger>
            <DeleteRowMenu onDelete={onDelete} />
        </ContextMenu.Root>
    );
}

/*
 * A heading over the rows under it, which never opens. Its text starts where the marks of the view
 * rows start, and it is as tall as a view row, so a drag lands between the same gaps everywhere.
 */
export function SubheaderRow({ row, tabbable, onDelete, onDrag }: Omit<ViewRowProps, 'onToggle'>) {
    const { t } = useTranslation(['shell', 'common']);
    const { view } = row;
    const renaming = renamingView.useViewId() === view.id;
    const rename = (on: boolean): void => renamingView.set(on ? view.id : null);
    const inset = useInset(false);
    if (renaming) {
        return (
            <div className={clsx('flex h-8 w-full items-center px-2', inset)}>
                <RenameInput
                    className="text-sm"
                    value={view.name}
                    onDone={(next) => {
                        // An empty field is not a heading, so the one it had stands.
                        if (next) {
                            renameViewAction(view.id, next);
                        }
                        rename(false);
                    }}
                />
            </div>
        );
    }
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<SectionLabel render={<div />} />}
                draggable
                role="heading"
                aria-level={3}
                data-sidebar-row={row.rowId}
                data-view-index={row.index}
                tabIndex={tabbable ? 0 : -1}
                className={clsx('focus-ring flex h-8 w-full cursor-default items-center px-2', inset)}
                onDoubleClick={() => rename(true)}
                onDragStart={(event) => onDrag(view.id, event.dataTransfer)}
                onDragEnd={() => onDrag(null)}
                onKeyDown={(e) => {
                    if (e.key === 'F2') {
                        e.preventDefault();
                        rename(true);
                    }
                }}
            >
                <span className="min-w-0 truncate">{view.name}</span>
            </ContextMenu.Trigger>
            <ContextMenu.Popup finalFocus={() => renamingView.get() !== view.id}>
                <ContextMenu.Item onClick={() => rename(true)}>
                    <Icon icon={Pencil} size={14} /> {t('common:action.rename')} <Kbd shortcut={KEY_SHORTCUTS.rename} />
                </ContextMenu.Item>
                <ContextMenu.Separator />
                <ContextMenu.Item className="text-status-error" onClick={onDelete}>
                    <Icon icon={Trash} size={14} /> {t('common:action.delete')}
                </ContextMenu.Item>
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/*
 * A view a newer Ruimte made. It is listed so nobody wonders where it went and kept in the file as it
 * is, but this version has nothing to draw it with: it neither opens nor drags into a cell, and a
 * person may still delete it.
 */
export function UnknownViewRow({ row, tabbable, onDelete }: Omit<ViewRowProps, 'onToggle' | 'onDrag'>) {
    const { t } = useTranslation(['shell', 'common']);
    const { view } = row;
    const inset = useInset(false);
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<ListRow variant="inset" />}
                aria-disabled="true"
                data-sidebar-row={row.rowId}
                data-view-index={row.index}
                tabIndex={tabbable ? 0 : -1}
                className={clsx(ROW, inset, 'focus-ring cursor-default text-text-faint')}
            >
                <Tooltip label={t('sidebar.needsNewerRuimte')}>
                    <span className="flex min-w-0 grow items-center gap-2">
                        <span className={ICON_SLOT}>
                            <ViewGlyph id={view.id} kind={view.kind} />
                        </span>
                        <span className="min-w-0 truncate">{view.name}</span>
                    </span>
                </Tooltip>
            </ContextMenu.Trigger>
            <DeleteRowMenu onDelete={onDelete} />
        </ContextMenu.Root>
    );
}

/* What a view's row says of its agents: its own, or on a canvas the heaviest state among its nodes. */
function markedOf({ view, status, expanded }: SidebarViewRow): ComponentProps<typeof AgentMarks>['node'] {
    const marked = view.self ?? {
        status,
        work: heaviestWork(view.nodes),
        draft: false,
        alerts: alertsAmong(view.nodes),
        childWait: view.nodes.find((node) => node.childWait)?.childWait
    };
    // An open row lists its nodes or sub-agents under it, each with its own; a folded one speaks for them.
    return expanded ? { ...marked, childWait: null } : marked;
}

export function ViewRow({ row, tabbable, onToggle, onDrag }: Omit<ViewRowProps, 'onDelete'>) {
    const { t } = useTranslation(['shell', 'common']);
    const { view } = row;
    const marked = markedOf(row);
    const alertsId = useId();
    const endpointId = useEndpointId();
    const title = useBrowserDisplayTitle(view.id, view.name, view.titleSource);
    const unsaved = useUnsavedStoredPath(view.kind === 'file' ? view.path : null, row.target);
    const ofThisProject = useProject(
        (state) => row.target === undefined || (row.target.endpointId === state.currentEndpointId && row.target.projectId === state.current?.projectId)
    );
    const { active } = row;
    const [renaming, setRenaming] = useState(false);
    const inset = useInset(false);
    const glyph = (className: string): ReactNode => (
        <ViewGlyph
            id={view.id}
            kind={view.kind}
            icon={view.icon}
            image={view.image}
            projectId={row.target?.projectId}
            endpointId={row.target?.endpointId}
            provider={view.provider}
            path={view.path}
            className={className}
        />
    );

    if (renaming) {
        return (
            <ListRow variant="inset" className={clsx(ROW, inset)}>
                <span className={ICON_SLOT}>{glyph('text-text-muted')}</span>
                <RenameInput
                    className="text-sm"
                    value={view.name}
                    onDone={(next) => {
                        if (next) {
                            renameViewAction(view.id, next);
                        } else if (next === null) {
                            resetTitle(view.id);
                        }
                        setRenaming(false);
                    }}
                />
            </ListRow>
        );
    }
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<ListRow variant="inset" selected={active} render={<button />} />}
                draggable
                data-sidebar-row={row.rowId}
                data-view-index={row.index}
                // Names its view for a selection dragged off a canvas (`surface/node-drag.ts`); a row of another project names none.
                data-view-id={ofThisProject ? view.id : undefined}
                aria-expanded={row.expandable ? row.expanded : undefined}
                aria-describedby={describedByAlerts(marked, alertsId)}
                tabIndex={tabbable ? 0 : -1}
                // Standing in a cell beside the focused one, the name is at full strength without the background,
                // so it reads as open without claiming to be the row the keyboard is on.
                className={clsx(ROW, inset, 'group', NODE_DROP_LOOK, active && 'font-medium', active || row.beside ? 'text-text' : ROW_IDLE)}
                onClick={(event) => {
                    // The rows under it open a sub-agent in the chat's place, so its own row is the way back.
                    if (view.subagents) {
                        showInChat(row.target?.endpointId ?? endpointId, view.id, []);
                    }

                    if (row.target && !ofThisProject) {
                        void openSidebarTarget(row.target);
                    } else {
                        showView(view.id, { newTab: wantsNewTab(event, isApplePlatform()) });
                    }
                }}
                onDoubleClick={() => setRenaming(true)}
                onDragStart={(event) => onDrag(view.id, event.dataTransfer)}
                onDragEnd={() => onDrag(null)}
                onKeyDown={(e) => {
                    if (e.key === 'F2') {
                        // A double click still renames the row in place; the key goes to the dialog,
                        // where the name and the mark sit together.
                        e.preventDefault();
                        askViewSettings(view.id);
                    }
                    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && row.expandable && row.expanded !== (e.key === 'ArrowRight')) {
                        e.preventDefault();
                        onToggle();
                    }
                }}
            >
                {/* The view's mark, swapped for the chevron under the pointer, so a folded row and an
                    open one read the same at rest. The padding grows the target to 24 pixels and the
                    negative margin gives the space back. */}
                <span
                    role="presentation"
                    className={clsx(ICON_SLOT, row.expandable && '-m-1 box-content rounded-md p-1 hover:bg-surface-hover')}
                    onClick={(e) => {
                        if (row.expandable) {
                            e.stopPropagation();
                            onToggle();
                        }
                    }}
                >
                    {glyph(clsx('col-start-1 row-start-1', row.expandable && 'group-hover:hidden group-focus-visible:hidden'))}
                    {row.expandable && <FoldChevron open={row.expanded} />}
                </span>
                <span className="min-w-0 truncate">{view.kind === 'browser' ? title : view.name}</span>
                {/* Color alone would say nothing to a screen reader, and a view standing in another
                    cell is not the same as one that is closed. */}
                {row.beside && <span className="sr-only">{t('sidebar.openInAnotherCell')}</span>}
                <span className="grow" />
                <FlagMark color={view.flag} />
                {unsaved && (
                    <Tooltip label={t('sidebar.unsavedFile')}>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-muted" />
                    </Tooltip>
                )}
                <AgentMarks node={marked} endpointId={row.target?.endpointId ?? endpointId} alertsId={alertsId} />
                {/* Last, after the dots that are the news. Only a shared row is marked, since a view is
                    private until someone says otherwise; never in the accent. */}
                {view.shared && (
                    <Tooltip label={t('sidebar.shared')}>
                        <Icon icon={Users} size={12} className="shrink-0 text-text-faint" />
                    </Tooltip>
                )}
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
                {ofThisProject && (
                    <>
                        <ContextMenu.Item onClick={() => showView(view.id, { newTab: true })}>
                            <Icon icon={PanelTop} size={14} /> {t('viewMenu.openInNewTab')}
                        </ContextMenu.Item>
                        {canMoveToNewWindow(view.id) && (
                            <ContextMenu.Item onClick={() => moveViewToNewWindow(view.id)}>
                                <Icon icon={PictureInPicture2} size={14} /> {t('viewWindows.openInNewWindow')}
                            </ContextMenu.Item>
                        )}
                        <ContextMenu.Separator />
                    </>
                )}
                {view.self && <SnoozeMenuItems endpointId={endpointId} nodeId={snoozeTargetOf(view.self)} needsYou={needsYouOf(view.self)} />}
                <ViewMenuItems viewId={view.id} kind={view.kind} onSidebar />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

export function ProjectHeading({
    group,
    tabbable,
    menu,
    onDrag
}: RowProps & {
    group: SidebarGroup;
    menu(row: ProjectMenuRow): ReactNode;
    onDrag?(transfer: DataTransfer | null): void;
}) {
    const { t } = useTranslation('shell');
    const machineIcon = useServers((state) => state.byEndpoint[group.endpointId]?.icon ?? null);
    const collapse = (value: boolean) => useSidebarProjects.getState().collapse(group.key, value);
    return (
        <ContextMenu.Root>
            <MaybeTooltip label={`${group.summary.name} · ${group.machineLabel}`}>
                <ContextMenu.Trigger
                    render={<ListRow variant="inset" render={<button type="button" />} />}
                    data-sidebar-row={`project:${group.key}`}
                    draggable={onDrag !== undefined}
                    onDragStart={onDrag === undefined ? undefined : (event) => onDrag(event.dataTransfer)}
                    onDragEnd={onDrag === undefined ? undefined : () => onDrag(null)}
                    tabIndex={tabbable ? 0 : -1}
                    aria-expanded={!group.collapsed}
                    aria-label={`${group.summary.name} · ${group.machineLabel}${group.active ? ` · ${t('sidebar.activeProject')}` : ''}`}
                    onClick={() => collapse(!group.collapsed)}
                    onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                            event.preventDefault();
                            collapse(event.key === 'ArrowLeft');
                        }
                    }}
                    className={clsx(ROW, 'group font-medium text-text hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent-on-surface')}
                >
                    <span className={ICON_SLOT}>
                        <ProjectGlyph
                            projectId={group.summary.projectId}
                            endpointId={group.endpointId}
                            icon={group.summary.icon}
                            size={14}
                            scratch={group.summary.scratch === true}
                            color={group.summary.color}
                            className="col-start-1 row-start-1 group-hover:hidden group-focus-visible:hidden"
                        />
                        <FoldChevron open={!group.collapsed} />
                    </span>
                    <span className="min-w-0 grow truncate">{group.summary.name}</span>
                    <Tooltip label={group.machineLabel}>
                        <span className="grid h-8 w-6 shrink-0 place-items-center text-text-faint" aria-label={group.machineLabel}>
                            <MachineGlyph icon={machineIcon} size={14} />
                        </span>
                    </Tooltip>
                    {group.state === 'ready' && <WaitingCount count={group.waitingCount} />}
                </ContextMenu.Trigger>
            </MaybeTooltip>
            <ContextMenu.Popup>
                {menu({ endpointId: group.endpointId, machineLabel: group.machineLabel, connected: group.state !== 'offline', summary: group.summary })}
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/*
 * A line between projects that a person put there, with its label as a heading on the line. A heading
 * folds away the projects under it, and drags and moves the way a project heading does.
 */
export function ProjectSeparatorRow({
    separator,
    tabbable,
    moveItems,
    onDrag
}: RowProps & {
    separator: SidebarSeparator;
    moveItems: ReactNode;
    onDrag(transfer: DataTransfer | null): void;
}) {
    const { t } = useTranslation(['shell', 'common']);
    const renaming = useSidebarProjects((state) => state.renamingSeparatorId === separator.id);
    const rename = (on: boolean): void => useSidebarProjects.getState().setRenamingSeparator(on ? separator.id : null);
    const folds = separator.label !== '';
    const open = !separator.folded;
    const fold = (folded: boolean): void => useSidebarProjects.getState().foldSeparator(separator.id, folded);
    if (renaming) {
        return (
            <div className="mt-3 mb-1 flex h-8 w-full items-center px-2">
                <RenameInput
                    className="text-sm"
                    value={separator.label}
                    placeholder={t('sidebar.separatorLabel')}
                    onDone={(next) => {
                        if (next !== undefined) {
                            useSidebarProjects.getState().renameSeparator(separator.id, next ?? '');
                        }
                        rename(false);
                    }}
                />
            </div>
        );
    }
    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<div />}
                draggable
                role="separator"
                aria-label={separator.label || t('sidebar.separator')}
                data-sidebar-row={separatorKey(separator.id)}
                tabIndex={tabbable ? 0 : -1}
                aria-expanded={folds ? open : undefined}
                className={clsx('group focus-ring flex w-full cursor-default items-center', separator.label ? 'mt-3 mb-1 h-8 gap-2 px-2' : 'my-1 h-6')}
                // A click on a heading folds, so only a bare line still opens its field on a double click.
                onClick={folds ? () => fold(open) : undefined}
                onDoubleClick={separator.label === '' ? () => rename(true) : undefined}
                onDragStart={(event) => onDrag(event.dataTransfer)}
                onDragEnd={() => onDrag(null)}
                onKeyDown={(e) => {
                    if (e.key === 'F2') {
                        e.preventDefault();
                        rename(true);
                    }
                    if (folds && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        fold(open);
                    }
                    if (folds && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                        e.preventDefault();
                        fold(e.key === 'ArrowLeft');
                    }
                }}
            >
                {separator.label ? (
                    <>
                        <SectionLabel render={<span />} className="min-w-0 shrink truncate">
                            {separator.label}
                        </SectionLabel>
                        <span className="h-px grow bg-border-soft" />
                        <Icon icon={ChevronRight} size={14} className={clsx('shrink-0 text-text-faint', open && 'rotate-90')} />
                    </>
                ) : (
                    <span className="-mx-2 h-px grow bg-border-soft" />
                )}
            </ContextMenu.Trigger>
            <ContextMenu.Popup finalFocus={() => useSidebarProjects.getState().renamingSeparatorId !== separator.id}>
                <ContextMenu.Item onClick={() => rename(true)}>
                    <Icon icon={Pencil} size={14} /> {t('common:action.rename')} <Kbd shortcut={KEY_SHORTCUTS.rename} />
                </ContextMenu.Item>
                {moveItems}
                <ContextMenu.Separator />
                <ContextMenu.Item className="text-status-error" onClick={() => useSidebarProjects.getState().removeSeparator(separator.id)}>
                    <Icon icon={Trash} size={14} /> {t('common:action.delete')}
                </ContextMenu.Item>
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/*
 * The plus under a project's views, so it is plain which project a new view lands in. Another project
 * is switched to first, and its menu opens once it is on screen, since every row of it acts on the
 * project the window shows.
 */
export function NewViewRow({ group, rowId, tabbable }: RowProps & { group: SidebarGroup; rowId: string }) {
    const { t } = useTranslation('shell');
    const asked = useSidebarProjects((state) => state.newViewFor === group.key);
    const [open, setOpen] = useState(false);
    const inset = useInset(false);
    const common = {
        variant: 'inset' as const,
        'data-sidebar-row': rowId,
        tabIndex: tabbable ? 0 : -1,
        className: clsx(ROW, inset, ROW_PLAIN, 'focus-visible:outline-2 focus-visible:outline-accent-on-surface')
    };
    const label = (text: string): ReactNode => (
        <>
            <span className={ICON_SLOT}>
                <Icon icon={Plus} size={14} />
            </span>
            <span className="min-w-0 truncate">{text}</span>
        </>
    );
    // The views of a Chats project are its chats, so its plus makes one; a canvas or a terminal there still comes from the File menu and the palette.
    if (group.summary.scratch === true) {
        return (
            <ListRow {...common} render={<button type="button" />} onClick={() => void newChatOn(group.endpointId)}>
                {label(t('chats.newChat'))}
            </ListRow>
        );
    }
    if (!group.active) {
        return (
            <ListRow
                {...common}
                render={<button type="button" />}
                onClick={async () => {
                    if (await showSidebarProject(group.endpointId, group.summary.projectId)) {
                        useSidebarProjects.getState().askNewView(group.key);
                    }
                }}
            >
                {label(t('sidebar.newView'))}
            </ListRow>
        );
    }
    return (
        <Menu.Root
            open={open || asked}
            onOpenChange={(next) => {
                if (asked) {
                    useSidebarProjects.getState().askNewView(null);
                }
                setOpen(next);
            }}
        >
            <Menu.Trigger render={<ListRow {...common} render={<button type="button" />} />}>{label(t('sidebar.newView'))}</Menu.Trigger>
            <Menu.Popup side="bottom" align="start" className="min-w-52">
                <NewViewItems />
            </Menu.Popup>
        </Menu.Root>
    );
}

interface PlainRowProps extends RowProps {
    rowId: string;
    className: string;
    /* A row with nowhere to go: a heading, a view of a newer Ruimte, a project whose folder is gone. */
    inert: boolean;
    /* The machine a snooze goes to, and the agent it puts aside. */
    endpointId: string;
    asked: SidebarNode | null;
    snoozable: boolean;
    waiting?: boolean;
    tooltip?: string;
    expanded?: boolean;
    describedBy?: string;
    onOpen(): void;
    onKeyDown?(event: KeyboardEvent<HTMLElement>): void;
    children: ReactNode;
}

/* A row that only opens: nothing of another project is renamed, dragged or edited from here. */
function PlainRow({
    rowId,
    className,
    inert,
    endpointId,
    asked,
    snoozable,
    waiting = false,
    tooltip,
    expanded,
    describedBy,
    tabbable,
    onOpen,
    onKeyDown,
    children
}: PlainRowProps) {
    const { t } = useTranslation('common');
    const needsYou = asked !== null && needsYouOf(asked);
    const button = (
        <MaybeTooltip label={tooltip}>
            <ListRow
                variant="inset"
                render={<button type="button" />}
                data-sidebar-row={rowId}
                tabIndex={tabbable ? 0 : -1}
                aria-disabled={inert || undefined}
                aria-expanded={expanded}
                aria-describedby={describedBy}
                onClick={inert ? undefined : onOpen}
                onKeyDown={onKeyDown}
                className={clsx(
                    ROW,
                    'group focus-visible:outline-2 focus-visible:outline-accent-on-surface',
                    inert ? 'cursor-default text-text-faint' : waiting ? ROW_WAITING : ROW_PLAIN,
                    className
                )}
            >
                {children}
            </ListRow>
        </MaybeTooltip>
    );
    const shown =
        snoozable && asked !== null ? (
            <SnoozableRow endpointId={endpointId} nodeId={asked.id}>
                {button}
            </SnoozableRow>
        ) : (
            button
        );

    if (inert) {
        return shown;
    }

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger render={<div />} onContextMenu={ignorePortalContextMenu}>
                {shown}
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
                {/* Above the rest as on every other row: it ends in a line of its own. */}
                {asked !== null && (needsYou || asked.snoozedUntil) && (
                    <SnoozeMenuItems endpointId={endpointId} nodeId={snoozeTargetOf(asked)} needsYou={needsYou} />
                )}
                <ContextMenu.Item onClick={onOpen}>
                    <Icon icon={SquareArrowOutUpRight} size={14} /> {t('action.open')}
                </ContextMenu.Item>
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/*
 * An agent this window has no node of: one of another project, or the run of a routine. Under the heading of its
 * project (`underProject`) a run stands among views and wears the clock of Routines.
 */
export function AgentRow({
    row,
    endpointId,
    inert = false,
    underProject = false,
    snoozable,
    tabbable,
    onOpen
}: RowProps & { row: SidebarNodeRow; endpointId: string; inert?: boolean; underProject?: boolean; snoozable: boolean; onOpen(): void }) {
    const { node } = row;
    const alertsId = useId();
    const nestedInset = useInset(true);
    const flatInset = useInset(false);

    return (
        <PlainRow
            rowId={row.rowId}
            className={clsx(row.viewName === null && !node.run ? nestedInset : flatInset)}
            inert={inert}
            endpointId={endpointId}
            asked={node}
            // Only an agent is put aside; a command or a launch that runs has none.
            snoozable={snoozable && node.run?.answers !== false}
            waiting={underProject}
            describedBy={describedByAlerts(node, alertsId)}
            tabbable={tabbable}
            onOpen={onOpen}
        >
            <span className={ICON_SLOT}>
                {underProject ? (
                    <Icon icon={Clock} size={14} />
                ) : node.kind === 'browser' ? (
                    <Icon icon={Globe} size={14} />
                ) : (
                    <RowIcon id={node.id} kind={node.kind} provider={node.provider} />
                )}
            </span>
            <AgentTitle node={node} place={viewNameOf(row)} tagged={!underProject} />
            <span className={SNOOZE_MARKS}>
                <AgentMarks node={node} endpointId={endpointId} alertsId={alertsId} />
            </span>
        </PlainRow>
    );
}

export function BackgroundRow({
    row,
    group,
    tabbable,
    snoozable
}: RowProps & {
    row: SidebarViewRow | SidebarNodeRow;
    group: SidebarGroup;
    snoozable: boolean;
}) {
    const { endpointId } = group;
    const { projectId, available } = group.summary;

    if (row.type === 'node') {
        const target = { endpointId, projectId, viewId: row.viewId, nodeId: row.node.id };

        return (
            <AgentRow
                row={row}
                endpointId={endpointId}
                inert={!available}
                snoozable={snoozable}
                tabbable={tabbable}
                onOpen={() => void openSidebarTarget(target)}
            />
        );
    }

    return <BackgroundViewRow row={row} group={group} tabbable={tabbable} />;
}

function BackgroundViewRow({ row, group, tabbable }: RowProps & { row: SidebarViewRow; group: SidebarGroup }) {
    const { t } = useTranslation('shell');
    const lineInset = useLineInset();
    const flatInset = useInset(false);
    const { view, expandable, expanded } = row;
    const marked = markedOf(row);
    const alertsId = useId();
    const { endpointId } = group;
    const { projectId } = group.summary;

    if (view.kind === 'separator') {
        // The same line as in the open project, so a project keeps its height when another one opens.
        return (
            <div
                role="separator"
                aria-label={t('viewKinds.separator')}
                data-sidebar-row={row.rowId}
                tabIndex={tabbable ? 0 : -1}
                className={clsx(SEPARATOR, row.headingBelow ? 'h-3 items-end' : 'h-4 items-center')}
            >
                <span className={clsx(lineInset, 'h-px grow bg-border-soft')} />
            </div>
        );
    }

    const foldsAsChat = expandable && view.kind === 'chat';
    const toggle = (): void => {
        if (foldsAsChat) {
            useSidebarProjects.getState().foldChat(endpointKey(endpointId, view.id), expanded);
        } else {
            useSidebarProjects.getState().expandView(group.key, view.id, !expanded);
        }
    };

    return (
        <PlainRow
            rowId={row.rowId}
            className={clsx(flatInset)}
            inert={view.kind === 'subheader' || view.kind === 'unknown' || !group.summary.available}
            endpointId={endpointId}
            asked={view.self}
            snoozable={false}
            tooltip={view.name}
            expanded={expandable ? expanded : undefined}
            describedBy={describedByAlerts(marked, alertsId)}
            tabbable={tabbable}
            onOpen={() => void openSidebarTarget({ endpointId, projectId, viewId: view.id })}
            onKeyDown={(event) => {
                if (expandable && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                    event.preventDefault();
                    if (expanded !== (event.key === 'ArrowRight')) {
                        toggle();
                    }
                }
            }}
        >
            <span
                className={ICON_SLOT}
                onClick={(event) => {
                    if (expandable) {
                        event.stopPropagation();
                        toggle();
                    }
                }}
            >
                {expandable && <FoldChevron open={expanded} />}
                {view.kind === 'browser' && !view.icon && !view.image ? (
                    <Icon icon={Globe} size={14} />
                ) : (
                    <ViewGlyph
                        id={view.id}
                        kind={view.kind}
                        icon={view.icon}
                        image={view.image}
                        projectId={projectId}
                        endpointId={endpointId}
                        provider={view.provider}
                        path={view.path}
                        className={clsx('col-start-1 row-start-1', expandable && 'group-hover:hidden group-focus-visible:hidden')}
                    />
                )}
            </span>
            <span className="min-w-0 truncate">{view.name}</span>
            <span className="grow" />
            <AgentMarks node={marked} endpointId={endpointId} alertsId={alertsId} />
            {view.shared && <Icon icon={Users} size={12} className="shrink-0 text-text-faint" />}
        </PlainRow>
    );
}
