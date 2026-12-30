import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { TimelineFind, TimelineFindOptions } from '@adecore/agents-react';
import { deriveTimelineRows } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { act, useRef } from 'react';
import * as searchModule from '@/chat/search';
import { useTimelineFind } from '@/chat/use-chat-find';
import * as highlights from '@/find/highlights';
import { openFocusedFind } from '@/find/hosts';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { typeInto } from '../../testing/dom-helpers';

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

            await typeInto(input!, 'target');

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

    test('steps from a match in the title of a thought to the one in its body', async () => {
        const thought: ChatThreadItem = {
            id: 'th',
            kind: 'thinking',
            createdAt: 2,
            turnId: null,
            text: 'Find the target. Then move the target.',
            streaming: false,
            endedAt: 3
        };
        const structure = { th: thought };
        const rows = makeRows(structure, ['th']);
        const painted = spyOn(highlights, 'setFindHighlights');
        let frameElement: HTMLDivElement | null = null;

        function Harness() {
            const frame = useRef<HTMLDivElement | null>(null);
            const thread = useRef<HTMLDivElement | null>(null);
            const scroller = useRef<HTMLDivElement | null>(null);
            const find = useTimelineFind({
                chatId: 'chat-find-thought',
                frame,
                thread,
                scroller,
                enabled: true,
                rows,
                structure,
                order: ['th'],
                firstRowInView: () => 0,
                openTurn: () => undefined,
                openGroup: () => undefined,
                openSubagent: () => undefined,
                scrollToRow: () => undefined,
                coveredHeight: () => 0,
                stopFollowing: () => undefined
            });

            return (
                <div
                    ref={(element) => {
                        frame.current = element;
                        frameElement = element;
                    }}
                    tabIndex={-1}
                >
                    {find.bar}
                    <div ref={scroller}>
                        <div ref={thread} data-find-item="th">
                            <span data-find-field="text">Find the target.</span>
                            <div data-find-field="text">Then move the target.</div>
                        </div>
                    </div>
                </div>
            );
        }

        const currentIn = (): string | null | undefined => painted.mock.calls.at(-1)?.[2]?.startContainer.textContent;

        try {
            page = mount();
            await page.render(<Harness />);
            frameElement!.getClientRects = () => [new DOMRect(0, 0, 400, 300)] as unknown as DOMRectList;
            frameElement!.focus();
            await act(async () => void openFocusedFind());
            await typeInto(page.host.querySelector<HTMLInputElement>('[data-find-bar] input')!, 'target');
            await until(() => currentIn() === 'Find the target.');

            await clickOn(page.host.querySelector('[data-find-bar] button[aria-label="Next match"]'));
            await until(() => currentIn() === 'Then move the target.');
        } finally {
            painted.mockRestore();
        }
    });

    test('marks a match of a request a limit refused in the details of the line it is gathered on', async () => {
        const refused = (id: string, text: string): ChatThreadItem => ({
            id,
            kind: 'note',
            createdAt: 2,
            turnId: null,
            level: 'error',
            text,
            limit: { kind: 'usage' }
        });
        const structure = { n1: refused('n1', 'The request failed: rate limit'), n2: refused('n2', 'The model is over its limit') };
        const shown = 'The request failed: rate limit\nThe model is over its limit';
        const painted = spyOn(highlights, 'setFindHighlights');
        const openGroup = mock((_id: string) => undefined);
        let frameElement: HTMLDivElement | null = null;

        function Harness({ expanded }: { expanded: boolean }) {
            const frame = useRef<HTMLDivElement | null>(null);
            const thread = useRef<HTMLDivElement | null>(null);
            const scroller = useRef<HTMLDivElement | null>(null);
            const rows = deriveTimelineRows(Object.values(structure), {
                expandedGroups: new Set(expanded ? ['limit-n1'] : []),
                expandedTurns: new Set(),
                expandedSubagents: new Set(),
                activeTurnId: null
            });

            const find = useTimelineFind({
                chatId: 'chat-find-limit',
                frame,
                thread,
                scroller,
                enabled: true,
                rows,
                structure,
                order: ['n1', 'n2'],
                firstRowInView: () => 0,
                openTurn: () => undefined,
                openGroup,
                openSubagent: () => undefined,
                scrollToRow: () => undefined,
                coveredHeight: () => 0,
                stopFollowing: () => undefined
            });

            return (
                <div
                    ref={(element) => {
                        frame.current = element;
                        frameElement = element;
                    }}
                    tabIndex={-1}
                >
                    {find.bar}
                    <div ref={scroller}>
                        <div ref={thread} data-find-item="limit-n1">
                            <span data-find-field="summary">Hit the usage limit</span>
                            {expanded && <div data-find-field="output">{shown}</div>}
                        </div>
                    </div>
                </div>
            );
        }

        try {
            page = mount();
            await page.render(<Harness expanded={false} />);
            frameElement!.getClientRects = () => [new DOMRect(0, 0, 400, 300)] as unknown as DOMRectList;
            frameElement!.focus();
            await act(async () => void openFocusedFind());
            await typeInto(page.host.querySelector<HTMLInputElement>('[data-find-bar] input')!, 'limit');
            expect(openGroup).toHaveBeenCalledWith('limit-n1');

            await page.render(<Harness expanded />);
            const marked = () => painted.mock.calls.at(-1);
            await until(() => marked()?.[2]?.startOffset === shown.indexOf('limit'));
            expect(marked()?.[1]).toHaveLength(2);

            await clickOn(page.host.querySelector('[aria-label="Next match"]'));
            await until(() => marked()?.[2]?.startOffset === shown.lastIndexOf('limit'));
        } finally {
            painted.mockRestore();
        }
    });
});
