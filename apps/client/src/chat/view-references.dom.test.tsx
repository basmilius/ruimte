import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ArtifactSummary, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useArtifactSelection } from '@/output/open';
import { artifactTabKey, useFiles } from '@/state/files';
import { chatInfoOf } from '../../testing/chat-info';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { clickOn, layOutChat, pressKey, until, type Mounted } from '../../testing/dom';
import type { FakeMachine } from '../../testing/fake-machine';
import { canvasOf, chatView } from '../../testing/project-fixtures';

// Named apart from the other chat tests, so no draft of theirs is in this composer.
const LEAD = chatView('chat-refs-lead', 'Lead');
const PLANNER = chatView('chat-refs-planner', 'Planner');
const SKETCH: ProjectView = { kind: 'drawing', id: 'drawing-schets', name: 'Schets', icon: { kind: 'lucide', value: 'brain' } };

let machine: FakeMachine;
let chat: ComposerPage;
let page: Mounted;

afterEach(async () => {
    await chat.close();
});

/* A machine that says whether it resolves references, with the lead chat in front. */
async function open(viewReferences: boolean, items: object[] = []): Promise<void> {
    machine = composerMachine({ viewReferences });
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: chatId === LEAD.id ? items : [], seq: items.length }) as never);
    chat = await openComposerPage(machine, [LEAD, PLANNER, SKETCH]);
    page = chat.page;
}

function options(): Element[] {
    return [...page.host.querySelectorAll('[role="option"]')];
}

function option(name: string): Element | null {
    return options().find((candidate) => candidate.textContent?.startsWith(name)) ?? null;
}

describe('a # in the composer', () => {
    test('offers the drawing under the icon picked for it, puts it in the text as a chip and sends its id', async () => {
        await open(true);
        await chat.type('Draw a sun in #Sch');
        await until(() => option('Schets') !== null);
        expect(option('Schets')?.textContent).toBe('Schets');
        expect(option('Schets')?.querySelector('svg.lucide-brain')).not.toBeNull();
        await clickOn(option('Schets'));
        expect(chat.composer()!.state.doc.toString()).toBe('Draw a sun in #Schets ');
        const chip = [...page.host.querySelectorAll('.cm-content span')].find((span) => span.className.includes('bg-text/8'));
        expect(chip?.textContent).toBe('Schets');
        await until(() => chip?.querySelector('svg.lucide-brain') != null);
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]).toMatchObject({
            chatId: LEAD.id,
            text: 'Draw a sun in #Schets',
            references: [SKETCH.id],
            referenceNames: { [SKETCH.id]: 'Schets' },
            chats: []
        });
    });

    test('on a machine from before references offers chats only, and sends them as chats', async () => {
        await open(false);
        await chat.type('#Sch');
        expect(options()).toEqual([]);
        await act(async () => chat.composer()!.dispatch({ changes: { from: 0, to: chat.composer()!.state.doc.length } }));
        await chat.type('Ask #Pla');
        await until(() => option('Planner') !== null);
        await clickOn(option('Planner'));
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        const sent = machine.requests('chat.send')[0]!;
        expect(sent).toMatchObject({ text: 'Ask #Planner', chats: [PLANNER.id] });
        expect(sent.references).toBeUndefined();
    });
});

describe('a # in a chat on a canvas', () => {
    let restoreLayout: () => void;

    beforeEach(() => {
        restoreLayout = layOutChat();
    });

    afterEach(() => restoreLayout());

    test('lists a node of another canvas under that canvas, once a person types', async () => {
        const planning = canvasOf(
            'canvas-planning',
            [
                { id: 'chat-refs-node', kind: 'chat', title: 'Launch plan', x: 0, y: 0, w: 600, h: 500, provider: 'claude' },
                { id: 'note-refs-own', kind: 'note', title: 'Research', body: '', x: 700, y: 0, w: 300, h: 200 }
            ],
            { name: 'Planning' }
        );
        const archive = canvasOf('canvas-archive', [{ id: 'note-refs-old', kind: 'note', title: 'Research', body: '', x: 0, y: 0, w: 300, h: 200 }], {
            name: 'Archive'
        });
        machine = composerMachine({ viewReferences: true });
        chat = await openComposerPage(machine, [planning, archive]);
        page = chat.page;
        const names = (): (string | null)[] => options().map((row) => row.textContent);

        await chat.type('#');
        await until(() => options().length > 0);
        expect(names()).toEqual(['Research', 'Planning', 'Archive']);

        await chat.type('Res');
        await until(() => options().length === 3 && !names().includes('Planning'));
        expect(names()).toEqual(['Research', 'Archive', 'Research']);

        await clickOn(options()[2]!);
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]).toMatchObject({ text: '#Research', references: ['note-refs-old'] });
    });
});

