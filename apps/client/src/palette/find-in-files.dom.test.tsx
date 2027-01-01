import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type FsGrepResult, type ProjectView, type RequestType } from '@ruimte/contracts';
import i18next from 'i18next';
import { act } from 'react';
import { useUi } from '@/state/ui';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CHAT = { kind: 'chat', id: 'chat-totals', name: 'Order totals', node: { provider: 'claude' } } as ProjectView;
const NOTHING: FsGrepResult = { matches: [], files: 0, truncated: false };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let slow: ReturnType<typeof Promise.withResolvers<FsGrepResult>>;

async function type(text: string): Promise<void> {
    await act(async () => {
        const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    });
}

async function searchFor(text: string): Promise<void> {
    await type(text);
    await until(() => machine.requests('fs.grep').at(-1)?.query === text);
}

beforeEach(async () => {
    localStorage.clear();
    slow = Promise.withResolvers();
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider()] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    machine.answer('fs.grep', ({ query }) => (query === 'slow' ? (slow.promise as never) : NOTHING));
    machine.answer('fs.grepCancel', () => ({}));
    workspace = await openFakeWorkspace(machine, { views: [CHAT] }, { activeViewId: CHAT.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().openFindInFiles());
    await until(() => document.querySelector('input[role="combobox"]') !== null);
});

afterEach(async () => {
    await act(async () => {
        slow.resolve(NOTHING);
        useUi.getState().setPaletteOpen(false);
    });
    await page.unmount();
    workspace.close();
});

describe('finding in files from the palette', () => {
    test('has the machine stop the search a new word overtakes, and not one that answered', async () => {
        await searchFor('slow');
        await searchFor('slower');

        expect(machine.requests('fs.grepCancel')).toEqual([{ searchId: machine.requests('fs.grep')[0]!.searchId! }]);

        await until(() => document.body.textContent?.includes(i18next.t('shell:palette.noLineMatch')) === true);
        await searchFor('slowest');

        expect(machine.requests('fs.grepCancel')).toHaveLength(1);
    });

    test('has the machine stop the search when the palette closes', async () => {
        await searchFor('slow');
        await act(async () => useUi.getState().setPaletteOpen(false));
        await until(() => machine.requests('fs.grepCancel').length === 1);
    });

    test('asks no machine that cannot stop a search', async () => {
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((request) => request !== 'fs.grepCancel'));
        await searchFor('slow');
        await searchFor('slower');

        expect(machine.requests('fs.grepCancel')).toHaveLength(0);
    });
});
