import type { OutsideReference } from '@adecore/agents-react';
import { REFERENCE_ICONS, type Referable, type ReferableKind, type Referables } from '@adecore/agents-react/chat';
import {
    artifactOfReference,
    artifactReferenceId,
    canvasTextName,
    designNodeChats,
    isCanvasView,
    isChatNode,
    isDividerView,
    isExternalActor,
    isUnlistedView,
    type ArtifactSummary,
    type ProjectNode,
    type ProjectReferablesResult,
    type ProjectText,
    type ProjectView
} from '@ruimte/contracts';
import { Package, Plug } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useReachedProjects, useReachedReferables } from '@/chat/reached-referables';
import { useExtensionReferables } from '@/extensions/chat-references';
import { useChatDrawers } from '@/extensions/drawn-chats';
import { listedArtifacts, useArtifactList } from '@/output/artifacts';
import { openArtifact } from '@/output/open';
import { showInProject } from '@/project/open';
import { readProjectSource, subscribeProjectSource, type ProjectSource } from '@/project/project-source';
import { revealNode, showView } from '@/project/views';
import { loadedCanvas, type TextElement } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { memoByIdentity } from '@/state/identity-memo';
import { isThisMachine } from '@/state/local-machine';
import { useProject } from '@/state/project';
import { useServers } from '@/state/server';
import { useUi } from '@/state/ui';
import type { NodesOfView } from '@/state/view-nodes';

type ReachedProject = ProjectReferablesResult['projects'][number];
type Trail = NonNullable<Referable['trail']>;

/* `searchOnly` keeps a row out of the menu until a person types after the `#`. */
type ProjectReferable = Referable & { searchOnly?: boolean };

/* What a `#` reads of a node. The project source hands over each of these, and a drag or a resize changes none. */
type ReferableNode = Pick<ProjectNode, 'id' | 'kind' | 'title' | 'viewId' | 'path' | 'device' | 'machine' | 'chats'>;

/* A reader of a canvas view's texts, handed in so a test can pass its own. */
type TextsOfView = (view: ProjectView) => readonly ProjectText[];

/*
 * A node as a `#` reaches it, or null for one no verb reaches: a group, a node with nothing to read,
 * one on another machine. A node showing a drawing or a diagram stands for that view.
 */
function nodeReferable(node: ReferableNode): Omit<Referable, 'group'> | null {
    if (node.machine !== undefined) {
        return null;
    }
    switch (node.kind) {
        case 'chat':
        case 'terminal':
        case 'note':
        case 'browser':
            return { id: node.id, name: node.title, kind: node.kind };
        case 'design':
            return { id: node.id, name: node.title, kind: 'design' };
        case 'drawing':
        case 'diagram':
            return node.viewId ? { id: node.viewId, name: node.title, kind: node.kind } : null;
        case 'file':
            return node.path ? { id: node.id, name: node.title, kind: 'file' } : null;
        case 'device':
            return node.device ? { id: node.id, name: node.title, kind: 'device' } : null;
        default:
            return null;
    }
}

/* The chats on a canvas: its chat and design nodes, and the later chats of a design, which are no nodes of their own. */
function chatsOnCanvas(nodes: readonly ReferableNode[]): string[] {
    return nodes.flatMap((node) => {
        if (!isChatNode(node)) {
            return [];
        }

        return node.kind === 'design' ? [node.id, ...designNodeChats(node).map((chat) => chat.id)] : [node.id];
    });
}

const VIEW_KINDS: ReadonlySet<string> = new Set<ReferableKind>([
    'canvas',
    'design',
    'chat',
    'terminal',
    'browser',
    'device',
    'drawing',
    'diagram',
    'file',
    'database'
]);

export function viewReferable(view: ProjectView, draws?: (extensionId: string) => boolean): Referable | null {
    if (isDividerView(view) || isUnlistedView(view, draws) || !VIEW_KINDS.has(view.kind)) {
        return null;
    }
    return { id: view.id, name: view.name, kind: view.kind as ReferableKind, group: 'views' };
}

/*
 * The later chats of a design, which are no view or node of their own and stand under the design, itself under
 * `above`. The design's id is its first chat, so for that chat the design is left out and these stand on their own.
 */
