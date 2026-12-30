import { join, resolve } from 'node:path';
import { ChatError as AgentChatError } from '@adecore/agents/chat';
import type { AgentLineageStore } from '@adecore/agents/coordination';
import { entryExists } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import {
    DEFAULT_PROJECT_COLOR,
    initialIconOf,
    type ChatInfo,
    type ChatMovePayload,
    type ChatMoveRefusal,
    type ChatMoveResult,
    type ChatMoveTarget,
    type ProjectChatView,
    type ProjectContent,
    type ProjectSummary
} from '@ruimte/contracts';
import { realOfNearest } from '../disk/real-path.ts';
import { errorText } from '../error-text.ts';
import type { MutationApply } from '../projects/project-store.ts';
import type { SnoozeStore } from '../push/snoozes.ts';
import { fileTranscript, type moveClaudeTranscript } from './claude-move.ts';
import { ChatError } from './errors.ts';
import { moveDesigns, placeAgents, planAgents, settleAgents, withAgentsHeld, type MoveAgentsDeps } from './move-agents.ts';
import { ownFileConflicts, ownFileNames } from './move-info.ts';
import type { MoveJournal, MovingAgent } from './move-journal.ts';
import { movedNote } from './move-note.ts';
import { moveOwnFiles } from './own-files.ts';

/* The English sentence a refused move carries on its reply; the client writes its own words from the reason. */
const REFUSAL_SENTENCES: Record<ChatMoveRefusal['reason'], string> = {
    'not-in-chats': 'Only a chat in Chats can move to a project',
    working: 'This chat is still working. Stop it or wait for it to finish, then try again',
    agents: 'This chat cannot move to a project yet: an agent started it, or one of its agents works on a canvas of Chats or in a worktree',
    tasks: 'Agents of this chat are still working. Stop them or wait for them to finish, then try again',
    owed: 'Something is still waiting to run in this chat. Try again in a moment',
    messages: 'This chat has unread messages from other chats. Move it after its next turn'
};

interface KnownProject {
    projectId: string;
    name: string;
    folder: string;
}

type NewProject = Extract<ChatMoveTarget, { folder: string }>;

export interface MoveChatDeps extends Pick<MoveAgentsDeps, 'hiddenAgents' | 'movedTasks'> {
    /*
     * `moving` asks again under the lock of the Chats write, naming the agents on their way: the chat is placed by two
     * projects then and busy by the move itself, so only what the write would end is asked.
     */
    refusal(chatId: string, moving?: readonly string[]): ChatMoveRefusal | null;
    /* The folder of the Chats project, which no chat moves into. */
    scratchFolder: string;
    ownFolder(chatId: string): string;
    /* Throws for a folder that holds the machine's own state (`MachineHome.refuse`). */
    refuseFolder(folder: string): Promise<void>;
    projects: {
        known(): Promise<KnownProject[]>;
        /* Makes the project of a folder, and the folder when asked; holds nothing, so a failed move leaves no watcher behind. */
        make(payload: { folder: string; name: string; createFolder: boolean }): Promise<{ projectId: string; name: string }>;
        mutate<T>(projectId: string, apply: MutationApply<T>): Promise<T>;
        read(projectId: string): Promise<ProjectContent>;
        overlayFieldsOf(projectId: string): Promise<string[]>;
        summary(projectId: string): Promise<ProjectSummary>;
    };
    initGit(folder: string): Promise<void>;
    chats: {
        /* The chat's record, loaded from disk when nobody has it; throws `chat-not-found` for an id with no chat. */
        load(chatId: string): Promise<ChatInfo>;
        /* Asks whether the chat can be relocated at all, with the hold of its own suggestion let go. Null when it cannot; else the way back for a move that does not happen. */
        claim(chatId: string): (() => void) | null;
        relocate(chatId: string, cwd: string, during: () => Promise<void>): Promise<ChatInfo>;
        deliverNote(chatId: string, delivery: { noteId: string; note: string; preamble: string }): Promise<boolean>;
        claudeProjectsDirOf(info: Pick<ChatInfo, 'account' | 'provider'>): string;
    };
    lineage: Pick<AgentLineageStore, 'projectOf' | 'rehome'>;
    /* A snooze on the chat goes with it, since the Chats write would drop it. */
    snoozes: Pick<SnoozeStore, 'list' | 'set'>;
    /* Written before the first step and dropped once the move is whole or put back, so a stop in between is finished at the next start (`move-repair.ts`). */
    journal: Pick<MoveJournal, 'begin' | 'end'>;
    /* Told once these tasks belong to the project, which a client that lists them does not know yet. */
    tasksMoved(taskIds: readonly string[]): void;
    /*
     * Told once the chat is in its project, also when saving its new folder failed after: the move is done either way.
     * `project` names the project only for a move that ran through, told after the note of the move is in the chat.
     */
    moved(chatId: string, project?: string): void;
    /* Seams for a test that makes a step fail; the file system's own by default. */
    moveTranscript?: typeof moveClaudeTranscript;
    moveOwnFiles?: typeof moveOwnFiles;
}

