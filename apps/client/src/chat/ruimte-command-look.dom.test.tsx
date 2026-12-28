import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatItem, ProjectCanvasView } from '@ruimte/contracts';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, layOutChat, openToolCall, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { chatView } from '../../testing/project-fixtures';

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true });

const CANVAS: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Feature: Views',
    nodes: [{ id: 'browser-3f2a9k1d', kind: 'browser', title: 'Downloads', x: 0, y: 0, w: 400, h: 300 }],
    texts: [],
    edges: [],
    layouts: []
};

// A chat view per test, named apart from the last test's, so no row of one test is in the next.
let views = 0;
let page: Mounted;
let close: () => Promise<void>;
let restoreLayout: () => void;

function toolCall(id: string, name: string, input: Record<string, unknown>, output: string): ChatItem {
    return { id, kind: 'tool', createdAt: 1, turnId: null, toolUseId: id, name, input, output, state: 'done', parentToolUseId: null } as ChatItem;
}

function shellCall(id: string, command: string, output = ''): ChatItem {
    return toolCall(id, 'Bash', { command }, output);
}

/* A chat with these calls in it and a reply after each, so none folds into the next, and the calls of `opened` unfolded. */
async function openChat(calls: ChatItem[], opened: string[]): Promise<void> {
    views += 1;
    const items = calls.flatMap((call, i): ChatItem[] => [
        { ...call, createdAt: i * 2 + 1 },
        { id: `reply-${i}`, kind: 'assistant', createdAt: i * 2 + 2, turnId: null, text: 'Done.', streaming: false }
    ]);
    const machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items, seq: 1 }) as never);
    ({ page, close } = await openChatPage(machine, [chatView(`chat-look${views}`), CANVAS]));

    for (const id of opened) {
        await openToolCall(page.host, id);
    }
}

/* The line of a call as a person reads it, its time left out. */
function lineOf(itemId: string): string | null {
    const row = page.host.querySelector(`[data-find-item="${itemId}"]`);
    if (row === null) {
        return null;
    }
    const copy = row.cloneNode(true) as HTMLElement;
    copy.querySelector('time')?.remove();
    return copy.textContent;
}

beforeEach(() => {
    restoreLayout = layOutChat();
});

afterEach(async () => {
    await close();
    restoreLayout();
});

describe('a ruimte-context call in a chat', () => {
    beforeEach(async () => {
        await openChat(
            [
                shellCall('call-click', 'ruimte-context computer click "Ruimte Dev" --element 438 --state 2>&1 | head'),
                shellCall('call-go', 'ruimte-context browser go browser-3f2a9k1d --url https://ruimte.app/download --view main'),
                shellCall('call-plain', 'ls -la'),
                shellCall('call-note', "ruimte-context notify browser-3f2a9k1d --text 'Pick it up'", 'notified\tbrowser-3f2a9k1d\tnow\tdetail\tDownloads'),
                shellCall('call-gone', "ruimte-context notify chat-gone --text 'Are you there'", 'notified\tchat-gone\twaiting\tdetail')
            ],
            ['call-go']
        );
    });

    test('reads as the part of Ruimte it works on, without the program and the shell around it', () => {
        expect(lineOf('call-click')).toBe('Ruimte Computer Useclick "Ruimte Dev" --element 438 --state+ head');
        expect(page.host.querySelector('[data-find-item="call-click"] .font-semibold')?.textContent).toBe('Ruimte');
        expect(lineOf('call-plain')).toBe('Bashls -la');
    });

    test('draws a node and a view of the project as the reference chips of a message, the ids still behind them', () => {
        const line = lineOf('call-go')!;
        expect(line).toStartWith('Ruimte Browsergo Feature: Views#Downloads');
        expect(line).toContain('--view #Feature: Views');
        expect(line).not.toContain('Bash');
        const chips = [...page.host.querySelectorAll('[data-find-item="call-go"] [data-chip="reference"]')];
        expect(chips.map((chip) => chip.getAttribute('data-chip-value'))).toEqual(['browser-3f2a9k1d', 'main']);
        const hidden = [...page.host.querySelectorAll('[data-find-item="call-go"] .sr-only')].map((element) => element.textContent);
        expect(hidden).toEqual(['#', 'browser-3f2a9k1d', '#', 'main']);
    });

    test('a notify reads as the message it sent, to whom and how it went, and says so of a node that went', () => {
        const row = page.host.querySelector('[data-find-item="call-note"]')!;
        expect(row.textContent).toContain('Pick it up');
        expect(row.textContent).toContain('To');
        expect(row.parentElement?.textContent).toContain('Delivered');
        expect(row.textContent).not.toContain('Ruimte Message');

        const gone = page.host.querySelector('[data-find-item="call-gone"]')!;
        expect(gone.textContent).toContain('Not in this project');
        expect(gone.parentElement?.textContent).toContain('Waiting for its next turn');
    });
});

describe('a tool of the machine in a chat', () => {
    beforeEach(async () => {
        await openChat(
            [
                toolCall('call-new', 'mcp__ruimte__node_new', { kind: 'note', title: 'Open punten', view: 'main' }, 'note-klvigszm\tnote\tmain'),
                toolCall('call-go', 'ruimte/browser_go', { id: 'browser-3f2a9k1d', url: 'https://ruimte.app/download' }, 'went')
            ],
            ['call-new', 'call-go']
        );
    });

    test('reads as the part of Ruimte it works on, with its fields, in place of the MCP name', () => {
        const line = lineOf('call-new')!;
        expect(line).toBe('Ruimte Canvasnode new kind=note title="Open punten" view=#Feature: Viewsmain');
        expect(page.host.querySelector('[data-find-item="call-new"] .font-semibold')?.textContent).toBe('Ruimte');
        expect(line).not.toContain('mcp__ruimte__node_new');
    });

    test('draws a node it names as the reference chip of a message, in any CLI shape, the id still behind it', () => {
        expect(lineOf('call-go')).toStartWith('Ruimte Browsergo id=Feature: Views#Downloads');
        const chips = [...page.host.querySelectorAll('[data-find-item="call-go"] [data-chip="reference"]')];
        expect(chips.map((chip) => [chip.getAttribute('data-chip-value'), chip.getAttribute('data-chip-name'), chip.getAttribute('role')])).toEqual([
            ['browser-3f2a9k1d', 'Downloads', 'button']
        ]);
        const hidden = [...page.host.querySelectorAll('[data-find-item="call-go"] .sr-only')].map((element) => element.textContent);
        expect(hidden).toEqual(['#', 'browser-3f2a9k1d']);
    });

    test('opens a view it names from its chip, as a message does', async () => {
        const chip = page.host.querySelector('[data-find-item="call-new"] [data-chip="reference"][data-chip-value="main"]');
        await clickOn(chip);
        await until(() => page.host.querySelector('[data-split-cell][data-view-id="main"]') !== null);
    });
});
