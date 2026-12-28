import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { DesignComposerHeader } from '@/design/DesignChats';
import { useAttention } from '@/state/attention';
import { chatSinkFor } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, type Mounted } from '../../testing/dom';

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
});

function switcher(): HTMLButtonElement | null {
    return mounted.host.querySelector<HTMLButtonElement>('[aria-label="Chat: Dense"]');
}

function newChat(): HTMLButtonElement | null {
    return mounted.host.querySelector<HTMLButtonElement>('[aria-label="New chat"]');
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

        const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        expect(rows.map((row) => row.querySelector('[aria-label="Running"]') !== null)).toEqual([true, false]);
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
