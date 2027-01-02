import type { TimelineFind, TimelineFindOptions } from '@adecore/agents-react';
import type { FindReveal } from '@adecore/agents-react/chat/ui';
import type { ChatThreadItem } from '@adecore/agents-react/state';
import { compileFind, stepIndex } from '@adecore/editor-react/models';
import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cardLines } from '@/chat/card-lines';
import { useContextNames } from '@/chat/ruimte-command-look';
import {
    chatText,
    gatheredHit,
    hitKey,
    indexRows,
    NOTHING,
    placeHits,
    placeOfHit,
    refusalsOf,
    searchChat,
    type ChatHit,
    type ChatText,
    type PlacedHit,
    type PlainOutputs
} from '@/chat/search';
import { findRanges } from '@/find/dom-text';
import { FindBar } from '@/find/FindBar';
import { clearFindHighlights, setFindHighlights } from '@/find/highlights';
import { useFind, type FindState } from '@/find/use-find';
import { useEndpointId } from '@/state/current-endpoint';
import { useDesignHidesToolCalls } from '@/state/design-tool-calls';

// A fold that opens but still hides the hit would otherwise be asked again on every render.
const MAX_SEEK_STEPS = 4;
// The virtualizer settles a jump over a few frames as it measures the rows it lands among, so the match is checked again after each.
const MAX_SCROLL_TRIES = 5;

const EMPTY_ROW_INDEX: ReturnType<typeof indexRows> = { rows: new Map(), folds: new Map() };
const NO_ITEMS: readonly ChatThreadItem[] = [];
const NO_TEXT: ChatText = [];
const NO_ORDERED: readonly PlacedHit[] = [];
const NO_HITS: ReadonlySet<string> = new Set();
const NO_HIT_ROWS: readonly number[] = [];

/* A part of a row, since only the parts that count have their matches marked. */
function fieldKey(itemId: string, field: string | undefined): string {
    return `${itemId}:${field}`;
}

interface ChatFind {
    find: FindState;
    total: number;
    current: number | null;
    invalid: boolean;
    step(direction: 1 | -1): void;
    reveal: FindReveal | null;
    hitRows: readonly number[];
    currentRow: number | null;
}

/*
 * Find in a thread. The hits come from the data (`chat/search.ts`), so a folded turn and a closed
 * tool call count; going to one opens what hides it and scrolls it into view. The marks are drawn over
 * the rows on screen, which the virtualizer swaps as the thread scrolls, so they are drawn again after
 * every change to the rows' DOM.
 */
