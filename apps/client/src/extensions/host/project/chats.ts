import { extensionChatFor, extensionChatOf } from '@ruimte/contracts';
import type { ProjectCallHost, WindowCalls } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { readChatThread } from '@/extensions/host/project/threads';
import { useDocument } from '@/state/document';
import { nodeRefsOfView } from '@/state/view-nodes';

export function chatsCalls({ id, may }: ProjectCallHost): WindowCalls<'chats'> {
    return {
        // The machine names every chat it runs, and an extension is told only of those of the project in front.
        'chats.list': async () => {
            currentProjectId();

            const { chats } = await callScope().link.request('chat.list', { omitCommands: true });
            const here = new Set(useDocument.getState().views.flatMap((view) => nodeRefsOfView(view).map((node) => node.id)));
            const seesStatus = may('agents.status');

            return chats.filter((chat) => chat.hidden !== true && here.has(chat.chatId)).map((chat) => extensionChatFor(extensionChatOf(chat), seesStatus));
        },
        'chats.read': (chat, options) => {
            currentProjectId();

            return readChatThread(id, chat.id, options?.since);
        },
        'chats.send': async (chat, text) => {
            currentProjectId();
            await callScope().link.request('chat.send', { chatId: chat.id, text });
        }
    };
}
