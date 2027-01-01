import {
    isCanvasView,
    isChatHostView,
    viewChats,
    isHiddenCanvasView,
    isOpenableView,
    type ProjectCanvasView,
    type ProjectContent,
    type ProjectSummary,
    type ProjectView,
    nodeChats
} from '@ruimte/contracts';
import type { AgentHost } from '../agent-calls/host.ts';
import { errorText } from '../error-text.ts';
import type { IndexedPlace, ProjectIndex } from '../projects/project-index.ts';
import type { VoiceOpenProject } from './context.ts';

/*
 * What Voice on the daemon reads of a project file: the views a person can open and the nodes of the
 * canvases they see. A hidden canvas (another machine's nodes) and a hidden chat view (an inline edit)
 * are no part of it, so no name of the model ever reaches one.
 */

/* A chat or a terminal of the project, a node on a canvas or a view of its own. */
export interface VoiceAgentPlace {
    id: string;
    name: string;
    kind: 'chat' | 'terminal';
    viewId: string;
    view: string;
}

export function openableViews(content: ProjectContent): ProjectView[] {
    return content.views.filter(isOpenableView);
}

/* The canvas of this id when a person sees it; null for none, a hidden one or another kind of view. */
export function visibleCanvas(content: ProjectContent, viewId: string | null): ProjectCanvasView | null {
    const view = viewId === null ? undefined : content.views.find((candidate) => candidate.id === viewId);
    return view !== undefined && isCanvasView(view) && view.hidden !== true ? view : null;
}

/* Every chat and terminal of the project a person sees, in the order of the sidebar and then of each canvas. */
export function projectAgents(content: ProjectContent): VoiceAgentPlace[] {
    return openableViews(content).flatMap((view): VoiceAgentPlace[] => {
        if (view.kind === 'terminal') {
            return [{ id: view.id, name: view.name ?? view.id, kind: 'terminal', viewId: view.id, view: view.name ?? view.id }];
        }
        if (isChatHostView(view)) {
            return viewChats(view).map((chat) => ({ id: chat.id, name: chat.name, kind: 'chat', viewId: view.id, view: view.name }));
        }
        if (!isCanvasView(view)) {
            return [];
        }
        return view.nodes.flatMap((node): VoiceAgentPlace[] =>
            node.kind === 'terminal'
                ? [{ id: node.id, name: node.title, kind: 'terminal', viewId: view.id, view: view.name }]
                : nodeChats(node).map((chat) => ({ id: chat.id, name: chat.name, kind: 'chat', viewId: view.id, view: view.name }))
        );
    });
}

/* The chat of this id among them, by the name a person reads; null when the project shows no chat of that id. */
export function projectChat(content: ProjectContent, chatId: string): VoiceAgentPlace | null {
    return projectAgents(content).find((agent) => agent.id === chatId && agent.kind === 'chat') ?? null;
}

/* The projects in use on this machine that Voice moves between, the most recently opened first. The Chats project keeps no project of its own, and a folder that went has nothing to read. */
export function openProjects(summaries: readonly ProjectSummary[]): VoiceOpenProject[] {
    return summaries
        .filter((summary) => summary.closedAt == null && summary.available && summary.scratch !== true)
        .sort((left, right) => right.lastOpenedAt - left.lastOpenedAt)
        .map((summary) => ({ projectId: summary.projectId, name: summary.name, folder: summary.folder }));
}

/* The Chats project, also when no client has it open: its chats are the person's own wherever Voice works. */
export function chatsProject(summaries: readonly ProjectSummary[]): VoiceOpenProject | null {
    const summary = summaries.find((candidate) => candidate.scratch === true && candidate.available);

    return summary === undefined ? null : { projectId: summary.projectId, name: summary.name, folder: summary.folder };
}

export interface VoiceLooseChats {
    project: VoiceOpenProject;
    chats: VoiceAgentPlace[];
}

/*
 * The chats outside any project: the chat views of the Chats project (`chatsProject`), without a hidden one such
 * as a chat of Home. Null where Voice works in that project already, which then lists them as its own.
 */
export async function readLooseChats(
    host: Pick<AgentHost, 'projects'>,
    project: VoiceOpenProject | null,
    currentProjectId: string | null
): Promise<VoiceLooseChats | null> {
    if (project === null || project.projectId === currentProjectId) {
        return null;
    }

    try {
        const content = await host.projects.read(project.projectId);
        const views = openableViews(content).filter((view) => view.kind === 'chat');

        return { project, chats: views.map(({ id, name }) => ({ id, name, kind: 'chat', viewId: id, view: name })) };
    } catch (e) {
        // A Chats project that cannot be read must not take the current project down with it.
        console.warn(`Voice could not read the chats outside any project: ${errorText(e)}`);

        return null;
    }
}

/*
 * Where the actions of Voice land in a project: the canvas of this id, else the project's first. The
 * canvas another machine draws its nodes on is no place of this machine's, even when the phone names it.
 * Null for a project this machine does not know.
 */
export function voicePlace(index: Pick<ProjectIndex, 'folderOf' | 'viewsOf'>, projectId: string, viewId?: string): IndexedPlace | null {
    const folder = index.folderOf(projectId);
    if (folder === null) {
        return null;
    }
    const canvases = (index.viewsOf(projectId) ?? []).filter(isCanvasView).filter((view): boolean => !isHiddenCanvasView(view));
    const canvas = canvases.find((view) => view.id === viewId) ?? canvases[0] ?? null;
    return { projectId, folder, standing: 'outside', canvasId: canvas?.id ?? null };
}
