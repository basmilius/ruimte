import type { z } from 'zod';
import { canvasGroupItems, withHeldIds } from './canvas-groups.ts';
import {
    CANVAS_GRID,
    groupMemberIds,
    groupRect,
    nodeSizeOf,
    PLACEMENT_GAP,
    spellsOutMembers,
    withMemberIds,
    type NodeRect,
    type NodeSizes
} from './node-defaults.ts';
import {
    edgeRole,
    type ProjectEdge,
    isCanvasView,
    isDesignView,
    isDiagramView,
    isDividerView,
    isDrawingView,
    isExtensionView,
    isSessionView,
    isUnknownView,
    type NodeTitleSource,
    ProjectArtifactViewSchema,
    ProjectBrowserViewSchema,
    ProjectCanvasViewSchema,
    ProjectChatViewSchema,
    type ProjectCanvasView,
    ProjectDeviceViewSchema,
    ProjectDiagramViewSchema,
    ProjectDrawingViewSchema,
    type ProjectIconChoice,
    type ProjectNode,
    ProjectNodeSchema,
    ProjectTerminalViewSchema,
    type ProjectView,
    type ViewImage,
    viewChats,
    designNodeChats,
    withRenamedDesignChat,
    isDesignNode,
    isDesignPath,
    nodeChats,
    ProjectDesignViewSchema,
    standaloneOf
} from './project.ts';
import { designFolderOf } from './ruimte-folder.ts';

/*
 * Shared view-list rules used by the client and canvas verbs. Viewport state stays client-side;
 * these functions preserve project-wide ids and edges.
 */

/* The keys of a stored entry that its schema has no field for: what a newer Ruimte added and this one carries along. */
function extraFieldsOf(entry: object, schema: z.ZodObject): Record<string, unknown> {
    return Object.fromEntries(Object.entries(entry).filter(([key]) => !(key in schema.shape)));
}

export function emptyCanvasView(id: string, name: string): ProjectCanvasView {
    return {
        kind: 'canvas',
        id,
        name,
        nodes: [],
        texts: [],
        edges: [],
        layouts: []
    };
}

/* Every id the project uses, view and node alike: together they are the keys of one session map. */
export function idsInViews(views: readonly ProjectView[]): Set<string> {
    const ids = new Set<string>();
    for (const view of views) {
        ids.add(view.id);
        for (const chat of viewChats(view)) {
            ids.add(chat.id);
        }
        if (isCanvasView(view)) {
            for (const item of [...view.nodes, ...view.texts, ...view.edges]) {
                ids.add(item.id);
            }
            for (const chat of view.nodes.flatMap(designNodeChats)) {
                ids.add(chat.id);
            }
        }
    }
    return ids;
}

function viewIndexOf(views: readonly ProjectView[], id: string): number {
    return views.findIndex((view) => view.id === id);
}

/*
 * The list with one view added, under `afterId` or at the end. The id has to be free: a repeat
 * would make two things answer to one session id, which is what `duplicateIdIn` refuses at parse.
 */
export function withView(views: readonly ProjectView[], view: ProjectView, afterId?: string): ProjectView[] {
    const at = afterId === undefined ? -1 : viewIndexOf(views, afterId);
    if (at === -1) {
        return [...views, view];
    }
    return [...views.slice(0, at + 1), view, ...views.slice(at + 1)];
}

/*
 * A renamed view, or null when the name and its source are already what is asked for: a page that
 * reopens on its own name claims no edit, and neither side should write a rev for it. A divider
 * carries a bare label and no `titleSource`, since nothing it hosts could rename it.
 */
export function withRenamedView(views: readonly ProjectView[], id: string, name: string, source: NodeTitleSource | null = 'user'): ProjectView[] | null {
    const current = views.find((view) => view.id === id);
    if (!current) {
        return withRenamedLaterChat(views, id, name, source);
    }
    // A view of an unknown kind is written back as it was read, so a new name reaches the file only through an extension's own entry.
    if (
        (isUnknownView(current) && !isExtensionView(current)) ||
        (current.name === name && (isDividerView(current) || isUnknownView(current) || (current.titleSource ?? null) === source))
    ) {
        return null;
    }
    return views.map((view) => {
        if (view.id !== id) {
            return view;
        }
        if (isUnknownView(view)) {
            return { ...view, name, raw: { ...view.raw, name } };
        }
        return isDividerView(view) ? { ...view, name } : { ...view, name, titleSource: source ?? undefined };
    });
}

