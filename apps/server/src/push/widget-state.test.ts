import { describe, expect, test } from 'bun:test';
import { PUSH_PLAINTEXT_MAX_BYTES, type PushWidgetState } from '@ruimte/pulsar';
import { widgetPlaceOf } from './widget-place.ts';
import { widgetState, withWidgets, type WidgetNode, type WidgetSources } from './widget-state.ts';

function node(nodeId: string, does: 'waits' | 'works' | 'rests', startedAt: number | null = null): WidgetNode {
    return { nodeId, target: 'chat', startedAt, waits: does === 'waits', works: does === 'works' };
}

/* `lead` is a view with a hidden agent under it, `left` and `right` stand on a canvas. */
const place: WidgetSources['placeOf'] = (nodeId) =>
    widgetPlaceOf(
        {
            shows: (id) => ['lead', 'left', 'right'].includes(id),
            openedBy: (id) => ({ hidden: 'lead', deeper: 'hidden' })[id],
            locate: (id) =>
                id === 'lead'
                    ? { projectId: 'app', folder: '/app', standing: 'view', canvasId: null }
                    : { projectId: 'app', folder: '/app', standing: 'node', canvasId: 'canvas' }
        },
        nodeId
    );

function state(nodes: WidgetNode[], sources: Partial<WidgetSources> = {}): PushWidgetState['projects'] {
    return widgetState({
        at: 1,
        nodes,
        placeOf: place,
        parentOf: () => null,
        snoozed: () => false,
        titleOf: (nodeId) => `Title of ${nodeId}`,
        askOf: () => null,
        approvalOf: () => null,
        ...sources
    }).projects;
}

describe('the state a widget shows', () => {
    test('a hidden agent that waits stands under the chat that shows it, once, in place of its work', () => {
        expect(state([node('lead', 'works', 5), node('hidden', 'waits'), node('deeper', 'waits')])).toEqual([
            { id: 'app', waiting: [{ nodeId: 'lead', target: 'chat', title: 'Title of lead' }], working: [] }
        ]);
    });

    test('an answer stands beside a wait, and not under a chat with two agents that ask', () => {
        const approvalOf = (nodeId: string) => ({ nodeId, requestId: 'request', text: 'Bash: Run test' });
        const approval = approvalOf('hidden');

        expect(state([node('hidden', 'waits')], { approvalOf })[0]?.waiting[0]?.approval).toEqual(approval);
        expect(state([node('hidden', 'waits'), node('deeper', 'waits')], { approvalOf })[0]?.waiting[0]?.approval).toBeUndefined();
    });

    test('a canvas counts its agents and starts at the first, and a hidden agent adds none to its chat', () => {
        expect(state([node('left', 'works', 9), node('right', 'works', 4), node('lead', 'works', 7), node('hidden', 'works', 8)])).toEqual([
            {
                id: 'app',
                waiting: [],
                working: [
                    { viewId: 'canvas', count: 2, since: 4 },
                    { viewId: 'lead', count: 1, since: 7 }
                ]
            }
        ]);
    });

    test('a chat that waits for the task of an agent at work works as well', () => {
        expect(state([node('lead', 'rests'), node('left', 'works', 3)], { parentOf: (nodeId) => (nodeId === 'left' ? 'lead' : null) })[0]?.working).toEqual([
            { viewId: 'canvas', count: 1, since: 3 },
            { viewId: 'lead', count: 1 }
        ]);
    });

    test('an agent no project shows is left out', () => {
        expect(state([node('run', 'waits'), node('home', 'works')])).toEqual([]);
    });
});

describe('a state beside the content of a push', () => {
    const waiting = (count: number): PushWidgetState => ({
        at: 1,
        projects: [
            {
                id: 'app',
                waiting: Array.from({ length: count }, (_, index) => ({ nodeId: `chat-${index}`, target: 'chat' as const, title: '🚀'.repeat(40) })),
                working: []
            }
        ]
    });

    test('shortens its titles before it is left out, and never goes past what one push holds', () => {
        const titles = [1, 20, 30].map((count) => {
            const filled = withWidgets({ expiresAt: 1 }, waiting(count));

            expect(Buffer.byteLength(JSON.stringify(filled))).toBeLessThanOrEqual(PUSH_PLAINTEXT_MAX_BYTES);

            return filled.widgets?.projects[0]?.waiting[0]?.title.length;
        });

        expect(titles[0]).toBe(80);
        expect(titles[1]).toBeLessThan(80);
        expect(titles[2]).toBeUndefined();
    });
});