function refuse(deps: MoveChatDeps, chatId: string, moving?: readonly string[]): void {
    const refusal = deps.refusal(chatId, moving);
    if (refusal !== null) {
        throw new ChatError('move-refused', REFUSAL_SENTENCES[refusal.reason]);
    }
}

/*
 * The node of a chat view in its new project: it works in the project folder, so it names no folder of its own. Its
 * image stays behind, since the file is in the Chats project's folder and the new project would name a file it lacks.
 */
function movedView(view: ProjectChatView): ProjectChatView {
    const { cwd: _cwd, ...node } = view.node;
    const { empty: _empty, iconImage: _iconImage, ...rest } = view;
    return { ...rest, node };
}

function chatViewOf(content: ProjectContent, chatId: string): ProjectChatView {
    const view = content.views.find((entry) => entry.id === chatId);
    if (view?.kind !== 'chat') {
        throw new ChatError('move-refused', REFUSAL_SENTENCES['not-in-chats']);
    }
    return view;
}

/* The project a move goes to, or what to make one from when no project has the folder yet. */
function destinationOf(to: ChatMoveTarget, known: readonly KnownProject[]): KnownProject | NewProject {
    if ('projectId' in to) {
        const chosen = known.find((project) => project.projectId === to.projectId);
        if (chosen === undefined) {
            throw new ChatError('move-failed', `No project ${to.projectId} on this machine`);
        }
        return chosen;
    }
    const folder = resolve(to.folder);
    return known.find((project) => project.folder === folder) ?? { ...to, folder };
}

async function makeProject({ folder, name, createFolder, initGit }: NewProject, deps: MoveChatDeps): Promise<{ projectId: string; name: string }> {
    const made = await deps.projects.make({ folder, name, createFolder });
    if (initGit && !(await entryExists(join(folder, '.git')))) {
        await deps.initGit(folder).catch((e: unknown) => {
            throw new ChatError('move-failed', `A git repository could not be started in ${folder}: ${errorText(e)}`);
        });
    }
    return made;
}

/*
 * Moves a chat from Chats into a project it finds or makes, as a whole or not at all. Every step that
 * changes something has its undo, run in reverse when a later step throws, and the working folder of
 * the chat only changes once its CLI is gone (`ChatCore.relocate`). Order inside: the target is
 * written first, a fork's lineage and the agents the chat opened follow before the Chats write (which
 * would otherwise drop them), and a project places the chat at every moment between the two writes.
 * Those agents are held from there to the end, so none starts to work in a half-moved place.
 * A project made for the move stays when the move fails; asking again moves into it.
 */