/* A later chat of a design view is no view of its own, so its name lives in the design's list of chats. */
function withRenamedLaterChat(views: readonly ProjectView[], id: string, name: string, source: NodeTitleSource | null): ProjectView[] | null {
    const design = views.find((view) => isDesignView(view) && designNodeChats(view).some((chat) => chat.id === id));
    if (design === undefined || !isDesignView(design)) {
        return null;
    }
    const chats = withRenamedDesignChat(design.chats ?? [], id, name, source);

    return chats === null ? null : views.map((view) => (view === design ? { ...design, chats } : view));
}

/* A mark a person or an agent picked over the one the view's kind gives it; null hands it back. */
export function withViewIcon(views: readonly ProjectView[], id: string, icon: ProjectIconChoice | null): ProjectView[] | null {
    const current = views.find((view) => view.id === id);
    // A divider marks the list rather than standing in it, so there is nothing to override.
    if (!current || isDividerView(current) || isUnknownView(current) || ((current.icon ?? null) === null && icon === null && current.iconImage === undefined)) {
        return null;
    }
    // A mark picked or cleared is the last thing a person did, so it takes the image away too; undo puts both back.
    return views.map((view) => (view.id === id ? { ...view, icon: icon ?? undefined, iconImage: undefined } : view));
}

/* The image a view wears over its mark; null takes it away and the mark it kept shows again. */
export function withViewImage(views: readonly ProjectView[], id: string, image: ViewImage | null): ProjectView[] | null {
    const current = views.find((view) => view.id === id);
    if (!current || isDividerView(current) || isUnknownView(current) || sameViewImage(current.iconImage ?? null, image)) {
        return null;
    }
    return views.map((view) => (view.id === id ? { ...view, iconImage: image ?? undefined } : view));
}

export function sameViewImage(a: ViewImage | null, b: ViewImage | null): boolean {
    if (a === null || b === null) {
        return a === b;
    }
    return a.light.digest === b.light.digest && a.light.ext === b.light.ext && a.dark?.digest === b.dark?.digest && a.dark?.ext === b.dark?.ext;
}

/* Another place in the sidebar. `toIndex` is the place in the list the view ends up at. */
export function withMovedView(views: readonly ProjectView[], id: string, toIndex: number): ProjectView[] | null {
    const at = viewIndexOf(views, id);
    if (at === -1 || toIndex === at) {
        return null;
    }
    const rest = views.filter((view) => view.id !== id);
    rest.splice(Math.max(0, Math.min(rest.length, toIndex)), 0, views[at]!);
    return rest;
}

/*
 * A copy goes right under its source. Every id inside is renamed so no node resumes the original's
 * session; a drawing or diagram's content is a file the daemon copies.
 */
export function withDuplicatedView(views: readonly ProjectView[], id: string, nextId: (prefix: string) => string): { views: ProjectView[]; id: string } | null {
    const source = views.find((view) => view.id === id);
    if (!source || (!isCanvasView(source) && !isDrawingView(source) && !isDiagramView(source))) {
        return null;
    }
    const copy: ProjectView = isCanvasView(source)
        ? copyOfCanvas(source, `${source.name} copy`, nextId)
        : {
              ...extraFieldsOf(source, source.kind === 'drawing' ? ProjectDrawingViewSchema : ProjectDiagramViewSchema),
              kind: source.kind,
              id: nextId('view'),
              name: `${source.name} copy`
          };
    return { views: withView(views, copy, id), id: copy.id };
}

/*
 * A design stays out of the copy: its later chats carry ids and sessions of their own and its folder is
 * its own, so a copy would share both with the original.
 */
