import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ActionCall, ActionName } from '@ruimte/actions';
import type { ProjectSummary } from '@ruimte/contracts';
import { VOICE_ACTION_CALL } from '@/action-port/perform';
import { createClientActionRegistry } from '@/actions/client-actions';
import { loadedChatClientOf } from '@/actions/node-machine';
import { looseChats } from '@/project/loose-chats';
import * as sidebarProjects from '@/project/sidebar-projects';
import type { SidebarMachineSnapshot } from '@/project/sidebar-watch';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import * as connections from '@/workspace/connections';
import { emptyCanvas } from '../../testing/project-fixtures';

const EXTENSION_CALL: ActionCall<void> = { actor: { kind: 'extension', id: 'pets' }, context: undefined };

function summary(projectId: string, scratch: boolean): ProjectSummary {
    return {
        projectId,
        name: scratch ? 'Chats' : 'Shop',
        color: 'blue',
        folder: `/${projectId}`,
        icon: { kind: 'none' },
        lastOpenedAt: 0,
        closedAt: null,
        available: true,
        ...(scratch ? { scratch: true } : {})
    } as unknown as ProjectSummary;
}

function chatRow(id: string, title: string) {
    return { id, name: title, kind: 'chat', nodes: [], self: { id, title, kind: 'chat', provider: null } };
}

const CHATS = summary('chats', true);
const SNAPSHOT = {
    projects: [
        { summary: summary('shop', false), views: [chatRow('elsewhere', 'Elsewhere')] },
        { summary: CHATS, views: [chatRow('loose', 'Holiday'), chatRow('loose-research', 'Research')] }
    ]
} as unknown as SidebarMachineSnapshot;

const { endpoints, activeId } = useEndpoints.getState();
let snapshot: ReturnType<typeof spyOn>;
let sent: string[];

function run(name: ActionName, input: unknown, call = VOICE_ACTION_CALL) {
    const registry = createClientActionRegistry(useDocument, {
        sendChat: async (chatId, text) => {
            sent.push(`${chatId}: ${text}`);
            return { queued: false, turnId: 'turn-1' };
        },
        inspectChat: async () => ({ items: [] })
    });

    return registry.execute(name, input, call);
}

function resolve(name: string) {
    return run('target.resolve', { target: 'chat', names: [name], nodeKind: null, scope: null, machine: null });
}

beforeEach(() => {
    sent = [];
    useEndpoints.setState({ endpoints: [...endpoints, { ...endpoints[0]!, id: 'studio', label: 'Studio' }] });
    snapshot = spyOn(sidebarProjects, 'sidebarMachineSnapshot').mockImplementation((endpointId) => (endpointId === 'studio' ? SNAPSHOT : null));
    useDocument.getState().load(
        {
            version: 3,
            rev: 1,
            name: 'Atlas',
            color: '#000',
            views: [emptyCanvas(), { kind: 'chat', id: 'research', name: 'Research', node: {} }]
        },
        { activeViewId: 'main', views: {} }
    );
});

afterEach(() => {
    snapshot.mockRestore();
    useDocument.getState().load(null, null);
    useProject.getState().setCurrent(null, 0, null);
    useEndpoints.setState({ endpoints, activeId });
});

describe('the chats outside any project', () => {
    test('Voice resolves one by name from another project, and asks when the project has the same name', async () => {
        expect(await resolve('holiday')).toMatchObject({
            output: { found: [{ id: 'loose', name: 'Holiday', view: 'Chats', endpointId: 'studio', machine: 'Studio', projectId: 'chats' }] }
        });
        expect(await resolve('Research')).toMatchObject({
            output: { found: [], ambiguous: [{ candidates: [{ id: 'research' }, { id: 'loose-research' }] }] }
        });
        expect(await resolve('Elsewhere')).toMatchObject({ output: { missing: ['Elsewhere'] } });
    });

    test('Voice prompts and reads one, and an extension reads none', async () => {
        expect(await run('chat.send', { chatId: 'loose', prompt: 'Try Norway', delivery: null })).toMatchObject({ output: { chat: 'Holiday' } });
        expect(sent).toEqual(['loose: Try Norway']);
        const read = { chatId: 'loose', limit: null };
        expect(await run('chat.read', read)).toMatchObject({ output: { chat: 'Holiday' } });
        expect(await run('chat.read', read, EXTENSION_CALL)).toMatchObject({ status: 'failed' });
    });

    test('those of the Chats project on screen are left to its document', () => {
        expect(looseChats().map((chat) => chat.id)).toEqual(['loose', 'loose-research']);
        useProject.getState().setCurrent(CHATS, 1, 'studio');
        expect(looseChats()).toEqual([]);
    });

    test('one nobody has open is read on its own machine before anything is asked of it', async () => {
        const asked: string[] = [];
        const clientFor = spyOn(connections, 'chatClientFor').mockImplementation(
            (endpointId) =>
                ({
                    isMounted: () => false,
                    inspect: async (chatId: string) => {
                        asked.push(`${endpointId} ${chatId}`);
                        return { info: { chatId, status: 'idle', slashCommands: [] }, items: [] };
                    }
                }) as unknown as ReturnType<typeof connections.chatClientFor>
        );
        try {
            await loadedChatClientOf('loose');
            await loadedChatClientOf('research');
            await loadedChatClientOf('research');
            expect(asked).toEqual(['studio loose', 'local research']);
            expect(useChats.getState().byKey[endpointKey('studio', 'loose')]?.info.status).toBe('idle');
        } finally {
            clientFor.mockRestore();
        }
    });
});