function kept(versionId: string, number: number): ArtifactSummary {
    return {
        artifactId: 'art-1',
        projectId: 'project-atlas',
        projectName: 'Atlas',
        title: 'Weekly report',
        kind: 'report',
        createdAt: 1,
        latest: {
            versionId,
            number,
            createdAt: 1,
            files: [{ name: 'weekly.md', mime: 'text/markdown', size: 4, sha256: 'a' }],
            bytes: 4,
            provenance: { maker: 'agent', machineId: 'mac' },
            copiedTo: []
        },
        versionCount: number,
        totalBytes: 4
    };
}

describe('Output under #', () => {
    let restoreLayout: () => void;

    beforeEach(() => {
        restoreLayout = layOutChat();
    });

    afterEach(() => {
        restoreLayout();
        useFiles.setState({ tabs: [] });
    });

    async function openWithOutput(outputReferences: boolean, items: object[] = []): Promise<void> {
        machine = composerMachine({ viewReferences: true, outputReferences });
        machine.answer('artifact.list', ({ projectId }) => ({ artifacts: projectId === 'project-atlas' ? [kept('ver-2', 2)] : [] }));
        machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: chatId === LEAD.id ? items : [], seq: items.length }) as never);
        chat = await openComposerPage(machine, [LEAD, PLANNER, SKETCH]);
        page = chat.page;
    }

    test('offers what the project keeps and sends its artifact and version', async () => {
        await openWithOutput(true);
        await until(() => machine.requests('artifact.list').length > 0);
        await chat.type('Shorten #Wee');
        await until(() => option('Weekly report') !== null);
        await clickOn(option('Weekly report'));
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]).toMatchObject({ text: 'Shorten #Weekly report', references: ['artifact:art-1:ver-2'] });
    });

    test('is not offered by a machine that would drop the reference', async () => {
        await openWithOutput(false);
        await chat.type('Shorten #Wee');
        expect(options()).toEqual([]);
        // The draft outlives this page, and the tests share one chat.
        await act(async () => chat.composer()!.dispatch({ changes: { from: 0, to: chat.composer()!.state.doc.length } }));
    });

    test('a sent chip opens its own version, and one that was removed stands for nothing', async () => {
        const earlier = 'artifact:art-1:ver-1';
        const gone = 'artifact:art-9:ver-9';
        await openWithOutput(true, [
            {
                id: 'asked',
                kind: 'user',
                turnId: 'turn-0',
                createdAt: 1,
                text: 'Compare #Weekly report with #Old report',
                references: [earlier, gone],
                referenceNames: { [earlier]: 'Weekly report', [gone]: 'Old report' }
            }
        ]);
        const chips = (): HTMLElement[] => [...page.host.querySelectorAll<HTMLElement>('[data-find-item="asked"] [data-chip="gone"]')];
        await until(() => chips()[0]?.getAttribute('role') === 'button');
        expect(chips().map((chip) => [chip.textContent, chip.getAttribute('role')])).toEqual([
            ['Weekly report', 'button'],
            ['Old report', null]
        ]);
        await clickOn(chips()[0]!);
        expect(useArtifactSelection.getState().versions).toEqual({ [artifactTabKey('art-1')]: 'ver-1' });
    });
});

/* What a copy writes and a paste reads, by type, the way the browser's clipboard does. */
function clipboardOf() {
    const data: Record<string, string> = {};
    return {
        data,
        files: [] as File[],
        get types() {
            return Object.keys(data);
        },
        getData: (type: string) => data[type] ?? '',
        setData: (type: string, value: string) => {
            data[type] = value;
        }
    };
}

