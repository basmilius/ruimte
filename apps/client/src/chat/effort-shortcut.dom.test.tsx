import { afterEach, describe, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import { act } from 'react';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider, EFFORT_MODEL } from '../../testing/fake-provider';
import { chatView } from '../../testing/project-fixtures';

const CLAUDE = {
    ...claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true }),
    models: [EFFORT_MODEL]
};

let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;

afterEach(async () => {
    await close();
});

// One chat on screen per test, so its composer is the only editor.
function composer(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>('.cm-content');
}

/* The key as a Mac sends it to the composer that has the keyboard: Shift turns the period into `>` and the comma into `<`. */
async function pressInComposer(key: '>' | '<', code: 'Period' | 'Comma'): Promise<void> {
    const apple = isApplePlatform();
    const target = composer()!;
    await act(async () => {
        target.focus();
        target.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: true, metaKey: apple, ctrlKey: !apple, bubbles: true, cancelable: true }));
    });
}

function fakeMachine(): FakeMachine {
    const fake = new FakeMachine();
    fake.answer('provider.list', () => ({ providers: [CLAUDE] }));
    fake.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    fake.answer('chat.configure', ({ chatId, selection }) => chatInfoOf(chatId, selection === undefined ? {} : { selection }) as never);
    return fake;
}

async function expectStepsFromComposer(chatId: string): Promise<void> {
    await pressInComposer('>', 'Period');
    await until(() => machine.requests('chat.configure').length === 1);
    expect(machine.requests('chat.configure')[0]).toMatchObject({ chatId, selection: { model: 'model', options: { effort: 'high' } } });

    await pressInComposer('<', 'Comma');
    await until(() => machine.requests('chat.configure').length === 2);
    expect(machine.requests('chat.configure')[1]).toMatchObject({ chatId, selection: { model: 'model', options: { effort: 'medium' } } });
}

describe('the reasoning effort of the chat that has the keyboard', () => {
    test('steps one choice up and down from the composer of a chat view, and the machine is told each step', async () => {
        const chatId = 'chat-effort-view';
        machine = fakeMachine();
        ({ page, close } = await openChatPage(machine, [chatView(chatId)]));
        await until(() => machine.requests('chat.attach').some((request) => request.chatId === chatId));
        await until(() => composer() !== null);

        await expectStepsFromComposer(chatId);
    });
});
