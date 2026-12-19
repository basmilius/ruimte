import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { TimelineFind, TimelineFindOptions } from '@adecore/agents-react';
import { deriveTimelineRows } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { act, useRef } from 'react';
import * as searchModule from '@/chat/search';
import { useTimelineFind } from '@/chat/use-chat-find';
import { openFocusedFind } from '@/find/hosts';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { mount, type Mounted } from '../../testing/dom';

function makeItems(text: string): { structure: Record<string, ChatThreadItem>; order: string[] } {
    const turn: ChatThreadItem = { id: 't1', kind: 'turn', createdAt: 1, turnId: 't1', state: 'done', endedAt: 2, costUsd: 0 };
    const assistant: ChatThreadItem = { id: 'a1', kind: 'assistant', createdAt: 2, turnId: 't1', text, streaming: false };

    return {
        structure: { t1: turn, a1: assistant },
        order: ['t1', 'a1']
    };
}

function makeRows(structure: Record<string, ChatThreadItem>, order: string[]) {
    return deriveTimelineRows(
        order.map((id) => structure[id]!),
        { expandedGroups: new Set(), expandedTurns: new Set(['t1']), expandedSubagents: new Set(), activeTurnId: null }
    );
}

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useDocument.setState({ views: [], activeViewId: null, layout: null });
    defaultCanvases.release('board');
});

describe('useTimelineFind', () => {
    test('skips indexRows, project source subscriptions and FindBar allocation while closed, and populates immediately when opened', async () => {
        const indexSpy = spyOn(searchModule, 'indexRows');
        const results: TimelineFind[] = [];
        let renderCount = 0;
        let frameElement: HTMLDivElement | null = null;

        function Harness({ text }: { text: string }) {
            // oxlint-disable-next-line react/globals -- The harness counts its own renders.
            renderCount += 1;
            const frame = useRef<HTMLDivElement | null>(null);
            const thread = useRef<HTMLDivElement | null>(null);
            const scroller = useRef<HTMLDivElement | null>(null);
            const { structure, order } = makeItems(text);
            const rows = makeRows(structure, order);
            const options: TimelineFindOptions = {
                chatId: 'chat-find-test',
                frame,
                thread,
                scroller,
                enabled: true,
                rows,
                structure,
                order,
                firstRowInView: () => 0,
                openTurn: () => undefined,
                openGroup: () => undefined,
                openSubagent: () => undefined,
                scrollToRow: () => undefined,
                coveredHeight: () => 0,
                stopFollowing: () => undefined
            };
            const find = useTimelineFind(options);

            results.push(find);

            return (
                <div
                    ref={(el) => {
                        frame.current = el;
                        frameElement = el;
                    }}
                    tabIndex={-1}
                >
                    {find.open && find.bar}
                    <div ref={scroller}>
                        <div ref={thread} />
                    </div>
                </div>
            );
        }

        try {
            page = mount();
            await page.render(<Harness text="Streaming delta one" />);

            expect(results.at(-1)?.open).toBe(false);
            expect(results.at(-1)?.bar).toBeNull();
            expect(indexSpy).toHaveBeenCalledTimes(0);

            // Simulate streaming row updates while Find is closed.
            await page.render(<Harness text="Streaming delta two" />);
            await page.render(<Harness text="Streaming delta three with target" />);

            expect(results.at(-1)?.open).toBe(false);
            expect(results.at(-1)?.bar).toBeNull();
            expect(indexSpy).toHaveBeenCalledTimes(0);

            // Updating the project document should not wake useTimelineFind while Find is closed.
            const rendersBeforeProjectChange = renderCount;
            const board = { kind: 'canvas', id: 'board', name: 'Board', nodes: [], texts: [], edges: [] } as unknown as ProjectView;

            await act(async () => {
                useDocument.setState({ views: [board], activeViewId: 'board' });
            });

            expect(renderCount).toBe(rendersBeforeProjectChange);

            // Make the frame look visible to `shown()` in happy-dom and focus it before opening Find.
            frameElement!.getClientRects = () => [new DOMRect(0, 0, 400, 300)] as unknown as DOMRectList;
            frameElement!.focus();

            await act(async () => {
                expect(openFocusedFind()).toBe(true);
            });

            expect(results.at(-1)?.open).toBe(true);
            expect(results.at(-1)?.bar).not.toBeNull();
            expect(indexSpy.mock.calls.length).toBeGreaterThan(0);

            const input = page.host.querySelector<HTMLInputElement>('[data-find-bar] input');

            expect(input).not.toBeNull();

            await act(async () => {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
                setter.call(input!, 'target');
                input!.dispatchEvent(new Event('input', { bubbles: true }));
            });

            expect(results.at(-1)?.hitRows).toEqual([0]);
            expect(results.at(-1)?.currentRow).toBe(0);

            // Closing Find returns bar to null and stops scanning rows again.
            const closeButton = page.host.querySelector<HTMLButtonElement>('[data-find-bar] button[aria-label="Close"]');

            expect(closeButton).not.toBeNull();

            await act(async () => {
                closeButton!.click();
            });

            expect(results.at(-1)?.open).toBe(false);
            expect(results.at(-1)?.bar).toBeNull();

            const callsAfterClose = indexSpy.mock.calls.length;

            await page.render(<Harness text="Streaming delta four after close" />);

            expect(indexSpy).toHaveBeenCalledTimes(callsAfterClose);
        } finally {
            indexSpy.mockRestore();
        }
    });
});