function copyOfCanvas(view: ProjectCanvasView, name: string, nextId: (prefix: string) => string): ProjectCanvasView {
    const left = new Set(view.nodes.filter(isDesignNode).map((node) => node.id));
    const nodes = view.nodes.filter((node) => !left.has(node.id));
    const renamed = new Map<string, string>();
    for (const node of nodes) {
        renamed.set(node.id, nextId(node.kind));
    }
    for (const text of view.texts) {
        renamed.set(text.id, nextId('text'));
    }
    for (const line of view.lines ?? []) {
        renamed.set(line.id, nextId('line'));
    }
    const idOf = (id: string): string => renamed.get(id) ?? id;
    const remap = <T>(record: Record<string, T>): Record<string, T> =>
        Object.fromEntries(Object.entries(record).flatMap(([id, value]) => (left.has(id) ? [] : [[idOf(id), value]])));
    return {
        ...extraFieldsOf(view, ProjectCanvasViewSchema),
        kind: 'canvas',
        id: nextId('view'),
        name,
        nodes: nodes.map((node) => {
            const copy = { ...node, id: idOf(node.id), resume: undefined };

            return node.memberIds === undefined || !spellsOutMembers(node) ? copy : withMemberIds(copy, node.memberIds.filter((id) => !left.has(id)).map(idOf));
        }),
        texts: view.texts.map((text) => ({ ...text, id: idOf(text.id) })),
        edges: view.edges
            .filter((edge) => !left.has(edge.from) && !left.has(edge.to))
            .map((edge) => ({ ...edge, id: nextId('edge'), from: idOf(edge.from), to: idOf(edge.to) })),
        layouts: view.layouts.map((layout) => ({ ...layout, nodes: remap(layout.nodes), texts: remap(layout.texts) })),
        ...(view.lines ? { lines: view.lines.map((line) => ({ ...line, id: idOf(line.id) })) } : {})
    };
}

/* Null for an id the project does not have. */
export function withoutView(views: readonly ProjectView[], id: string): { views: ProjectView[]; removed: ProjectView } | null {
    const removed = views.find((view) => view.id === id);
    if (!removed) {
        return null;
    }
    return { views: views.filter((view) => view.id !== id), removed };
}

/*
 * Keeps the node's id and so its session. Only a chat, terminal, browser, device or artifact can stand
 * on its own; its lines stay behind, since an edge lives on the canvas it was drawn on.
 */
export function withNodeAsView(views: readonly ProjectView[], nodeId: string): { views: ProjectView[]; view: ProjectView } | null {
    const source = views.find((view) => isCanvasView(view) && view.nodes.some((node) => node.id === nodeId));
    if (!source || !isCanvasView(source)) {
        return null;
    }
    const node = source.nodes.find((candidate) => candidate.id === nodeId)!;
    if (
        node.kind !== 'chat' &&
        node.kind !== 'terminal' &&
        node.kind !== 'browser' &&
        node.kind !== 'device' &&
        node.kind !== 'artifact' &&
        !(node.kind === 'design' && node.path !== undefined && isDesignPath(node.path))
    ) {
        return null;
    }
    const extras = extraFieldsOf(node, ProjectNodeSchema);
    const named = { id: node.id, name: node.title, ...(node.titleSource ? { titleSource: node.titleSource } : {}) };
    let view: ProjectView;
    if (node.kind === 'design') {
        // Raw, so a later chat this version cannot read stays with its design.
        const chats = node.chats ?? [];
        view = {
            ...extras,
            kind: 'design',
            ...named,
            node: standaloneOf(node),
            path: node.path!,
            ...(chats.length > 0 ? { chats } : {})
        };
    } else if (node.kind === 'artifact') {
        view = { kind: 'artifact', ...named, node: { ...extras, ...(node.artifact ? { artifact: node.artifact } : {}) } };
    } else if (node.kind === 'browser') {
        view = {
            ...extras,
            kind: 'browser',
            ...named,
            url: node.url ?? '',
            ...(node.browserOwner ? { browserOwner: node.browserOwner } : {})
        };
    } else if (node.kind === 'device') {
        if (!node.device) {
            return null;
        }
        view = { ...extras, kind: 'device', ...named, device: node.device };
    } else {
        view = {
            kind: node.kind,
            ...named,
            node: {
                ...extras,
                cwd: node.cwd,
                command: node.command,
                resume: node.resume,
                provider: node.provider,
                account: node.account,
                providerFixed: node.providerFixed,
                runtimeMode: node.runtimeMode,
                accent: node.accent
            }
        };
    }
    const stripped = withoutNode(source, nodeId);
    return {
        views: withView(
            views.map((candidate) => (candidate.id === source.id ? stripped : candidate)),
            view,
            source.id
        ),
        view
    };
}

const VIEW_SCHEMAS_OF_SESSIONS = {
    chat: ProjectChatViewSchema,
    terminal: ProjectTerminalViewSchema,
    browser: ProjectBrowserViewSchema,
    device: ProjectDeviceViewSchema,
    artifact: ProjectArtifactViewSchema,
    design: ProjectDesignViewSchema
} as const;

/*
 * The way back: a view of its own becomes a node on a canvas again, under the same id. `at` is
 * where the node's top left corner goes, which only the side with a viewport can work out; `sizes`
 * are the machine's own sizes for a kind.
 */