function useChatFind(options: TimelineFindOptions): ChatFind {
    const { chatId, rows, structure, order } = options;
    const { t: computer } = useTranslation('computer');
    const { t: browser } = useTranslation('browser-runs');
    const find = useFind(options.frame, options.enabled);
    // The thread of a workspace is a chat of the machine this window works on.
    const endpointId = useEndpointId();
    const nameOf = useContextNames(endpointId, chatId, find.open);
    const hideTools = useDesignHidesToolCalls(endpointId, chatId);
    // The structure and not the items, so a streamed word does not search the whole thread again; a reply is searched once it settles. Kept by hand: an effect depends on it, through `ordered` and `withHits`.
    const items = useMemo(
        () => (!find.open || structure === undefined || order === undefined ? NO_ITEMS : order.flatMap((id) => structure[id] ?? [])),
        [find.open, structure, order]
    );
    // Apart from the search, since it takes the rows of the whole thread and no letter typed changes it.
    const refusals = useMemo(() => refusalsOf(items), [items]);
    const typed = find.query.text !== '';
    // Both go with the bar, since together they are a second copy of what the tools of the thread wrote.
    const plain = useMemo<PlainOutputs | null>(() => (find.open ? new WeakMap() : null), [find.open]);
    const text = useMemo(
        () =>
            items === NO_ITEMS || plain === null || !typed
                ? NO_TEXT
                : chatText(items, { nameOf, hideTools, cardLines: cardLines(items, { computer, browser }), refusals }, plain),
        [items, plain, typed, nameOf, hideTools, computer, browser, refusals]
    );
    const search = useMemo(() => (items === NO_ITEMS ? NOTHING : searchChat(text, find.query)), [items, text, find.query]);
    // Kept by hand: an effect depends on it.
    const rowIndex = useMemo(() => (find.open ? indexRows(rows) : EMPTY_ROW_INDEX), [find.open, rows]);
    // In the order the thread shows them, which is not always the order the items came in. Kept by hand: an effect depends on it.
    const ordered = useMemo(
        () => (search.hits.length === 0 || structure === undefined ? NO_ORDERED : placeHits(search.hits, find.query, structure, rows, rowIndex, refusals)),
        [search, find.query, structure, rows, rowIndex, refusals]
    );
    const [currentKey, setCurrentKey] = useState<string | null>(null);
    const [seeking, setSeeking] = useState<{ key: string; steps: number } | null>(null);
    const currentIndex = currentKey === null ? -1 : ordered.findIndex((entry) => hitKey(entry.hit) === currentKey);
    const currentEntry = currentIndex === -1 ? null : ordered[currentIndex]!;
    const current: ChatHit | null = currentEntry?.hit ?? null;
    // Waiting for its row to be drawn, to be scrolled to where the match itself is.
    const pendingScroll = useRef<{ key: string; tries: number } | null>(null);
    const queryRef = useRef(find.query);
    // The hit the bar is on, and the row it was last drawn in.
    const held = useRef<{ hit: ChatHit; rowId: string } | null>(null);
    const optionsRef = useRef(options);
    useLayoutEffect(() => {
        optionsRef.current = options;
    });

    /* A new query moves to the first hit from the one the bar was on, or from the top of the screen,
       so each letter typed keeps the place; a thread that only grew keeps the hit it was on. */
    useLayoutEffect(() => {
        const fresh = queryRef.current !== find.query;
        queryRef.current = find.query;
        if (ordered.length === 0) {
            // The hit to go to is picked against the rows on screen, which only an effect can read.
            // oxlint-disable-next-line react/set-state-in-effect
            setCurrentKey(null);
            return;
        }
        if (!fresh) {
            const before = held.current;
            const same = before !== null && hitKey(before.hit) === currentKey;
            const entry = currentEntry ?? (same ? gatheredHit(before.hit, ordered, rows) : undefined);

            if (entry !== undefined) {
                const key = hitKey(entry.hit);
                const row = rows[entry.row]!;

                // Another line gathers it now, which starts closed. One a person closed keeps its id, and stays closed.
                if (same && row.kind === 'limit' && !row.expanded && row.id !== before.rowId) {
                    setSeeking({ key, steps: 0 });
                }
                if (row.kind !== 'turn-fold') {
                    held.current = { hit: entry.hit, rowId: row.id };
                }
                setCurrentKey(key);
                return;
            }
        }
        const anchor = currentEntry?.row ?? optionsRef.current.firstRowInView();
        const index = Math.max(
            0,
            ordered.findIndex((entry) => entry.row >= anchor)
        );
        const key = hitKey(ordered[index]!.hit);
        setCurrentKey(key);
        if (fresh) {
            setSeeking({ key, steps: 0 });
        }
    }, [ordered, rows, find.query, currentEntry, currentKey]);

    const step = (direction: 1 | -1): void => {
        const index = stepIndex(currentIndex === -1 ? null : currentIndex, ordered.length, direction);
        if (index === null) {
            return;
        }
        const key = hitKey(ordered[index]!.hit);
        setCurrentKey(key);
        setSeeking({ key, steps: 0 });
    };

    useLayoutEffect(() => {
        if (seeking === null) {
            return;
        }
        const entry = ordered.find((candidate) => hitKey(candidate.hit) === seeking.key);
        const item = entry === undefined ? undefined : structure?.[entry.hit.itemId];
        const place = placeOfHit(rows, rowIndex, item);
        const { openTurn, openGroup, openSubagent, scrollToRow, stopFollowing } = optionsRef.current;
        if (entry === undefined || place === null || seeking.steps >= MAX_SEEK_STEPS) {
            // Each step opens a turn, a group or a sub-agent in the virtualizer and waits for the rows that brings.
            // oxlint-disable-next-line react/set-state-in-effect
            setSeeking(null);
            return;
        }
        if (place.kind === 'turn' || place.kind === 'group') {
            if (place.kind === 'turn') {
                openTurn(place.turnId);
            } else {
                openGroup(place.id);
            }
            setSeeking({ key: seeking.key, steps: seeking.steps + 1 });
            return;
        }
        const row = rows[place.index];
        if (row?.kind === 'subagent' && !row.expanded && entry.hit.field === 'output') {
            openSubagent(row.id);
            setSeeking({ key: seeking.key, steps: seeking.steps + 1 });
            return;
        }
        setSeeking(null);
        stopFollowing();
        scrollToRow(place.index);
        pendingScroll.current = { key: seeking.key, tries: 0 };
    }, [seeking, rows, rowIndex, ordered, structure]);

    const compiled = find.open ? compileFind(find.query) : null;
    const pattern = compiled?.kind === 'pattern' ? compiled.pattern : null;
    // Kept by hand: an effect depends on it.
    const withHits = useMemo(() => (ordered.length === 0 ? NO_HITS : new Set(ordered.map(({ mark }) => fieldKey(mark.itemId, mark.field)))), [ordered]);
    const mark = currentEntry?.mark ?? null;
    const paintRef = useRef<() => void>(() => undefined);

    /* True when the match already stands clear of the edges and of the composer; otherwise it is centered. */
    const bringIntoView = (range: Range): boolean => {
        const scroller = options.scroller.current;
        if (scroller === null) {
            return true;
        }
        const box = scroller.getBoundingClientRect();
        const rect = range.getBoundingClientRect();
        const bottom = box.bottom - options.coveredHeight();
        const margin = Math.min(48, (bottom - box.top) / 4);
        if (rect.top >= box.top + margin && rect.bottom <= bottom - margin) {
            return true;
        }
        options.stopFollowing();
        scroller.scrollBy({ top: rect.top - (box.top + (bottom - box.top - rect.height) / 2) });
        return false;
    };

    const frameRef = useRef(0);
    const schedulePaint = (): void => {
        if (frameRef.current === 0) {
            frameRef.current = requestAnimationFrame(() => {
                frameRef.current = 0;
                paintRef.current();
            });
        }
    };

    useLayoutEffect(() => {
        paintRef.current = () => {
            const thread = options.thread.current;
            if (thread === null || pattern === null) {
                return;
            }
            const matches: Range[] = [];
            // A thought has its title and its body in two elements of one field, and the hits count on from one to the other.
            const ofCurrent: Range[] = [];
            for (const field of thread.querySelectorAll<HTMLElement>('[data-find-field]')) {
                // The nearest owner, so a sub-agent's own step inside its row never counts as the row.
                const itemId = field.closest<HTMLElement>('[data-find-item]')?.dataset.findItem;
                if (itemId === undefined || !withHits.has(fieldKey(itemId, field.dataset.findField))) {
                    continue;
                }
                const ranges = findRanges(field, pattern);
                matches.push(...ranges);
                if (mark?.itemId === itemId && mark.field === field.dataset.findField) {
                    ofCurrent.push(...ranges);
                }
            }
            // Rendered markdown can drop a match the source has; the last one on screen is the nearest.
            const currentRange = mark === null ? null : (ofCurrent[Math.min(mark.occurrence, ofCurrent.length - 1)] ?? null);
            setFindHighlights(chatId, matches, currentRange);
            const pending = pendingScroll.current;
            if (currentRange === null || pending === null || pending.key !== currentKey) {
                return;
            }
            if (bringIntoView(currentRange) || pending.tries + 1 >= MAX_SCROLL_TRIES) {
                pendingScroll.current = null;
            } else {
                pendingScroll.current = { key: pending.key, tries: pending.tries + 1 };
                schedulePaint();
            }
        };
    });

    useEffect(() => {
        const thread = options.thread.current;
        if (thread === null || pattern === null) {
            clearFindHighlights(chatId);
            return;
        }
        const observer = new MutationObserver(() => schedulePaint());
        observer.observe(thread, { subtree: true, childList: true, characterData: true });
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frameRef.current);
            frameRef.current = 0;
            clearFindHighlights(chatId);
        };
    }, [chatId, pattern, options.thread]);

    // A step moves the current mark without touching the DOM, which the observer would not see.
    useEffect(() => {
        if (pattern !== null) {
            schedulePaint();
        }
    }, [currentKey, withHits, pattern]);

    const revealId = current?.itemId ?? null;
    const revealField = current?.field ?? null;
    // Once per hit, so a row opens again when the bar comes back to it after a person closed it.
    const reveal: FindReveal | null = revealId === null || revealField === null || currentKey === null ? null : { itemId: revealId, field: revealField };
    const hitRows = ordered.length === 0 ? NO_HIT_ROWS : ordered.map((entry) => entry.row);

    return {
        find,
        total: ordered.length,
        current: currentIndex === -1 ? null : currentIndex,
        invalid: search.invalid,
        step,
        reveal,
        hitRows,
        currentRow: currentEntry?.row ?? null
    };
}

export function useTimelineFind(options: TimelineFindOptions): TimelineFind {
    const chatFind = useChatFind(options);
    return {
        open: chatFind.find.open,
        bar: chatFind.find.open
            ? createElement(FindBar, {
                  find: chatFind.find,
                  total: chatFind.total,
                  current: chatFind.current,
                  invalid: chatFind.invalid,
                  onStep: chatFind.step
              })
            : null,
        reveal: chatFind.reveal,
        hitRows: chatFind.hitRows,
        currentRow: chatFind.currentRow
    };
}
