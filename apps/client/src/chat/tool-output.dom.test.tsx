import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, layOutChat, openToolCall, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { chatView } from '../../testing/project-fixtures';

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true });

const PREVIEW = 'first line of the build\n';
const REST = 'the line the thread did not keep\n';

// A chat view per test, named apart from the last test's, so no row of one test is in the next.
let views = 0;
let chatId: string;
let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;
let restoreLayout: () => void;

function storedBuild(): ChatItem {
    return {
        id: 'build',
        kind: 'tool',
        createdAt: 1,
        turnId: null,
        toolUseId: 'build',
        name: 'Bash',
        input: { command: 'make' },
        output: PREVIEW,
        state: 'done',
        parentToolUseId: null,
        outputRef: { id: 'a'.repeat(64), bytes: 3 * 1024 * 1024 }
    } as ChatItem;
}

async function openChat(): Promise<void> {
    ({ page, close } = await openChatPage(machine, [chatView(chatId)]));
    await openToolCall(page.host, 'build');
}

/* Opens the call's row when the thread draws it folded, so its output is on screen. */
async function showOutput(): Promise<void> {
    if (!page.host.textContent?.includes(PREVIEW.trim())) {
        await clickOn(page.host.querySelector('[data-find-item="build"] button'));
    }

    await until(() => page.host.textContent?.includes(PREVIEW.trim()) === true);
}

beforeEach(() => {
    restoreLayout = layOutChat();
    views += 1;
    chatId = `chat-output-whole${views}`;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId: attached }) => ({ info: chatInfoOf(attached), items: [storedBuild()], seq: 1 }) as never);
    machine.answer('chat.toolOutput', () => ({ output: `${PREVIEW}${REST}` }));
});

afterEach(async () => {
    await close();
    restoreLayout();
});

describe('a tool output the thread keeps only the beginning of', () => {
    test('loads whole from the chat machine once a person asks', async () => {
        await openChat();
        await showOutput();
        expect(page.host.textContent).not.toContain(REST.trim());

        await clickOn(buttonWithText('Show full output', page.host));
        await until(() => page.host.textContent?.includes(REST.trim()) === true);
        expect(machine.requests('chat.toolOutput')).toEqual([{ chatId, itemId: 'build' }]);
        expect(buttonWithText('Show full output', page.host)).toBeNull();
    });
});
