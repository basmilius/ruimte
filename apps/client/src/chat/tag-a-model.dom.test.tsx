import { afterEach, describe, expect, test } from 'bun:test';
import { useProviderAccountsStore } from '@adecore/agents-react/state';
import type { EventMap, ProjectDocument } from '@ruimte/contracts';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { pressKey, until } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import type { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { chatView } from '../../testing/project-fixtures';

const MACHINE = 'fake-machine';

const CLAUDE = {
    ...claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true }),
    models: [
        { slug: 'claude-sonnet-5-5', name: 'Sonnet 5.5', legacy: false, isDefault: true, options: [] },
        { slug: 'claude-opus-5-5', name: 'Opus 5.5', legacy: false, isDefault: false, options: [] }
    ]
};

type Accounts = EventMap['accounts.changed'];

// Claude Code's own login and a second account beside it, both signed in, so the CLI offers a choice.
const TWO_ACCOUNTS: Accounts = {
    accounts: {
        claude: { kind: 'claude', label: 'Personal' },
        claude_work: { kind: 'claude', label: 'Work', home: '~/.claude-work' }
    },
    statuses: ['claude', 'claude_work'].map((id) => ({
        id,
        kind: 'claude',
        state: 'ready' as const,
        email: null,
        plan: null,
        organization: null,
        home: '',
        message: null,
        checkedAt: 1
    }))
};

let machine: FakeMachine;
let chat: ComposerPage;

afterEach(async () => {
    await chat.close();
});

/* `id` is named apart from the other chat tests and from each other, so no draft of theirs is in this composer. */
async function open(id: string, project: Pick<ProjectDocument, 'accounts'> = {}, accounts?: Accounts): Promise<void> {
    machine = composerMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('fs.search', () => ({ files: ['src/options.ts'], truncated: false }));

    if (accounts !== undefined) {
        machine.answer('accounts.list', () => accounts);
    }

    chat = await openComposerPage(machine, [chatView(id, 'Lead')], project);
}

function labels(): string[] {
    return [...document.querySelectorAll('[role="listbox"] [role="group"]')].map((group) => group.firstElementChild?.textContent ?? '');
}

describe('an @ in the composer', () => {
    test('offers no models on a bare @', async () => {
        await open('chat-tag-bare');
        await chat.type('@');
        await until(() => menuItem('options.ts', 'option') !== null);
        expect(menuItem('Opus 5.5', 'option')).toBeNull();
    });

    test('offers Models above Files once the query opens a model name, and Enter sends its token as text', async () => {
        await open('chat-tag-model');
        await chat.type('Ask an agent on @op');
        await until(() => menuItem('Opus 5.5', 'option') !== null && menuItem('options.ts', 'option') !== null);
        expect(labels()).toEqual(['Models', 'Files']);
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        expect(chat.composer()!.state.doc.toString()).toBe('Ask an agent on @model:claude/claude-opus-5-5 ');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        const sent = machine.requests('chat.send')[0]!;
        expect(sent.text).toBe('Ask an agent on @model:claude/claude-opus-5-5');
        expect(sent.mentions ?? []).toEqual([]);
    });

    test('offers Accounts below its models and above Files by the name a person gave the account, and Enter sends its token as text', async () => {
        await open('chat-tag-account', {}, TWO_ACCOUNTS);
        await chat.type('Start one on @wo');
        await until(() => menuItem('Work / Opus 5.5', 'option') !== null && menuItem('options.ts', 'option') !== null);
        expect(labels()).toEqual(['Models', 'Accounts', 'Files']);
        await pressKey(chat.composer()!.contentDOM, 'ArrowDown');
        await pressKey(chat.composer()!.contentDOM, 'ArrowDown');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        expect(chat.composer()!.state.doc.toString()).toBe('Start one on @account:claude/claude_work ');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]!.text).toBe('Start one on @account:claude/claude_work');
    });

    test('offers a model on each account by the account name too, and Enter sends the model on that account', async () => {
        await open('chat-tag-model-account', {}, TWO_ACCOUNTS);
        await chat.type('Review on @wo/op');
        await until(() => menuItem('Work / Opus 5.5', 'option') !== null);
        expect(menuItem('Personal / Opus 5.5', 'option')).toBeNull();
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        expect(chat.composer()!.state.doc.toString()).toBe('Review on @model:claude:claude_work/claude-opus-5-5 ');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);
        expect(machine.requests('chat.send')[0]!.text).toBe('Review on @model:claude:claude_work/claude-opus-5-5');
    });

    test('leaves out an account the project turned off', async () => {
        await open('chat-tag-account-off', { accounts: { claude: { off: ['claude_work'] } } }, TWO_ACCOUNTS);
        await until(() => useProviderAccountsStore.getState().byScope[MACHINE]?.accounts?.accounts.claude_work !== undefined);
        await chat.type('@wo');
        await until(() => menuItem('options.ts', 'option') !== null);
        expect(menuItem('Work', 'option')).toBeNull();
        expect(labels()).not.toContain('Accounts');
    });
});
