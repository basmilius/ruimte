import { afterEach, describe, expect, test } from 'bun:test';
import type { ChatItem, ProjectCanvasView, ProjectView } from '@ruimte/contracts';
import fixture from '../../../ios/Tests/Fixtures/view-references.json';
import { storeWith } from '../context/context-store-test-helpers.ts';
import { emptyIndex } from './project-file-test-helpers.ts';
import {
    artifactReference,
    attachedReferences,
    referablesOfViews,
    referenceNote,
    referenced,
    referencedIds,
    resolveReference,
    resolveReferences,
    type Reference
} from './references.ts';

const canvas: ProjectCanvasView = {
    id: 'main',
    name: 'Planning',
    kind: 'canvas',
    nodes: [
        { id: 'asker', kind: 'chat', title: 'Planner', x: 0, y: 0, w: 400, h: 300 },
        { id: 'earlier', kind: 'chat', title: 'Auth "rewrite"', x: 500, y: 0, w: 400, h: 300 },
        { id: 'shell', kind: 'terminal', title: 'dev server', x: 0, y: 400, w: 400, h: 300 },
        { id: 'research', kind: 'note', title: 'Research', body: 'The cache is per machine.', x: 500, y: 400, w: 300, h: 200 },
        { id: 'page', kind: 'browser', title: 'Preview', url: 'http://localhost:5173', x: 900, y: 0, w: 400, h: 300 },
        { id: 'flow-node', kind: 'diagram', title: 'Flow', viewId: 'flow', x: 900, y: 400, w: 400, h: 300 },
        { id: 'frame', kind: 'group', title: 'Frame', x: 0, y: 800, w: 400, h: 300 }
    ],
    texts: [{ id: 'label', text: 'Next steps\nand more', x: 0, y: 1200, size: 16 }],
    edges: [],
    layouts: []
};

const views: ProjectView[] = [
    canvas,
    { id: 'standalone', kind: 'chat', name: 'Release notes', node: { provider: 'codex' } },
    { id: 'inline', kind: 'chat', name: 'Inline edit', hidden: true, node: { provider: 'claude' } },
    { id: 'sketch', kind: 'drawing', name: 'Sketch' },
    { id: 'flow', kind: 'diagram', name: 'Onboarding flow' },
    { id: 'docs', kind: 'browser', name: 'Docs', url: 'https://example.com' },
    { id: 'readme', kind: 'file', name: 'README', path: 'README.md' },
    { id: 'line', kind: 'separator' }
] as ProjectView[];

const index = emptyIndex();
index.set('project-a', '/work/a', { views });
index.set('project-b', '/work/b', {
    views: [{ id: 'elsewhere', kind: 'chat', name: 'Other project', node: { provider: 'claude' } }]
});

function lookupFor(fromId: string) {
    return (id: string) => index.referenceBeside(fromId, id);
}

const earlierThread: ChatItem[] = [
    { id: 'u1', kind: 'user', createdAt: 1, turnId: 't1', text: 'Move the tokens to the shell' },
    { id: 'a1', kind: 'assistant', createdAt: 2, turnId: 't1', text: 'The refresh token now stays in the shell.', streaming: false }
];