export function laterDesignChats(
    design: { id: string; name: string; chats?: ProjectNode['chats'] },
    group: Referable['group'],
    above: Trail = []
): Referable[] {
    const trail = [...above, { id: design.id, name: design.name, kind: 'design' as const }];

    return designNodeChats(design).map((chat) => ({ id: chat.id, name: chat.name, kind: 'chat' as const, group, trail }));
}

/* A node on a canvas as a `#` reaches it, with the later chats of a design node under it. */
export function nodeReferables(node: ReferableNode, group: Referable['group'], above: Trail = []): Referable[] {
    const found = nodeReferable(node);

    if (found === null) {
        return [];
    }

    const own: Referable = { ...found, group, ...(above.length === 0 ? {} : { trail: above }) };

    return node.kind === 'design' ? [own, ...laterDesignChats({ id: node.id, name: node.title, chats: node.chats }, group, above)] : [own];
}

/* Where a chat asks from: a canvas it stands on, no canvas at all, or no chat yet, which reaches no node. */
type Place = ProjectView | 'no-canvas' | 'no-chat';

/* What one place offers every chat there, the chat that asks still included. */
interface Offer {
    items: readonly ProjectReferable[];

    /* How many items share a kind and name, which on a canvas is what tells twins apart by their canvas. */
    labelCounts: ReadonlyMap<string, number>;
}

function labelOf(item: Referable): string {
    return `${item.kind}\0${item.name.toLowerCase()}`;
}

function countLabels(items: readonly Referable[]): Map<string, number> {
    const counts = new Map<string, number>();

    for (const item of items) {
        const label = labelOf(item);

        counts.set(label, (counts.get(label) ?? 0) + 1);
    }

    return counts;
}

/* The offer without the chat that asks. A twin of that chat has nobody left to be told apart from. */
function offerWithout({ items, labelCounts }: Offer, chatId: string): readonly ProjectReferable[] {
    const own = items.filter((item) => item.id === chatId);

    if (own.length === 0) {
        return items;
    }

    const ownCounts = countLabels(own);

    return items
        .filter((item) => item.id !== chatId)
        .map((item) => {
            const label = labelOf(item);
            const gone = ownCounts.get(label) ?? 0;

            if (item.detail === undefined || gone === 0 || (labelCounts.get(label) ?? 0) - gone > 1) {
                return item;
            }

            const { detail: _detail, ...alone } = item;

            return alone;
        });
}

/*
 * What the messages of a project may point at with `#`: the nodes and texts of the canvas the chat is a node of,
 * then the views in sidebar order with the nodes of each other canvas under it, never the chat itself. Two of one name
 * and kind are told apart by the canvas the node stands on. The list of a canvas is put together once, for the first
 * chat that asks, and each chat only takes itself out.
 */
export class ProjectReferables {
    private readonly views: readonly ProjectView[];
    private readonly nodesOf: NodesOfView<ReferableNode>;
    private readonly textsOf: TextsOfView;
    private readonly draws: ((extensionId: string) => boolean) | undefined;
    private readonly offers = new Map<Place, Offer>();
    private canvases: ReadonlyMap<string, ProjectView> | null = null;

    constructor(views: readonly ProjectView[], nodesOf: NodesOfView<ReferableNode>, textsOf: TextsOfView, draws?: (extensionId: string) => boolean) {
        this.views = views;
        this.nodesOf = nodesOf;
        this.textsOf = textsOf;
        this.draws = draws;
    }

    of(chatId: string): readonly ProjectReferable[] {
        this.canvases ??= this.canvasesByChat();

        const place = this.canvases.get(chatId) ?? (chatId === '' ? 'no-chat' : 'no-canvas');
        let offer = this.offers.get(place);

        if (offer === undefined) {
            offer = this.offerAt(place);
            this.offers.set(place, offer);
        }

        return offerWithout(offer, chatId);
    }

    /* A chat that stands on two canvases asks from the first. */
    private canvasesByChat(): Map<string, ProjectView> {
        const canvases = new Map<string, ProjectView>();

        for (const view of this.views) {
            if (!isCanvasView(view) || isUnlistedView(view)) {
                continue;
            }

            for (const id of chatsOnCanvas(this.nodesOf(view))) {
                if (!canvases.has(id)) {
                    canvases.set(id, view);
                }
            }
        }

        return canvases;
    }

