import { mkdir, rmdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ChatError as AgentChatError } from '@adecore/agents/chat';
import type { AgentLineageStore } from '@adecore/agents/coordination';
import { entryExists } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import type { ChatInfo, ProjectView } from '@ruimte/contracts';
import { freeAgentDesignFolder } from '../agent-calls/design-agent.ts';
import { bestEffort } from '../best-effort.ts';
import { errorText } from '../error-text.ts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';
import type { MovedTaskStore } from '../projects/moved-tasks.ts';
import { fileTranscript } from './claude-move.ts';
import { ChatError } from './errors.ts';
import type { MovingAgent } from './move-journal.ts';
import { movedNote } from './move-note.ts';
import { moveOwnFiles } from './own-files.ts';

export interface MoveAgentsDeps {
    scratchFolder: string;
    hiddenAgents: Pick<HiddenAgentStore, 'get' | 'openedUnder' | 'rehome' | 'designFolders'>;
    movedTasks: Pick<MovedTaskStore, 'ofProject' | 'movedTo' | 'move'>;
    lineage: Pick<AgentLineageStore, 'rehome'>;
    chats: {
        load(chatId: string): Promise<ChatInfo>;
        relocate(chatId: string, cwd: string, during: () => Promise<void>): Promise<ChatInfo>;
        deliverNote(chatId: string, delivery: { noteId: string; note: string; preamble: string }): Promise<boolean>;
        claudeProjectsDirOf(info: Pick<ChatInfo, 'account' | 'provider'>): string;
    };
}

type Undo = Array<() => Promise<void>>;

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

/*
 * The hidden agents a chat opened, and the ones those opened, each as it stands in Chats and with the
 * folder its design gets in the project. Settled before anything moves, so a move that a stop cut
 * short goes on with the same agents and the same folders.
 */
export async function planAgents(
    chatId: string,
    chatsId: string,
    target: { projectId: string; folder: string; views: readonly ProjectView[] },
    deps: Pick<MoveAgentsDeps, 'hiddenAgents' | 'chats'>
): Promise<MovingAgent[]> {
    const taken = deps.hiddenAgents.designFolders(target.projectId).map((design) => design.folder);
    const plan: MovingAgent[] = [];
    for (const agent of deps.hiddenAgents.openedUnder(chatsId, chatId)) {
        // Loaded while Chats still has it: a chat that loads outside the folder of its project refuses every start.
        if (agent.node.kind === 'chat') {
            await loadOrNull(deps.chats, agent.node.id);
        }
        if (agent.design === undefined) {
            plan.push({ agent });
            continue;
        }
        const designTo = await freeAgentDesignFolder(target.folder, target.views, taken, basename(agent.design));
        taken.push(designTo);
        plan.push({ agent, designTo });
    }
    return plan;
}

/*
 * Writes the agents and the tasks of the chat down in `to`, and answers which tasks those are. Every
 * store takes them in memory in this one tick, so no prune sees an agent in only some of them.
 */
export async function placeAgents(
    chatId: string,
    plan: readonly MovingAgent[],
    { from, to, back }: { from: string; to: string; back: boolean },
    deps: Pick<MoveAgentsDeps, 'scratchFolder' | 'hiddenAgents' | 'lineage' | 'movedTasks'>
): Promise<string[]> {
    const present = plan.flatMap((moving) => {
        const agent = deps.hiddenAgents.get(moving.agent.node.id);
        return agent === undefined ? [] : [{ ...moving, now: agent }];
    });
    const placed = present
        .filter(({ now }) => now.projectId === from)
        .map(({ agent, designTo, now }) => {
            if (back) {
                return agent;
            }
            const { cwd, ...node } = now.node;
            return {
                ...now,
                projectId: to,
                node: cwd === undefined || isWithin(deps.scratchFolder, cwd) ? node : now.node,
                ...(designTo === undefined ? {} : { design: designTo })
            };
        });
    const ids = new Set([chatId, ...plan.map(({ agent }) => agent.node.id)]);
    // On the way back only what moved: an agent of the chat may have worked in that project before.
    const taskIds = (back ? deps.movedTasks.movedTo(from) : deps.movedTasks.ofProject(from))
        .filter((task) => ids.has(task.parentId) || ids.has(task.childId))
        .map((task) => task.id);
    await Promise.all([
        ...present.map(({ agent }) => deps.lineage.rehome(agent.node.id, to)),
        deps.movedTasks.move(taskIds, to),
        deps.hiddenAgents.rehome(placed)
    ]);
    return taskIds;
}