describe('resolving references', () => {
    test('a view, a node and a text of the same project resolve to their kind, current name and canvas', () => {
        const resolved = resolveReferences(['sketch', 'research', 'label', 'standalone', 'page', 'research'], lookupFor('asker'));
        expect(resolved.map(({ id, kind, name, canvas: on }) => ({ id, kind, name, on: on?.id ?? null }))).toEqual([
            { id: 'sketch', kind: 'drawing', name: 'Sketch', on: null },
            { id: 'research', kind: 'note', name: 'Research', on: 'main' },
            { id: 'label', kind: 'text', name: 'Next steps', on: 'main' },
            { id: 'standalone', kind: 'chat', name: 'Release notes', on: null },
            { id: 'page', kind: 'browser', name: 'Preview', on: 'main' }
        ]);
    });

    test('the asker itself, another project, a hidden chat, a separator, a group and an unknown id do not resolve', () => {
        expect(resolveReferences(['asker', 'elsewhere', 'inline', 'line', 'frame', 'gone'], lookupFor('asker'))).toEqual([]);
        expect(resolveReferences(undefined, lookupFor('asker'))).toEqual([]);
        expect(index.referenceBeside('nobody', 'sketch')).toBeNull();
    });

    test('a design view, and a later chat of a design view or of a design node, resolve as chats', () => {
        const designs = [
            {
                id: 'board',
                kind: 'canvas',
                name: 'Board',
                texts: [],
                edges: [],
                layouts: [],
                nodes: [
                    { id: 'site', kind: 'design', title: 'Site', path: 'site', x: 0, y: 0, w: 400, h: 300, chats: [{ id: 'header', name: 'Header', node: {} }] }
                ]
            },
            { id: 'shop', kind: 'design', name: 'Shop', path: 'shop', node: {}, chats: [{ id: 'cart', name: 'Cart', node: {} }] }
        ] as ProjectView[];
        const resolved = ['shop', 'cart', 'site', 'header'].map((id) => resolveReference(designs, id, '/work'));
        expect(
            resolved.map((reference) => reference && { id: reference.id, kind: reference.kind, name: reference.name, on: reference.canvas?.id ?? null })
        ).toEqual([
            { id: 'shop', kind: 'chat', name: 'Shop', on: null },
            { id: 'cart', kind: 'chat', name: 'Cart', on: null },
            { id: 'site', kind: 'chat', name: 'Site', on: 'board' },
            { id: 'header', kind: 'chat', name: 'Header', on: 'board' }
        ]);
        expect(resolved[3]?.sources).toEqual([{ id: 'header', kind: 'chat', title: 'Header' }]);
        expect(resolved[0]?.sources).toEqual([
            { id: 'shop', kind: 'chat', title: 'Shop' },
            { id: 'cart', kind: 'chat', title: 'Cart' }
        ]);
        expect(resolved[2]?.sources).toEqual([
            { id: 'site', kind: 'chat', title: 'Site' },
            { id: 'header', kind: 'chat', title: 'Header' }
        ]);
    });

    test('a canvas hands over every node and text on it, and a file its path on this machine', () => {
        const [main] = resolveReferences(['main'], lookupFor('standalone'));
        expect(main?.kind).toBe('canvas');
        expect(main?.sources.map((source) => source.id)).toEqual(['asker', 'earlier', 'shell', 'research', 'page', 'flow', 'label']);
        expect(index.referenceBeside('asker', 'readme')?.sources).toEqual([{ id: 'readme', kind: 'file', title: 'README', text: '/work/a/README.md' }]);
    });

    test('only the user items of a thread count, with both @ chats and # references', () => {
        const thread: ChatItem[] = [
            { id: 'u1', kind: 'user', createdAt: 1, turnId: 't1', text: 'See this', chats: ['earlier'], references: ['sketch', 'elsewhere'] },
            { id: 'a1', kind: 'assistant', createdAt: 2, turnId: 't1', text: 'Read it.', streaming: false, references: ['shell'] } as ChatItem
        ];
        expect(referencedIds(thread)).toEqual(['earlier', 'sketch', 'elsewhere']);
        expect(referenced(thread, lookupFor('asker')).map((reference) => reference.id)).toEqual(['earlier', 'sketch']);
    });
});

