import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectView, TunnelProposal } from '@ruimte/contracts';
import { act } from 'react';
import { useTunnelProposals } from '@/state/tunnel-proposals';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';

const CHAT: ProjectView = { kind: 'chat', id: 'vite-chat', name: 'Vite notes', node: { provider: 'claude' } };

const ADD: TunnelProposal = {
    proposalId: 'proposal-1',
    chatId: CHAT.id,
    action: 'add',
    kind: 'dev',
    hostname: 'ruimte-app.bmnw.nl',
    port: 5173,
    origin: { https: true, hostHeader: 'ruimte.test' },
    reason: 'So you can try it on your phone',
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

async function show(proposals: TunnelProposal[]): Promise<void> {
    await act(async () => useTunnelProposals.getState().setProposals(ENDPOINT_ID, proposals));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId, { cwd: '/work/vite', status: 'needs-you' }), items: [], seq: 0 }) as never);
    machine.answer('tunnel.proposalDecline', () => ({ accepted: true }));
    workspace = await openFakeWorkspace(machine, { views: [CHAT] } as never, { activeViewId: CHAT.id, views: {} });
    page = mount();
    await page.renderApp();
    await show([ADD]);
    await until(() => text().includes('Add ruimte-app.bmnw.nl → port 5173'));
});

afterEach(async () => {
    await act(async () => useTunnelProposals.getState().forget(ENDPOINT_ID));
    await page.unmount();
    workspace.close();
});

describe('an agent that suggests a tunnel hostname', () => {
    test('says what happens, with the warning Settings shows, and changes nothing by looking', () => {
        expect(text()).toContain('https · Host header ruimte.test');
        expect(text()).toContain('So you can try it on your phone');
        expect(text()).toContain('Anyone with the address reaches this dev server.');
        expect(buttonWithText('Confirm', page.host)).not.toBeNull();
        expect(buttonWithText('Decline', page.host)).not.toBeNull();
        expect(machine.requests('tunnel.proposalConfirm')).toHaveLength(0);
    });

    test('Confirm sends one confirm and stays busy while Cloudflare answers', async () => {
        let answer: (value: { accepted: boolean }) => void = () => undefined;

        machine.answer('tunnel.proposalConfirm', () => new Promise((resolve) => (answer = resolve)));
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => buttonWithText('Confirming…', page.host) !== null);

        expect(buttonWithText('Confirming…', page.host)!.disabled).toBe(true);
        expect(machine.requests('tunnel.proposalConfirm')).toEqual([{ proposalId: ADD.proposalId }]);

        await act(async () => answer({ accepted: true }));
        await show([]);
        await until(() => !text().includes('Add ruimte-app.bmnw.nl'));
        expect(machine.requests('tunnel.proposalConfirm')).toHaveLength(1);
    });

    test('shows on the card why the machine refused the confirm', async () => {
        machine.answer('tunnel.proposalConfirm', () => {
            throw new Error('Port 4210 belongs to Ruimte itself, and a tunnel never points at it');
        });
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => text().includes('Port 4210 belongs to Ruimte itself'));

        expect(buttonWithText('Confirm', page.host)!.disabled).toBe(false);
    });

    test('Decline tells the machine and confirms nothing', async () => {
        await clickOn(buttonWithText('Decline', page.host));
        await until(() => machine.requests('tunnel.proposalDecline').length === 1);

        expect(machine.requests('tunnel.proposalDecline')).toEqual([{ proposalId: ADD.proposalId }]);
        expect(machine.requests('tunnel.proposalConfirm')).toHaveLength(0);
    });

    test('a card the agent asked again shows the new change, and a confirm of the old one confirms nothing of it', async () => {
        let answer: (value: { accepted: boolean }) => void = () => undefined;

        machine.answer('tunnel.proposalConfirm', () => new Promise((resolve) => (answer = resolve)));
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => buttonWithText('Confirming…', page.host) !== null);
        await show([{ ...ADD, proposalId: 'proposal-2', action: 'remove', port: null, origin: undefined, reason: undefined }]);
        await until(() => text().includes('Remove ruimte-app.bmnw.nl'));
        await act(async () => answer({ accepted: false }));

        expect(text()).not.toContain('Add ruimte-app.bmnw.nl');
        expect(buttonWithText('Confirm', page.host)!.disabled).toBe(false);
        expect(machine.requests('tunnel.proposalConfirm')).toEqual([{ proposalId: ADD.proposalId }]);

        machine.answer('tunnel.proposalConfirm', () => ({ accepted: true }));
        await clickOn(buttonWithText('Confirm', page.host));
        await until(() => machine.requests('tunnel.proposalConfirm').length === 2);

        expect(machine.requests('tunnel.proposalConfirm').at(-1)).toEqual({ proposalId: 'proposal-2' });
    });

    test('a stale card says the hostname changed and only declines', async () => {
        await show([{ ...ADD, action: 'off', origin: undefined, reason: undefined, stale: true }]);
        await until(() => text().includes('ruimte-app.bmnw.nl changed since the agent asked.'));

        expect(text()).toContain('Turn off ruimte-app.bmnw.nl');
        expect(text()).not.toContain('Anyone with the address');
        expect(buttonWithText('Confirm', page.host)!.disabled).toBe(true);
        expect(buttonWithText('Decline', page.host)!.disabled).toBe(false);
    });
});
