import type { AgentLineageStore } from '@adecore/agents/coordination';
import { isWithin } from '@adecore/utils/path';
import type { ChatInfo, ProjectView } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import type { MutationApply } from '../projects/project-store.ts';
import type { SnoozeStore } from '../push/snoozes.ts';
import { fileTranscript } from './claude-move.ts';
import { loadOrNull, moveDesigns, placeAgents, settleAgents, type MoveAgentsDeps } from './move-agents.ts';
import { ownFileNames } from './move-info.ts';
import type { MoveIntent, MoveJournal } from './move-journal.ts';
import { movedNote } from './move-note.ts';

export interface MoveRepairDeps extends Pick<MoveAgentsDeps, 'hiddenAgents' | 'movedTasks'> {
    scratchFolder: string;
    journal: Pick<MoveJournal, 'pending' | 'end'>;
    projects: {
        known(): Promise<Array<{ projectId: string; name: string; folder: string }>>;
        mutate<T>(projectId: string, apply: MutationApply<T>): Promise<T>;
    };
    index: {
        viewsOf(projectId: string): readonly ProjectView[] | null;
        projectsPlacing(id: string): string[];
    };
    lineage: Pick<AgentLineageStore, 'projectOf' | 'rehome'>;
    /* A snooze on the chat goes with it, as in a move that ran through. */
    snoozes: Pick<SnoozeStore, 'list' | 'set'>;
    ownFolder(chatId: string): string;
    chats: {
        deliverNote(chatId: string, delivery: { noteId: string; note: string; preamble: string }): Promise<boolean>;
        load(chatId: string): Promise<ChatInfo>;
        relocate(chatId: string, cwd: string, during: () => Promise<void>): Promise<ChatInfo>;
        claudeProjectsDirOf(info: Pick<ChatInfo, 'account' | 'provider'>): string;
    };
}

/* False when an agent of the chat could not follow it yet, which leaves the entry for the next start. */
async function repairOne(deps: MoveRepairDeps, chatsId: string, { chatId, to: targetId, folder, agents }: MoveIntent): Promise<boolean> {
    const placedByChats = (deps.index.viewsOf(chatsId) ?? []).some((view) => view.id === chatId);
    const target = (await deps.projects.known()).find((project) => project.projectId === targetId);
    const placedByTarget = (deps.index.viewsOf(targetId) ?? []).some((view) => view.id === chatId);
    if (target === undefined || !placedByTarget) {
        // The target never took the chat, or gave it back before a stop cut the rest of the way back short.
        if (placedByChats) {
            await placeAgents(chatId, agents, { from: targetId, to: chatsId, back: true }, deps);
            await moveDesigns(agents, { scratch: deps.scratchFolder, target: folder }, { back: true });
        }
        for (const id of [chatId, ...agents.map(({ agent }) => agent.node.id)]) {
            const info = await loadOrNull(deps.chats, id);
            if (info !== null) {
                await fileTranscript(deps.chats, info, info.cwd);
            }
        }
        return true;
    }

    if (deps.lineage.projectOf(chatId) === chatsId) {
        await deps.lineage.rehome(chatId, targetId);
    }
    await placeAgents(chatId, agents, { from: chatsId, to: targetId, back: false }, deps);
    let complete = true;
    // Each on its own, so one that cannot move keeps no other back.
    for (const moving of agents) {
        await moveDesigns([moving], { scratch: deps.scratchFolder, target: target.folder }, { back: false }).catch((e: unknown) => {
            complete = false;
            console.error(`Moving the design of agent ${moving.agent.node.id} failed: ${errorText(e)}`);
        });
    }
    const snooze = deps.snoozes.list().find((entry) => entry.nodeId === chatId);
    if (snooze !== undefined && snooze.projectId !== targetId) {
        deps.snoozes.set(targetId, chatId, snooze.until);
    }
    if (placedByChats) {
        await deps.projects.mutate(chatsId, (content) => ({
            content: { ...content, views: content.views.filter((view) => view.id !== chatId) },
            result: undefined
        }));
    }
    const info = await loadOrNull(deps.chats, chatId);
    // Anywhere else the record already took the new folder. The own files stay where they are.
    if (info !== null && isWithin(deps.scratchFolder, info.cwd)) {
        await deps.chats.relocate(chatId, target.folder, async () => {
            await fileTranscript(deps.chats, info, target.folder);
        });
    }
    // The agent hears where it works now, once: the id is the one a move that ran through uses.
    const ownFolder = deps.ownFolder(chatId);
    const leftAt = (await ownFileNames(ownFolder)).length > 0 ? ownFolder : null;
    await deps.chats
        .deliverNote(chatId, { noteId: `moved-${targetId}`, ...movedNote({ name: target.name, folder: target.folder, leftAt }) })
        .catch((e: unknown) => console.error(`Leaving the note of a repaired chat move failed: ${errorText(e)}`));
    return (await settleAgents(agents, { ...target, ownFolder, leftAt }, deps)) && complete;
}

/*
 * Finishes a chat move the machine stopped in the middle of, once at start before anything is owed
 * to the chat: a chat that two projects place is taken out of Chats, and a record that still works
 * in the folder of Chats goes to the folder of the project. Without it opening the target fails with
 * `project-ids-taken` for as long as Chats places the chat as well. A failure leaves the entry for
 * the next start. Returns the chats it finished.
 */
export async function repairInterruptedMoves(deps: MoveRepairDeps): Promise<string[]> {
    const chats = (await deps.projects.known()).find((project) => project.folder === deps.scratchFolder);
    if (chats === undefined) {
        return [];
    }
    const wanted = new Map(deps.journal.pending().map((intent) => [intent.chatId, intent]));
    for (const view of deps.index.viewsOf(chats.projectId) ?? []) {
        const other = view.kind === 'chat' && !wanted.has(view.id) ? deps.index.projectsPlacing(view.id).find((id) => id !== chats.projectId) : undefined;
        if (other !== undefined) {
            wanted.set(view.id, { chatId: view.id, to: other, folder: '', agents: [] });
        }
    }
    const repaired: string[] = [];
    for (const [chatId, intent] of wanted) {
        try {
            if (await repairOne(deps, chats.projectId, intent)) {
                await deps.journal.end(chatId);
            }
            repaired.push(chatId);
        } catch (e) {
            console.error(`Finishing the move of chat ${chatId} failed: ${errorText(e)}`);
        }
    }
    return repaired;
}
