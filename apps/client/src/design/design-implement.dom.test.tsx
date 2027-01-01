import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatInfo, EventMap, FsEntry, ProjectAccounts, ProjectView } from '@ruimte/contracts';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

type Accounts = EventMap['accounts.changed']['accounts'];

const FOLDER = '/work/atlas/.ruimte/private/designs/pricing';
const PAGE: FsEntry = { name: 'Pricing.html', path: `${FOLDER}/Pricing.html`, kind: 'file', size: 10, mtime: 1, hidden: false, ignored: false };

// Its first chat is on Claude Code; the one in front, its newest, on Codex.
const DESIGN: ProjectView = {
    kind: 'design',
    id: 'pricing',
    name: 'Pricing',
    path: 'pricing',
    node: { provider: 'claude' },
    chats: [{ id: 'second', name: 'Codex 2', node: { provider: 'codex' } }]
};

const CHATS = { chat: true, terminal: true } as never;
const PROVIDERS = [fakeProvider('claude', 'Claude Code', { capabilities: CHATS }), fakeProvider('codex', 'Codex', { capabilities: CHATS })];

const ACCOUNTS: Accounts = {
    claude: { kind: 'claude' },
    codex: { kind: 'codex', label: 'Personal' },
    codex_work: { kind: 'codex', label: 'Work', home: '~/.codex-work' }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let mounted: Mounted;
let restoreLayout: () => void;

/* The chat Implement opens from the design, as the project holds it. */
async function implemented({
    accounts = ACCOUNTS,
    providers = PROVIDERS,
    rule
}: { accounts?: Accounts; providers?: typeof PROVIDERS; rule?: ProjectAccounts } = {}) {
    machine.answer('accounts.list', () => ({ accounts, statuses: [] }));
    machine.answer('provider.list', () => ({ providers }));
    workspace = await openFakeWorkspace(
        machine,
        { views: [DESIGN], ...(rule === undefined ? {} : { accounts: rule }) },
        { activeViewId: DESIGN.id, views: {} }
    );
    mounted = mount();
    await mounted.renderApp();
    await until(() => buttonWithText('Implement')?.disabled === false && machine.requests('accounts.list').length > 0);
    await until(() => machine.requests('chat.attach').some((request) => request.chatId === 'second'));
    await clickOn(buttonWithText('Implement'));
    await until(() => useDocument.getState().views.length === 2);

    const view = useDocument.getState().views[1]!;

    return view.kind === 'chat' ? view.node : null;
}

beforeEach(() => {
    localStorage.clear();
    useDesignChat.setState({ picked: {}, pages: {}, cameras: {} });
    restoreLayout = layOutChat();
    machine = new FakeMachine();
    machine.answer('fs.list', ({ path }) => ({ path, entries: path === FOLDER ? [PAGE] : [], truncated: false }));
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('chat.attach', ({ chatId }) => {
        const patch: Partial<ChatInfo> = chatId === 'second' ? { provider: 'codex', account: 'codex_work' } : {};

        return { info: chatInfoOf(chatId, patch), items: [], seq: 0 } as never;
    });
});

afterEach(async () => {
    await mounted.unmount();
    workspace.close();
    restoreLayout();
});

describe('Implement', () => {
    test('opens a chat on the CLI and account of the chat in front of the design', async () => {
        expect(await implemented()).toMatchObject({ provider: 'codex', account: 'codex_work' });
    });

    test('leaves the account to the machine when it is off, gone or not of this project', async () => {
        const off = await implemented({ accounts: { ...ACCOUNTS, codex_work: { ...ACCOUNTS.codex_work!, enabled: false } } });

        expect(off).toMatchObject({ provider: 'codex' });
        expect(off?.account).toBeUndefined();
        await mounted.unmount();
        workspace.close();

        const refused = await implemented({ rule: { codex: { off: ['codex_work'] } } });

        expect(refused?.provider).toBe('codex');
        expect(refused?.account).toBeUndefined();
    });

    test('still opens a chat when that CLI is gone', async () => {
        const node = await implemented({ providers: [PROVIDERS[0]!] });

        expect(node).not.toBeNull();
        expect(node?.provider).not.toBe('codex');
        expect(node?.account).toBeUndefined();
    });
});
