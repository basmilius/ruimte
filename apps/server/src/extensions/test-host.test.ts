import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeProject } from '../testing/extensions.ts';
import { TestHost } from './test-host.ts';

const NOWHERE = join(tmpdir(), 'ruimte-no-extension');
const BOUNDS = { x: 0, y: 0, width: 100, height: 100 };

function hostWith(ids: readonly string[]): TestHost {
    return new TestHost({ project: { nodes: ids.map((id, index) => ({ id, bounds: { ...BOUNDS, x: index * 200 } })) } }, NOWHERE);
}

describe('TestHost', () => {
    test('gives a hidden chat and a chat on the canvas ids of their own', () => {
        const host = hostWith([]);
        const hidden = host.addChatView('Hidden', 'claude', true);
        const onCanvas = host.placeNode('chat', host.canvasInFront(), BOUNDS, {});
        host.chats.set(onCanvas.id, { id: onCanvas.id, title: 'Chat', text: '', provider: 'claude', status: 'running' });
        const second = host.addChatView('Second', 'claude', true);

        expect(new Set([hidden.id, onCanvas.id, second.id]).size).toBe(3);
        expect(host.chats.size).toBe(3);
    });

    test('a chat in a view of its own is at work until the test says otherwise', () => {
        const host = hostWith([]);
        const { id } = host.addChatView('Chat', 'codex');
        expect(host.agentOf(id, '')).toMatchObject({ provider: 'codex', status: 'running' });

        host.setAgent(id, { status: 'idle' });

        expect(host.agentOf(id, '')).toMatchObject({ status: 'idle' });
    });

    test('takes nodes out of a removed group, and removes a group with its last member', () => {
        const host = hostWith(['a', 'b']);
        const group = host.addGroup(['a', 'b'], host.canvasInFront())!;

        host.remove([group.id]);
        expect(host.nodes.get('a')?.groupId).toBeNull();

        const again = host.addGroup(['a', 'b'], host.canvasInFront())!;
        host.remove(['a']);
        expect(host.nodes.has(again.id)).toBe(true);
        host.remove(['b']);
        expect(host.nodes.has(again.id)).toBe(false);
    });

    test.each(['manifest.json', 'locales/en.json'])('names a broken %s instead of running as if it were not there', (path) => {
        const folder = mkdtempSync(join(tmpdir(), 'ruimte-broken-extension-'));

        try {
            writeProject(folder, { [path]: '{ "id": ' });

            expect(() => new TestHost({}, folder)).toThrow(`${path} could not be read`);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });

    test('says a menu is no action instead of calling it busy', async () => {
        const host = hostWith([]);
        const menu = {};
        host.addEntry(menu, { id: 'test.extension/tools', kind: 'menu', title: 'Tools', slots: { nodeMenu: true }, items: [] });

        await expect(host.run(menu, 'nodeMenu')).rejects.toThrow('Tools is no action');
    });
});