export function withViewAsNode(
    views: readonly ProjectView[],
    viewId: string,
    canvasViewId: string,
    at: { x: number; y: number },
    sizes?: NodeSizes
): { views: ProjectView[]; node: ProjectNode } | null {
    const source = views.find((view) => view.id === viewId);
    const target = views.find((view) => view.id === canvasViewId);
    // A drawing is a file, not a session, so it is mirrored onto a canvas instead of moved there.
    if (!source || !(isSessionView(source) || source.kind === 'artifact') || !target || !isCanvasView(target)) {
        return null;
    }
    const own =
        source.kind === 'browser'
            ? { url: source.url, ...(source.browserOwner ? { browserOwner: source.browserOwner } : {}) }
            : source.kind === 'device'
              ? { device: source.device }
              : source.kind === 'design'
                ? { ...source.node, path: source.path, ...(source.chats ? { chats: source.chats } : {}) }
                : source.node;
    // The identity and frame come last: a stored `node` is loose and must not decide them.
    const node: ProjectNode = {
        ...extraFieldsOf(source, VIEW_SCHEMAS_OF_SESSIONS[source.kind]),
        ...own,
        id: source.id,
        kind: source.kind,
        title: source.name,
        ...(source.titleSource ? { titleSource: source.titleSource } : {}),
        ...at,
        ...nodeSizeOf(sizes, source.kind)
    };
    const next = views
        .filter((view) => view.id !== viewId)
        .map((view) => (view.id === canvasViewId && isCanvasView(view) ? { ...view, nodes: [...view.nodes, node] } : view));
    return { views: next, node };
}

/* Where a move puts its items: a canvas there already is, or one made in the same write under the source in the sidebar. */
export type ItemsMoveTarget = { viewId: string } | { newCanvas: { id: string; name: string } };

/* What a move of items to another canvas did, for the side that confirms it, reports it and takes it back. */
export interface ItemsMove {
    views: ProjectView[];
    sourceViewId: string;
    targetViewId: string;
    // The target was made by this move.
    created: boolean;
    // What moved, each in its stacking order on the source: the named ids and everything their groups hold.
    nodeIds: string[];
    textIds: string[];
    lineIds: string[];
    // Edges with both ends among what moved, which go along.
    edgeIds: string[];
    // Edges between what moved and what stayed, as they were: an edge lives on one canvas, so these are gone.
    droppedEdges: ProjectEdge[];
    // The one translation every moved item got.
    offset: { x: number; y: number };
}

/* The kinds a dropped edge is told by: what an agent loses with it differs. A line a newer Ruimte drew with a role this one does not know is `other`. */
export interface EdgeKindCounts {
    context: number;
    target: number;
    origin: number;
    other: number;
}

/* An edge without a role is the context line every version has drawn. */
export function edgeKindOf(edge: ProjectEdge): keyof EdgeKindCounts {
    return edge.role === undefined ? 'context' : (edgeRole(edge) ?? 'other');
}

export function edgeKindCounts(edges: readonly ProjectEdge[]): EdgeKindCounts {
    const counts: EdgeKindCounts = { context: 0, target: 0, origin: 0, other: 0 };

    for (const edge of edges) {
        counts[edgeKindOf(edge)] += 1;
    }

    return counts;
}

/*
 * What a move changes besides where things stand, as facts: the question a person reads and the check
 * before the save are both worded from these, so the two never differ.
 */
export interface ItemsMoveEffects {
    cutLines: EdgeKindCounts;
    /* The file the items go into, when that is not the one they were in. */
    sharing: 'shared' | 'private' | null;
    /* The folders of designs that change sides with them. */
    designFolders: { design: string; from: string; to: string }[];
}

/* `shared` says whether each canvas of the move is in the shared file; a canvas the move made is private. */
export function itemsMoveEffects(move: ItemsMove, shared: { source: boolean; target: boolean }): ItemsMoveEffects {
    const crosses = shared.source !== shared.target;
    const moved = new Set(move.nodeIds);
    const landed = move.views.find((view) => view.id === move.targetViewId);
    const designs = crosses && landed !== undefined && isCanvasView(landed) ? landed.nodes.filter((node) => moved.has(node.id)).filter(isDesignNode) : [];

    return {
        cutLines: edgeKindCounts(move.droppedEdges),
        sharing: crosses ? (shared.target ? 'shared' : 'private') : null,
        designFolders: designs.flatMap((design) => {
            if (design.path === undefined) {
                return [];
            }

            const from = designFolderOf({ path: design.path }, shared.source);
            const to = designFolderOf({ path: design.path }, shared.target);

            return from === to ? [] : [{ design: design.title, from, to }];
        })
    };
}

