import { ActionRefusal, type ActionHandlers } from '@ruimte/actions';
import {
    canShareView,
    flagOf,
    freeDesignFolder,
    isCanvasView,
    isDiagramView,
    isDrawingView,
    isExtensionView,
    isOpenableView,
    isProjectIconName,
    isSessionView,
    isUnknownView,
    MAIN_VIEW_NAME,
    type DeviceReference,
    type NodeTitleSource,
    type ProjectDatabaseTarget,
    type ProjectIconChoice,
    type ProjectCanvasView,
    type ProjectSetViewImagePayload,
    type ProjectSetViewImageResult,
    type ProjectView,
    type ProviderInfo,
    viewIconOf,
    viewImageOf,
    sessionNodesOfView
} from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import type { CreatableViewKind } from '@/action-port/perform';
import { browserLabel, requireBrowserPerson } from '@/actions/action-reach';
import {
    agentFor,
    canvasNow,
    canvasOnScreen,
    deletionConsequences,
    existingView,
    hasNode,
    historyUndo,
    quoted,
    refuseResumeWithout,
    refuseUnreachableBrowser,
    sessionOf,
    sessionsEnded,
    storedFilePath,
    unknownCanvas,
    unknownView
} from '@/actions/action-reach';
import { plural } from '@/actions/words';
import { addAgentView, addDesignView } from '@/agents/nodes';
import { centerWorld } from '@/canvas-model/math';
import { replacedBy } from '@/clients/project/view-image-change';
import { databaseViewShareRefusal } from '@/database/view-sharing';
import { locateView } from '@/layout/split';
import { basenameOf } from '@/paths/file-path';
import { saveViewFiles, viewDeletionFacts, type ViewDeletionMachine } from '@/project/view-deletion';
import { offerViewUndo } from '@/project/view-trash';
import { canvasInReach } from '@/state/canvas-target';
import { databaseViewName } from '@/state/database-view-name';
import type { DocumentState } from '@/state/document';
import { freeName } from '@/state/free-name';
import { handDeletionElsewhere, isElsewhere, reachElsewhere } from '@/state/view-homes';
import { nodesOfView } from '@/state/view-nodes';

/* What the view actions reach outside the document; a test hands in a fake of each. */
interface ViewReach {
    /* The agent CLIs of the machine the project runs on. */
    providers(): readonly ProviderInfo[];
    viewDeletion: ViewDeletionMachine;
    /* A drawing or diagram keeps what it holds in a file of its own, which the daemon copies. */
    copyViewContent(kind: 'drawing' | 'diagram', from: string, to: string): void;
    /* The folders under `designs/` of the project on disk, as stored paths. */
    designFolders(): Promise<readonly string[]>;
    viewImages: ViewImages;
}

/* A view's image goes to the machine in one request, since its bytes are a file the machine names; the document follows. */
export interface ViewImages {
    setViewImage(viewId: string, image: ProjectSetViewImagePayload['image']): Promise<ProjectSetViewImageResult>;
}

const VIEW_BASE_NAMES: Record<CreatableViewKind, string> = {
    canvas: MAIN_VIEW_NAME,
    drawing: 'Drawing',
    diagram: 'Diagram',
    terminal: 'Terminal',
    browser: 'Browser',
    chat: 'AI Chat',
    file: 'File',
    database: 'Table',
    separator: 'Separator',
    subheader: 'Section',
    device: 'Device',
    design: 'Design'
};

/* A new view is named after what it is, "Canvas", then "Canvas 2", until someone renames it. */
function freeViewName(views: readonly ProjectView[], base: string): string {
    return freeName(base, new Set(views.flatMap((view) => (view.name === undefined ? [] : [view.name]))));
}