describe('the note in front of a message', () => {
    test('names each reference with its kind, the command that reads it and the one that writes where there is one', () => {
        expect(referenceNote([])).toBeNull();
        const note = referenceNote(
            resolveReferences(['sketch', 'research', 'earlier', 'shell', 'flow', 'page', 'docs', 'label', 'main'], lookupFor('standalone'))
        );
        expect(note).toBe(
            [
                'The person referenced views and nodes of this project in this message. Read each with the tool call beside it before you answer.',
                '- "Sketch" (drawing): `context_read sketch` · see its elements with `context_read sketch form elements` · write with `view_drawing sketch revision R`',
                '- "Research" (note on "Planning"): `context_read research` · write with `node_edit research`',
                '- "Auth \\"rewrite\\"" (chat on "Planning"): `context_read earlier` · message it with `notify earlier`',
                '- "dev server" (terminal on "Planning"): `context_read shell` · message it with `notify shell`',
                '- "Onboarding flow" (diagram): `context_read flow` · write with `view_diagram flow`',
                '- "Preview" (browser on "Planning"): `context_read page` · drive it with `browser_go page url U`',
                '- "Docs" (browser): `context_read docs`',
                '- "Next steps" (text on "Planning"): `context_read label`',
                '- "Planning" (canvas): `context_read main` · read any node on it with `context_read <id>` · add nodes with `node_new <kind> view main`',
                'When you refer back to one of them, write a link to its id, such as `[Sketch](#sketch)`: the person sees its current name and can open it from your answer.'
            ].join('\n')
        );
    });

    test('a device is operated by the id of its node or of its view alike', () => {
        const device = { platform: 'ios', kind: 'simulator', name: 'iPhone', runtime: 'iOS 27.0' };
        const devices = [
            { ...canvas, nodes: [{ id: 'phone-node', kind: 'device', title: 'Phone', x: 0, y: 0, w: 400, h: 800, device }], texts: [] },
            { id: 'phone', kind: 'device', name: 'iPhone', device }
        ] as ProjectView[];

        for (const id of ['phone', 'phone-node']) {
            expect(referenceNote([resolveReference(devices, id, null)!])).toContain(`operate it with \`device_shot ${id}\` and the other device tools`);
        }
    });

    test('a name with brackets in it still leaves the link whole', () => {
        const note = referenceNote([{ id: 'runner', kind: 'terminal', name: 'Fix [RP-1] now', canvas: null, sources: [] }]);

        expect(note).toContain('`[Fix RP-1 now](#runner)`');
    });

    test('a note of nothing but Output that is gone asks for no link back', () => {
        const note = referenceNote([artifactReference('artifact:art-1:ver-1', 'project-a', () => null)!]);

        expect(note).toContain('(artifact art-1) that is no longer in this project');
        expect(note).not.toContain('write a link');
        expect(artifactReference('sketch', 'project-a', () => null)).toBeNull();
    });

    test('a diagram node is written under the view it shows', () => {
        expect(referenceNote(resolveReferences(['flow-node'], lookupFor('asker')))).toContain('`context_read flow-node` · write with `view_diagram flow`');
    });
});

describe('the note for a design', () => {
    const designs = [
        {
            id: 'board',
            kind: 'canvas',
            name: 'Board',
            texts: [],
            edges: [],
            layouts: [],
            nodes: [{ id: 'site', kind: 'design', title: 'Site', path: 'site', x: 0, y: 0, w: 400, h: 300 }]
        },
        {
            id: 'desktop',
            kind: 'design',
            name: 'Desktop',
            path: 'desktop',
            node: { provider: 'claude' },
            chats: [{ id: 'header', name: 'Header', node: { provider: 'codex' } }]
        }
    ] as ProjectView[];
    const projects = emptyIndex();
    projects.set('mine', '/work/mine', { views: [...designs, { id: 'asker', kind: 'chat', name: 'Lead', node: {} }] });
    projects.set('other', '/work/other', { views: [{ id: 'elsewhere', kind: 'chat', name: 'Elsewhere', node: {} }] });
    const lineOf = (reference: Reference | null): string => referenceNote([reference!])!.split('\n')[1]!;

    test('says it is a design and how a new chat starts in it, on the CLI of its newest chat', () => {
        expect(lineOf(projects.referenceBeside('asker', 'desktop'))).toBe(
            '- "Desktop" (design): `context_read desktop` · start a new chat in it with `agent_start cli codex view desktop prompt P`, and `task T` when you need its result; link the person to that chat by the id the start answers, not to the design · message its first chat with `notify desktop`'
        );
        expect(lineOf(projects.referenceBeside('asker', 'site'))).toStartWith(
            '- "Site" (design on "Board"): `context_read site` · start a new chat in it with `agent_start cli <cli> view site prompt P`'
        );
    });

    test('keeps a later chat of it an ordinary chat', () => {
        expect(lineOf(projects.referenceBeside('asker', 'header'))).toBe('- "Header" (chat): `context_read header` · message it with `notify header`');
    });

    test('offers no start in another project, where one is refused', () => {
        expect(lineOf(projects.referenceElsewhere('elsewhere', 'desktop'))).toBe(
            '- "Desktop" (design in project mine): `context_read desktop project mine` · message it with `notify desktop project mine`'
        );
    });
});

