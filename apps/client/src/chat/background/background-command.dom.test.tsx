import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type ChatBackgroundTask, type ChatItem, type ProjectCanvasView, type ProjectNode, type RequestType } from '@ruimte/contracts';
import { forgetBackgroundBeside } from '@/chat/background/background-beside-state';
import { chatInfoOf } from '../../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../../testing/dom';
import { FakeMachine } from '../../../testing/fake-machine';
import { claudeProvider } from '../../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../../testing/fake-workspace';

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true });

const COMMAND = 'bun run watch --filter client';

const WATCH: ChatBackgroundTask = { id: 'b-watch', kind: 'shell', description: '', command: COMMAND, startedAt: 0 };

const USER: ChatItem = { id: 'user-1', kind: 'user', createdAt: 100, turnId: 'turn-1', text: 'Watch it' };

// Every test its own chat, so no row or card of one test is in the next.
let tests = 0;
let chatId: string;
let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let restoreLayout: () => void;

async function open(): Promise<void> {
    const node = { id: chatId, kind: 'chat', title: 'Lead', x: 0, y: 0, w: 480, h: 600, provider: 'claude' } as ProjectNode;
    const main: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [node], texts: [], edges: [], layouts: [] };
    workspace = await openFakeWorkspace(machine, { views: [main] }, { activeViewId: main.id, views: {} });
    page = mount();
    await page.renderApp();
}

function button(label: string, within: ParentNode = document.body): HTMLButtonElement | null {
    return (
        [...within.querySelectorAll<HTMLButtonElement>('button')].find(
            (candidate) => candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
        ) ?? null
    );
}

function card(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-derived-of="${chatId}"]`);
}

async function openCommand(): Promise<void> {
    await until(() => button('1 shell') !== null);
    await clickOn(button('1 shell'));
    await until(() => button(`Show output of ${COMMAND}`) !== null);
    await clickOn(button(`Show output of ${COMMAND}`));
}

beforeEach(() => {
    restoreLayout = layOutChat();
    tests += 1;
    chatId = `chat-background-${tests}`;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId: attached }) => ({ info: chatInfoOf(attached, { background: [WATCH] }), items: [USER], seq: 1 }) as never);
    machine.answer('chat.backgroundOutput', () => ({ output: 'built in 41 ms\nwatching for changes', size: 9000, truncated: true, ended: false }));
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    restoreLayout();
    forgetBackgroundBeside(() => true);
});

describe('a background command of a chat', () => {
    test('opens from its row with its command and the end of its output', async () => {
        await open();
        await openCommand();
        await until(() => document.body.textContent?.includes('watching for changes') === true);

        expect(document.body.textContent).toContain(COMMAND);
        expect(document.body.textContent).toContain('Showing the last');
        expect(machine.requests('chat.backgroundOutput')[0]).toEqual({ chatId, taskId: WATCH.id });
    });

    test('stands beside the chat node once a person shows it on the canvas, and goes when its card closes', async () => {
        await open();
        await openCommand();
        await until(() => button('Show on canvas') !== null);
        await clickOn(button('Show on canvas'));
        await until(() => card() !== null);

        expect(card()!.getAttribute('aria-label')).toBe(COMMAND);
        await until(() => card()!.textContent?.includes('watching for changes') === true);

        await clickOn(button('Close', card()!));
        await until(() => card() === null);
    });

    test('says a machine without the request cannot show the output, and never asks it', async () => {
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'chat.backgroundOutput'));
        await open();
        await openCommand();
        await until(() => document.body.textContent?.includes('cannot show what this command wrote') === true);

        expect(machine.requests('chat.backgroundOutput')).toEqual([]);
    });
});