/* What a view is called when nobody named it: what it shows, else what it is. */
function derivedViewName(
    state: DocumentState,
    kind: CreatableViewKind,
    { url, path, device, table }: { url: string | null; path: string | null; device: DeviceReference | null | undefined; table: ProjectDatabaseTarget | null }
): string {
    if (kind === 'file' && path !== null) {
        return basenameOf(path);
    }
    if (kind === 'database' && table !== null) {
        return databaseViewName(table);
    }
    if (kind === 'browser' && url !== null) {
        return url;
    }
    if (kind === 'device' && device != null) {
        return device.name;
    }
    return freeViewName(state.views, VIEW_BASE_NAMES[kind]);
}

function namedCanvas(state: DocumentState, canvasViewId: string): ProjectCanvasView {
    const named = state.views.find((view) => view.id === canvasViewId);
    if (!named) {
        throw unknownCanvas(canvasViewId);
    }
    if (!isCanvasView(named)) {
        throw new ActionRefusal('not-a-canvas', `“${named.name ?? canvasViewId}” is a ${named.kind} view, not a canvas.`);
    }
    return named;
}

/* A view of a kind that runs no agent, under the name it was given. */
function addViewOf(
    state: DocumentState,
    kind: CreatableViewKind,
    title: string,
    {
        url,
        browserOwner,
        command,
        path,
        device,
        cwd,
        table
    }: {
        url: string | null;
        browserOwner?: string | null;
        command: string | null;
        path: string | null;
        device: DeviceReference | null;
        cwd: string | null;
        table: ProjectDatabaseTarget | null;
    }
): string {
    const folder = cwd === null ? {} : { cwd };
    switch (kind) {
        case 'canvas':
            return state.addCanvasView(title);
        case 'drawing':
            return state.addDrawingView(title);
        case 'diagram':
            return state.addDiagramView(title);
        case 'separator':
            return state.addSeparatorView();
        case 'subheader':
            return state.addSubheaderView(title);
        case 'file':
            if (path === null) {
                throw new ActionRefusal('missing-path', 'Name the file a file view shows.');
            }
            return state.addFileView(title, storedFilePath(path));
        case 'database':
            if (table === null) {
                throw new ActionRefusal('missing-table', 'Name the connection, the schema and the table a database view shows.');
            }
            return state.addDatabaseView(title, table);
        case 'browser':
            return state.addStandaloneView({ kind, name: title, url: url ?? 'https://www.google.com', ...(browserOwner ? { browserOwner } : {}) });
        case 'chat':
            return state.addStandaloneView({ kind, name: title, node: folder });
        case 'terminal':
            return state.addStandaloneView({ kind, name: title, node: command ? { command, ...folder } : folder });
        case 'device':
            if (device === null) {
                throw new ActionRefusal('missing-device', 'Name the device a device view shows.');
            }
            return state.addStandaloneView({ kind, name: title, device });
        case 'design':
            throw new ActionRefusal('missing-provider', 'A design is worked on by an AI chat. Name its provider.');
    }
}

