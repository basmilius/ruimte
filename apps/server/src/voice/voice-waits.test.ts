import { beforeEach, describe, expect, test } from 'bun:test';
import type { ChatInfo, ChatRequestSummary } from '@ruimte/contracts';
import { FakeChats, settle } from './voice-fakes.ts';
import { VoiceWaits } from './voice-waits.ts';

let chats: FakeChats;
let reports: string[];
let followed: Set<string>;

function waits(): VoiceWaits {
    return new VoiceWaits({
        chats,
        delivery: { report: (_id, _key, context) => reports.push(context) },
        placeOf: async (chatId) => (chatId === 'helper' ? null : { chat: `Chat ${chatId}`, project: 'Shop' }),
        follows: (chatId) => followed.has(chatId)
    });
}

function request(requestId: string): ChatRequestSummary {
    return {
        requestId,
        itemId: requestId,
        kind: 'approval',
        createdAt: 1,
        approval: { toolName: 'Bash', subject: '', description: 'Deploy', command: 'deploy --token sk-hidden', canAllowAlways: false }
    };
}

function waiting(...ids: string[]): Pick<ChatInfo, 'status' | 'activeTurnId' | 'requests'> {
    return { status: ids.length === 0 ? 'running' : 'needs-you', activeTurnId: 't1', ...(ids.length === 0 ? {} : { requests: ids.map(request) }) };
}

beforeEach(() => {
    chats = new FakeChats();
    reports = [];
    followed = new Set();
});

describe('chats that start to wait during a Voice session', () => {
    test('each request is told once, by its description and never its command', async () => {
        waits();
        chats.set('a', [], waiting('r1'), 'info');
        chats.set('a', [], waiting('r1'), 'info');
        await settle();
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain('“Chat a” in project Shop');
        expect(reports[0]).toContain('approval for Bash: Deploy');
        expect(reports[0]).not.toContain('sk-hidden');
        chats.set('a', [], waiting('r1', 'r2'), 'info');
        await settle();
        expect(reports).toHaveLength(2);
    });

    test('what waited before the session started is context and no news', async () => {
        chats.set('a', [], waiting('r1'));
        const voice = waits();
        chats.set('a', [], waiting('r1'), 'info');
        await settle();
        expect(reports).toEqual([]);
        expect(await voice.lines()).toEqual(['Chat a in project Shop (approval for Bash: Deploy)']);
    });

    test('a followed chat, one no view shows and anything after the end stay untold', async () => {
        const voice = waits();
        followed.add('a');
        chats.set('a', [], waiting('r1'), 'info');
        chats.set('helper', [], waiting('r2'), 'info');
        await settle();
        voice.stop();
        chats.set('b', [], waiting('r3'), 'info');
        await settle();
        expect(reports).toEqual([]);
        expect(chats.listening).toBe(0);
    });
});