    private offerAt(place: Place): Offer {
        const canvas = typeof place === 'string' ? null : place;
        const onCanvas: Referable[] =
            canvas === null
                ? []
                : [
                      ...this.nodesOf(canvas).flatMap((node) => nodeReferables(node, 'canvas')),
                      ...this.textsOf(canvas).map((text) => ({
                          id: text.id,
                          name: canvasTextName(text.text),
                          kind: 'text' as const,
                          group: 'canvas' as const
                      }))
                  ];
        const taken = new Set(onCanvas.map((item) => item.id));

        const offered = this.views.flatMap((view): ProjectReferable[] => {
            const own = viewReferable(view, this.draws);
            const under = this.nodesUnder(view, place);

            return own === null ? under : [own, ...(view.kind === 'design' ? laterDesignChats(view, 'views') : []), ...under];
        });

        // A node showing a drawing or a diagram has the id of that view, which is offered once, as a view.
        const viewIds = new Set(this.views.map((view) => view.id));
        const items: ProjectReferable[] = [
            ...onCanvas,
            ...offered.filter((item) => !taken.has(item.id) && (item.trail === undefined || !viewIds.has(item.id)))
        ];

        if (canvas === null) {
            return { items, labelCounts: new Map() };
        }

        // What stands on another canvas has that canvas in its trail already.
        const labelCounts = countLabels(items.filter(({ searchOnly }) => searchOnly !== true));

        return {
            items: items.map((item) => (item.group === 'canvas' && (labelCounts.get(labelOf(item)) ?? 0) > 1 ? { ...item, detail: canvas.name } : item)),
            labelCounts
        };
    }

    private nodesUnder(view: ProjectView, place: Place): ProjectReferable[] {
        if (place === 'no-chat' || view === place || !isCanvasView(view) || isUnlistedView(view)) {
            return [];
        }

        const trail = [{ id: view.id, name: view.name, kind: 'canvas' as const }];
        const nodes = this.nodesOf(view).flatMap((node) => nodeReferables(node, 'views', trail));

        // Large canvases would push the views out of the menu of a chat that has a canvas of its own to start from.
        return place === 'no-canvas' ? nodes : nodes.map((item) => ({ ...item, searchOnly: true }));
    }
}

/* Another open project's items as a `#` shows them, once per answer of the machine. */
const reachedItems = memoByIdentity(({ project, items }: ReachedProject): readonly Referable[] => {
    const step = { id: project.projectId, name: project.name, kind: 'project' as const };

    return items.flatMap((item) => {
        if (!(item.kind in REFERENCE_ICONS) || item.kind === 'project') {
            return [];
        }

        const inside = item.canvas === undefined ? [] : [{ ...item.canvas, kind: 'canvas' as const }];

        return [
            {
                id: item.id,
                name: item.name,
                kind: item.kind as ReferableKind,
                group: 'views' as const,
                trail: [step, ...inside],
                section: { id: project.projectId, name: project.name }
            }
        ];
    });
});

/*
 * The other open projects under a heading each, behind the chat's own project, which keeps the first
 * place. Nothing changes while there is no other project to tell it apart from.
 */
export function withReachedProjects(
    items: readonly Referable[],
    own: { projectId: string; name: string } | null,
    reached: readonly ReachedProject[]
): readonly Referable[] {
    const others = reached.filter(({ project }) => project.projectId !== own?.projectId && project.scratch !== true);

    if (others.length === 0 || own === null) {
        return items;
    }

    const section = { id: own.projectId, name: own.name, current: true };

    return [...items.map((item) => (item.group === 'canvas' ? item : { ...item, section })), ...others.flatMap((entry) => reachedItems(entry))];
}

const NO_TEXTS: readonly ProjectText[] = [];

/* One list per state of an editor's texts, so the list is a new one only once a text changed. */
const liveTexts = memoByIdentity((texts: Record<string, TextElement>): readonly ProjectText[] => Object.values(texts));

