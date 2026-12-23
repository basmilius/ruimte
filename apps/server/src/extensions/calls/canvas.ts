import { canvasTextProblem, extensionTextsOf, isUnknownNode, type ProjectCanvasView, type ProjectContent } from '@ruimte/contracts';
import type { NodeColor, NodePlace, NodeRef, ViewRef } from '../../../../../packages/extension/project';
import { placeBeside } from '../../canvas/placement.ts';
import { assertNodeData, ownNodesOf } from '../extension-nodes.ts';
import { canvasesOf, canvasHolding, nodeInfosOf } from '../node-info.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { execute, folderOf, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';
import { assertProjectFile } from './project-file.ts';

function contentOf(context: ProjectCallContext): Promise<ProjectContent> {
    folderOf(context);

    return context.machine.projects().content(context.projectId);
}

function notOnCanvas(nodeId: string): ExtensionRefusal {
    return new ExtensionRefusal('not-found', `No node ${nodeId} on a canvas of this project`);
}

/* Every canvas, or the one a read names. */
async function canvasesNamed(context: ProjectCallContext, view: ViewRef | undefined): Promise<ProjectCanvasView[]> {
    const canvases = canvasesOf(await contentOf(context));

    if (view === undefined) {
        return canvases;
    }

    const named = canvases.filter((canvas) => canvas.id === view.id);

    if (named.length === 0) {
        throw new ExtensionRefusal('no-canvas', `${view.id} is no canvas of this project`);
    }

    return named;
}

function assertCanvasText(text: string): void {
    const problem = canvasTextProblem(text);

    if (problem !== null) {
        throw new ExtensionRefusal('limit', problem);
    }
}

function holding(content: ProjectContent, nodeId: string): ProjectCanvasView {
    const canvas = canvasHolding(content, nodeId);

    if (canvas === null) {
        throw notOnCanvas(nodeId);
    }

    return canvas;
}

/* Where a new node goes: beside the first of `near` on its canvas, else on `view`, else on the project's first canvas. */
async function placeOf(context: ProjectCallContext, { near, view }: NodePlace = {}): Promise<{ viewId: string; beside: string | undefined }> {
    const content = await contentOf(context);
    const beside = near?.[0]?.id;

    if (beside !== undefined) {
        const canvas = holding(content, beside);

        if (view !== undefined && canvas.id !== view.id) {
            throw notOnCanvas(beside);
        }

        return { viewId: canvas.id, beside };
    }

    const canvases = canvasesOf(content);
    const canvas = view === undefined ? canvases[0] : canvases.find((each) => each.id === view.id);

    if (canvas === undefined) {
        throw new ExtensionRefusal('no-canvas', view === undefined ? 'This project has no canvas' : `${view.id} is no canvas of this project`);
    }

    return { viewId: canvas.id, beside: undefined };
}

interface NewNode {
    kind: 'note' | 'file' | 'browser';
    title?: string | undefined;
    content?: string;
    url?: string;
    path?: string;
    color?: NodeColor | undefined;
}

async function create(context: ProjectCallContext, node: NewNode, place: NodePlace | undefined): Promise<NodeRef> {
    const { nodeId } = await execute(context, 'node.create', {
        ...(await placeOf(context, place)),
        kind: node.kind,
        title: node.title ?? null,
        content: node.content ?? null,
        url: node.url ?? null,
        path: node.path ?? null,
        color: node.color,
        command: null,
        provider: null,
        at: null
    });

    return { id: nodeId };
}

/* The one canvas all of these stand on. Leaving one out would answer as if it had come along. */
function sharedCanvas(ids: readonly string[], canvasOf: (id: string) => ProjectCanvasView): ProjectCanvasView {
    const canvases = ids.map(canvasOf);
    const [canvas] = canvases;

    if (canvas === undefined) {
        throw new ExtensionRefusal('refused', 'Name at least one node');
    }

    const elsewhere = canvases.findIndex((each) => each.id !== canvas.id);

    if (elsewhere !== -1) {
        throw new ExtensionRefusal('refused', `${ids[elsewhere]} is on another canvas than ${ids[0]}`);
    }

    return canvas;
}

async function together(context: ProjectCallContext, nodes: readonly NodeRef[]): Promise<{ viewId: string; nodeIds: string[] }> {
    const content = await contentOf(context);
    const nodeIds = [...new Set(nodes.map((node) => node.id))];

    return { viewId: sharedCanvas(nodeIds, (id) => holding(content, id)).id, nodeIds };
}