/* Things on a canvas a move places: a node by its frame, a text by its point (and its width when it has one), a line by both its ends. */
type PlacedContent = Pick<ProjectCanvasView, 'nodes' | 'texts' | 'lines'>;

/* The smallest frame around everything given, an open or collapsed group at the size it opens to; null for nothing. */
export function contentRect(content: PlacedContent): NodeRect | null {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    const take = (x: number, y: number, w: number, h: number): void => {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + w);
        bottom = Math.max(bottom, y + h);
    };

    for (const node of content.nodes) {
        const rect = node.kind === 'group' ? groupRect(node) : node;
        take(rect.x, rect.y, rect.w, rect.h);
    }

    for (const text of content.texts) {
        take(text.x, text.y, text.maxWidth ?? 0, 0);
    }

    for (const line of content.lines ?? []) {
        take(Math.min(line.x, line.endX), Math.min(line.y, line.endY), Math.abs(line.endX - line.x), Math.abs(line.endY - line.y));
    }

    return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/*
 * The one translation that puts moved items beside what a canvas already has: to the right of all of it,
 * a placement gap apart and top edges level, so nothing lands in or over a frame there. On an empty canvas
 * the items keep their places. Whole grid steps, so items on the grid stay on it.
 */
export function offsetBesideContent(target: PlacedContent, moving: PlacedContent): { x: number; y: number } {
    const there = contentRect(target);
    const here = contentRect(moving);

    if (there === null || here === null) {
        return { x: 0, y: 0 };
    }

    // `|| 0`, so a step that rounds to nothing is no -0 in what a test or a diff compares.
    return {
        x: Math.ceil((there.x + there.w + PLACEMENT_GAP - here.x) / CANVAS_GRID) * CANVAS_GRID || 0,
        y: Math.round((there.y - here.y) / CANVAS_GRID) * CANVAS_GRID || 0
    };
}

/*
 * Items of one canvas moved to another, every id and so every session intact: the nodes, texts and free
 * lines named, with everything a named group holds. Each goes whole, so a field a newer Ruimte wrote and
 * a node of a kind this one does not know go along. An edge goes along when both its ends do and is
 * dropped when one stays; a later chat of a design counts as its design. A group that goes along spells
 * out its members, so it never catches what stands on the target; one that stays lets go of what left
 * and stays even when nothing is left in it. The moved items keep their stacking order among themselves
 * and go on top of the target. `offset` is the one translation they all get, beside what the target has
 * when left out. Named layouts are left as they are: a layout passes over an id its canvas lacks.
 * Null for the same canvas, a view that is no canvas, a hidden canvas, an id the source does not have,
 * nothing to move or a new canvas whose id is taken.
 */
