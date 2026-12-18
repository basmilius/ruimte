import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { useChats, useProvidersStore } from '@adecore/agents-react/state';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { ForkPill } from '@/nodes/ForkPill';
import { MissingProviderNote } from '@/nodes/MissingProviderNote';
import { defaultCanvases } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { ChatScopeProvider } from '@/workspace/ChatScopeProvider';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, type Mounted } from '../../testing/dom';
import { claudeProvider } from '../../testing/fake-provider';

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
    useProvidersStore.setState({ byScope: {} });
    useDocument.setState({ views: [] } as never);
    defaultCanvases.keep([]);
});

describe('ForkPill', () => {
    test('does not subscribe to chat place stores when the chat is not a fork, and mounts when it is', async () => {
        const endpointId = currentEndpointId();
        const key = endpointKey(endpointId, 'child');
        const view: ProjectCanvasView = {
            kind: 'canvas',
            id: 'main',
            name: 'Main',
            nodes: [
                { id: 'origin', kind: 'chat', title: 'Original thread', x: 0, y: 0, w: 400, h: 300 },
                { id: 'child', kind: 'chat', title: 'Child thread', x: 500, y: 0, w: 400, h: 300 }
            ],
            texts: [],
            edges: [],
            layouts: []
        };
        const editor = defaultCanvases.of('main');

        useDocument.setState({ views: [view] } as never);
        editor.getState().loadView(view, null);
        useChats.getState().reset(key, chatInfoOf('child'), []);

        const docSubscribe = spyOn(useDocument, 'subscribe');
        const canvasSubscribe = spyOn(editor, 'subscribe');
        let renders = 0;

        try {
            page = mount();
            await page.render(
                <ChatScopeProvider>
                    <Profiler
                        id="fork-pill"
                        onRender={() => {
                            renders += 1;
                        }}
                    >
                        <ForkPill chatId="child" />
                    </Profiler>
                </ChatScopeProvider>
            );

            const afterMount = renders;

            expect(page.host.textContent).toBe('');
            expect(docSubscribe).not.toHaveBeenCalled();
            expect(canvasSubscribe).not.toHaveBeenCalled();

            // Moving or renaming the canvas does not wake a non-fork ForkPill.
            await act(async () => {
                editor.getState().renameNode('origin', 'Renamed before fork');
            });
            expect(renders).toBe(afterMount);

            await act(async () => {
                useChats.getState().status(key, chatInfoOf('child', { forkOf: { chatId: 'origin', turnId: 't1', at: 1_700_000_000_000 } }));
            });

            expect(docSubscribe).toHaveBeenCalled();
            expect(page.host.textContent).toContain('Renamed before fork');
        } finally {
            docSubscribe.mockRestore();
            canvasSubscribe.mockRestore();
        }
    });
});

describe('MissingProviderNote', () => {
    test('does not subscribe to chat turns while the provider is installed', async () => {
        const endpointId = currentEndpointId();
        const key = endpointKey(endpointId, 'c1');
        const claude = claudeProvider({ chat: true, terminal: true });

        useProvidersStore.setState({ byScope: { [endpointId]: { providers: [claude], loaded: true } } });
        useChats.getState().reset(key, chatInfoOf('c1'), []);

        let renders = 0;

        page = mount();
        await page.render(
            <ChatScopeProvider>
                <Profiler
                    id="missing-provider"
                    onRender={() => {
                        renders += 1;
                    }}
                >
                    <MissingProviderNote endpointId={endpointId} kind="claude" chatId="c1" />
                </Profiler>
            </ChatScopeProvider>
        );

        const afterMount = renders;

        expect(page.host.textContent).toBe('');

        // Settling turns changes `lastSettledTurn` and would re-render if `useChatRow` were mounted.
        await act(async () => {
            useChats
                .getState()
                .reset(key, chatInfoOf('c1'), [{ id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'done', endedAt: 2, costUsd: 0 }]);
        });
        await act(async () => {
            useChats.getState().reset(key, chatInfoOf('c1'), [
                { id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'done', endedAt: 2, costUsd: 0 },
                { id: 'turn-2', kind: 'turn', createdAt: 3, turnId: 'turn-2', state: 'done', endedAt: 4, costUsd: 0 }
            ]);
        });

        expect(renders).toBe(afterMount);
    });
});