export const canvasCalls: ProjectCallHandlers<'canvas'> = {
    'canvas.nodes': async (context, options) => (await canvasesNamed(context, options?.view)).flatMap(nodeInfosOf),
    'canvas.texts': async (context, options) => (await canvasesNamed(context, options?.view)).flatMap(extensionTextsOf),
    'canvas.ownNodes': async (context, options) => ownNodesOf(await contentOf(context), context.extension, options?.type),
    'canvas.createNote': async (context, text, options) => {
        assertCanvasText(text);

        return create(context, { kind: 'note', content: text, title: options?.title, color: options?.color }, options);
    },
    'canvas.createText': async (context, text, options) => {
        assertCanvasText(text);

        const { viewId, beside } = await placeOf(context, options);
        const anchor = beside === undefined ? undefined : holding(await contentOf(context), beside).nodes.find((node) => node.id === beside);
        const { textId } = await execute(context, 'canvasText.create', {
            viewId,
            text,
            at: anchor === undefined ? null : placeBeside(anchor, { w: 0, h: 0 })
        });

        return { id: textId };
    },
    'canvas.updateText': async (context, { id }, patch) => {
        assertCanvasText(patch.text ?? '');
        folderOf(context);

        await context.machine.nodes().updateText(context.projectId, id, patch, context.grant.check);
    },
    'canvas.duplicate': async (context, { id }) => {
        const { nodeId } = await execute(context, 'node.duplicate', { viewId: holding(await contentOf(context), id).id, nodeId: id });

        return { id: nodeId };
    },
    'canvas.moveToView': async (context, items, view, options) => {
        const content = await contentOf(context);
        const canvases = canvasesOf(content);
        const ids = items.map((item) => item.id);
        const source = sharedCanvas(ids, (id) => {
            const canvas = canvases.find((each) => [...each.nodes, ...each.texts].some((item) => item.id === id));

            if (canvas === undefined) {
                throw notOnCanvas(id);
            }

            return canvas;
        });

        if (!canvases.some((canvas) => canvas.id === view.id)) {
            throw new ExtensionRefusal('no-canvas', `${view.id} is no canvas of this project`);
        }

        await execute(context, 'canvas.moveToView', {
            viewId: source.id,
            ids,
            targetViewId: view.id,
            newViewName: null,
            dropLines: options?.dropLines === true
        });
    },
    'canvas.createFile': async (context, path, options) => {
        await assertProjectFile(context, path);

        return create(context, { kind: 'file', path }, options);
    },
    'canvas.createBrowser': (context, url, options) => create(context, { kind: 'browser', url }, options),
    'canvas.createNode': async (context, type, options = {}) => {
        const { title, data, dataVersion } = options;

        assertNodeData(data);

        return context.machine
            .nodes()
            .create(context.extension, context.projectId, { type, title, data, dataVersion, ...(await placeOf(context, options)) }, context.grant.check);
    },
    'canvas.update': async (context, { id }, patch) => {
        assertNodeData(patch.data);

        const canvas = holding(await contentOf(context), id);
        const node = canvas.nodes.find((each) => each.id === id)!;

        // A node of an extension is no kind the actions know, so its own store writes it.
        if (isUnknownNode(node)) {
            if (patch.color !== undefined) {
                throw new ExtensionRefusal('refused', `${id} draws its own look, so it takes no color`);
            }

            return context.machine.nodes().update(context.extension, context.projectId, id, patch, context.grant.check);
        }

        if (patch.data !== undefined || patch.version !== undefined) {
            throw new ExtensionRefusal('refused', `${id} is no node of ${context.extension}, so its data is not its to write`);
        }

        const { title, x, y, width, height, color } = patch;

        // The place first: it is what a machine can refuse, and then nothing changed.
        if (x !== undefined || y !== undefined || width !== undefined || height !== undefined) {
            const corner = x === undefined && y === undefined ? {} : { x: x ?? node.x, y: y ?? node.y };

            await execute(context, 'node.layout', { viewId: canvas.id, nodes: [{ nodeId: id, ...corner, w: width, h: height }] });
        }

        if (title !== undefined) {
            await execute(context, 'node.rename', { viewId: canvas.id, nodeId: id, name: title });
        }

        if (color !== undefined) {
            await execute(context, 'node.setColor', { viewId: canvas.id, nodeId: id, color });
        }
    },
    'canvas.writeNote': async (context, { id }, text) => {
        assertCanvasText(text);

        await execute(context, 'node.update', { viewId: holding(await contentOf(context), id).id, nodeId: id, text, append: false });
    },
    'canvas.arrange': async (context, nodes, layout) => {
        await execute(context, 'node.arrange', { ...(await together(context, nodes)), layout, columns: null });
    },
    'canvas.group': async (context, nodes) => {
        const { groupId } = await execute(context, 'group.create', await together(context, nodes));

        return { id: groupId };
    },
    'canvas.link': async (context, from, to) => {
        await execute(context, 'link.create', { viewId: holding(await contentOf(context), from.id).id, from: from.id, to: [to.id] });
    },
    'canvas.unlink': async (context, from, to) => {
        const canvas = holding(await contentOf(context), from.id);
        const between = (one: string, other: string) => canvas.edges.find((edge) => edge.from === one && edge.to === other);
        const edge = between(from.id, to.id) ?? between(to.id, from.id);

        if (edge !== undefined) {
            await execute(context, 'link.delete', { viewId: canvas.id, edgeId: edge.id });
        }
    }
};