/* The texts of a canvas view: what its editor holds while it is on screen, else what the document has. */
function textsOfView(view: ProjectView): readonly ProjectText[] {
    if (!isCanvasView(view)) {
        return NO_TEXTS;
    }

    const live = loadedCanvas(view.id);

    return live === null ? view.texts : liveTexts(live.texts);
}

/* A `#` reads a text's id and body alone, and moving any node hands a canvas a new record of its texts. */
function sameTexts(before: readonly ProjectText[], next: readonly ProjectText[] | undefined): boolean {
    if (before === next) {
        return true;
    }

    return next !== undefined && before.length === next.length && before.every((text, at) => text.id === next[at]!.id && text.text === next[at]!.text);
}

function sameReferables(before: readonly ProjectReferable[], next: readonly ProjectReferable[]): boolean {
    return (
        before.length === next.length &&
        before.every((item, i) => {
            const other = next[i]!;

            return (
                item.id === other.id &&
                item.name === other.name &&
                item.kind === other.kind &&
                item.group === other.group &&
                item.detail === other.detail &&
                item.searchOnly === other.searchOnly &&
                item.trail?.map((step) => step.name).join() === other.trail?.map((step) => step.name).join()
            );
        })
    );
}

type Draws = (extensionId: string) => boolean;

interface SharedLists {
    referables: ProjectReferables;
    byChat: Map<string, readonly ProjectReferable[]>;
}

/* What every chat on screen reads of one state of the project. */
interface SharedRead {
    source: ProjectSource;
    texts: readonly (readonly ProjectText[])[];
    lists: Map<Draws, SharedLists>;
    /* The lists of the state before this one, by chat, so a chat whose list came out the same keeps the array it has. */
    before: ReadonlyMap<Draws, SharedLists['byChat']>;
}

let shared: SharedRead | null = null;
let readers = 0;

/*
 * The read of the project as it stands, a new one only once a row of the project or a text changed: a canvas tells
 * every frame of a drag, which changes neither.
 */
function readShared(): SharedRead {
    const source = readProjectSource();
    const texts = source.views.map(textsOfView);

    if (shared === null || shared.source !== source || !shared.texts.every((list, at) => sameTexts(list, texts[at]))) {
        const before = new Map([...(shared?.lists ?? [])].map(([draws, { byChat }]) => [draws, byChat]));

        shared = { source, texts, lists: new Map(), before };
    }

    return shared;
}

function sharedReferables(chatId: string, draws: Draws): readonly Referable[] {
    const { source, lists, before } = readShared();
    let current = lists.get(draws);

    if (current === undefined) {
        current = { referables: new ProjectReferables(source.views, source.nodesOf, textsOfView, draws), byChat: new Map() };
        lists.set(draws, current);
    }

    const known = current.byChat.get(chatId);

    if (known !== undefined) {
        return known;
    }

    const next = current.referables.of(chatId);
    const earlier = before.get(draws)?.get(chatId);
    // A change that leaves every item as it was, such as a node's status, wakes no composer.
    const items = earlier !== undefined && sameReferables(earlier, next) ? earlier : next;

    current.byChat.set(chatId, items);

    return items;
}

/* The last chat to leave the screen takes the lists along, so a project that closed is not kept for them. */
function subscribeShared(listener: () => void): () => void {
    const off = subscribeProjectSource(listener);

    readers += 1;

    return () => {
        off();
        readers -= 1;

        // On a switch of canvas the chats that leave go just before the ones that come, which already read these lists.
        queueMicrotask(() => {
            if (readers === 0) {
                shared = null;
            }
        });
    };
}

function useProjectReferables(chatId: string, draws: Draws): readonly Referable[] {
    return useSyncExternalStore(subscribeShared, () => sharedReferables(chatId, draws));
}

/* A chip's click: a view opens, a node is zoomed to on its canvas, which comes to the front first. */
function openHere(id: string): void {
    if (useDocument.getState().views.some((view) => view.id === id)) {
        showView(id);
        return;
    }
    revealNode(id);
}

