import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AgentLineageStore } from '@adecore/agents/coordination';
import { entryExists } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import type { ChatInfo } from '@ruimte/contracts';
import { freeAgentDesignFolder } from '../agent-calls/design-agent.ts';
import { errorText } from '../error-text.ts';
import type { HiddenAgent, HiddenAgentStore } from '../projects/hidden-agents.ts';
import { fileTranscript } from './claude-move.ts';
import { ChatError } from './errors.ts';
import { movedNote } from './move-note.ts';
import { moveOwnFiles } from './own-files.ts';

export interface MoveAgentsDeps {
    scratchFolder: string;
    hiddenAgents: Pick<HiddenAgentStore, 'openedUnder' | 'rehome' | 'designFolders'>;
    lineage: Pick<AgentLineageStore, 'rehome'>;
    chats: {
        load(chatId: string): Promise<ChatInfo>;
        relocate(chatId: string, cwd: string, during: () => Promise<void>): Promise<ChatInfo>;
        deliverNote(chatId: string, delivery: { noteId: string; note: string; preamble: string }): Promise<boolean>;
        claudeProjectsDirOf(info: Pick<ChatInfo, 'account' | 'provider'>): string;
    };
}

interface AgentsTarget {
    projectId: string;
    folder: string;
}

export async function loadOrNull(chats: Pick<MoveAgentsDeps['chats'], 'load'>, chatId: string): Promise<ChatInfo | null> {
    try {
        return await chats.load(chatId);
    } catch (e) {
        if (e instanceof ChatError && e.code === 'chat-not-found') {
            return null;
        }
        throw e;
    }
}

/* The pages of a design agent, under a name that is free in the project; the folder they have there, relative to it. */
async function moveDesign(design: string, target: AgentsTarget, deps: MoveAgentsDeps, undo: Array<() => Promise<void>>): Promise<string> {
    const from = join(deps.scratchFolder, design);
    const taken = deps.hiddenAgents.designFolders(target.projectId).map((agent) => agent.folder);
    const to = await freeAgentDesignFolder(target.folder, [], taken, basename(design));
    if (await entryExists(from)) {
        await mkdir(join(target.folder, to), { recursive: true });
        const moved = await moveOwnFiles(from, join(target.folder, to));
        undo.push(() => moved.undo());
    }
    return to;
}

/*
 * Takes the hidden agents a chat opened, and the ones those opened, along to the project the chat moves
 * to: their records, their lineage and the pages of a design. Their tasks stay as they are, since
 * `projectOfTask` reads the project off the agent. Each step has its undo in `undo`.
 */
export async function rehomeAgents(
    chatId: string,
    fromProjectId: string,
    target: AgentsTarget,
    deps: MoveAgentsDeps,
    undo: Array<() => Promise<void>> = []
): Promise<void> {
    const agents = deps.hiddenAgents.openedUnder(fromProjectId, chatId);
    if (agents.length === 0) {
        return;
    }

    const moved: HiddenAgent[] = [];
    for (const agent of agents) {
        const { cwd, ...node } = agent.node;
        moved.push({
            ...agent,
            projectId: target.projectId,
            node: cwd === undefined || isWithin(deps.scratchFolder, cwd) ? node : agent.node,
            ...(agent.design === undefined ? {} : { design: await moveDesign(agent.design, target, deps, undo) })
        });
    }

    // Both stores take every agent in memory in this one tick, so no prune sees an agent in only one of the two.
    const place = async (placed: readonly HiddenAgent[]): Promise<void> => {
        await Promise.all([...placed.map((agent) => deps.lineage.rehome(agent.node.id, agent.projectId)), deps.hiddenAgents.rehome(placed)]);
    };
    undo.push(() => place(agents));
    await place(moved);
}

/*
 * Gives the agents that came along the folder of the project, with their Claude conversation, so a new
 * task goes on where they were. The chat has moved by now, so a failure takes nothing back: false says
 * that one still works in the folder of Chats.
 */
export async function relocateAgents(chatId: string, target: AgentsTarget & { name: string; leftAt: string | null }, deps: MoveAgentsDeps): Promise<boolean> {
    const words = movedNote(target);
    let complete = true;
    for (const { node } of deps.hiddenAgents.openedUnder(target.projectId, chatId)) {
        if (node.kind !== 'chat') {
            continue;
        }
        try {
            const info = await loadOrNull(deps.chats, node.id);
            if (info === null || !isWithin(deps.scratchFolder, info.cwd)) {
                continue;
            }
            await deps.chats.relocate(node.id, target.folder, async () => {
                await fileTranscript(deps.chats, info, target.folder);
            });
            await deps.chats.deliverNote(node.id, { noteId: `moved-${target.projectId}`, ...words });
        } catch (e) {
            complete = false;
            console.error(`Moving agent ${node.id} along with its chat failed: ${errorText(e)}`);
        }
    }
    return complete;
}