describe('reading what a message referenced', () => {
    const threads = new Map<string, ChatItem[]>([
        ['asker', []],
        ['earlier', earlierThread]
    ]);
    const store = storeWith({
        referenced: (targetId) => referenced(threads.get(targetId) ?? [], lookupFor(targetId)),
        chat: (id) => {
            const items = threads.get(id);
            return items === undefined ? null : { items };
        }
    });

    const answer = async (id: string): Promise<string> => (await store.answer('asker', id, null, null)).text;

    afterEach(() => {
        threads.set('asker', []);
        index.set('project-a', '/work/a', { views });
    });

    /* The read the note hands the agent, against the store the tool reads. */
    const run = async (note: string): Promise<string> => {
        const id = /`context_read (\S+)`/.exec(note)?.[1];
        expect(id).toBeDefined();

        return answer(id!);
    };

    test('the read in the note reads the conversation once the message is in the thread', async () => {
        const note = referenceNote(resolveReferences(['earlier'], lookupFor('asker')))!;
        await expect(run(note)).rejects.toMatchObject({ code: 'unknown-source' });

        threads.set('asker', [{ id: 'u1', kind: 'user', createdAt: 1, turnId: 't1', text: 'Carry on from there', chats: ['earlier'] }]);
        expect(await run(note)).toContain('The refresh token now stays in the shell.');
        expect(store.list('asker')).toEqual([]);
    });

    test('a referenced note reads without a line, and stops reading once the note is gone', async () => {
        threads.set('asker', [{ id: 'u1', kind: 'user', createdAt: 1, turnId: 't1', text: 'Read #Research', references: ['research'] }]);
        expect(await answer('research')).toBe('The cache is per machine.');
        index.set('project-a', '/work/a', {
            views: views.map((view) => (view.id === 'main' ? { ...canvas, nodes: canvas.nodes.filter((node) => node.id !== 'research') } : view))
        });
        await expect(answer('research')).rejects.toMatchObject({ code: 'unknown-source' });
    });

    test('a # to a canvas reads every node on it', async () => {
        threads.set('asker', [{ id: 'u1', kind: 'user', createdAt: 1, turnId: 't1', text: 'What is on #Planning?', references: ['main'] }]);
        expect(await answer('research')).toBe('The cache is per machine.');
        expect(store.referenced('asker').map((reference) => reference.id)).toEqual(['main']);
    });
});

describe('a reference sent from the iPhone', () => {
    test('gets the note a reference from the desktop gets, from the payload both clients send for the same picks', () => {
        const project = emptyIndex();
        project.set('fixture', '/work/fixture', { views: fixture.views as ProjectView[] });
        const attached = attachedReferences(fixture.send, (id) => project.referenceBeside(fixture.chatId, id));
        expect(attached).toEqual({
            chats: fixture.send.chats,
            references: fixture.send.references,
            names: { standalone: 'Release notes', research: 'Research', sketch: 'Sketch', 'old-research': 'Research' },
            note: fixture.note
        });
    });
});

describe('two references of one name', () => {
    test('are told apart by how the message writes them', () => {
        const plans: Record<string, Reference> = {
            first: { id: 'first', kind: 'drawing', name: 'Plan', canvas: null, sources: [] },
            second: { id: 'second', kind: 'drawing', name: 'Plan', canvas: null, sources: [] }
        };
        const { note, names } = attachedReferences({ references: ['first', 'second'], names: { first: 'Plan', second: 'Plan 2' } }, (id) => plans[id] ?? null);
        const lines = note!.split('\n');

        expect(lines.find((line) => line.includes('context_read first'))).not.toContain('written as');
        expect(lines.find((line) => line.includes('context_read second'))).toEndWith('written as "#Plan 2" in the message');
        expect(names).toEqual({ first: 'Plan', second: 'Plan' });
    });
});

describe('a reference in another project', () => {
    test('names only what project crosses with', () => {
        const note = referenceNote([{ id: 'runner', kind: 'terminal', name: 'Runner', canvas: null, sources: [], project: 'other' }]);

        expect(note).toContain('`context_read runner project other`');
        expect(note).toContain('`notify runner project other`');
        expect(note).not.toContain('of this project');
    });
});

describe('what another project may point at', () => {
    test('a design wears its own kind, and a view that is shown nowhere is left out', () => {
        const views = [
            { kind: 'design', id: 'design-1', name: 'Design', node: {}, chats: [{ id: 'design-1', name: 'Design', node: {} }] },
            { kind: 'chat', id: 'hidden', name: 'Inline', node: {}, hidden: true }
        ] as unknown as ProjectView[];

        expect(referablesOfViews(views, null).map(({ id, kind }) => ({ id, kind }))).toEqual([{ id: 'design-1', kind: 'design' }]);
    });
});
