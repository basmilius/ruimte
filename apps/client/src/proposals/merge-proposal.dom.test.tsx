import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatInfo, MergeProposal, ProjectView, ProviderInfo } from '@ruimte/contracts';
import { act } from 'react';
import { useMergeProposals } from '@/state/merge-proposals';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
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

const CLAUDE = fakeProvider('claude', 'Claude Code', {
    version: '2.1.0',
    capabilities: { chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true } as ProviderInfo['capabilities'],
    resumeCommand: 'claude --resume {id}'
});

function infoOf(chatId: string): ChatInfo {
    return {
        chatId,
        provider: 'claude',
        cwd: '/work/repo',
        agentSessionId: null,
        model: null,
        selection: { model: 'model', options: {} },
        runtimeMode: 'auto',
        status: 'needs-you',
        running: false,
        activeTurnId: null,
        slashCommands: [],
        usage: { turns: 0, contextTokens: 0, contextWindow: 200_000, costUsd: 0 },
        background: []
    } as unknown as ChatInfo;
}

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function text(): string {
    return page.host.textContent ?? '';
}

function button(label: string): HTMLButtonElement | null {
    return ([...page.host.querySelectorAll('button')] as HTMLButtonElement[]).find((entry) => entry.textContent?.trim() === label) ?? null;
}

async function show(proposals: MergeProposal[]): Promise<void> {
    await act(async () => useMergeProposals.getState().setProposals(ENDPOINT_ID, proposals));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: infoOf(chatId), items: [], seq: 0 }) as never);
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
        await clickOn(button('Confirm'));
        await until(() => machine.requests('git.mergeProposalConfirm').length === 1);

        expect(machine.requests('git.mergeProposalConfirm')).toEqual([{ proposalId: MERGE.proposalId }]);
    });

    test('shows on the card why the machine refused the confirm', async () => {
        machine.answer('git.mergeProposalConfirm', () => {
            throw new Error('A hook changed since the agent asked to merge lexer into main, so nothing was merged.');
        });
        await clickOn(button('Confirm'));
        await until(() => text().includes('A hook changed since the agent asked to merge lexer into main'));
    });

    test('Decline tells the machine and confirms nothing', async () => {
        await clickOn(button('Decline'));
        await until(() => machine.requests('git.mergeProposalDecline').length === 1);

        expect(machine.requests('git.mergeProposalDecline')).toEqual([{ proposalId: MERGE.proposalId }]);
        expect(machine.requests('git.mergeProposalConfirm')).toHaveLength(0);
    });

    test('a stale card says a hook changed and only declines', async () => {
        await show([{ ...MERGE, strategy: 'squash', stale: true }]);
        await until(() => text().includes('A hook changed since the agent asked.'));

        expect(text()).toContain('Squash lexer into main');
        expect(text()).not.toContain('Hooks run as you');
        expect(button('Confirm')!.disabled).toBe(true);
        expect(button('Decline')!.disabled).toBe(false);
    });
});
