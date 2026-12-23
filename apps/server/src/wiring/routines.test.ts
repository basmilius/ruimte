import { describe, expect, test } from 'bun:test';
import { ChatError } from '@adecore/agents/chat';
import { AccountError } from '@adecore/agents/providers';
import type { AgentRoutine, ChatConfigurePayload } from '@ruimte/contracts';
import { referenceNote, type Reference } from '../projects/references.ts';
import { adaptRunChat, continuedBrief, endRunProcess, type AdaptableChats, type RunChats } from './routines.ts';

const SKETCH: Reference = { id: 'sketch', kind: 'drawing', name: 'Sketch', canvas: null, sources: [] };

function lookup(id: string): Reference | null {
    return id === SKETCH.id ? SKETCH : null;
}

describe('the brief of a run that continues its chat', () => {
    test('names the views the prompt points at, since a wake carries no message of the person', () => {
        expect(continuedBrief('publish it', { references: ['sketch', 'gone'] }, lookup)).toBe(`publish it\n\n${referenceNote([SKETCH])}`);
    });

    test('stays as it was without picks, and stays absent without a brief', () => {
        expect(continuedBrief('publish it', undefined, lookup)).toBe('publish it');
        expect(continuedBrief(undefined, { references: ['sketch'] }, lookup)).toBeUndefined();
    });
});

describe('setting the chat a routine continues to the routine as it is now', () => {
    const routine: AgentRoutine = {
        id: 'morning',
        kind: 'agent',
        title: 'Morning summary',
        prompt: 'Summarize what changed on main.',
        provider: 'claude',
        selection: { model: 'sonnet', options: { effort: 'high' } },
        mode: 'full-access',
        perRun: 'continue',
        schedule: { kind: 'weekly', days: [1], time: '09:00' },
        outputKey: 'morning'
    };

    function chatsWith(activeTurnId: string | null, configure: () => void = () => undefined): { chats: AdaptableChats; configured: ChatConfigurePayload[] } {
        const configured: ChatConfigurePayload[] = [];

        return {
            configured,
            chats: {
                get: (chatId) => (chatId === 'chat-run' ? { info: { provider: 'claude', activeTurnId } } : undefined),
                configure: (payload) => {
                    configure();
                    configured.push(payload);
                }
            }
        };
    }

    test('gives it the model, the mode and the account, and leaves out what the routine does not name', () => {
        const { chats, configured } = chatsWith(null);
        const { selection, ...unpicked } = routine;
        expect(adaptRunChat(chats, 'chat-run', routine, 'claude_work')).toBe(true);
        expect(adaptRunChat(chats, 'chat-run', unpicked, undefined)).toBe(true);
        expect(configured).toEqual([
            { chatId: 'chat-run', runtimeMode: 'full-access', selection, account: 'claude_work' },
            { chatId: 'chat-run', runtimeMode: 'full-access' }
        ]);
    });

    test('leaves a chat somebody is in as it is', () => {
        const { chats, configured } = chatsWith('turn-1');
        expect(adaptRunChat(chats, 'chat-run', routine, undefined)).toBe(true);
        expect(configured).toEqual([]);
    });

    test('takes a new chat for another CLI and for an account that cannot read the conversation, and tells any other refusal', () => {
        expect(adaptRunChat(chatsWith(null).chats, 'chat-run', { ...routine, provider: 'codex' }, undefined)).toBe(false);

        const refusing = (code: ConstructorParameters<typeof AccountError>[0]): AdaptableChats =>
            chatsWith(null, () => {
                throw new AccountError(code, 'refused');
            }).chats;

        expect(adaptRunChat(refusing('account-incompatible'), 'chat-run', routine, 'claude_work')).toBe(false);
        expect(() => adaptRunChat(refusing('account-off-in-project'), 'chat-run', routine, 'claude_work')).toThrow('refused');
    });

    test('keeps a chat that is on its way to another folder, since the turn itself is refused there', () => {
        const { chats } = chatsWith(null, () => {
            throw new ChatError('chat-busy', 'moving');
        });

        expect(adaptRunChat(chats, 'chat-run', routine, undefined)).toBe(true);
    });
});

describe('ending the CLI of a chat whose routine run ended', () => {
    function chatsWith(pid: number | null, restart: () => Promise<void> = async () => undefined): { chats: RunChats; restarted: string[] } {
        const restarted: string[] = [];

        return {
            restarted,
            chats: {
                get: (chatId) => (chatId === 'chat-run' ? { pid } : undefined),
                restart: async (chatId) => {
                    restarted.push(chatId);
                    await restart();
                }
            }
        };
    }

    test('ends the process of a chat that has one', async () => {
        const { chats, restarted } = chatsWith(4242);
        await endRunProcess(chats, 'chat-run');
        expect(restarted).toEqual(['chat-run']);
    });

    test('leaves a chat without a process, and one that left memory, alone', async () => {
        const { chats, restarted } = chatsWith(null);
        await endRunProcess(chats, 'chat-run');
        await endRunProcess(chats, 'chat-gone');
        expect(restarted).toEqual([]);
    });

    test('a chat that took up work again keeps its process, and any other failure is told', async () => {
        const busy = chatsWith(4242, async () => {
            throw new ChatError('chat-busy', 'Chat chat-run is still working');
        });
        await endRunProcess(busy.chats, 'chat-run');
        const broken = chatsWith(4242, async () => {
            throw new Error('The process would not end');
        });
        await expect(endRunProcess(broken.chats, 'chat-run')).rejects.toThrow('The process would not end');
    });
});
