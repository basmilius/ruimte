import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { useStoredStarts } from '@/design/chat-start-times';
import { DesignComposerHeader } from '@/design/DesignChats';
import { useAttention } from '@/state/attention';
import { chatSinkFor } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace } from '../../testing/fake-workspace';

const DESIGN: ProjectView = {
    kind: 'design',
    id: 'pricing',
    name: 'Pricing',
    path: 'pricing',
    node: { provider: 'claude' },
    chats: [{ id: 'pricing-2', name: 'Dense', node: { provider: 'claude' } }]
};

let mounted: Mounted;

beforeEach(() => {
    useDocument.getState().load({ version: 3, rev: 1, name: 'p', color: '#000', views: [DESIGN] }, { activeViewId: null, views: {} });
    mounted = mount();
});

afterEach(async () => {
    await mounted.unmount();
    useChats.setState({ activityByKey: {}, statusByKey: {} });
    useAttention.getState().setUnseen(new Set());
    useDesignChat.setState({ picked: {} });
    useStoredStarts.setState({}, true);
    setSystemTime();
});

function switcher(): HTMLButtonElement | null {
    return mounted.host.querySelector<HTMLButtonElement>('[aria-label="Chat: Dense"]');
}

function newChat(): HTMLButtonElement | null {
    return mounted.host.querySelector<HTMLButtonElement>('[aria-label="New chat"]');
}

function listed(): string[] {
    return [...document.querySelectorAll<HTMLElement>('[data-chat-row]')].map((row) => row.dataset.chatRow!);
}

function row(chatId: string): HTMLElement {
    return document.querySelector<HTMLElement>(`[data-chat-row="${chatId}"] button`)!;
}

describe('the chats over the composer of a design', () => {
    test.each([
        [true, 0],
        [false, -1]
    ])('offer a new chat, in the tab order only while the composer has the focus (focused: %p)', async (focused, tabIndex) => {
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={focused} />);

        expect(switcher()?.tabIndex).toBe(tabIndex);
        expect(newChat()?.tabIndex).toBe(tabIndex);
    });

    test('only switch between the chats of a composer nobody may write in', async () => {
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={true} focused={true} />);

        expect(switcher()).not.toBeNull();
        expect(newChat()).toBeNull();
    });

    test('say beside the closed picker and in its row that another chat is at work', async () => {
        chatSinkFor(currentEndpointId()).status('pricing', chatInfoOf('pricing', { status: 'running' }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);

        expect(mounted.host.querySelector('[aria-label="Another chat is working"]')).not.toBeNull();

        await clickOn(switcher());

        expect(row('pricing').textContent).toContain('Working');
        expect(row('pricing-2').textContent).not.toContain('Working');
    });

    test('list the chats by day, the newest first, and bring the one a person picks into view', async () => {
        setSystemTime(new Date('2026-06-10T12:00'));
        const sink = chatSinkFor(currentEndpointId());
        sink.status('pricing', chatInfoOf('pricing', { createdAt: new Date('2026-06-09T09:00').getTime() }));
        sink.status('pricing-2', chatInfoOf('pricing-2', { createdAt: new Date('2026-06-10T09:00').getTime() }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);
        await clickOn(switcher());

        expect([...document.querySelectorAll('h3')].map((heading) => heading.textContent)).toEqual(['Today', 'Yesterday']);
        expect(listed()).toEqual(['pricing-2', 'pricing']);
        expect(row('pricing-2').getAttribute('aria-current')).toBe('true');

        await clickOn(row('pricing'));

        expect(useDesignChat.getState().picked).toEqual({ pricing: 'pricing' });
        expect(listed()).toEqual([]);
    });

    test('ask the machine when a chat started that it has not loaded', async () => {
        setSystemTime(new Date('2026-06-10T12:00'));
        const machine = new FakeMachine();
        machine.answer('chat.startTimes', () => ({ startedAt: { pricing: new Date('2026-05-01T09:00').getTime() } }));
        const workspace = await openFakeWorkspace(machine, { views: [DESIGN] }, { activeViewId: DESIGN.id, views: {} });

        try {
            chatSinkFor(currentEndpointId()).status('pricing-2', chatInfoOf('pricing-2', { createdAt: new Date('2026-06-10T09:00').getTime() }));
            await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);
            expect(machine.requests('chat.startTimes')).toEqual([]);

            await clickOn(switcher());
            await until(() => document.querySelectorAll('h3').length === 2);

            expect(machine.requests('chat.startTimes')).toEqual([{ chatIds: ['pricing'] }]);
            expect([...document.querySelectorAll('h3')].map((heading) => heading.textContent)).toEqual(['Today', 'Earlier']);
        } finally {
            workspace.close();
        }
    });

    test('keep a chat this machine has no record of under the one started after it', async () => {
        setSystemTime(new Date('2026-06-10T12:00'));
        chatSinkFor(currentEndpointId()).status('pricing-2', chatInfoOf('pricing-2', { createdAt: new Date('2026-06-09T09:00').getTime() }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);
        await clickOn(switcher());

        expect([...document.querySelectorAll('h3')].map((heading) => heading.textContent)).toEqual(['Yesterday']);
        expect(listed()).toEqual(['pricing-2', 'pricing']);
    });

    test('say that another chat has an error once its last turn failed, never that it is done', async () => {
        const endpointId = currentEndpointId();
        useAttention.getState().setUnseen(new Set([endpointKey(endpointId, 'pricing')]));
        chatSinkFor(endpointId).status('pricing', chatInfoOf('pricing', { failure: { at: 1, kind: 'error' } }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);

        expect(mounted.host.querySelector('[aria-label="Another chat has an error"]')).not.toBeNull();
    });

    test('leave out what the chat in front does itself', async () => {
        chatSinkFor(currentEndpointId()).status('pricing-2', chatInfoOf('pricing-2', { status: 'running' }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);

        expect(mounted.host.querySelector('[aria-label="Another chat is working"]')).toBeNull();
    });

    test('put a chat that needs a person ahead of one that finished', async () => {
        const endpointId = currentEndpointId();
        useDocument.getState().load(
            {
                version: 3,
                rev: 1,
                name: 'p',
                color: '#000',
                views: [{ ...DESIGN, chats: [...DESIGN.chats!, { id: 'pricing-3', name: 'Bold', node: { provider: 'claude' } }] } as ProjectView]
            },
            { activeViewId: null, views: {} }
        );
        useAttention.getState().setUnseen(new Set([endpointKey(endpointId, 'pricing')]));
        chatSinkFor(endpointId).status('pricing-3', chatInfoOf('pricing-3', { status: 'needs-you' }));
        await mounted.render(<DesignComposerHeader scopeId="scope" chatId="pricing-2" disabled={false} focused={true} />);

        expect(mounted.host.querySelector('[aria-label="Another chat needs you"]')).not.toBeNull();
    });
});
