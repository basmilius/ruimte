import { CodedError } from '@adecore/agents';
import {
    DEFAULT_TITLES,
    isCanvasView,
    rectBeside,
    sessionNodesOfView,
    withoutNode,
    type ProjectContent,
    type ProjectNode,
    type ProjectView
} from '@ruimte/contracts';
import { z } from 'zod';
import type { ProjectHost } from '../agent-calls/host.ts';
import { checkCwd } from '../agent-calls/project-paths.ts';
import { MAX_CANVAS_NODES } from '../canvas/nodes.ts';
import { placeFree } from '../canvas/placement.ts';
import { JsonFileStore } from '../json-file-store.ts';
import { newId } from '../projects/ids.ts';
import { MAX_PROJECT_VIEWS } from '../views/views.ts';
import { ExtensionRefusal } from './refusal.ts';

const EntrySchema = z.object({
    projectId: z.string().min(1),
    // The profile that starts it, of the extension that supplies it.
    profile: z.object({ extension: z.string().min(1), id: z.string().min(1) }).optional(),
    // The extension that opened it, the only one that types into it.
    openedBy: z.string().min(1).optional()
});
const FileSchema = z.object({ terminals: z.record(z.string(), EntrySchema) });

export type ExtensionTerminal = z.infer<typeof EntrySchema>;

/*
 * The terminals an extension opened or a profile starts, by node id. Under `$RUIMTE_HOME` and never in a project file:
 * who may type into a terminal is decided on this record alone, and an agent with a shell can rewrite `project.json`.
 */
export class ExtensionTerminals {
    private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;
    private readonly terminals: Record<string, ExtensionTerminal>;

    constructor(path?: string) {
        this.store = new JsonFileStore(path, FileSchema, 'no extension types into a terminal it opened before, and a profile terminal starts as a plain shell');
        this.terminals = this.store.read()?.terminals ?? {};
    }

    get(nodeId: string): ExtensionTerminal | null {
        return Object.hasOwn(this.terminals, nodeId) ? (this.terminals[nodeId] ?? null) : null;
    }

    put(nodeId: string, terminal: ExtensionTerminal): void {
        this.terminals[nodeId] = terminal;
        this.save();
    }

    /*
     * For the `placed` event of the node lifecycle, with the terminals the project has now: one that left it takes its record
     * along, and so does an id that is no terminal any more.
     */
    places(projectId: string, terminalIds: ReadonlySet<string>): void {
        const gone = Object.entries(this.terminals).filter(([nodeId, terminal]) => terminal.projectId === projectId && !terminalIds.has(nodeId));

        for (const [nodeId] of gone) {
            delete this.terminals[nodeId];
        }

        if (gone.length > 0) {
            this.save();
        }
    }

    private save(): void {
        this.store.write({ terminals: this.terminals });
    }
}

/* A terminal to make, as a client or `server/` asked for it. */
export interface ExtensionTerminalOpen {
    projectId: string;
    // What its shell runs, and the terminal ends with it.
    command?: string | undefined;
    profile?: string | undefined;
    // A person chose the profile from a menu, so no extension opened the terminal.
    picked?: boolean | undefined;
    title?: string | undefined;
    cwd?: string | undefined;
    viewId?: string | undefined;
    beside?: string | undefined;
    at?: { x: number; y: number } | undefined;
}

/* The terminals of the machine, as far as an extension reaches them. */
export interface ExtensionTerminalPort {
    // `check` throws once the extension was turned off, changed or removed since it was granted.
    open(extensionId: string, start: ExtensionTerminalOpen, check: () => void): Promise<{ nodeId: string }>;
    /* Types into a terminal, or refuses with what the machine itself keeps of who opened it. */
    write(extensionId: string, nodeId: string, text: string): Promise<void>;
    read(nodeId: string): Promise<string>;
    /* Ends the shell of a terminal, false when none ran, or refuses as `write` does. */
    stop(extensionId: string, nodeId: string): Promise<boolean>;
    /* Ends it as `stop` does and takes it out of the project. */
    close(extensionId: string, projectId: string, nodeId: string, check: () => void): Promise<void>;
}

/* The ids in a project that are a terminal, on a canvas or as a view of its own. An id a person or a tool gave to a note is none. */
export function terminalIdsOf({ views }: Pick<ProjectContent, 'views'>): Set<string> {
    return new Set(views.flatMap(sessionNodesOfView).flatMap(({ id, kind }) => (kind === 'terminal' ? [id] : [])));
}

/* A project without one of its terminals, whether that stood on a canvas or as a view of its own. */
export function withoutTerminal(content: ProjectContent, nodeId: string): ProjectContent {
    // Judged on the content that is written, since the id may have become something else after the call was let through.
    if (!terminalIdsOf(content).has(nodeId)) {
        throw new ExtensionRefusal('not-found', `No terminal ${nodeId} in this project`);
    }

    return {
        ...content,
        views: content.views
            .filter((view) => view.id !== nodeId)
            .map((view) => (isCanvasView(view) && view.nodes.some((node) => node.id === nodeId) ? withoutNode(view, nodeId) : view))
    };
}

