import { chatCommandProblem, extensionChatFor } from '@ruimte/contracts';
import { gitContentsRefusal } from '../file-rules.ts';
import { chatStopRefusal, chatUnqueueRefusal, chatWorkingRefusal } from '../policy.ts';
import { ExtensionRefusal, refuse } from '../refusal.ts';
import { assertInProject, folderOf, type ExtensionChatState, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';

const CHANGES = { add: 'added', update: 'changed', delete: 'deleted' } as const;

/* The chat as it stands, for a call that is about to change it. */
async function stateOf(context: ProjectCallContext, chatId: string): Promise<ExtensionChatState> {
    assertInProject(context, 'chat', chatId);

    const state = await context.machine.chats().state(chatId);

    context.grant.check();

    return state;
}

/* A chat without a turn in it. No await comes between this and the change, so no turn starts there either. */
async function idleState(context: ProjectCallContext, chatId: string): Promise<ExtensionChatState> {
    const state = await stateOf(context, chatId);

    refuse(chatWorkingRefusal(chatId, state.working));

    return state;
}

export const chatsCalls: ProjectCallHandlers<'chats'> = {
    'chats.list': async (context) => {
        const seesStatus = context.grant.permissions.has('agents.status');

        folderOf(context);

        return (await context.machine.chats().list(context.projectId)).map((chat) => extensionChatFor(chat, seesStatus));
    },
    'chats.read': (context, chat, options) => {
        assertInProject(context, 'chat', chat.id);

        return context.machine.chats().read(chat.id, options?.since);
    },
    'chats.send': async (context, chat, text) => {
        assertInProject(context, 'chat', chat.id);

        const command = chatCommandProblem(text);

        if (command !== null) {
            throw new ExtensionRefusal('refused', command);
        }

        context.countSend(chat.id);

        const { turnId, queued } = await context.machine.chats().send(chat.id, text);

        context.sent.add(chat.id, turnId);

        return { turn: { id: turnId }, queued };
    },
    'chats.search': async (context, query, options) => {
        folderOf(context);

        const { hits, chats, truncated, failed } = await context.machine.chats().search(context.projectId, query, options?.limit);
        const titles = new Map(chats.map(({ chatId, title }) => [chatId, title]));

        return {
            matches: hits.map(({ chatId, itemId, author, snippet, matchStart, matchLength, createdAt }) => ({
                chat: { id: chatId },
                title: titles.get(chatId) ?? '',
                item: itemId,
                author,
                snippet,
                start: matchStart,
                length: matchLength,
                at: createdAt
            })),
            truncated,
            unread: failed.map(({ chatId }) => ({ id: chatId }))
        };
    },
    'chats.turnDiff': async (context, chat, turn) => {
        await stateOf(context, chat.id);

        const diff = await context.machine.chats().turnDiff(chat.id, turn.id);

        return diff === null
            ? null
            : {
                  files: diff.files
                      // Each path counts from the root of the chat's repository, which may start above the project.
                      .filter(({ path }) => gitContentsRefusal(path) === null)
                      .map(({ path, kind, added, deleted, diff: text }) => ({ path, change: CHANGES[kind], added, deleted, diff: text })),
                  truncated: diff.truncated
              };
    },
    'chats.stop': async (context, chat) => {
        const { working, startedBy } = await stateOf(context, chat.id);

        refuse(chatStopRefusal(context.extension, chat.id, startedBy));

        if (working) {
            context.machine.chats().stop(chat.id);
        }

        return working;
    },
    'chats.unqueue': async (context, chat, turn) => {
        await stateOf(context, chat.id);
        refuse(chatUnqueueRefusal(context.extension, chat.id, context.sent.has(chat.id, turn.id)));

        return context.machine.chats().unqueue(chat.id, turn.id);
    },
    'chats.configure': async (context, chat, settings) => {
        await idleState(context, chat.id);
        context.machine.chats().configure(chat.id, settings, context.grant.manifest?.name ?? context.extension);
    },
    'chats.compact': async (context, chat) => {
        await idleState(context, chat.id);
        context.countSend(chat.id);
        context.machine.chats().compact(chat.id);
    },
    'chats.fork': async (context, chat, options) => {
        await stateOf(context, chat.id);

        const { nodeId } = await context.machine.chats().fork(chat.id, { turnId: options?.after?.id ?? null, title: options?.title });

        return { id: nodeId };
    },
    'chats.summarize': async (context, chat) => {
        const { forkOf } = await idleState(context, chat.id);

        if (forkOf === null) {
            throw new ExtensionRefusal('refused', `${chat.id} is no fork, so there is no chat to sum it up for`);
        }

        context.countSend(chat.id);

        const { turnId } = await context.machine.chats().summarize(chat.id);

        return { turn: { id: turnId }, original: { id: forkOf } };
    }
};
