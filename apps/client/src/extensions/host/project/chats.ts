import { chatCommandProblem, extensionChatFor, extensionChatOf } from '@ruimte/contracts';
import { callMachine, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { readChatThread } from '@/extensions/host/project/threads';
import { Refused } from '@/extensions/host/refused';
import { useDocument } from '@/state/document';
import { nodeRefsOfView } from '@/state/view-nodes';
import { machineAnswers } from '@/transport/features';
import type { TurnRef } from '../../../../../../packages/extension/project';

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

            const { link } = callScope();
            const command = chatCommandProblem(text);

            // Held here too: a machine from before `extension.projectCall` takes any text over `chat.send`.
            if (command !== null) {
                throw new Refused('refused', command);
            }

            // Through the machine's own handler, which keeps that this extension sent it, so `chats.unqueue` knows it again.
            if (machineAnswers(link.connection, 'extension.projectCall')) {
                return (await callMachine(id, 'chats.send', [chat, text])) as { turn: TurnRef; queued: boolean };
            }

            const { turnId, queued } = await link.request('chat.send', { chatId: chat.id, text });

            if (turnId === undefined) {
                throw new Refused('unavailable', 'The message was sent, but this machine is too old to name its turn');
            }

            return { turn: { id: turnId }, queued };
        }
    };
}
