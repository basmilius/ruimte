import { extensionChatFor } from '@ruimte/contracts';
import { assertInProject, folderOf, type ProjectCallHandlers } from './call.ts';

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
        context.countSend(chat.id);
        await context.machine.chats().send(chat.id, text);
    }
};
