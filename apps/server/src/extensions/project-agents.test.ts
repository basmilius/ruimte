import { describe, expect, test } from 'bun:test';
import type { AgentInfo, ChatInfo } from '@ruimte/contracts';
import { projectAgents, readingOfChat, readingOfTerminal } from './project-agents.ts';

function chat(info: object): ChatInfo {
    return { status: 'idle', requests: [], activeTurnId: null, provider: 'claude', ...info } as unknown as ChatInfo;
}

function agent(info: object): AgentInfo {
    return { live: true, kind: 'codex', status: 'idle', requests: [], ...info } as unknown as AgentInfo;
}

describe('what an extension reads of an agent', () => {
    test('is one word for its status and one for what it works on', () => {
        expect(readingOfChat(chat({}))).toEqual({ status: 'idle', activity: null });
        expect(readingOfChat(chat({ status: 'running', activeTurnId: 'turn-1' }))).toEqual({ status: 'running', activity: 'turn' });
        // It waits for a person, whatever else goes on beside it.
        expect(readingOfChat(chat({ status: 'running', activeTurnId: 'turn-1', requests: [{}] }))).toEqual({ status: 'needsYou', activity: null });
        expect(readingOfTerminal(agent({ status: 'running' }))).toEqual({ status: 'running', activity: 'turn' });
    });

    test('is nothing for a terminal whose CLI is gone, whatever it last said', () => {
        expect(readingOfTerminal(agent({ live: false, status: 'running' }))).toBeNull();
        expect(readingOfTerminal(null)).toBeNull();
    });

    test('lists every chat, also one that never ran, and only the terminals an agent runs in, in the order of the project', () => {
        const listed = projectAgents({
            nodes: [
                { id: 'terminal-1', kind: 'terminal' },
                { id: 'chat-1', kind: 'chat' },
                { id: 'terminal-2', kind: 'terminal' },
                { id: 'chat-2', kind: 'chat' }
            ],
            titleOf: (id) => `Title of ${id}`,
            chats: new Map([['chat-1', chat({ status: 'running', activeTurnId: 'turn-1' })]]),
            terminals: new Map([
                ['terminal-1', null],
                ['terminal-2', agent({})]
            ])
        });

        expect(listed).toEqual([
            { id: 'chat-1', title: 'Title of chat-1', kind: 'chat', provider: 'claude', status: 'running', activity: 'turn' },
            { id: 'terminal-2', title: 'Title of terminal-2', kind: 'terminal', provider: 'codex', status: 'idle', activity: null },
            { id: 'chat-2', title: 'Title of chat-2', kind: 'chat', provider: null, status: 'idle', activity: null }
        ]);
    });
});