export async function moveChat(payload: ChatMovePayload, deps: MoveChatDeps): Promise<ChatMoveResult> {
    const { chatId } = payload;
    refuse(deps, chatId);
    const ownFolder = deps.ownFolder(chatId);
    const known = await deps.projects.known();
    const destination = destinationOf(payload.to, known);
    const { folder } = destination;
    // Another chat's folder is no project: it would put the chat inside what Chats still owns.
    // By the resolved path as well, as `MachineHome.refuse` does: a link into Chats is Chats.
    const [realFolder, realScratch] = await Promise.all([realOfNearest(folder), realOfNearest(deps.scratchFolder)]);
    if (isWithin(deps.scratchFolder, folder) || isWithin(realScratch, realFolder)) {
        throw new ChatError('move-failed', 'A chat cannot move into the folder of Chats');
    }
    await deps.refuseFolder(folder);

    const names = payload.ownFiles === 'move' ? await ownFileNames(ownFolder) : [];
    const [taken] = await ownFileConflicts(names, folder, 1);
    if (taken !== undefined) {
        throw new ChatError('files-conflict', `${taken} is already in ${folder}`);
    }

    const chats = known.find((project) => project.folder === deps.scratchFolder);
    if (chats === undefined) {
        throw new ChatError('move-refused', REFUSAL_SENTENCES['not-in-chats']);
    }
    const info = await deps.chats.load(chatId);
    refuse(deps, chatId);
    // The last refusal: from here on the move makes things on disk.
    const putBack = deps.chats.claim(chatId);
    if (putBack === null) {
        throw new ChatError('move-refused', REFUSAL_SENTENCES.working);
    }
    const target =
        'projectId' in destination
            ? destination
            : await makeProject(destination, deps).catch((e: unknown) => {
                  putBack();
                  throw e;
              });

    const undo: Array<() => Promise<void>> = [];
    let leftAt: string | null = null;
    let whole = false;
    let agents: MovingAgent[] = [];
    let taskIds: string[] = [];
    /* The journal is only a trace for the next start, so a failure to drop it never undoes a move. */
    const endJournal = (): Promise<void> =>
        deps.journal.end(chatId).catch((e: unknown) => console.error(`Dropping the journal of a chat move failed: ${errorText(e)}`));
    /* Puts back every step, last first; false when one could not be, which leaves the journal for the next start. */
    const rollback = async (): Promise<boolean> => {
        let complete = true;
        for (const step of undo.toReversed()) {
            await step().catch((failure: unknown) => {
                complete = false;
                console.error(`Putting back a step of a failed chat move failed: ${errorText(failure)}`);
            });
        }
        return complete;
    };
    let takenBack: Promise<void> | null = null;
    /* Once, by the innermost step that failed; a move that is whole is never taken back. */
    const takeBack = async (): Promise<void> => {
        if (whole) {
            return;
        }
        takenBack ??= rollback().then(async (complete) => {
            if (complete) {
                await endJournal();
            }
        });
        await takenBack;
    };
    const during = async (): Promise<void> => {
        try {
            const { views } = await deps.projects.read(target.projectId);
            agents = await planAgents(chatId, chats.projectId, { projectId: target.projectId, folder, views }, deps);
            await deps.journal.begin({ chatId, to: target.projectId, folder, agents });
            const transcript = await fileTranscript(deps.chats, info, folder, deps.moveTranscript);
            if (transcript !== null) {
                undo.push(() => transcript.undo());
            }
            // A task or a message that came while the CLI ended still refuses.
            refuse(deps, chatId);

            const leaving = await deps.projects.read(chats.projectId);
            const view = chatViewOf(leaving, chatId);
            const flag = leaving.flags?.[chatId];
            const adopted = (await deps.projects.overlayFieldsOf(chats.projectId)).filter((field) => Object.hasOwn(view.node, field));
            // The views with this one among them, its flag and the overlay fields it carries: in the target, or back in Chats.
            const placing = (content: ProjectContent, overlayFields: readonly string[], views: ProjectContent['views']) => ({
                content: { ...content, views, ...(flag === undefined ? {} : { flags: { ...content.flags, [chatId]: flag } }) },
                result: undefined,
                overlayFields: [...new Set([...overlayFields, ...adopted])]
            });
            await deps.projects.mutate(target.projectId, (content, context) => placing(content, context.overlayFields, [movedView(view), ...content.views]));
            undo.push(() =>
                deps.projects.mutate(target.projectId, (content) => ({
                    content: { ...content, views: content.views.filter((entry) => entry.id !== chatId), flags: withoutFlag(content.flags, chatId) },
                    result: undefined
                }))
            );

            const fromProject = deps.lineage.projectOf(chatId);
            if (fromProject !== null) {
                await deps.lineage.rehome(chatId, target.projectId);
                undo.push(async () => {
                    await deps.lineage.rehome(chatId, fromProject);
                });
            }

            // Before the Chats write, which would drop the agents of a chat that is gone from it.
            const places = { from: chats.projectId, to: target.projectId };
            undo.push(async () => {
                await placeAgents(chatId, agents, { from: places.to, to: places.from, back: true }, deps);
            });
            taskIds = await placeAgents(chatId, agents, { ...places, back: false }, deps);

            const leaveChats = async (): Promise<void> => {
                await moveDesigns(agents, { scratch: deps.scratchFolder, target: folder }, { back: false, undo });

                const snooze = deps.snoozes.list().find((entry) => entry.nodeId === chatId);
                if (snooze !== undefined) {
                    deps.snoozes.set(target.projectId, chatId, snooze.until);
                    undo.push(async () => deps.snoozes.set(snooze.projectId, chatId, snooze.until));
                }

                let position = 0;
                await deps.projects.mutate(chats.projectId, (content, context) => {
                    chatViewOf(content, chatId);
                    // Under the lock of the write: a message that came since the last look would be dropped with the view.
                    refuse(
                        deps,
                        chatId,
                        agents.map(({ agent }) => agent.node.id)
                    );
                    position = content.views.findIndex((entry) => entry.id === chatId);
                    const rest = content.views.filter((entry) => entry.id !== chatId);
                    // Fields a node of Chats still carries stay declared there.
                    const inUse = new Set(rest.flatMap((entry) => (entry.kind === 'chat' ? Object.keys(entry.node) : [])));
                    return {
                        content: { ...content, views: rest, flags: withoutFlag(content.flags, chatId) },
                        result: undefined,
                        overlayFields: context.overlayFields.filter((field) => !adopted.includes(field) || inUse.has(field))
                    };
                });
                undo.push(() =>
                    deps.projects.mutate(chats.projectId, (content, context) => {
                        const views = content.views.filter((entry) => entry.id !== chatId);
                        views.splice(Math.min(position, views.length), 0, view);
                        return placing(content, context.overlayFields, views);
                    })
                );

                if (payload.ownFiles === 'move') {
                    const moved = await (deps.moveOwnFiles ?? moveOwnFiles)(ownFolder, folder);
                    undo.push(() => moved.undo());
                } else if ((await ownFileNames(ownFolder)).length > 0) {
                    leftAt = ownFolder;
                }
                whole = true;
            };
            await withAgentsHeld(agents, folder, deps, { undo, takeBack, busy: REFUSAL_SENTENCES.tasks, work: leaveChats });
        } catch (e) {
            await takeBack();
            throw e;
        }
    };

    try {
        await deps.chats.relocate(chatId, folder, during);
    } catch (e) {
        // Past this point the queue of the chat went on, so nothing is taken back: the journal stays and the next start finishes the move.
        if (whole) {
            deps.tasksMoved(taskIds);
            deps.moved(chatId);
            throw new ChatError('move-failed', `The chat moved, but its new folder is not saved yet (${errorText(e)}). Ruimte tries again at the next start`);
        }
        putBack();
        // The relocation throws the library's error, not Ruimte's subclass, and its sentence names the chat id.
        if (e instanceof AgentChatError && e.code === 'chat-busy') {
            throw new ChatError('move-refused', REFUSAL_SENTENCES.working);
        }
        throw e;
    }
    deps.tasksMoved(taskIds);
    // An agent that did not hear of the move keeps the journal, so the next start tells it.
    if (await settleAgents(agents, { projectId: target.projectId, name: target.name, folder, ownFolder, leftAt }, deps)) {
        await endJournal();
    }

    const words = movedNote({ name: target.name, folder, leftAt });
    await deps.chats
        .deliverNote(chatId, { noteId: `moved-${target.projectId}`, ...words })
        .catch((e: unknown) => console.error(`Leaving the note of a moved chat failed: ${errorText(e)}`));
    // After the note, so a turn this wakes hears the new folder in its preamble.
    deps.moved(chatId, target.name);
    // The move is done; a summary that cannot be read must not turn it into an error the window does not follow.
    const summary = await deps.projects.summary(target.projectId).catch(() => summaryOf(target, folder));
    return { summary, viewId: chatId, ownFilesLeftAt: leftAt };
}

function withoutFlag(flags: ProjectContent['flags'], chatId: string): ProjectContent['flags'] {
    if (flags === undefined) {
        return undefined;
    }
    const { [chatId]: _flag, ...rest } = flags;
    return rest;
}

/* What is known of the project when its summary cannot be read: enough for the window to follow the chat. */
function summaryOf(target: { projectId: string; name: string }, folder: string): ProjectSummary {
    return {
        projectId: target.projectId,
        name: target.name,
        color: DEFAULT_PROJECT_COLOR,
        folder,
        lastOpenedAt: Date.now(),
        closedAt: null,
        available: true,
        icon: initialIconOf(target.name),
        nameSource: 'chosen'
    };
}
