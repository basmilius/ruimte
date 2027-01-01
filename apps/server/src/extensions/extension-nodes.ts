import { gridPoint, joinGroupUnder, rectBeside, UNKNOWN_KIND, type ProjectCanvasView, type ProjectContent, type ProjectNode } from '@ruimte/contracts';
import { nodeDataProblem } from '@ruimte/contracts/extension-client';
import { nodeDataConflict, nodeDataVersion } from '@ruimte/contracts/extension-storage';
import type { ExtensionNode, NodePatch, TextPatch } from '../../../../packages/extension/project';
import { movedTo, resized, settled } from '../canvas/layout.ts';
import { canvasFull, MAX_CANVAS_NODES } from '../canvas/nodes.ts';
import { placeFree } from '../canvas/placement.ts';
import { newId } from '../projects/ids.ts';
import { canvasesOf, canvasHolding } from './node-info.ts';
import { ExtensionRefusal, unknownProject } from './refusal.ts';

// The size of a node whose definition only a client knows, as the client gives one without a size.
const NODE_SIZE = { w: 420, h: 300 };

/* The part of `ProjectStore` the nodes of an extension go through, so every write takes its lock and rev. */
export interface ExtensionNodesStore {
    folderOf(projectId: string): string | null;
    mutate<T>(projectId: string, apply: (content: ProjectContent) => { content: ProjectContent | null; result: T }): Promise<T>;
}

export interface NewExtensionNode {
    type: string;
    viewId: string;
    beside?: string | undefined;
    title?: string | undefined;
    data?: unknown;
    dataVersion?: number | undefined;
}

/* What no action of the catalog makes or changes: the nodes only an extension knows the kind of, and a loose text that is there. */
export interface ExtensionNodesPort {
    create(extensionId: string, projectId: string, node: NewExtensionNode, check: () => void): Promise<{ id: string }>;
    update(extensionId: string, projectId: string, nodeId: string, patch: NodePatch<unknown>, check: () => void): Promise<void>;
    updateText(projectId: string, textId: string, patch: TextPatch, check: () => void): Promise<void>;
}

interface OwnNode {
    raw: Record<string, unknown> & { type: string };
}

/* A node `defineNode` of this extension made: kept as an unknown kind, so its own fields live in `raw`. */
export function isOwnNode(node: ProjectNode, extension: string): node is ProjectNode & OwnNode {
    return node.kind === UNKNOWN_KIND && node.raw?.kind === 'extension' && node.raw.extension === extension && typeof node.raw.type === 'string';
}

/* An extension's own nodes on every canvas of a project. */
export function ownNodesOf(content: Pick<ProjectContent, 'views'>, extension: string, type: string | undefined): ExtensionNode<unknown>[] {
    return canvasesOf(content).flatMap((view) =>
        view.nodes
            .filter((node): node is ProjectNode & OwnNode => isOwnNode(node, extension) && (type === undefined || node.raw.type === type))
            .map((node) => ({
                id: node.id,
                type: node.raw.type,
                title: node.title,
                data: node.raw.data ?? null,
                version: nodeDataVersion(node.raw.data),
                // A node from before any version counts as 1, as `defineNode` reads it.
                dataVersion: typeof node.raw.dataVersion === 'number' ? node.raw.dataVersion : 1,
                view: { id: view.id }
            }))
    );
}

export function assertNodeData(data: unknown): void {
    const problem = data === undefined ? null : nodeDataProblem(data);

    if (problem !== null) {
        throw new ExtensionRefusal('limit', problem);
    }
}

function withCanvas(content: ProjectContent, canvas: ProjectCanvasView): ProjectContent {
    return { ...content, views: content.views.map((view) => (view.id === canvas.id ? canvas : view)) };
}

function patched(canvas: ProjectCanvasView, node: ProjectNode, { title, data, dataVersion, x, y, width, height }: NodePatch<unknown>): ProjectCanvasView {
    const next: ProjectNode = {
        ...node,
        ...(title === undefined ? {} : { title }),
        raw: {
            ...node.raw,
            ...(title === undefined ? {} : { title }),
            ...(data === undefined ? {} : { data }),
            ...(dataVersion === undefined ? {} : { dataVersion })
        }
    };
    const changed = { ...canvas, nodes: canvas.nodes.map((each) => (each.id === node.id ? resized(next, width, height) : each)) };
    const moves = x !== undefined || y !== undefined;

    if (!moves && width === undefined && height === undefined) {
        return changed;
    }

    return settled(canvas, moves ? movedTo(changed, node.id, x === undefined ? node.x : gridPoint(x), y === undefined ? node.y : gridPoint(y)) : changed, [
        { id: node.id, beside: null, moved: moves }
    ]);
}

