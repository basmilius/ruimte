import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { MergeProposal, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useMergeProposals } from '@/state/merge-proposals';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';

const CHAT: ProjectView = { kind: 'chat', id: 'lead-chat', name: 'Lead', node: { provider: 'claude' } };

const MERGE: MergeProposal = {
    proposalId: 'proposal-1',
    chatId: CHAT.id,
    branch: 'lexer',
    into: 'main',
    target: '/work/repo',
    strategy: 'merge',
    hooks: [
        { name: 'post-merge', events: ['post-merge'], path: '/work/repo/.git/hooks/post-merge' },
        { name: 'lint', events: ['pre-commit', 'post-merge'], command: 'npx lint --fix' }
    ],
    stale: false,
    createdAt: 1,
    expiresAt: 2
};

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true });

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function text(): string {
    return page.host.textContent ?? '';
}

async function show(proposals: MergeProposal[]): Promise<void> {
    await act(async () => useMergeProposals.getState().setProposals(ENDPOINT_ID, proposals));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer(
        'chat.attach',
        ({ chatId }) => ({ info: chatInfoOf(chatId, { cwd: '/work/repo', runtimeMode: 'auto', status: 'needs-you' }), items: [], seq: 0 }) as never
    );
    machine.answer('git.mergeProposalDecline', () => ({ accepted: true }));
    workspace = await openFakeWorkspace(machine, { views: [CHAT] } as never, { activeViewId: CHAT.id, views: {} });
    page = mount();
    await page.renderApp();
    await show([MERGE]);
    await until(() => text().includes('Merge lexer into main'));
});

afterEach(async () => {
    await act(async () => useMergeProposals.getState().forget(ENDPOINT_ID));
    await page.unmount();
    workspace.close();
});

describe('an agent whose merge would run hooks of the repository', () => {
    test('names the checkout and every hook with the command of a configured one, and merges nothing by looking', () => {
        expect(text()).toContain('/work/repo');
        expect(text()).toContain('This merge runs 2 hooks from the repository:');
        expect(text()).toContain('/work/repo/.git/hooks/post-merge');
        expect(text()).toContain('Set in git config, runs on pre-commit, post-merge');
        expect(text()).toContain('npx lint --fix');
        expect(text()).toContain('Hooks run as you, with access to everything you can reach on this machine.');
        expect(machine.requests('git.mergeProposalConfirm')).toHaveLength(0);
    });

    test('Confirm sends one confirm for the card', async () => {
        machine.answer('git.mergeProposalConfirm', () => ({ accepted: true }));
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => machine.requests('git.mergeProposalConfirm').length === 1);

        expect(machine.requests('git.mergeProposalConfirm')).toEqual([{ proposalId: MERGE.proposalId }]);
    });

    test('shows on the card why the machine refused the confirm', async () => {
        machine.answer('git.mergeProposalConfirm', () => {
            throw new Error('A hook changed since the agent asked to merge lexer into main, so nothing was merged.');
        });
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => text().includes('A hook changed since the agent asked to merge lexer into main'));
    });

    test('Decline tells the machine and confirms nothing', async () => {
        await clickOn(buttonWithText('Decline', page.host));
        await until(() => machine.requests('git.mergeProposalDecline').length === 1);

        expect(machine.requests('git.mergeProposalDecline')).toEqual([{ proposalId: MERGE.proposalId }]);
        expect(machine.requests('git.mergeProposalConfirm')).toHaveLength(0);
    });

    test('a stale card says a hook changed and only declines', async () => {
        await show([{ ...MERGE, strategy: 'squash', stale: true }]);
        await until(() => text().includes('A hook changed since the agent asked.'));

        expect(text()).toContain('Squash lexer into main');
        expect(text()).not.toContain('Hooks run as you');
        expect(buttonWithText('Confirm', page.host)!.disabled).toBe(true);
        expect(buttonWithText('Decline', page.host)!.disabled).toBe(false);
    });
});