/* An artifact in the Output of the open project, which `useOutputReferables` keeps read while a chat is on screen. */
function keptArtifact(endpointId: string, artifactId: string): ArtifactSummary | undefined {
    const projectId = useProject.getState().current?.projectId;

    return projectId === undefined ? undefined : listedArtifacts(endpointId, { projectId }).find((artifact) => artifact.artifactId === artifactId);
}

/* A reference in another project opens that project first. Two projects can hold one id, such as the `main` canvas, and then the one on screen wins. */
export function openReference(endpointId: string, id: string): void {
    const named = artifactOfReference(id);

    if (named !== null) {
        const kept = keptArtifact(endpointId, named.artifactId);

        // The latest is opened as the latest, so the view goes on to the next version by itself.
        openArtifact(named.artifactId, kept?.title ?? '', named.versionId === kept?.latest.versionId ? null : named.versionId);
        return;
    }

    const holders = (useReachedReferables.getState().byEndpoint[endpointId] ?? []).filter(({ items }) => items.some((item) => item.id === id));
    const own = useProject.getState().current?.projectId;
    const elsewhere = holders[0];

    if (elsewhere === undefined || holders.some(({ project }) => project.projectId === own)) {
        openHere(id);
        return;
    }

    // Another window is told of a view, so a node there comes up as its canvas.
    const viewId = elsewhere.items.find((item) => item.id === id)?.canvas?.id ?? id;
    void showInProject(endpointId, elsewhere.project.projectId, viewId, () => openHere(id));
}

/* What a chip stands for that is none of the items. An external MCP client that sent a message: the MCP tab lists it, and only this machine's settings show its clients. */
export function outsideReference(endpointId: string, id: string): OutsideReference | null {
    const named = artifactOfReference(id);

    // The list names each artifact at its latest version, so an earlier one is found here.
    if (named !== null) {
        return keptArtifact(endpointId, named.artifactId) === undefined ? null : { icon: Package, open: () => openReference(endpointId, id) };
    }

    if (!isExternalActor(id)) {
        return null;
    }

    return {
        icon: Plug,
        open: isThisMachine(endpointId) ? () => useUi.getState().setSettings({ open: true, section: 'mcp', target: 'tunnels.mcp' }) : null
    };
}

/* An array per list the machine sent, so every row of every chat reads the same one. */
const outputReferables = memoByIdentity((artifacts: readonly ArtifactSummary[]): readonly Referable[] =>
    artifacts.map(({ artifactId, title, latest }) => ({
        id: artifactReferenceId(artifactId, latest.versionId),
        name: title,
        kind: 'artifact',
        group: 'output'
    }))
);

const NO_ARTIFACTS: readonly ArtifactSummary[] = [];

/* The Output of the open project, each artifact at its latest version. */
function useOutputReferables(endpointId: string, projectId: string | undefined): readonly Referable[] {
    const answers = useServers((s) => s.byEndpoint[endpointId]?.outputReferences === true) && projectId !== undefined;
    const list = useArtifactList(endpointId, projectId === undefined ? {} : { projectId }, answers);

    return outputReferables(list?.artifacts ?? NO_ARTIFACTS);
}

const NO_PROJECT = { projectId: '', name: '' };

/* One list per chat for its composer and every row of its thread. */
const chatReferables = memoByIdentity(
    (items: readonly Referable[], output: readonly Referable[], reached: readonly ReachedProject[], own: { projectId: string; name: string }) =>
        withReachedProjects(output.length === 0 ? items : [...items, ...output], own === NO_PROJECT ? null : own, reached)
);

/* The open project's views, nodes and Output for a chat's `#`; a machine from before `viewReferences` is offered its chats only. */
export function useReferables(endpointId: string, chatId: string): Referables {
    const draws = useChatDrawers();
    const items = useProjectReferables(chatId, draws);
    const chatsOnly = useServers((s) => s.byEndpoint[endpointId]?.viewReferences !== true);
    const own = useProject((s) => s.current);
    const reached = useReachedProjects(endpointId);
    const output = useOutputReferables(endpointId, own?.projectId);
    const fromExtensions = useExtensionReferables();
    const offered = chatReferables(items, output, reached, own ?? NO_PROJECT);

    return { items: fromExtensions.length === 0 ? offered : [...offered, ...fromExtensions], chatsOnly };
}
