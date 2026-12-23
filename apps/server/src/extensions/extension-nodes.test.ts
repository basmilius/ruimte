import { describe, expect, test } from 'bun:test';
import { ProjectViewSchema, type ProjectCanvasView, type ProjectContent } from '@ruimte/contracts';
import { nodeDataVersion } from '@ruimte/contracts/extension-storage';
import { extensionNodes, ownNodesOf } from './extension-nodes.ts';
import { ExtensionRefusal } from './refusal.ts';

function storedNode(id: string, extension: string, extra: object = {}) {
    return { kind: 'extension', id, extension, type: 'issue', title: id, x: 0, y: 0, w: 320, h: 200, data: { key: id }, ...extra };
}

function projectWith(nodes: object[], texts: object[] = []): ProjectContent {
    const view = ProjectViewSchema.parse({ id: 'view-1', kind: 'canvas', name: 'Main', nodes, texts, edges: [] });

    return { name: 'Shop', views: [view] } as unknown as ProjectContent;
}

/* A store of one project in memory, which counts its writes. */
function storeOf(content: ProjectContent) {
    const held = { content, writes: 0 };

    return {
        held,
        store: {
            folderOf: (projectId: string) => (projectId === 'project-1' ? '/work/shop' : null),
            mutate: async <T>(_projectId: string, apply: (content: ProjectContent) => { content: ProjectContent | null; result: T }) => {
                const { content: next, result } = apply(held.content);

                if (next !== null) {
                    held.content = next;
                    held.writes += 1;
                }

                return result;
            }
        }
    };
}

describe('the nodes of an extension in server/', () => {
    test('lists only its own nodes, of one type when asked, with the version their data has', async () => {
        const { held } = storeOf(
            projectWith([
                storedNode('TRK-1', 'acme.trackline', { dataVersion: 2 }),
                storedNode('TRK-2', 'acme.trackline', { type: 'board' }),
                storedNode('OTHER-1', 'acme.other'),
                { kind: 'note', id: 'note-1', title: 'Note', x: 0, y: 0, w: 200, h: 100, body: '' }
            ])
        );
        expect(ownNodesOf(held.content, 'acme.trackline', 'issue')).toEqual([
            {
                id: 'TRK-1',
                type: 'issue',
                title: 'TRK-1',
                data: { key: 'TRK-1' },
                version: nodeDataVersion({ key: 'TRK-1' }),
                dataVersion: 2,
                view: { id: 'view-1' }
            }
        ]);
        expect(ownNodesOf(held.content, 'acme.trackline', undefined).map((node) => [node.id, node.dataVersion])).toEqual([
            ['TRK-1', 2],
            ['TRK-2', 1]
        ]);
    });

    test('updates the title, data and version of its own node through one write of the store', async () => {
        const { store, held } = storeOf(projectWith([storedNode('TRK-1', 'acme.trackline')]));
        const nodes = extensionNodes(store);

        await nodes.update(
            'acme.trackline',
            'project-1',
            'TRK-1',
            { title: 'TRK-1 done', data: { key: 'TRK-1', done: true }, dataVersion: 3 },
            () => undefined
        );

        expect(held.writes).toBe(1);
        expect(ownNodesOf(held.content, 'acme.trackline', undefined)).toEqual([
            {
                id: 'TRK-1',
                type: 'issue',
                title: 'TRK-1 done',
                data: { key: 'TRK-1', done: true },
                version: nodeDataVersion({ key: 'TRK-1', done: true }),
                dataVersion: 3,
                view: { id: 'view-1' }
            }
        ]);
    });

    test('moves a loose text to the grid and into the group under it, keeps how a person styled it, and writes nothing for one that is gone', async () => {
        const group = (id: string, x: number, memberIds: string[]) => ({
            kind: 'group',
            id,
            title: id,
            x,
            y: 0,
            w: 400,
            h: 400,
            memberIds,
            membersListed: true
        });
        const { store, held } = storeOf(
            projectWith(
                [group('left', 0, ['text-1']), group('right', 800, [])],
                [{ id: 'text-1', x: 40, y: 40, text: 'Hi', size: 24, bold: true, color: 'red' }]
            )
        );
        const nodes = extensionNodes(store);

        await nodes.updateText('project-1', 'text-1', { x: 901, color: null }, () => undefined);

        const canvas = held.content.views[0] as ProjectCanvasView;

        expect(canvas.texts).toEqual([{ id: 'text-1', x: 904, y: 40, text: 'Hi', size: 24, bold: true }]);
        expect(canvas.nodes.map((node) => [node.id, node.memberIds])).toEqual([
            ['left', []],
            ['right', ['text-1']]
        ]);
        await expect(nodes.updateText('project-1', 'gone', { text: 'Hi' }, () => undefined)).rejects.toEqual(
            new ExtensionRefusal('not-found', 'No text gone on a canvas of this project')
        );
        expect(held.writes).toBe(1);
    });

    test('refuses data for a node of another extension and a project the machine does not know, and writes nothing', async () => {
        const { store, held } = storeOf(projectWith([storedNode('OTHER-1', 'acme.other')]));
        const nodes = extensionNodes(store);

        await expect(nodes.update('acme.trackline', 'project-1', 'OTHER-1', { data: { key: 'mine' } }, () => undefined)).rejects.toEqual(
            new ExtensionRefusal('refused', 'OTHER-1 is no node of acme.trackline, so its data is not its to write')
        );
        await expect(nodes.update('acme.trackline', 'project-2', 'OTHER-1', { title: 'Mine now' }, () => undefined)).rejects.toEqual(
            new ExtensionRefusal('not-found', 'No project project-2 on this machine')
        );
        expect(held.writes).toBe(0);
    });
});