/* What a click on a copy button or row writes. It goes through a copy event, which happy-dom does not fire for the command itself. */
async function copiedBy(target: Element | null): Promise<ReturnType<typeof clipboardOf>> {
    const clipboard = clipboardOf();
    const original = document.execCommand;

    document.execCommand = () => {
        document.dispatchEvent(Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: clipboard }));
        return true;
    };

    try {
        await clickOn(target);
    } finally {
        document.execCommand = original;
    }

    return clipboard;
}

describe('a # after the message went out', () => {
    let restoreLayout: () => void;

    beforeEach(() => {
        restoreLayout = layOutChat();
    });

    afterEach(() => {
        restoreLayout();
    });

    test('a reply that names the drawing draws it as a chip, and a copied message pastes back with its chips', async () => {
        const asked = { id: 'asked', kind: 'user', turnId: 'turn-0', createdAt: 1, text: 'Look at #Schets', references: [SKETCH.id] };
        const answered = { id: 'answered', kind: 'assistant', turnId: 'turn-0', createdAt: 2, text: 'I drew in #Schets.', streaming: false };
        await open(true, [asked, answered]);
        const cell = (): Element => page.host.querySelector(`[data-split-cell][data-view-id="${LEAD.id}"]`)!;
        await until(() => cell().querySelectorAll('[data-chip="reference"]').length === 2);
        expect([...cell().querySelectorAll('[data-chip="reference"]')].map((chip) => chip.getAttribute('data-chip-value'))).toEqual([SKETCH.id, SKETCH.id]);
        expect(cell().querySelectorAll('[data-chip="reference"] svg.lucide-brain')).toHaveLength(2);

        const message = cell().querySelector('[data-find-item="asked"]')!.closest('.group\\/message')!;
        const clipboard = await copiedBy(message.querySelector('[aria-label="Copy message"]'));
        expect(clipboard.data['text/plain']).toBe('Look at #Schets');
        expect(JSON.parse(clipboard.data['application/x-adecore-chips']!)).toEqual({
            text: 'Look at #Schets',
            mentions: [],
            skills: [],
            references: [{ id: SKETCH.id, name: 'Schets' }]
        });

        // A selection of the reply copies its chip the same way, the hidden sigil with the name.
        const selected = clipboardOf();
        const words = cell().querySelector('[data-find-item="answered"] p')!;
        await act(async () => {
            document.getSelection()!.selectAllChildren(words);
            words.dispatchEvent(Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: selected }));
        });
        expect(JSON.parse(selected.data['application/x-adecore-chips'] ?? 'null')).toMatchObject({ references: [{ id: SKETCH.id, name: 'Schets' }] });

        await act(async () => {
            const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: clipboard });
            chat.composer()!.contentDOM.dispatchEvent(event);
        });
        expect(chat.composer()!.state.doc.toString()).toBe('Look at #Schets');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]).toMatchObject({ text: 'Look at #Schets', references: [SKETCH.id] });
    });

    test('Copy message in the thread menu carries the chips too', async () => {
        const answered = { id: 'answered', kind: 'assistant', turnId: 'turn-0', createdAt: 2, text: 'I drew in #Schets.', streaming: false };
        await open(true, [answered]);
        const cell = (): Element => page.host.querySelector(`[data-split-cell][data-view-id="${LEAD.id}"]`)!;
        await until(() => cell().querySelectorAll('[data-chip="reference"]').length === 1);

        const words = cell().querySelector('[data-find-item="answered"] p')!;
        await act(async () => {
            words.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
        });
        const item = (): HTMLElement | undefined =>
            ([...document.querySelectorAll('[role="menuitem"]')] as HTMLElement[]).find((candidate) => candidate.textContent?.includes('Copy message'));
        await until(() => item() !== undefined);

        const clipboard = await copiedBy(item() ?? null);
        expect(clipboard.data['text/plain']).toBe('I drew in #Schets.');
        expect(JSON.parse(clipboard.data['application/x-adecore-chips'] ?? 'null')).toMatchObject({ references: [{ id: SKETCH.id, name: 'Schets' }] });
    });
});