export function viewActions(document: StoreApi<DocumentState>, reach: ViewReach): ActionHandlers<void> {
    const { providers, viewDeletion, copyViewContent, designFolders, viewImages } = reach;
    return {
        'view.focus': ({ viewId }, { actor }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            requireBrowserPerson(actor, view.kind);
            if (!isOpenableView(view)) {
                throw new ActionRefusal('never-opens', `“${view.name ?? viewId}” is a ${view.kind} and cannot be focused.`);
            }
            const previousViewId = state.activeViewId;
            const shown = state.showView(viewId);
            return {
                output: {
                    viewId,
                    view: view.name ?? viewId,
                    kind: view.kind,
                    changed: document.getState().activeViewId !== previousViewId
                },
                ...(shown ? { undo: () => document.getState().undoShowView(shown) } : {})
            };
        },
        'view.rename': ({ viewId, name }, { actor }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            if (isUnknownView(view) && !isExtensionView(view)) {
                throw new ActionRefusal('unsupported-view', `The view “${view.name}” has a kind this version of Ruimte cannot rename.`);
            }
            const previousName = view.name ?? '';
            const previousSource: NodeTitleSource | null = 'titleSource' in view ? (view.titleSource ?? null) : null;
            state.renameView(viewId, name);
            const changed = document.getState().edits !== state.edits;
            return {
                output: {
                    viewId,
                    kind: view.kind,
                    previousName: browserLabel(actor, view.kind, previousName),
                    name,
                    changed
                },
                ...(changed
                    ? {
                          undo: () => {
                              const current = document.getState().views.find((candidate) => candidate.id === viewId);
                              const currentSource = current && 'titleSource' in current ? (current.titleSource ?? null) : null;
                              if (!current || current.name !== name || currentSource !== 'user') {
                                  throw new ActionRefusal('stale-undo', `“${name}” is no longer the current name of this view.`);
                              }
                              document.getState().renameView(viewId, previousName, previousSource);
                          }
                      }
                    : {})
            };
        },
        'view.create': async (
            { kind, name, url, browserOwner, command, path, provider, account, device, resume, cwd, connection, schema, table, mode, where },
            { actor }
        ) => {
            if (url != null) {
                requireBrowserPerson(actor, kind);
            }
            refuseUnreachableBrowser(kind, url, browserOwner);
            refuseResumeWithout(resume, provider);
            if (kind === 'design') {
                const agent = agentFor(providers(), 'chat', provider, null, account ?? null);
                if (agent === null) {
                    throw new ActionRefusal('missing-provider', 'A design is worked on by an AI chat. Name its provider.');
                }
                // Read before the document, since the list may change while the disk answers.
                const onDisk = path === null ? await designFolders() : [];
                const state = document.getState();
                const title = name ?? freeViewName(state.views, VIEW_BASE_NAMES.design);
                const folder = path === null ? freeDesignFolder(state.views, title, onDisk) : storedFilePath(path);
                const viewId = addDesignView(agent.info, title, folder, { ...(cwd == null ? {} : { cwd }), ...(account == null ? {} : { account }) });
                if (!viewId) {
                    throw new ActionRefusal('view-create-failed', 'Ruimte could not create the design.');
                }

                return { output: { viewId, view: title, kind } };
            }
            const agent = agentFor(providers(), kind, provider, command);
            if (account != null && agent === null) {
                throw new ActionRefusal('missing-provider', 'An account belongs to an agent CLI. Name the provider as well.');
            }
            const state = document.getState();
            const shown: ProjectDatabaseTarget | null =
                connection != null && schema != null && table != null
                    ? { connectionId: connection, schema, table, mode: mode ?? 'data', ...(where == null ? {} : { where }) }
                    : null;
            const title =
                kind === 'separator'
                    ? VIEW_BASE_NAMES.separator
                    : (name ?? agent?.info.name ?? derivedViewName(state, kind, { url, path, device, table: shown }));
            const viewId =
                agent === null
                    ? addViewOf(state, kind, title, { url, browserOwner, command, path, device: device ?? null, cwd: cwd ?? null, table: shown })
                    : addAgentView(agent.target, agent.info, title, { ...sessionOf(resume, cwd), ...(account == null ? {} : { account }) });
            if (!viewId) {
                throw new ActionRefusal('view-create-failed', `Ruimte could not create the ${kind} view.`);
            }
            return {
                output: {
                    viewId,
                    view: document.getState().views.find((view) => view.id === viewId)?.name ?? title,
                    kind
                }
            };
        },
        'view.delete': async ({ viewId }, { confirmed, actor }) => {
            const exported = () =>
                document
                    .getState()
                    .exportViews()
                    .find((candidate) => candidate.id === viewId);
            const view = exported();
            if (!view) {
                throw unknownView(viewId);
            }
            if (!confirmed) {
                const nodes = nodesOfView(view).length;
                const facts = await viewDeletionFacts(view, document.getState().exportViews(), viewDeletion);
                return {
                    confirmation: {
                        title: `Delete ${view.name === undefined ? `this ${view.kind}` : `“${browserLabel(actor, view.kind, view.name)}”`}?`,
                        consequences: [
                            nodes === 0 ? 'The view will be removed.' : `The view and its ${plural(nodes, 'node')} will be removed.`,
                            ...sessionsEnded(sessionNodesOfView(view).length),
                            ...deletionConsequences(facts, 'this view')
                        ]
                    }
                };
            }
            const unsaved = await saveViewFiles(view, viewDeletion);
            if (unsaved.length > 0) {
                throw new ActionRefusal(
                    'unsaved-files',
                    `${quoted(unsaved.map(basenameOf))} could not be saved, so “${browserLabel(actor, view.kind, view.name ?? viewId)}” was kept.`
                );
            }
            // Saving waits on the machine, and the view may have gone in the meantime.
            if (!exported()) {
                throw new ActionRefusal('unknown-view', `“${browserLabel(actor, view.kind, view.name ?? viewId)}” is no longer in this project.`);
            }
            const output = { viewId, view: browserLabel(actor, view.kind, view.name ?? viewId), kind: view.kind };
            if (actor.kind !== 'person') {
                document.getState().deleteView(viewId);
                return { output };
            }
            if (handDeletionElsewhere(viewId)) {
                return { output };
            }
            // A person gets a way back instead of a question, so nothing on the view ends until that offer does.
            document.getState().trashView(viewId);
            offerViewUndo(document, viewId, output.view);
            return {
                output,
                undo: () => {
                    if (!document.getState().restoreView(viewId)) {
                        throw new ActionRefusal('stale-undo', `“${output.view}” can no longer be brought back.`);
                    }
                }
            };
        },
        'view.duplicate': ({ viewId }, { actor }) => {
            const state = document.getState();
            const source = existingView(state, viewId);
            requireBrowserPerson(actor, source.kind);
            if (isCanvasView(source) && source.nodes.some((node) => node.kind === 'browser')) {
                requireBrowserPerson(actor, 'browser');
            }
            if (!isCanvasView(source) && !isDrawingView(source) && !isDiagramView(source)) {
                throw new ActionRefusal(
                    'view-not-duplicable',
                    `“${source.name ?? viewId}” is a ${source.kind} view; only a canvas, drawing or diagram can be duplicated.`
                );
            }
            const copyId = state.duplicateView(viewId);
            const copied = () =>
                document
                    .getState()
                    .exportViews()
                    .find((candidate) => candidate.id === copyId);
            const copy = copied();
            if (!copyId || !copy) {
                throw new ActionRefusal('view-duplicate-failed', `Ruimte could not duplicate “${source.name}”.`);
            }
            if (isDrawingView(source) || isDiagramView(source)) {
                copyViewContent(source.kind, viewId, copyId);
            }
            const written = JSON.stringify(copy);
            return {
                output: { sourceViewId: viewId, viewId: copyId, view: copy.name ?? copyId, kind: copy.kind },
                undo: () => {
                    const current = document.getState();
                    // A copy someone opened may hold work by now, so only one nobody touched goes again.
                    const opened = current.viewLocal[copyId] !== undefined || (current.layout !== null && locateView(current.layout, copyId) !== null);
                    if (opened || JSON.stringify(copied()) !== written) {
                        throw new ActionRefusal('stale-undo', `“${copy.name}” was opened or changed after this action, so it is kept.`);
                    }
                    current.deleteView(copyId);
                }
            };
        },
        'view.placeOnCanvas': ({ viewId, canvasViewId }, { actor }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            requireBrowserPerson(actor, view.kind);
            if (!isSessionView(view)) {
                throw new ActionRefusal(
                    'view-not-placeable',
                    `“${view.name ?? viewId}” is a ${view.kind} view; only a chat, terminal, browser or device view becomes a node.`
                );
            }
            const target = canvasViewId == null ? canvasInReach(state) : namedCanvas(state, canvasViewId);
            if (target === null) {
                throw new ActionRefusal('no-canvas', 'This project has no canvas to place the view on.');
            }
            if (!state.putOnCanvas(viewId, target.id)) {
                throw new ActionRefusal('view-place-failed', `Ruimte could not place “${view.name}” on “${target.name}”.`);
            }

            // The view left this grid for a canvas another window shows, so that window comes to the front.
            if (actor.kind === 'person' && isElsewhere(target.id)) {
                reachElsewhere(target.id);
            }

            return {
                output: { viewId, view: view.name, canvasViewId: target.id, canvas: target.name },
                undo: () => {
                    const current = document.getState();
                    const canvasView = current.exportViews().find((candidate) => candidate.id === target.id);
                    const standing = canvasView !== undefined && isCanvasView(canvasView) && canvasView.nodes.some((node) => node.id === viewId);
                    // Lines drawn to it since would be lost on the way back.
                    const drawnTo =
                        canvasView !== undefined && isCanvasView(canvasView) && canvasView.edges.some((edge) => edge.from === viewId || edge.to === viewId);
                    if (!standing || drawnTo) {
                        throw new ActionRefusal('stale-undo', `“${view.name}” is no longer on “${target.name}” as it was placed.`);
                    }
                    current.openAsView(viewId);
                }
            };
        },
        'view.showOnCanvas': ({ viewId }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            if (!isDrawingView(view) && !isDiagramView(view)) {
                throw new ActionRefusal(
                    'view-not-mirrorable',
                    `“${view.name ?? viewId}” is a ${view.kind} view; only a drawing or diagram is shown on a canvas.`
                );
            }
            const target = canvasInReach(state);
            if (target === null) {
                throw new ActionRefusal('no-canvas', 'This project has no canvas to show the view on.');
            }
            state.showView(target.id);
            const { canvas } = canvasOnScreen(document, target.id);
            const nodeId = canvas.addNode(view.kind, centerWorld(canvas), { title: view.name, viewId });
            if (nodeId === null) {
                throw new ActionRefusal('node-create-failed', `Ruimte could not show “${view.name}” on “${target.name}”.`);
            }
            canvasNow(document, target.id).goToNode(nodeId);
            return {
                output: { viewId, view: view.name, canvasViewId: target.id, canvas: target.name, nodeId },
                undo: historyUndo(target.id, hasNode(nodeId))
            };
        },
        'view.share': ({ viewId, shared }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            if (shared && (!canShareView(view) || databaseViewShareRefusal(view) !== null)) {
                throw new ActionRefusal('view-not-shareable', `“${view.name ?? viewId}” cannot go in the shared file.`);
            }
            const changed = state.shared.includes(viewId) !== shared;
            if (changed) {
                state.setShared(viewId, shared);
            }
            return {
                output: { viewId, view: view.name ?? '', shared, changed },
                ...(changed
                    ? {
                          undo: () => {
                              const current = document.getState();
                              if (current.shared.includes(viewId) !== shared) {
                                  throw new ActionRefusal('stale-undo', `“${view.name ?? viewId}” was moved between the files again after this action.`);
                              }
                              current.setShared(viewId, !shared);
                          }
                      }
                    : {})
            };
        },
        'view.move': ({ viewId, afterViewId }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            let toIndex = 0;
            if (afterViewId !== null) {
                if (afterViewId === viewId) {
                    throw new ActionRefusal('two-places', 'A view cannot go right under itself.');
                }
                // Read off the list without the view, since that is where it is put back.
                const after = state.views.filter((candidate) => candidate.id !== viewId).findIndex((candidate) => candidate.id === afterViewId);
                if (after === -1) {
                    throw unknownView(afterViewId);
                }
                toIndex = after + 1;
            }
            const from = state.views.findIndex((candidate) => candidate.id === viewId);
            state.moveView(viewId, toIndex);
            const index = document.getState().views.findIndex((candidate) => candidate.id === viewId);
            return {
                output: { viewId, kind: view.kind, index },
                ...(index === from
                    ? {}
                    : {
                          undo: () => {
                              const current = document.getState();
                              if (current.views.findIndex((candidate) => candidate.id === viewId) !== index) {
                                  throw new ActionRefusal('stale-undo', `“${view.name ?? viewId}” moved again since.`);
                              }
                              current.moveView(viewId, from);
                          }
                      })
            };
        },
        'view.setIcon': ({ viewId, icon }) => {
            const state = document.getState();
            const view = existingView(state, viewId);
            if (!isOpenableView(view) || isUnknownView(view)) {
                throw new ActionRefusal('not-markable', `“${view.name ?? viewId}” divides the sidebar and has no room for a mark.`);
            }
            if (icon !== null && !isProjectIconName(icon)) {
                throw new ActionRefusal('unknown-icon', `“${icon}” is not one of the Lucide names the picker has.`);
            }
            const previous = viewIconOf(view);
            const previousImage = viewImageOf(view);
            const next: ProjectIconChoice | null = icon === null ? null : { kind: 'lucide', value: icon };
            state.setViewIcon(viewId, next);
            const iconOf = (): ProjectIconChoice | null => {
                const current = document.getState().views.find((candidate) => candidate.id === viewId);
                return current ? viewIconOf(current) : null;
            };
            return {
                output: { viewId, kind: view.kind, icon: next },
                undo:
                    previousImage === null
                        ? () => {
                              if (iconOf()?.value !== next?.value) {
                                  throw new ActionRefusal('stale-undo', `The mark of “${view.name ?? viewId}” changed again since.`);
                              }
                              document.getState().setViewIcon(viewId, previous);
                          }
                        : // The symbol took an image away. Both come back in one write of the machine's, which holds it to what the
                          // view wears now and finds the image's file on whichever side it is, so it never goes out with a save.
                          async () => {
                              await viewImages.setViewImage(viewId, { restore: previousImage, icon: previous, expect: { image: null, icon: next } });
                          }
            };
        },
        'view.setImage': async ({ viewId, image }) => {
            const view = existingView(document.getState(), viewId);
            if (!isOpenableView(view) || isUnknownView(view)) {
                throw new ActionRefusal('not-markable', `“${view.name ?? viewId}” divides the sidebar and has no room for a mark.`);
            }
            const result = await viewImages.setViewImage(viewId, image);
            const replaced = replacedBy(result, view);
            return {
                output: { viewId, kind: view.kind, image: result.image },
                // The machine puts the image back only while the view still wears what this left, so undo never overwrites another client's choice.
                undo: async () => {
                    await viewImages.setViewImage(viewId, { restore: replaced.image, expect: { image: result.image, icon: replaced.icon } });
                }
            };
        },
        'flag.set': ({ ids, color }) => {
            const state = document.getState();
            const flagged = [...new Set(ids)].map((id) => {
                const target = state.views.some((view) => view.id === id)
                    ? ('view' as const)
                    : state.views.some((view) => nodesOfView(view).some((node) => node.id === id))
                      ? ('node' as const)
                      : null;
                if (target === null) {
                    throw new ActionRefusal('unknown-target', `No view or node with id “${id}” exists in this project.`);
                }
                return { id, target, previous: flagOf(state.flags, id) };
            });
            state.setFlags(ids, color);
            const changed = document.getState().flags !== state.flags;
            return {
                output: { flags: flagged, color, changed },
                ...(changed
                    ? {
                          undo: () => {
                              const current = document.getState();
                              if (flagged.some((entry) => flagOf(current.flags, entry.id) !== color)) {
                                  throw new ActionRefusal('stale-undo', 'These flags changed again since.');
                              }
                              for (const entry of flagged) {
                                  current.setFlags([entry.id], entry.previous);
                              }
                          }
                      }
                    : {})
            };
        }
    };
}
