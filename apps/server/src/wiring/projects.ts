import { ChatError } from '@adecore/agents/chat';
import { chatIsWorking } from '@ruimte/contracts';
import { StartClaims } from '../agent-calls/start-claims.ts';
import { bestEffort } from '../best-effort.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { errorText } from '../error-text.ts';
import { HeldDesignPages } from '../fs/held-design-pages.ts';
import { isTrackedPath } from '../git/ignore.ts';
import { DiagramStore } from '../projects/diagram-store.ts';
import { DrawingStore } from '../projects/drawing-store.ts';
import { projectOverlays } from '../projects/overlays.ts';
import type { ProjectLinks, ProjectStore } from '../projects/project-store.ts';
import { commandsSet } from '../sessions/command-approvals.ts';
import { SessionError } from '../sessions/manager.ts';
import { modesSet } from '../sessions/mode-approvals.ts';
import { failTasksOfClosedProject } from '../tasks/closed-project.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';
import type { DaemonBundles } from './bundles.ts';
import type { Later } from './later.ts';
import type { DaemonSeams } from './seams.ts';

const PROJECT_CLOSED_REASON = 'the project this chat is in was closed';

/* The projects of this machine and the drawing and diagram files beside them. */
export interface ProjectsBundle {
    store: ProjectStore;
    /* What a retried `agent request_id` answers with. */
    startClaims: StartClaims;
    drawings: DrawingStore;
    diagrams: DiagramStore;
    /* The design pages built for clients, held until their bytes went out. */
    designPages: HeldDesignPages;
    /*
     * Ends the shell or the CLI behind a node. A node that has never been shown has no session, and a
     * project going down is not the place to fail over one, so an id neither manager knows is
     * already ended as far as the caller goes. Any other failure is logged and never rejects. A chat goes
     * along with its record unless `closing`, when only its CLI ends and the thread stays for the project's
     * next open.
     */
    endSession(kind: 'terminal' | 'chat', nodeId: string, closing?: boolean): Promise<void>;
}

interface ProjectsInput {
    home: string;
    machineId: string;
    machineHome: MachineHome;
    stores: AgentStores;
    agents: AgentsBundle;
    seams: Pick<DaemonSeams, 'projectStore' | 'clock'>;
    later: Later<Pick<DaemonBundles, 'launches' | 'extensions' | 'work' | 'databases' | 'language' | 'templates'>>;
}

export async function wireProjects({ home, machineId, machineHome, stores, agents, seams, later }: ProjectsInput): Promise<ProjectsBundle> {
    const { sessions, chats } = agents;
    const endChat = async (nodeId: string, closing: boolean): Promise<void> => {
        if (!closing) {
            return chats.kill(nodeId);
        }

        const unsent = chats.get(nodeId)?.info.queue ?? [];
        // A resume owed after a limit waits in the outbox while the project is closed.
        await chats.stop(nodeId, PROJECT_CLOSED_REASON, { keepResume: true });

        // Ending a chat empties its queue, and these words stand nowhere else.
        for (const { text } of unsent) {
            await chats.addNote(nodeId, 'warning', `The project was closed before this message was sent:\n\n${text}`);
        }
    };

    const endSession = async (kind: 'terminal' | 'chat', nodeId: string, closing = false): Promise<void> => {
        await stores.lifecycle.emit('closed', nodeId);

        try {
            await (kind === 'terminal' ? sessions.kill(nodeId) : endChat(nodeId, closing));
        } catch (e) {
            const unknownSession = e instanceof SessionError && e.code === 'session-not-found';
            const unknownChat = e instanceof ChatError && e.code === 'chat-not-found';

            if (!unknownSession && !unknownChat) {
                console.error(`Ending the session of ${nodeId} failed:`, errorText(e));
            }
        }
    };

    const overlays = projectOverlays(home, machineHome);
    const links: ProjectLinks = {
        tracked: isTrackedPath,
        endSession,
        personSaved: async (folder, before, after) => {
            for (const { nodeId, command, cwd: nodeCwd } of commandsSet(before, after)) {
                // A terminal without a cwd of its own starts in the project folder, as the client creates it.
                const cwd = nodeCwd ?? folder;
                try {
                    await stores.commandApprovals.approve(folder, nodeId, command, cwd);
                } catch (e) {
                    // Not approved is only asked again; the save itself already landed.
                    console.error(`Approving the command of ${nodeId} failed:`, errorText(e));
                    continue;
                }
                sessions.runApproved(nodeId, command, cwd);
            }
            for (const { nodeId, mode } of modesSet(before, after)) {
                // Not written down narrows the node to the mode its person picks for new terminals, which is safe to retry.
                await stores.modeApprovals
                    .approve(folder, nodeId, mode)
                    .catch((e: unknown) => console.error(`Approving the mode of ${nodeId} failed:`, errorText(e)));
            }
        },
        // The two moments a project starts and stops running anything here, which an extension that follows projects hears as well.
        launches: {
            opened: (projectId) => {
                later.extensions().projectOpened(projectId);
                void later.launches().runner.opened(projectId);
            },
            running: (projectId) => later.launches().runner.running(projectId),
            end: (projectId) => {
                later.extensions().projectClosed(projectId);

                return later.launches().runner.end(projectId);
            }
        },
        language: { end: (projectId) => later.language().host.end(projectId) },
        provenance: { forget: (projectId) => later.language().provenance.forget(projectId) },
        databases: {
            closeProject: (projectId) => {
                later.databases().connections.closeProject(projectId);
                later.databases().agents.letGo(projectId);
            },
            forgetProject: (projectId) => later.databases().snapshots.forgetProject(projectId)
        },
        templates: { closeProject: (projectId) => later.templates().store.closeProject(projectId) },
        bindings: {
            machineId,
            started: async (nodeId) => sessions.get(nodeId) !== undefined || stores.lineage.madeBy(nodeId) !== null || (await chats.readChat(nodeId)) !== null
        },
        viewFiles: () => [drawings, diagrams],
        closing: (name, nodeIds) =>
            failTasksOfClosedProject(
                { tasks: stores.tasks, locate: (id) => store.index.locate(id), coordinator: later.work().tasks.coordinator },
                name,
                nodeIds
            ),
        chatWorking: (chatId) => {
            const session = chats.get(chatId);

            return session !== undefined && (session.busy || chatIsWorking(session.info));
        },
        now: () => seams.clock.now()
    };
    const store = seams.projectStore({ home, links, overlays });
    await store.hiddenAgents.load();
    await store.remote.load();
    await store.peers.load();
    // Not awaited, so a folder on a slow network mount never holds up the boot.
    void bestEffort('Forgetting projects whose folder is gone', store.forgetMissingFolders());
    const startClaims = new StartClaims(home);
    await startClaims.load();
    const drawings = new DrawingStore(store);
    const diagrams = new DiagramStore(store);
    return { store, startClaims, drawings, diagrams, designPages: new HeldDesignPages(), endSession };
}