/*
 * What `canvas.createNode`, `canvas.update` and `canvas.updateText` of the machine write themselves. A client that holds the project hears it as
 * any other write of the store.
 */
export function extensionNodes(store: ExtensionNodesStore): ExtensionNodesPort {
    const known = (projectId: string): void => {
        if (store.folderOf(projectId) === null) {
            throw unknownProject(projectId);
        }
    };

    return {
        async create(extension, projectId, { type, viewId, beside, title = type, data, dataVersion }, check) {
            assertNodeData(data);
            known(projectId);

            return store.mutate(projectId, (content) => {
                check();

                const canvas = canvasesOf(content).find((view) => view.id === viewId);

                if (canvas === undefined) {
                    throw new ExtensionRefusal('no-canvas', `${viewId} is no canvas of this project`);
                }

                if (canvas.nodes.length >= MAX_CANVAS_NODES) {
                    throw canvasFull(canvas, 1);
                }

                const id = newId('extension', content);
                const anchor = canvas.nodes.find((node) => node.id === beside);
                const frame = anchor === undefined ? placeFree(canvas.nodes, NODE_SIZE, null) : rectBeside(anchor, NODE_SIZE, 'right');
                // As a client writes one: a Ruimte without the extension keeps `raw` whole.
                const raw = {
                    kind: 'extension',
                    id,
                    extension,
                    type,
                    title,
                    ...frame,
                    ...(data === undefined ? {} : { data }),
                    ...(dataVersion === undefined ? {} : { dataVersion })
                };
                const nodes = [...canvas.nodes, { id, kind: UNKNOWN_KIND, title, ...frame, raw } as ProjectNode];

                return {
                    content: withCanvas(content, { ...canvas, nodes: joinGroupUnder({ nodes, texts: canvas.texts }, id) }),
                    result: { id }
                };
            });
        },
        async update(extension, projectId, nodeId, patch, check) {
            assertNodeData(patch.data);
            known(projectId);
            await store.mutate(projectId, (content) => {
                check();

                const canvas = canvasHolding(content, nodeId);
                const node = canvas?.nodes.find((each) => each.id === nodeId);

                if (canvas === null || node === undefined) {
                    throw new ExtensionRefusal('not-found', `No node ${nodeId} on a canvas of this project`);
                }

                if ((patch.data !== undefined || patch.version !== undefined) && !isOwnNode(node, extension)) {
                    throw new ExtensionRefusal('refused', `${nodeId} is no node of ${extension}, so its data is not its to write`);
                }

                const conflict = nodeDataConflict(nodeId, node.raw?.data, patch.version);

                if (conflict !== null) {
                    throw new ExtensionRefusal('conflict', conflict);
                }

                return { content: withCanvas(content, patched(canvas, node, patch)), result: undefined };
            });
        },
        async updateText(projectId, textId, { text, x, y, color }, check) {
            known(projectId);
            await store.mutate(projectId, (content) => {
                check();

                const canvas = canvasesOf(content).find((view) => view.texts.some((each) => each.id === textId));

                if (canvas === undefined) {
                    throw new ExtensionRefusal('not-found', `No text ${textId} on a canvas of this project`);
                }

                const texts = canvas.texts.map((each) => {
                    if (each.id !== textId) {
                        return each;
                    }

                    const { color: before, ...rest } = each;
                    const worn = color === undefined ? before : (color ?? undefined);

                    return {
                        ...rest,
                        ...(text === undefined ? {} : { text }),
                        ...(x === undefined ? {} : { x: gridPoint(x) }),
                        ...(y === undefined ? {} : { y: gridPoint(y) }),
                        ...(worn === undefined ? {} : { color: worn })
                    };
                });
                const nodes = x === undefined && y === undefined ? canvas.nodes : joinGroupUnder({ nodes: canvas.nodes, texts }, textId);

                return { content: withCanvas(content, { ...canvas, nodes, texts }), result: undefined };
            });
        }
    };
}