/*
 * Moves the pages of a design into the folder the plan names, or back. A page in both folders, which a
 * stop during a copy to another volume can leave, fails it: neither side is known to be whole.
 */
async function moveDesign(from: string, to: string, undo: Undo): Promise<void> {
    if (!(await entryExists(from))) {
        return;
    }
    await mkdir(to, { recursive: true });
    undo.push(() => bestEffort('rmdir', rmdir(to)));
    const moved = await moveOwnFiles(from, to);
    undo.push(() => moved.undo());
}

export async function moveDesigns(
    plan: readonly MovingAgent[],
    folders: { scratch: string; target: string },
    { back, undo = [] }: { back: boolean; undo?: Undo }
): Promise<void> {
    for (const { agent, designTo } of plan) {
        if (agent.design !== undefined && designTo !== undefined) {
            const here = join(folders.scratch, agent.design);
            const there = join(folders.target, designTo);
            await (back ? moveDesign(there, here, undo) : moveDesign(here, there, undo));
        }
    }
}

/*
 * Runs `work` while every agent of the chat is held on its way to the folder of the project: a message
 * to one waits, and goes out in the new folder. One that started to work meanwhile refuses the move.
 * `takeBack` undoes the move while they are still held, so none goes on in a half-moved place.
 */
export async function withAgentsHeld(
    plan: readonly MovingAgent[],
    folder: string,
    deps: Pick<MoveAgentsDeps, 'scratchFolder' | 'chats'>,
    { undo, work, takeBack, busy }: { undo: Undo; work(): Promise<void>; takeBack(): Promise<void>; busy: string }
): Promise<void> {
    const [first, ...rest] = plan;
    if (first === undefined) {
        return work();
    }
    const next = (): Promise<void> => withAgentsHeld(rest, folder, deps, { undo, work, takeBack, busy });
    const { id, kind } = first.agent.node;
    const info = kind === 'chat' ? await loadOrNull(deps.chats, id) : null;
    if (info === null || !isWithin(deps.scratchFolder, info.cwd)) {
        return next();
    }
    let held = false;
    try {
        await deps.chats.relocate(id, folder, async () => {
            held = true;
            try {
                const transcript = await fileTranscript(deps.chats, info, folder);
                if (transcript !== null) {
                    undo.push(() => transcript.undo());
                }
                await next();
            } catch (e) {
                await takeBack();
                throw e;
            }
        });
    } catch (e) {
        if (!held && e instanceof AgentChatError && e.code === 'chat-busy') {
            throw new ChatError('move-refused', busy);
        }
        throw e;
    }
}

/*
 * Tells the agents that came along where they work now, once each, and takes the ones a stop left in the
 * folder of Chats to the project. False when one could not be, which the next start tries again.
 */
export async function settleAgents(
    plan: readonly MovingAgent[],
    target: { projectId: string; folder: string; name: string; ownFolder: string; leftAt: string | null },
    deps: Pick<MoveAgentsDeps, 'scratchFolder' | 'hiddenAgents' | 'chats'>
): Promise<boolean> {
    let complete = true;
    for (const { agent, designTo } of plan) {
        const { id, kind } = agent.node;
        if (kind !== 'chat' || deps.hiddenAgents.get(id) === undefined) {
            continue;
        }
        try {
            let info = await loadOrNull(deps.chats, id);
            if (info !== null && isWithin(deps.scratchFolder, info.cwd)) {
                const stored = info;
                info = await deps.chats.relocate(id, target.folder, async () => {
                    await fileTranscript(deps.chats, stored, target.folder);
                });
            }
            if (info?.cwd === target.folder) {
                // Only the chat's own folder goes along; an agent mostly worked beside it, in the folder all of Chats shares.
                const worked = agent.node.cwd ?? deps.scratchFolder;
                const leftAt = isWithin(target.ownFolder, worked) ? target.leftAt : worked;
                await deps.chats.deliverNote(id, { noteId: `moved-${target.projectId}`, ...movedNote({ ...target, leftAt, design: designTo }) });
            }
        } catch (e) {
            complete = false;
            console.error(`Moving agent ${id} along with its chat failed: ${errorText(e)}`);
        }
    }
    return complete;
}
