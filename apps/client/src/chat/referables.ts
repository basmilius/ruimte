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
import { useRef, useSyncExternalStore } from 'react';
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

/* True for the chat or design node whose chat this is, a later chat of a design included. */
function holdsChat(node: ReferableNode, chatId: string): boolean {
    if (!isChatNode(node)) {
        return false;
    }

    return node.id === chatId || (node.kind === 'design' && designNodeChats(node).some((chat) => chat.id === chatId));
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

function viewReferable(view: ProjectView, draws?: (extensionId: string) => boolean): Referable | null {
    if (isDividerView(view) || isUnlistedView(view, draws) || !VIEW_KINDS.has(view.kind)) {
        return null;
    }
    return { id: view.id, name: view.name, kind: view.kind as ReferableKind, group: 'views' };
}

/*
 * The later chats of a design, which are no view or node of their own and stand under the design, itself under
 * `above`. The design's id is its first chat, so for that chat the design is left out and these stand on their own.
 */
function laterDesignChats(design: { id: string; name: string; chats?: ProjectNode['chats'] }, group: Referable['group'], above: Trail = []): Referable[] {
    const trail = [...above, { id: design.id, name: design.name, kind: 'design' as const }];

    return designNodeChats(design).map((chat) => ({ id: chat.id, name: chat.name, kind: 'chat' as const, group, trail }));
}

/* A node on a canvas as a `#` reaches it, with the later chats of a design node under it. */
function nodeReferables(node: ReferableNode, group: Referable['group'], above: Trail = []): Referable[] {
    const found = nodeReferable(node);

    if (found === null) {
        return [];
    }

    const own: Referable = { ...found, group, ...(above.length === 0 ? {} : { trail: above }) };

    return node.kind === 'design' ? [own, ...laterDesignChats({ id: node.id, name: node.title, chats: node.chats }, group, above)] : [own];
}

/*
 * What a message of `chatId` may point at with `#`: the nodes and texts of the canvas it is a node of,
 * then the views in sidebar order with the nodes of each other canvas under it, never the chat itself.
 * Two of one name and kind are told apart by the canvas the node stands on.
 */
export function projectReferables(
    views: readonly ProjectView[],
    nodesOf: NodesOfView<ReferableNode>,
    textsOf: TextsOfView,
    chatId: string,
    draws?: (extensionId: string) => boolean
): ProjectReferable[] {
    // A later chat of a design node is no node of its own, so the canvas is the one its design stands on.
    const canvas = views.find((view) => isCanvasView(view) && !isUnlistedView(view) && nodesOf(view).some((node) => holdsChat(node, chatId)));
    const onCanvas: Referable[] =
        canvas === undefined
            ? []
            : [
                  ...nodesOf(canvas)
                      .flatMap((node) => nodeReferables(node, 'canvas'))
                      .filter((item) => item.id !== chatId),
                  ...textsOf(canvas).map((text) => ({ id: text.id, name: canvasTextName(text.text), kind: 'text' as const, group: 'canvas' as const }))
              ];
    const taken = new Set([chatId, ...onCanvas.map((item) => item.id)]);
    // Large canvases would push the views out of the menu of a chat that has a canvas of its own to start from.
    const nodesUnder = (view: ProjectView): ProjectReferable[] => {
        if (view === canvas || chatId === '' || !isCanvasView(view) || isUnlistedView(view)) {
            return [];
        }

        const trail = [{ id: view.id, name: view.name, kind: 'canvas' as const }];

        const nodes = nodesOf(view).flatMap((node) => nodeReferables(node, 'views', trail));

        return canvas === undefined ? nodes : nodes.map((item) => ({ ...item, searchOnly: true }));
    };
    const offered = views.flatMap((view): ProjectReferable[] => {
        const own = viewReferable(view, draws);

        return own === null ? nodesUnder(view) : [own, ...(view.kind === 'design' ? laterDesignChats(view, 'views') : []), ...nodesUnder(view)];
    });
    // A node showing a drawing or a diagram has the id of that view, which is offered once, as a view.
    const viewIds = new Set(views.map((view) => view.id));
    const items: ProjectReferable[] = [...onCanvas, ...offered.filter((item) => !taken.has(item.id) && (item.trail === undefined || !viewIds.has(item.id)))];

    if (canvas === undefined) {
        return items;
    }

    const labelCounts = new Map<string, number>();

    // What stands on another canvas has that canvas in its trail already.
    for (const item of items.filter(({ searchOnly }) => searchOnly !== true)) {
        const key = `${item.kind}\0${item.name.toLowerCase()}`;

        labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
    }

    return items.map((item) =>
        item.group === 'canvas' && (labelCounts.get(`${item.kind}\0${item.name.toLowerCase()}`) ?? 0) > 1 ? { ...item, detail: canvas.name } : item
    );
}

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

    return [
        ...items.map((item) => (item.group === 'canvas' ? item : { ...item, section })),
        ...others.flatMap(({ project, items: offered }) => {
            const step = { id: project.projectId, name: project.name, kind: 'project' as const };

            return offered.flatMap((item) => {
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
        })
    ];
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

interface ReferablesRead {
    readonly source: ProjectSource;
    readonly texts: readonly (readonly ProjectText[])[];
    readonly chatId: string;
    readonly draws: (extensionId: string) => boolean;
    readonly items: readonly ProjectReferable[];
}

/*
 * The project's referables, read again only once a row of the project or a text changed: a canvas
 * tells every frame of a drag, which changes neither. A change that leaves every item as it was,
 * such as a node's status, hands back the list a composer already has.
 */
function useProjectReferables(chatId: string, draws: (extensionId: string) => boolean): readonly Referable[] {
    const last = useRef<ReferablesRead | null>(null);
    const snapshot = (): readonly Referable[] => {
        const source = readProjectSource();
        const texts = source.views.map(textsOfView);
        const known = last.current;

        if (
            known !== null &&
            known.source === source &&
            known.chatId === chatId &&
            known.draws === draws &&
            known.texts.every((list, at) => sameTexts(list, texts[at]))
        ) {
            return known.items;
        }

        const next = projectReferables(source.views, source.nodesOf, textsOfView, chatId, draws);
        const items = known !== null && sameReferables(known.items, next) ? known.items : next;

        last.current = { source, texts, chatId, draws, items };

        return items;
    };

    return useSyncExternalStore(subscribeProjectSource, snapshot);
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

/* The open project's views, nodes and Output for a chat's `#`; a machine from before `viewReferences` is offered its chats only. */
export function useReferables(endpointId: string, chatId: string): Referables {
    const draws = useChatDrawers();
    const items = useProjectReferables(chatId, draws);
    const chatsOnly = useServers((s) => s.byEndpoint[endpointId]?.viewReferences !== true);
    const own = useProject((s) => s.current);
    const reached = useReachedProjects(endpointId);
    const output = useOutputReferables(endpointId, own?.projectId);
    const fromExtensions = useExtensionReferables();
    const inProject = output.length === 0 ? items : [...items, ...output];

    return { items: [...withReachedProjects(inProject, own, reached), ...fromExtensions], chatsOnly };
}