export function withItemsOnView(
    views: readonly ProjectView[],
    sourceViewId: string,
    ids: readonly string[],
    target: ItemsMoveTarget,
    offset?: { x: number; y: number }
): ItemsMove | null {
    const source = views.find((view) => view.id === sourceViewId);

    if (!source || !isCanvasView(source) || source.hidden === true || ids.length === 0) {
        return null;
    }

    let list: readonly ProjectView[] = views;
    let targetViewId: string;

    if ('newCanvas' in target) {
        if (idsInViews(views).has(target.newCanvas.id)) {
            return null;
        }

        targetViewId = target.newCanvas.id;
        list = withView(views, emptyCanvasView(target.newCanvas.id, target.newCanvas.name), sourceViewId);
    } else {
        targetViewId = target.viewId;
    }

    const destination = list.find((view) => view.id === targetViewId);

    if (!destination || !isCanvasView(destination) || destination.hidden === true || targetViewId === sourceViewId) {
        return null;
    }

    const lines = source.lines ?? [];
    const present = new Set([...source.nodes, ...source.texts, ...lines].map((item) => item.id));
    // What `lineEndOf` answers, read once: a later chat of a design goes by its design.
    const designOf = new Map(source.nodes.filter(isDesignNode).flatMap((design) => designNodeChats(design).map((chat) => [chat.id, design.id] as const)));
    const end = (id: string): string => designOf.get(id) ?? id;
    const named = ids.map(end);

    if (named.some((id) => !present.has(id))) {
        return null;
    }

    const moving = withHeldIds(source, named);
    // A group that goes along holds only what goes along, so only that is weighed for its members.
    const items = canvasGroupItems(source).filter((item) => moving.has(item.id));

    const goes = {
        nodes: source.nodes.filter((node) => moving.has(node.id)),
        texts: source.texts.filter((text) => moving.has(text.id)),
        lines: lines.filter((line) => moving.has(line.id))
    };

    const shift = offset ?? offsetBesideContent(destination, goes);
    const edgesAlong = source.edges.filter((edge) => moving.has(end(edge.from)) && moving.has(end(edge.to)));
    const droppedEdges = source.edges.filter((edge) => moving.has(end(edge.from)) !== moving.has(end(edge.to)));
    const leaving = new Set([...edgesAlong, ...droppedEdges].map((edge) => edge.id));

    const movedNodes = goes.nodes.map((node) => {
        const placed = { ...node, x: node.x + shift.x, y: node.y + shift.y };

        return node.kind === 'group' ? withMemberIds(placed, groupMemberIds(node, items)) : placed;
    });

    const stayingNodes = nodesWithout(source.nodes, moving);

    const movedTexts = goes.texts.map((text) => ({ ...text, x: text.x + shift.x, y: text.y + shift.y }));
    const movedLines = goes.lines.map((line) => ({ ...line, x: line.x + shift.x, y: line.y + shift.y, endX: line.endX + shift.x, endY: line.endY + shift.y }));

    const left: ProjectCanvasView = {
        ...source,
        nodes: stayingNodes,
        texts: source.texts.filter((text) => !moving.has(text.id)),
        edges: source.edges.filter((edge) => !leaving.has(edge.id)),
        ...(source.lines ? { lines: lines.filter((line) => !moving.has(line.id)) } : {})
    };

    const landed: ProjectCanvasView = {
        ...destination,
        nodes: [...destination.nodes, ...movedNodes],
        texts: [...destination.texts, ...movedTexts],
        edges: [...destination.edges, ...edgesAlong],
        ...(destination.lines || movedLines.length > 0 ? { lines: [...(destination.lines ?? []), ...movedLines] } : {})
    };

    return {
        views: list.map((view) => (view.id === sourceViewId ? left : view.id === targetViewId ? landed : view)),
        sourceViewId,
        targetViewId,
        created: 'newCanvas' in target,
        nodeIds: goes.nodes.map((node) => node.id),
        textIds: goes.texts.map((text) => text.id),
        lineIds: goes.lines.map((line) => line.id),
        edgeIds: edgesAlong.map((edge) => edge.id),
        droppedEdges,
        offset: shift
    };
}

/* The nodes that stay when `gone` leaves, a group no longer naming what left it. */
function nodesWithout(nodes: readonly ProjectNode[], gone: ReadonlySet<string>): ProjectNode[] {
    return nodes
        .filter((node) => !gone.has(node.id))
        .map((node) => {
            if (node.kind !== 'group' || !spellsOutMembers(node) || !(node.memberIds ?? []).some((id) => gone.has(id))) {
                return node;
            }

            return withMemberIds(
                node,
                (node.memberIds ?? []).filter((id) => !gone.has(id))
            );
        });
}

/* A canvas without one node and without the lines that ran to it: an edge lives on one canvas. */
function withoutNode(view: ProjectCanvasView, nodeId: string): ProjectCanvasView {
    return {
        ...view,
        nodes: nodesWithout(view.nodes, new Set([nodeId])),
        edges: view.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId)
    };
}

/* A node with a session behind it on the machine the project was opened on. */
export interface ViewSessionNode {
    id: string;
    kind: 'terminal' | 'chat';
}

function isSessionKind(kind: string): kind is ViewSessionNode['kind'] {
    return kind === 'terminal' || kind === 'chat';
}

// What keeps running on the machine for a view: a shell or a CLI. A browser page lives in a client, so it is none.
export function sessionNodesOfView(view: ProjectView): ViewSessionNode[] {
    if (isDesignView(view)) {
        return viewChats(view).map((chat) => ({ id: chat.id, kind: 'chat' }));
    }
    if (isSessionView(view)) {
        return isSessionKind(view.kind) ? [{ id: view.id, kind: view.kind }] : [];
    }
    if (!isCanvasView(view)) {
        return [];
    }
    return view.nodes.flatMap<ViewSessionNode>((node) => {
        if (isDesignNode(node)) {
            return nodeChats(node).map((chat) => ({ id: chat.id, kind: 'chat' }));
        }
        return isSessionKind(node.kind) ? [{ id: node.id, kind: node.kind }] : [];
    });
}
