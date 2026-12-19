import { afterEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useWaitingCount } from '@/state/attention';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, type Mounted } from '../../testing/dom';

const ASKING: ProjectView = { kind: 'chat', id: 'asking', name: 'Asking', node: {} };

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
});

describe('the count of what needs you', () => {
    test('is drawn again when a chat starts to wait, never for a new usage count', async () => {
        const key = endpointKey(useEndpoints.getState().activeId, ASKING.id);
        useDocument.getState().load({ version: 3, rev: 1, name: 'p', color: '#000', views: [ASKING] }, null);
        useChats.getState().reset(key, chatInfoOf(ASKING.id, { status: 'running' }), []);
        let renders = 0;

        function Probe() {
            const count = useWaitingCount();
            // oxlint-disable-next-line react/globals -- The probe counts its own renders.
            renders += 1;

            return <p>{count}</p>;
        }

        page = mount();
        await page.render(<Probe />);
        const afterMount = renders;

        for (let turn = 1; turn <= 20; turn++) {
            const usage = { turns: turn, contextTokens: turn * 1_000, contextWindow: 200_000, costUsd: turn / 10, cacheExpiresAt: turn };

            // An act per message, as they arrive apart, so React cannot fold the twenty into one render.
            await act(async () => {
                useChats.getState().apply(key, { type: 'info', info: chatInfoOf(ASKING.id, { status: 'running', usage }) });
            });
        }

        expect(renders).toBe(afterMount);
        expect(page.host.textContent).toBe('0');
        expect(useChats.getState().statusByKey[key]?.info.usage.turns).toBe(20);

        await act(async () => {
            useChats.getState().apply(key, { type: 'info', info: chatInfoOf(ASKING.id, { status: 'needs-you' }) });
        });

        expect(renders).toBe(afterMount + 1);
        expect(page.host.textContent).toBe('1');
    });
});
