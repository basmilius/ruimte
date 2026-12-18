import { isCanvasView, UNKNOWN_KIND, type ProjectContent, type ProjectNode } from '@ruimte/contracts';
import { nodeDataProblem } from '@ruimte/contracts/extension-client';
import type { ExtensionNodesPort } from './extension-host.ts';
import { ExtensionRefusal } from './refusal.ts';

/* The part of `ProjectStore` the nodes of an extension go through, so every write takes its lock and rev. */
export interface ExtensionNodesStore {
    folderOf(projectId: string): string | null;
    read(projectId: string): Promise<ProjectContent>;
    mutate<T>(projectId: string, apply: (content: ProjectContent) => { content: ProjectContent | null; result: T }): Promise<T>;
}

interface OwnNode {
    raw: Record<string, unknown> & { type: string };
}

/* A node `defineNode` of this extension made: kept as an unknown kind, so its own fields live in `raw`. */
function isOwnNode(node: ProjectNode, extension: string): node is ProjectNode & OwnNode {
    return node.kind === UNKNOWN_KIND && node.raw?.kind === 'extension' && node.raw.extension === extension && typeof node.raw.type === 'string';
}

/*
 * What `canvas.nodes` and `canvas.update` of `server/` reach: an extension's own nodes on every canvas of a project, open
 * in a window or not. A client that holds the project hears the change as any other write of the store.
 */
export function extensionNodes(store: ExtensionNodesStore): ExtensionNodesPort {
    const known = (projectId: string): void => {
        if (store.folderOf(projectId) === null) {
            throw new ExtensionRefusal('not-found', `No project ${projectId} on this machine`);
        }
    };

    return {
        async list(extension, projectId, type) {
            known(projectId);

            const content = await store.read(projectId);

            return content.views.filter(isCanvasView).flatMap((view) =>
                view.nodes
                    .filter((node): node is ProjectNode & OwnNode => isOwnNode(node, extension) && (type === undefined || node.raw.type === type))
                    .map((node) => ({
                        id: node.id,
                        type: node.raw.type,
                        title: node.title,
                        data: node.raw.data ?? null,
                        // A node from before any version counts as 1, as `defineNode` reads it.
                        dataVersion: typeof node.raw.dataVersion === 'number' ? node.raw.dataVersion : 1,
                        view: { id: view.id }
                    }))
            );
        },
        async update(extension, projectId, nodeId, { title, data, dataVersion }) {
            const tooMuch = data === undefined ? null : nodeDataProblem(data);

            if (tooMuch !== null) {
                throw new ExtensionRefusal('limit', tooMuch);
            }

            known(projectId);

            const found = await store.mutate(projectId, (content) => {
                let seen = false;
                const views = content.views.map((view) => {
                    if (!isCanvasView(view)) {
                        return view;
                    }

                    const nodes = view.nodes.map((node) => {
                        if (node.id !== nodeId || !isOwnNode(node, extension)) {
                            return node;
                        }

                        seen = true;

                        return {
                            ...node,
                            ...(title === undefined ? {} : { title }),
                            raw: {
                                ...node.raw,
                                ...(title === undefined ? {} : { title }),
                                ...(data === undefined ? {} : { data }),
                                ...(dataVersion === undefined ? {} : { dataVersion })
                            }
                        };
                    });

                    return { ...view, nodes };
                });

                return { content: seen ? { ...content, views } : null, result: seen };
            });

            if (!found) {
                throw new ExtensionRefusal('not-found', `No node ${nodeId} of ${extension} in this project`);
            }
        }
    };
}
