import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { useFiles } from '@/state/files';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { useFileChoice } from '../surface/panels/file-links';

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true });

const REPLY = { id: 'reply', kind: 'assistant', createdAt: 0, turnId: null, text: 'It starts in `index.ts:12:3-14`.', streaming: false };

let restoreLayout: () => void;

// A view of its own per test, so the thread of one test is never the next one's.
let views = 0;
let chatId: string;
let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function link(): HTMLElement | null {
    return page.host.ownerDocument.querySelector<HTMLElement>('button[data-file-path="index.ts"]');
}

function dialog(): HTMLElement {
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

beforeEach(async () => {
    restoreLayout = layOutChat();
    views += 1;
    chatId = `chat-link-${views}`;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId: id }) => ({ info: chatInfoOf(id), items: [REPLY], seq: 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [{ kind: 'chat', id: chatId, name: 'Chat', node: { provider: 'claude' } }] } as never, {
        activeViewId: chatId,
        views: {}
    });
    page = mount();
    await page.renderApp();
    await until(() => link() !== null);
});

afterEach(async () => {
    await act(async () => useFileChoice.setState({ choice: null }));
    await page.unmount();
    workspace.close();
    restoreLayout();
});

describe('a file link that names only the file', () => {
    test('asks the machine where it is and opens the one file it found', async () => {
        machine.answer('fs.locate', () => ({ matches: ['/work/atlas/src/index.ts'] }));
        await clickOn(link()!);
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === '/work/atlas/src/index.ts'));
        expect(machine.requests('fs.locate')[0]).toMatchObject({ path: 'index.ts', cwd: '/work/atlas' });
    });

    test('lets a person pick when it fits several files', async () => {
        machine.answer('fs.locate', () => ({ matches: ['/work/atlas/src/index.ts', '/work/atlas/packages/a/index.ts'] }));
        await clickOn(link()!);
        await until(() => everything().includes('packages/a/index.ts'));
        expect(everything().includes('src/index.ts')).toBe(true);
        // The choice lives outside the page, so a dialog left open shows up in whichever test draws the app next.
        await clickOn(buttonWithText('Cancel', dialog()));
        await until(() => !everything().includes('packages/a/index.ts'));
        expect(useFiles.getState().tabs).toEqual([]);

        await clickOn(link()!);
        await until(() => everything().includes('packages/a/index.ts'));
        await clickOn(buttonWithText('packages/a/index.ts', dialog()));
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === '/work/atlas/packages/a/index.ts'));
        await until(() => !everything().includes('packages/a/index.ts'));
        expect(machine.requests('fs.read')).toContainEqual(expect.objectContaining({ path: '/work/atlas/packages/a/index.ts' }));
        expect(useFiles.getState().revealLine).toMatchObject({ key: '/work/atlas/packages/a/index.ts', line: 12, column: 3, endLine: 14 });
    });

    test('says so when the machine finds nothing', async () => {
        machine.answer('fs.locate', () => ({ matches: [] }));
        await clickOn(link()!);
        await until(() => everything().includes('index.ts is not on this machine'));
    });
});
