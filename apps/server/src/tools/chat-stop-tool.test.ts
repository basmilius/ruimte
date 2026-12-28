import { expect, test } from 'bun:test';
import { externalActorId, type ExternalCaller } from '../agent-calls/external-caller.ts';
import { callTool } from '../mcp/catalog-test-helpers.ts';
import { chatStopTool } from './chat-stop-tool.ts';
import { TWO_PROJECTS_HOST as host } from './tool-test-helpers.ts';

const reader: ExternalCaller = {
    kind: 'external',
    id: externalActorId('cred-1'),
    credentialId: 'cred-1',
    label: 'Hosted bot',
    grant: { tier: 'read', projects: ['p1', 'p2'], ceiling: 'supervised', approvals: false }
};

async function stop(input: Record<string, unknown>, running: ReadonlySet<string>): Promise<{ text: string; refused: boolean; stopped: string[] }> {
    const stopped: string[] = [];
    const places: Record<string, string> = { 'chat-1': 'p1', 'chat-2': 'p2' };
    const extraTools = [
        chatStopTool({
            projectOf: (chatId) => places[chatId] ?? null,
            inTurn: (chatId) => running.has(chatId),
            stop: (chatId) => stopped.push(chatId)
        })
    ];

    return { ...(await callTool(reader, host, 'chat_stop', input, extraTools)), stopped };
}

test('a credential of any tier stops the turn of a chat in a project it reaches', async () => {
    expect(await stop({ project: 'p1', chat: 'chat-1' }, new Set(['chat-1']))).toMatchObject({ refused: false, stopped: ['chat-1'] });
    expect(await stop({ project: 'p1', chat: 'chat-1' }, new Set())).toMatchObject({ refused: false, stopped: [] });
});

test('refuses a chat of another project, and a project the credential does not reach', async () => {
    const elsewhere = await stop({ project: 'p1', chat: 'chat-2' }, new Set(['chat-2']));
    const outside = await stop({ project: 'p3', chat: 'chat-1' }, new Set(['chat-1']));

    expect(elsewhere).toMatchObject({ refused: true, stopped: [] });
    expect(elsewhere.text).toContain('unknown-chat');
    expect(outside).toMatchObject({ refused: true, stopped: [] });
});
