import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ChatItem } from '@ruimte/contracts';
import { act } from 'react';
import { currentEndpointId } from '@/state/current-endpoint';
import { useFiles } from '@/state/files';
import { enterWorkspace } from '@/workspace/connections';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, layOutChat, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { FAKE_PROJECT } from '../../testing/fake-workspace';
import { chatView } from '../../testing/project-fixtures';

const SHA = '30e7316e3c1f4b6a9d2e8f7a5b4c3d2e1f0a9b8c';
const REPLY: ChatItem = {
    id: 'reply',
    kind: 'assistant',
    createdAt: 1,
    turnId: null,
    text: 'The order is fixed in `30e7316e3`, and `aaaa1111b` is gone.',
    streaming: false
};

// A chat view per test, named apart from the last test's, so no row of one test is in the next.
let views = 0;
let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;
let restoreLayout: () => void;

async function openReply(prepare: () => void): Promise<void> {
    views += 1;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider({ chat: true })] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: { ...chatInfoOf(chatId), cwd: `/work/atlas-${views}` }, items: [REPLY], seq: 1 }) as never);
    prepare();
    ({ page, close } = await openChatPage(machine, [chatView(`chat-commits${views}`)]));
    await until(() => page.host.querySelector('[data-find-item="reply"]') !== null);
}

beforeEach(() => {
    restoreLayout = layOutChat();
});

afterEach(async () => {
    await close();
    useFiles.setState({ tabs: [] });
    restoreLayout();
});

test('a hash of a commit the machine has opens that commit, and any other stays code', async () => {
    await openReply(() => {
        machine.answer('git.findCommits', () => ({ commits: [{ hash: '30e7316e3', sha: SHA, subject: 'Keep the order', cwd: '/work/atlas/library' }] }));
    });
    await until(() => page.host.querySelector('[data-commit]') !== null);

    // One request for the whole reply.
    expect(machine.requests('git.findCommits')).toEqual([{ cwd: `/work/atlas-${views}`, folder: '/work/atlas', hashes: ['30e7316e3', 'aaaa1111b'] }]);
    expect([...page.host.querySelectorAll('[data-commit]')].map((link) => link.textContent)).toEqual(['30e7316e3']);

    await clickOn(page.host.querySelector('[data-commit]'));
    await until(() => useFiles.getState().tabs.length > 0);
    expect(useFiles.getState().tabs[0]).toMatchObject({ view: { cwd: '/work/atlas/library', scope: 'commit', commit: SHA } });
});

function found(cwd: string) {
    return { commits: [{ hash: '30e7316e3', sha: SHA, subject: 'Keep the order', cwd }] };
}

test('a commit opens where the machine has it now, and not in the worktree it was found in', async () => {
    await openReply(() => machine.answer('git.findCommits', () => found('/work/worktrees/gone')));
    await until(() => page.host.querySelector('[data-commit]') !== null);

    machine.answer('git.findCommits', () => found('/work/atlas'));
    await clickOn(page.host.querySelector('[data-commit]'));
    await until(() => useFiles.getState().tabs.length > 0);
    expect(useFiles.getState().tabs[0]).toMatchObject({ view: { cwd: '/work/atlas', commit: SHA } });
    // By its full name, which no other commit can fit.
    expect(machine.requests('git.findCommits').at(-1)!.hashes).toEqual([SHA]);
});

test('a commit does not open in the project the window went on to while the machine looked', async () => {
    await openReply(() => machine.answer('git.findCommits', () => found('/work/atlas')));
    await until(() => page.host.querySelector('[data-commit]') !== null);

    const answer = Promise.withResolvers<ReturnType<typeof found>>();
    machine.answer('git.findCommits', () => answer.promise);
    await clickOn(page.host.querySelector('[data-commit]'));

    const summary = { ...FAKE_PROJECT, projectId: 'project-other', name: 'Other' };
    const project = { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views: [], shared: [] };
    machine.answer('project.open', () => ({ summary, document: project, local: { activeViewId: null, views: {} } }));
    await act(async () => {
        await enterWorkspace(currentEndpointId(), { projectId: summary.projectId });
        answer.resolve(found('/work/atlas'));
        await answer.promise;
    });
    expect(useFiles.getState().tabs).toEqual([]);
});

test('a commit the machine no longer has says so and stops being a link', async () => {
    await openReply(() => machine.answer('git.findCommits', () => found('/work/worktrees/gone')));
    await until(() => page.host.querySelector('[data-commit]') !== null);

    machine.answer('git.findCommits', () => ({ commits: [] }));
    await clickOn(page.host.querySelector('[data-commit]'));
    await until(() => page.host.querySelector('[data-commit]') === null);
    expect(document.body.textContent).toContain('This commit is no longer on this machine.');
    expect(useFiles.getState().tabs).toEqual([]);
});

test('a machine that cannot look them up is not asked', async () => {
    await openReply(() => machine.answersOnly(['chat.attach', 'provider.list']));

    expect(page.host.textContent).toContain('30e7316e3');
    expect(page.host.querySelector('[data-commit]')).toBeNull();
    expect(machine.requests('git.findCommits')).toEqual([]);
});