interface TerminalOpenerDeps {
    projects: Pick<ProjectHost, 'mutate'>;
    terminals: ExtensionTerminals;
    folderOf(projectId: string): string | null;
    worktreePaths(folder: string): Promise<string[]>;
    nodeSize(kind: 'terminal'): { w: number; h: number };
    /* Starts the session of the node just written, so a write right after the open reaches it. */
    start(nodeId: string, cwd: string, command: string | undefined): Promise<void>;
}

function withView(content: ProjectContent, view: ProjectView): ProjectContent {
    return { ...content, views: content.views.map((candidate) => (candidate.id === view.id ? view : candidate)) };
}

/* The canvas a terminal lands on: the one that holds `beside`, else the one named; null for a view of its own. */
function canvasFor(content: ProjectContent, open: ExtensionTerminalOpen) {
    const canvases = content.views.filter(isCanvasView);

    if (open.beside !== undefined) {
        const holder = canvases.find((canvas) => canvas.nodes.some((node) => node.id === open.beside));

        if (holder === undefined || (open.viewId !== undefined && holder.id !== open.viewId)) {
            throw new ExtensionRefusal('not-found', `No node ${open.beside} on a canvas of this project`);
        }

        return holder;
    }

    if (open.viewId === undefined) {
        return null;
    }

    const named = canvases.find((canvas) => canvas.id === open.viewId);

    if (named === undefined) {
        throw new ExtensionRefusal('no-canvas', `${open.viewId} is no canvas of this project`);
    }

    return named;
}

/*
 * Makes a terminal for an extension and starts it. The record of who opened it and which profile starts it is written
 * under the project's lock, before the node is on disk, so the session that starts for the node always finds it.
 * `check` throws once the extension was turned off or changed since it asked.
 */
export function extensionTerminalOpener(deps: TerminalOpenerDeps) {
    return async (extensionId: string, open: ExtensionTerminalOpen, check: () => void): Promise<{ nodeId: string }> => {
        const folder = deps.folderOf(open.projectId);

        if (folder === null) {
            throw new ExtensionRefusal('not-found', `No project ${open.projectId} on this machine`);
        }

        const cwd = open.cwd === undefined ? undefined : await insideProject(folder, open.cwd, deps.worktreePaths);

        check();

        const made = await deps.projects.mutate<{ nodeId: string }>(open.projectId, (content) => {
            check();

            const canvas = canvasFor(content, open);
            const nodeId = newId('terminal', content);
            const title = open.title ?? DEFAULT_TITLES.terminal;
            const titled = open.title === undefined ? {} : { titleSource: 'user' as const };
            const record: ExtensionTerminal = {
                projectId: open.projectId,
                ...(open.profile === undefined ? {} : { profile: { extension: extensionId, id: open.profile } }),
                ...(open.picked === true ? {} : { openedBy: extensionId })
            };

            if (canvas === null) {
                if (content.views.length >= MAX_PROJECT_VIEWS) {
                    throw new ExtensionRefusal('limit', `This project already has ${MAX_PROJECT_VIEWS} views`);
                }

                const view: ProjectView = { kind: 'terminal', id: nodeId, name: title, ...titled, node: cwd === undefined ? {} : { cwd } };

                deps.terminals.put(nodeId, record);

                return { content: { ...content, views: [...content.views, view] }, result: { nodeId } };
            }

            if (canvas.nodes.length >= MAX_CANVAS_NODES) {
                throw new ExtensionRefusal('limit', `${canvas.name} already has ${MAX_CANVAS_NODES} nodes`);
            }

            const size = deps.nodeSize('terminal');
            const anchor = canvas.nodes.find((node) => node.id === open.beside);
            const rect =
                anchor !== undefined
                    ? rectBeside(anchor, size, 'right')
                    : open.at !== undefined
                      ? { x: Math.round(open.at.x - size.w / 2), y: Math.round(open.at.y - size.h / 2), ...size }
                      : placeFree(canvas.nodes, size, null);
            const node: ProjectNode = { id: nodeId, kind: 'terminal', title, ...titled, ...rect, ...(cwd === undefined ? {} : { cwd }) };

            deps.terminals.put(nodeId, record);

            return { content: withView(content, { ...canvas, nodes: [...canvas.nodes, node] }), result: { nodeId } };
        });

        try {
            await deps.start(made.nodeId, cwd ?? folder, open.command);
        } catch (e) {
            throw new ExtensionRefusal('failed', `The terminal ${made.nodeId} is there, but it did not start: ${e instanceof Error ? e.message : String(e)}`);
        }

        return { nodeId: made.nodeId };
    };
}

/* A folder of the project or of one of its worktrees, under the code an extension reads for one that is not. */
export async function insideProject(folder: string, cwd: string, worktreePaths: (folder: string) => Promise<string[]>): Promise<string> {
    try {
        return await checkCwd(folder, cwd, worktreePaths);
    } catch (e) {
        throw e instanceof CodedError ? new ExtensionRefusal('outside-project', e.message) : e;
    }
}
