import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { TimelineFind, TimelineFindOptions } from '@adecore/agents-react';
import { deriveTimelineRows } from '@adecore/agents-react/chat';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import type { ProjectView } from '@ruimte/contracts';
import { act, useEffect, useMemo, useRef, useState } from 'react';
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
        const textSpy = spyOn(searchModule, 'chatText');
        const results: TimelineFind[] = [];
        let renderCount = 0;
        let frameElement: HTMLDivElement | null = null;

        function Harness({ text }: { text: string }) {
            // oxlint-disable-next-line react/globals -- The harness counts its own renders.
            renderCount += 1;
            const frame = useRef<HTMLDivElement | null>(null);
            const thread = useRef<HTMLDivElement | null>(null);
            const scroller = useRef<HTMLDivElement | null>(null);
            const { structure, order } = useMemo(() => makeItems(text), [text]);
            const rows = useMemo(() => makeRows(structure, order), [structure, order]);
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

            // The bar opens on the last query of any find, which another test may have left.
            await typeInto(input!, '');
            textSpy.mockClear();
            await page.render(<Harness text="Streaming delta three with its target" />);

            expect(textSpy).toHaveBeenCalledTimes(0);

            await typeInto(input!, 'target');

            expect(results.at(-1)?.hitRows).toEqual([0]);
            expect(results.at(-1)?.currentRow).toBe(0);

            // The next letters search the text the first one prepared, and a thread that grew prepares it once more.
            await typeInto(input!, 'targets');
            await typeInto(input!, 'three');

            expect(results.at(-1)?.hitRows).toEqual([0]);
            expect(textSpy).toHaveBeenCalledTimes(1);

            await page.render(<Harness text="Streaming delta three with target, and three more" />);

            expect(results.at(-1)?.hitRows).toEqual([0, 0]);
            expect(textSpy).toHaveBeenCalledTimes(2);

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
            expect(textSpy).toHaveBeenCalledTimes(2);
        } finally {
            indexSpy.mockRestore();
            textSpy.mockRestore();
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

    describe('requests a limit refused', () => {
        const refused = (id: string, text: string, extra: Partial<Extract<ChatThreadItem, { kind: 'note' }>> = {}): ChatThreadItem => ({
            id,
            kind: 'note',
            createdAt: 3,
            turnId: null,
            level: 'error',
            text,
            limit: { kind: 'usage' },
            ...extra
        });
        let painted: ReturnType<typeof spyOn<typeof highlights, 'setFindHighlights'>>;
        const marked = () => {
            const [, matches, range] = painted.mock.calls.at(-1) ?? [];
            return { count: matches?.length, text: range?.startContainer.textContent, at: range?.startOffset };
        };

        beforeEach(() => {
            painted = spyOn(highlights, 'setFindHighlights');
        });
        afterEach(() => painted.mockRestore());

        /* What a person does to the thread itself. */
        let toggleTurn: (id: string) => void;
        let toggleGroup: (id: string) => void;
        const toggled = (open: ReadonlySet<string>, id: string) => new Set(open.has(id) ? [...open].filter((other) => other !== id) : [...open, id]);

        /* The thread as the real rows have it, with the parts of a gathered line find can mark. */
        function Harness({ items }: { items: readonly ChatThreadItem[] }) {
            const frame = useRef<HTMLDivElement | null>(null);
            const thread = useRef<HTMLDivElement | null>(null);
            const scroller = useRef<HTMLDivElement | null>(null);
            const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(new Set());
            const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<string>>(new Set());
            const structure = useMemo(() => Object.fromEntries(items.map((item) => [item.id, item])), [items]);
            const order = useMemo(() => items.map((item) => item.id), [items]);
            useEffect(() => {
                toggleTurn = (id) => setExpandedTurns((open) => toggled(open, id));
                toggleGroup = (id) => setExpandedGroups((open) => toggled(open, id));
            }, []);
            const rows = useMemo(
                () => deriveTimelineRows([...items], { expandedGroups, expandedTurns, expandedSubagents: new Set(), activeTurnId: null }),
                [items, expandedGroups, expandedTurns]
            );
            const find = useTimelineFind({
                chatId: 'chat-find-limit',
                frame,
                thread,
                scroller,
                enabled: true,
                rows,
                structure,
                order,
                firstRowInView: () => 0,
                openTurn: (id) => setExpandedTurns((open) => new Set([...open, id])),
                openGroup: (id) => setExpandedGroups((open) => new Set([...open, id])),
                openSubagent: () => undefined,
                scrollToRow: () => undefined,
                coveredHeight: () => 0,
                stopFollowing: () => undefined
            });

            return (
                <div
                    ref={(element) => {
                        frame.current = element;
                        if (element !== null) {
                            element.getClientRects = () => [new DOMRect(0, 0, 400, 300)] as unknown as DOMRectList;
                        }
                    }}
                    tabIndex={-1}
                    data-frame
                >
                    {find.bar}
                    <div ref={scroller}>
                        <div ref={thread}>
                            {rows.map((row) =>
                                row.kind === 'limit' ? (
                                    <div key={row.id} data-find-item={row.id}>
                                        <span data-find-field="summary">Hit the usage limit</span>
                                        {row.expanded && (
                                            <div data-find-field="output">{[...new Set(row.failures.map((failure) => failure.text))].join('\n')}</div>
                                        )}
                                    </div>
                                ) : null
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        async function search(items: readonly ChatThreadItem[], text: string): Promise<void> {
            page = mount();
            await page.render(<Harness items={items} />);
            page.host.querySelector<HTMLElement>('[data-frame]')!.focus();
            await act(async () => void openFocusedFind());
            await typeInto(page.host.querySelector<HTMLInputElement>('[data-find-bar] input')!, text);
        }

        const limit = { kind: 'usage' as const };
        /* Folded, the turn hides the call between its two refusals, so they stand on one line. */
        const overACall: ChatThreadItem[] = [
            { id: 't1', kind: 'turn', createdAt: 1, turnId: 't1', state: 'error', endedAt: 9, costUsd: 0, limit: { kind: 'usage' } },
            { id: 'a1', kind: 'assistant', createdAt: 2, turnId: 't1', text: 'Two reviews are running.', streaming: false },
            refused('n1', 'The request failed: rate limit', { turnId: 't1', parentToolUseId: 'agent' }),
            {
                id: 'b1',
                kind: 'tool',
                createdAt: 4,
                turnId: 't1',
                toolUseId: 'b1',
                name: 'Bash',
                input: { command: 'ls' },
                output: '',
                state: 'done',
                parentToolUseId: null
            },
            refused('n2', 'The model is over its limit', { turnId: 't1' })
        ];
        const line = (id: string) => page!.host.querySelector(`[data-find-item="${id}"]`);

        const next = () => clickOn(page!.host.querySelector('[aria-label="Next match"]'));

        test('each match is marked in the text of the line that gathers them', async () => {
            const shown = 'The request failed: rate limit\nThe model is over its limit';
            await search([refused('n1', 'The request failed: rate limit'), refused('n2', 'The model is over its limit')], 'limit');
            await until(() => marked().at === shown.indexOf('limit'));
            expect(marked()).toEqual({ count: 2, text: shown, at: shown.indexOf('limit') });

            await next();
            await until(() => marked().at === shown.lastIndexOf('limit'));
        });

        test('a line a folded turn makes of two, over the call it hides, has both its matches marked', async () => {
            const shown = 'The request failed: rate limit\nThe model is over its limit';
            await search(overACall, 'model');
            await until(() => marked().at === shown.indexOf('model'));
            expect(marked()).toEqual({ count: 1, text: shown, at: shown.indexOf('model') });

            await typeInto(page!.host.querySelector<HTMLInputElement>('[data-find-bar] input')!, 'limit');
            await until(() => marked().at === shown.indexOf('limit'));
            await next();
            await until(() => marked().at === shown.lastIndexOf('limit'));
            expect(page!.host.textContent).toContain('2 / 2');
        });

        test('a match stays marked when its turn opens and its refusal gets a line of its own', async () => {
            await search(overACall, 'model');
            await until(() => marked().text?.includes('model') === true);

            await act(async () => toggleTurn('t1'));
            await until(() => marked().text === 'The model is over its limit');
            expect(page!.host.textContent).toContain('1 / 1');
        });

        test('a match in a reply stays marked when the turn ends and the reply turns out to repeat the refusal', async () => {
            const reset = 'The model is over its limit, it resets at noon';
            const reply: ChatThreadItem = { id: 'a1', kind: 'assistant', createdAt: 2, turnId: 't1', text: reset, streaming: false };
            const turn = { id: 't1', kind: 'turn', createdAt: 1, turnId: 't1', costUsd: 0 } as const;
            await search([{ ...turn, state: 'running', endedAt: null }, reply], 'noon');
            await until(() => page!.host.textContent?.includes('1 / 1') === true);

            const ended = [
                { ...turn, state: 'error' as const, endedAt: 9, limit },
                reply,
                refused('n1', 'The request failed: rate limit', { turnId: 't1' }),
                refused('n2', reset, { turnId: 't1' })
            ];
            await page!.render(<Harness items={ended} />);
            await until(() => marked().text === reset);
            expect(marked().at).toBe(reset.indexOf('noon'));
        });

        test('a line a person folds stays folded', async () => {
            await search(overACall, 'model');
            await until(() => marked().text?.includes('model') === true);

            await act(async () => toggleGroup('limit-n1'));
            await until(() => marked().text === undefined);
            expect(line('limit-n1')?.textContent).toBe('Hit the usage limit');

            // The thread goes on, which draws the rows again.
            await page!.render(<Harness items={[...overACall, { id: 'u2', kind: 'user', createdAt: 20, turnId: 't2', text: 'Go on' }]} />);
            expect(line('limit-n1')?.textContent).toBe('Hit the usage limit');
        });
    });
});
