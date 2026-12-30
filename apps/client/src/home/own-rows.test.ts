import { describe, expect, test } from 'bun:test';
import type { SidebarNode, SidebarView } from '@/surface/sidebar-rows';
import { projectSummary } from '../../testing/project-fixtures';
import { taskOf } from '../../testing/task';
import { homeGroups, type HomeGroups, type HomeProject } from './own-rows';

const LIVE = { sessions: {}, chats: {}, turnEnds: {} };
const NOW = 1000;
const HOUR = 60 * 60_000;

function node(id: string, patch: Partial<SidebarNode> = {}): SidebarNode {
    return { id, title: id, kind: 'chat', provider: 'claude', status: 'idle', draft: false, ...patch };
}

function view(id: string, patch: Partial<SidebarView> = {}): SidebarView {
    return { id, name: id, kind: 'chat', icon: null, provider: 'claude', path: null, shared: false, nodes: [], self: null, ...patch };
}

function project(views: SidebarView[]): HomeProject {
    const summary = projectSummary('atlas', 'Atlas', '/work/atlas');

    return {
        key: 'atlas',
        endpointId: 'studio',
        projectId: summary.projectId,
        place: null,
        project: { views, activeViewId: null, openViewIds: [] },
        summary,
        machineLabel: 'Studio'
    };
}

function rows(groups: HomeGroups): Record<string, string[]> {
    return Object.fromEntries(
        Object.entries(groups).map(([group, list]) => [
            group,
            list.map((row) => (row.asks === null ? row.agent.node.id : `${row.agent.node.id} < ${row.asks}`))
        ])
    );
}

const asks = { status: 'needs-you', wait: { kind: 'question', since: 5, ask: null } } as const;

describe('the rows of the first column', () => {
    test('an agent stands in one list, by the most urgent thing about it', () => {
        const views = [
            view('ask', { self: node('ask', asks) }),
            view('work', { self: node('work', { status: 'running', work: 'turn' }) }),
            view('silent', { self: node('silent', { status: 'running', work: 'turn', silentSince: 1 }) }),
            view('failed', { self: node('failed', { stop: { state: 'failed', at: 1 } as SidebarNode['stop'] }) }),
            view('done', { self: node('done', { finished: true }) }),
            view('rest', { self: node('rest') })
        ];

        expect(rows(homeGroups([project(views)], LIVE, new Set(), NOW))).toEqual({
            waiting: ['ask'],
            working: ['work'],
            stopped: ['failed', 'silent'],
            finished: ['done']
        });
    });

    test('a sub-agent on a canvas has no row of its own, and what it asks stands at the agent on top', () => {
        const lead = node('lead', { status: 'running', work: 'turn' });
        const helper = node('helper', { status: 'running', work: 'turn', task: taskOf('Write tests', { parentId: 'lead', childId: 'helper' }) });
        const deeper = node('deeper', { ...asks, task: taskOf('Check the wire', { parentId: 'helper', childId: 'deeper' }) });
        const canvas = view('canvas', { kind: 'canvas', provider: null, nodes: [lead, helper, deeper] });

        expect(rows(homeGroups([project([canvas])], LIVE, new Set(), NOW))).toEqual({
            waiting: ['lead < Check the wire'],
            working: ['lead'],
            stopped: [],
            finished: []
        });
    });

    test('an agent whose child agents go on is still working', () => {
        const views = [view('lead', { self: node('lead', { work: 'delegating' }) })];

        expect(rows(homeGroups([project(views)], LIVE, new Set(), NOW))).toEqual({ waiting: [], working: ['lead'], stopped: [], finished: [] });
    });

    test('what finished last stands first', () => {
        const views = [
            view('unknown', { self: node('unknown', { finished: true }) }),
            view('older', { self: node('older', { finished: true, activity: 1 }) }),
            view('newer', { self: node('newer', { finished: true, activity: 2 }) })
        ];

        expect(rows(homeGroups([project(views)], LIVE, new Set(), NOW)).finished).toEqual(['newer', 'older', 'unknown']);
    });

    test('what a person read stays among the last ten that finished, and what goes on does not', () => {
        const read = Array.from({ length: 12 }, (_, index) => view(`read-${index}`, { self: node(`read-${index}`) }));
        const views = [
            ...read,
            view('unread', { self: node('unread', { finished: true }) }),
            view('works', { self: node('works', { status: 'running', work: 'turn' }) }),
            view('snoozed', { self: node('snoozed', { ...asks, snoozedUntil: 9 }) }),
            view('helper', { self: node('helper', { task: taskOf('Write tests', { parentId: 'read-0', childId: 'helper' }) }) })
        ];
        const turnEnds = Object.fromEntries([
            ...read.map(({ id }, index) => [`studio:${id}`, { at: 100 + index, readAt: null }]),
            ...['unread', 'works', 'snoozed', 'helper'].map((id) => [`studio:${id}`, { at: 1, readAt: null }])
        ]);

        expect(rows(homeGroups([project(views)], { ...LIVE, turnEnds }, new Set(), NOW)).finished).toEqual([
            ...Array.from({ length: 10 }, (_, index) => `read-${11 - index}`),
            'unread'
        ]);
    });

    test('what a person read goes an hour later, and what nobody read stays however long ago it finished', () => {
        const views = [
            view('unread', { self: node('unread', { finished: true }) }),
            ...['read-late', 'read-early', 'watched', 'older-machine'].map((id) => view(id, { self: node(id) }))
        ];
        const turnEnds = {
            'studio:unread': { at: 1, readAt: null },
            'studio:read-late': { at: 2, readAt: 5 * HOUR },
            'studio:read-early': { at: 3, readAt: 4 * HOUR },
            'studio:watched': { at: 5 * HOUR, readAt: 1 },
            'studio:older-machine': { at: 4 * HOUR, readAt: null }
        };

        const finishedAt = (now: number): string[] | undefined => rows(homeGroups([project(views)], { ...LIVE, turnEnds }, new Set(), now)).finished;

        expect(finishedAt(5 * HOUR)).toEqual(['watched', 'read-late', 'unread']);
        expect(finishedAt(6 * HOUR)).toEqual(['unread']);
    });

    test('a chat that is answered elsewhere on Home has no row', () => {
        const views = [view('home', { self: node('home', asks) })];

        expect(rows(homeGroups([project(views)], LIVE, new Set(['home']), NOW)).waiting).toEqual([]);
    });
});
