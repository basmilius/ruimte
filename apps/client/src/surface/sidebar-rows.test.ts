import { describe, expect, test } from 'bun:test';
import type { AgentStatus } from '@ruimte/contracts';
import type { ChildWait } from '@/state/delegation';
import { taskOf } from '../../testing/task';
import {
    buildCombinedSidebar,
    type SidebarGroup,
    buildSidebar,
    buildSidebarEverywhere,
    gapIndex,
    heaviestStatus,
    heaviestWork,
    nodePositions,
    rowAfterArrow,
    rowInPlaceOf,
    rowOrder,
    snoozeTargetOf,
    viewNameOf,
    waitingRuns,
    withChats,
    type SidebarNode,
    type SidebarNodeRow,
    type SidebarProject,
    type SidebarView
} from './sidebar-rows';

function node(id: string, status: AgentStatus | null = null): SidebarNode {
    return { id, title: id, kind: 'terminal', provider: null, status, draft: false };
}

function view(id: string, nodes: SidebarNode[] = []): SidebarView {
    return {
        id,
        name: id,
        kind: 'canvas',
        icon: null,
        provider: null,
        path: null,
        shared: false,
        nodes,
        self: null
    };
}

test('work on one chat of a design outranks a turn that ended unseen on another', () => {
    const shared = withChats(node('design'), [
        { ...node('done', 'idle'), finished: true },
        { ...node('busy', 'running'), work: 'turn' }
    ]);

    expect(shared.status).toBe('running');
    expect(shared.work).toBe('turn');
    expect(shared.finished).toBe(false);
});

test('a design shows an unseen turn once none of its chats works or waits', () => {
    const shared = withChats(node('design'), [
        { ...node('done', 'idle'), finished: true },
        { ...node('rest', 'idle'), work: null }
    ]);

    expect(shared.finished).toBe(true);
});

test('a design stays one row, while each chat that waits has its own under "Needs you"', () => {
    const self = withChats(node('design'), [node('first', 'running'), node('later', 'needs-you'), node('other', 'needs-you')]);
    const project: SidebarProject = { views: [{ ...view('design'), kind: 'design', self }], activeViewId: null, openViewIds: [] };
    const [waiting, list] = buildSidebar({ project, expandedIds: new Set(['design']) });
    const row = list!.rows[0]!;

    expect(list!.rows).toHaveLength(1);
    expect(row.type === 'view' && !row.expandable && row.status).toBe('needs-you');
    expect(waiting!.rows.map((entry) => entry.rowId)).toEqual(['needs:later', 'needs:other']);
    expect(snoozeTargetOf(self)).toBe('later');
});

function separator(id: string): SidebarView {
    return {
        id,
        name: '',
        kind: 'separator',
        icon: null,
        provider: null,
        path: null,
        shared: false,
        nodes: [],
        self: null
    };
}

function subheader(id: string): SidebarView {
    return { ...separator(id), kind: 'subheader', name: 'Agents' };
}

function standalone(id: string, status: AgentStatus | null = null): SidebarView {
    return {
        id,
        icon: null,
        name: id,
        kind: 'chat',
        provider: null,
        path: null,
        shared: false,
        nodes: [],
        self: { id, title: id, kind: 'chat', provider: null, status, draft: true }
    };
}

const backend = view('backend', [node('shell'), node('claude', 'needs-you'), node('docs', 'running')]);
const frontend = view('frontend', [node('composer', 'idle')]);

function project(views: SidebarView[], activeViewId: string | null): SidebarProject {
    return {
        views,
        activeViewId,
        openViewIds: activeViewId === null ? [] : [activeViewId]
    };
}

function childWaits(childId: string, since: number): ChildWait {
    return { kind: 'needs-you', task: taskOf(`task-${childId}`, { childId, title: childId }), since };
}

function build(views: SidebarView[], activeViewId: string | null, expanded: string[]) {
    return buildSidebar({ project: project(views, activeViewId), expandedIds: new Set(expanded) });
}

describe('buildSidebar', () => {
    test('the views come in project order, with the nodes of the canvas that is open under it', () => {
        const [needs, list] = build([backend, frontend], 'backend', ['backend']);
        expect(needs!.label).toBe('Needs you');
        expect(list!.rows.map((row) => row.rowId)).toEqual(['view:backend', 'node:backend:shell', 'node:backend:claude', 'node:backend:docs', 'view:frontend']);
    });

    test('a picked order lists the nodes of an open canvas in it, the views and Needs you as they were', () => {
        const [needs, list] = buildSidebar({
            project: project([backend, frontend], 'backend'),
            expandedIds: new Set(['backend']),
            order: { sort: 'name', then: 'recent' }
        });
        expect(list!.rows.map((row) => row.rowId)).toEqual(['view:backend', 'node:backend:claude', 'node:backend:docs', 'node:backend:shell', 'view:frontend']);
        expect(needs!.rows.map((row) => row.rowId)).toEqual(['needs:claude']);
    });

    test('an agent that waits shows up top with the view it lives in named', () => {
        const [needs] = build([frontend, backend], 'frontend', ['frontend']);
        expect(needs!.rows).toHaveLength(1);
        expect(needs!.rows[0]).toMatchObject({ rowId: 'needs:claude', viewName: 'backend' });
    });

    test('a folded canvas keeps the heaviest status of what it holds', () => {
        const [, list] = build([backend, frontend], 'frontend', ['frontend']);
        expect(list!.rows[0]).toMatchObject({ rowId: 'view:backend', expanded: false, expandable: true, status: 'needs-you' });
        expect(list!.rows[0]).toMatchObject({ active: false });
        expect(list!.rows[1]).toMatchObject({ rowId: 'view:frontend', active: true, expanded: true });
    });

    test('an empty canvas has nothing to unfold', () => {
        const [list] = build([view('empty')], 'empty', ['empty']);
        expect(list!.rows[0]).toMatchObject({ expandable: false, expanded: false, status: null });
    });

    test('a divider is a row with nothing behind it, and never the current one', () => {
        const [list] = build([separator('gap'), subheader('agents'), frontend], 'frontend', ['frontend']);
        expect(list!.rows[0]).toMatchObject({ rowId: 'view:gap', index: 0, active: false, expandable: false, status: null, draft: false });
        expect(list!.rows[1]).toMatchObject({ rowId: 'view:agents', index: 1, active: false, expandable: false, status: null, draft: false });
        expect(list!.rows[2]).toMatchObject({ rowId: 'view:frontend', index: 2, active: true });
    });

    test('a separator with a heading right under it gives up the room below its line', () => {
        const tightly = (views: SidebarView[]): boolean[] =>
            build(views, 'frontend', [])[0]!.rows.flatMap((row) => (row.type === 'view' ? [row.headingBelow] : []));
        expect(tightly([separator('gap'), subheader('agents'), frontend])).toEqual([true, false, false]);
        // Only a separator ever says it, and only when the heading is the very next row.
        expect(tightly([separator('gap'), frontend, subheader('agents')])).toEqual([false, false, false]);
        expect(tightly([separator('gap'), { ...standalone('fresh'), hidden: true }, subheader('agents')])).toEqual([true, false]);
    });

    test('a view that is one node carries that node on its own row and never unfolds', () => {
        const [needs, list] = build([standalone('auth', 'needs-you'), frontend], 'frontend', ['frontend']);
        expect(needs!.rows[0]).toMatchObject({ rowId: 'needs:auth', ownView: true });
        expect(viewNameOf(needs!.rows[0] as SidebarNodeRow)).toBeNull();
        expect(list!.rows[0]).toMatchObject({ rowId: 'view:auth', expandable: false, status: 'needs-you', draft: true });
    });

    test('a chat whose hidden sub-agent waits stands under "Needs you" in its place, dated by the sub-agent', () => {
        const parent = { ...node('lead', 'running'), childWait: childWaits('hidden', 3_000) };
        const older = { ...node('claude', 'needs-you'), wait: { kind: 'waiting' as const, since: 2_000, ask: null } };
        const [needs] = build([view('backend', [parent, older])], null, []);

        expect(needs!.rows.map((row) => row.rowId)).toEqual(['needs:claude', 'needs:lead']);
    });

    test('a chat whose sub-agent waits in a view of its own leaves "Needs you" to that sub-agent', () => {
        const parent = { ...node('lead', 'running'), childWait: childWaits('helper', 3_000) };
        const [needs] = build([view('backend', [parent, node('helper', 'needs-you')])], null, []);

        expect(needs!.rows.map((row) => row.rowId)).toEqual(['needs:helper']);
    });

    test('a snoozed chat whose hidden sub-agent waits stays out of "Needs you"', () => {
        const parent = { ...node('lead', 'running'), childWait: childWaits('hidden', 3_000), snoozedUntil: 5_000 };
        const sections = build([view('backend', [parent])], null, []);

        expect(sections.map((section) => section.kind)).toEqual(['views']);
    });

    test('a snoozed node leaves the section and keeps its status in the list of views', () => {
        const snoozed = view('backend', [{ ...node('claude', 'needs-you'), snoozedUntil: 5_000 }]);
        const sections = build([snoozed], 'backend', ['backend']);
        expect(sections.map((section) => section.kind)).toEqual(['views']);
        expect(sections[0]!.rows[0]).toMatchObject({ rowId: 'view:backend', status: 'needs-you' });
        expect(sections[0]!.rows[1]).toMatchObject({ rowId: 'node:backend:claude', node: { snoozedUntil: 5_000 } });
    });
});

describe('heaviestStatus', () => {
    test('what waits beats what failed, what failed beats what runs', () => {
        expect(heaviestStatus([node('a', 'running'), node('b', 'needs-you'), node('c', 'error')])).toBe('needs-you');
        expect(heaviestStatus([node('a', 'running'), node('b', 'error')])).toBe('error');
        expect(heaviestStatus([node('a', 'idle'), node('b', null)])).toBe('idle');
        expect(heaviestStatus([node('a')])).toBeNull();
    });
});

describe('heaviestWork', () => {
    test('a turn beats sub-agents that go on alone', () => {
        expect(
            heaviestWork([
                { ...node('a'), work: 'delegating' },
                { ...node('b'), work: 'turn' }
            ])
        ).toBe('turn');
        expect(
            heaviestWork([
                { ...node('a'), work: null },
                { ...node('b'), work: 'delegating' }
            ])
        ).toBe('delegating');
        expect(heaviestWork([node('a'), { ...node('b'), work: null }])).toBeNull();
    });
});

describe('rowOrder', () => {
    test('reads the sections top to bottom, the waiting rows first', () => {
        expect(rowOrder(build([backend], 'backend', ['backend']))).toEqual([
            'needs:claude',
            'view:backend',
            'node:backend:shell',
            'node:backend:claude',
            'node:backend:docs'
        ]);
    });
});

describe('rowInPlaceOf', () => {
    const before = ['a', 'b', 'c', 'd'];

    test('takes the next row that is still listed', () => {
        expect(rowInPlaceOf('b', before, ['a', 'c', 'd'])).toBe('c');
        expect(rowInPlaceOf('b', before, ['a', 'd'])).toBe('d');
    });

    test('takes the row before it when nothing follows', () => {
        expect(rowInPlaceOf('d', before, ['a', 'b', 'c'])).toBe('c');
    });

    test('takes the first row when none of the old ones is left, or the row was never listed', () => {
        expect(rowInPlaceOf('b', before, ['x', 'y'])).toBe('x');
        expect(rowInPlaceOf('z', before, ['a', 'b'])).toBe('a');
        expect(rowInPlaceOf('b', before, [])).toBeNull();
    });
});

describe('rowAfterArrow', () => {
    test('starts at the top on Down and at the bottom on Up, steps one row and stops at the ends instead of wrapping', () => {
        const order = ['a', 'b', 'c'];
        expect(rowAfterArrow(order, null, 1)).toBe('a');
        expect(rowAfterArrow(order, null, -1)).toBe('c');
        expect(rowAfterArrow(order, 'b', 1)).toBe('c');
        expect(rowAfterArrow(order, 'b', -1)).toBe('a');
        expect(rowAfterArrow(order, 'c', 1)).toBe('c');
        expect(rowAfterArrow(order, 'a', -1)).toBe('a');
        expect(rowAfterArrow([], null, 1)).toBeNull();
    });
});

function group(endpointId: string, collapsed = false): SidebarGroup {
    return {
        key: JSON.stringify([endpointId, 'project']),
        endpointId,
        summary: {
            projectId: 'project',
            name: endpointId,
            color: '#123456',
            folder: '/repo',
            lastOpenedAt: 0,
            closedAt: null,
            available: true,
            icon: { kind: 'initial', value: 'P' },
            nameSource: 'chosen'
        },
        machineLabel: endpointId,
        active: false,
        collapsed,
        state: 'ready',
        waitingCount: 1,
        expandedIds: new Set(['main']),
        project: { activeViewId: null, openViewIds: [], views: [view('main', [node('same-node', 'needs-you')])] }
    };
}

describe('combined sidebar', () => {
    test('collapsed projects still contribute to the single attention section', () => {
        const sections = buildCombinedSidebar([group('one', true), group('two')]);
        expect(sections.filter((section) => section.kind === 'needs-you')).toHaveLength(1);
        expect(sections[0]!.rows).toHaveLength(2);
        expect(sections[1]!.rows).toHaveLength(0);
        expect(sections[2]!.rows).toHaveLength(2);
        expect(rowOrder(sections)).toContain(`project:${group('one').key}`);
    });

    test('duplicate ids on separate machines have distinct row keys and destinations', () => {
        const rows = buildCombinedSidebar([group('one'), group('two')]).flatMap((section) => section.rows);
        expect(new Set(rows.map((row) => row.rowId)).size).toBe(rows.length);
        expect(rows[0]!.target).toEqual({ endpointId: 'one', projectId: 'project', viewId: 'main', nodeId: 'same-node' });
        expect(rows[1]!.target?.endpointId).toBe('two');
    });

    test('held rows stay where they stood in each list of one project on two machines', () => {
        const drawn = (endpointId: string, ...ids: string[]): SidebarGroup => {
            const base = group(endpointId);

            return {
                ...base,
                project: {
                    ...base.project,
                    views: [
                        view(
                            'main',
                            ids.map((id, index) => ({ ...node(id), activity: 10 - index }))
                        )
                    ]
                }
            };
        };

        const nodesOf = (sections: ReturnType<typeof buildCombinedSidebar>): string[][] =>
            sections.map((section) => section.rows.flatMap((row) => (row.type === 'node' ? [row.node.id] : [])));

        const groups = [drawn('one', 'first', 'second'), drawn('two', 'second', 'first')];
        const held = nodePositions(buildCombinedSidebar(groups, { sort: 'recent', then: 'recent' }));
        // The canvas order of the second list is the other way around, so a tie between its rows would swap them.
        const later = [groups[0]!, { ...groups[1]!, project: { ...groups[1]!.project, views: [view('main', [node('first'), node('second')])] } }];

        expect(nodesOf(buildCombinedSidebar(later, { sort: 'recent', then: 'recent', held }))).toEqual([
            ['first', 'second'],
            ['second', 'first']
        ]);
    });

    test('offline and failed projects never count cached waiting statuses as current', () => {
        const sections = buildCombinedSidebar([
            { ...group('offline'), state: 'offline' },
            { ...group('failed'), state: 'error' }
        ]);
        expect(sections.some((section) => section.kind === 'needs-you')).toBe(false);
        expect(sections).toHaveLength(2);
    });

    test('errors, running sessions and completed sessions do not become attention items', () => {
        const project = group('one');
        project.project.views = [view('main', [node('error', 'error'), node('running', 'running'), node('done', 'idle')])];
        expect(buildCombinedSidebar([project]).some((section) => section.kind === 'needs-you')).toBe(false);
    });
});

describe('routine runs that wait under their project', () => {
    const run = (id: string, status: AgentStatus, since?: number): SidebarNode => ({
        ...node(`chat-${id}`, status),
        kind: 'chat',
        ...(since === undefined ? {} : { wait: { kind: 'question', since, ask: null } }),
        run: { projectId: 'project', routineId: id, runId: id, answers: true, error: null }
    });
    const withRuns = (base: SidebarGroup, ...runs: SidebarNode[]): SidebarGroup => ({ ...base, project: { ...base.project, runs } });
    const listOf = (base: SidebarGroup) => buildCombinedSidebar([base]).find((section) => section.kind === 'views')!;

    test('only those that wait and are not put aside, the longest wait first and one without a date last', () => {
        const asApproval = run('approval', 'needs-you', 3_000);
        const { project } = withRuns(
            group('one'),
            run('undated', 'needs-you'),
            { ...asApproval, wait: { ...asApproval.wait!, kind: 'approval' } },
            run('busy', 'running'),
            { ...run('snoozed', 'needs-you', 500), snoozedUntil: 9_000 },
            run('oldest', 'needs-you', 1_000)
        );

        expect(waitingRuns(project).map((entry) => entry.run!.runId)).toEqual(['oldest', 'approval', 'undated']);
    });

    test('stand between the heading and the views, apart from the rows a drop and an empty list count', () => {
        const open = withRuns(group('one'), run('weekly', 'needs-you', 1_000));
        const list = listOf(open);

        expect(rowOrder([list])).toEqual([`project:${open.key}`, `${open.key}:run:weekly`, `${open.key}:view:main`, `${open.key}:node:main:same-node`]);
        expect(list.viewCount).toBe(1);
        expect(list.rows).toHaveLength(2);
        expect(list.runs![0]!.target).toMatchObject({ endpointId: 'one', projectId: 'project', run: { routineId: 'weekly', runId: 'weekly' } });
    });

    test('stay while the project is folded, and stand under Needs you under an id of their own', () => {
        const folded = withRuns(group('one', true), run('weekly', 'needs-you', 1_000));
        const order = rowOrder(buildCombinedSidebar([folded]));

        expect(order).toContain(`${folded.key}:needs:chat-weekly`);
        expect(order.slice(-2)).toEqual([`project:${folded.key}`, `${folded.key}:run:weekly`]);
        expect(new Set(order).size).toBe(order.length);
    });

    test('say nothing for a machine that is away, as the count does', () => {
        expect(listOf({ ...withRuns(group('one'), run('weekly', 'needs-you', 1_000)), state: 'offline' }).runs).toEqual([]);
    });
});

describe('needs you over every project', () => {
    const on = (endpointId: string, projectId: string, active = false): SidebarGroup => {
        const base = group(endpointId);
        return { ...base, key: JSON.stringify([endpointId, projectId]), active, summary: { ...base.summary, projectId, name: projectId } };
    };

    test('each project gets its own heading, the one on screen first', () => {
        const [waiting] = buildCombinedSidebar([on('mac', 'site'), on('mac', 'app', true)]);
        expect(waiting!.waiting!.map((part) => part.label)).toEqual(['app', 'site']);
        expect(waiting!.rows.map((row) => row.rowId)).toEqual(waiting!.waiting!.flatMap((part) => part.rows.map((row) => row.rowId)));
    });

    test('a heading names the machine only when more than one machine has something waiting', () => {
        const [waiting] = buildCombinedSidebar([on('mac', 'site'), on('linux', 'site')]);
        expect(waiting!.waiting!.map((part) => part.label)).toEqual(['site · mac', 'site · linux']);
    });

    test('the project on screen alone reads as it always did, without a heading', () => {
        const [waiting] = buildCombinedSidebar([on('mac', 'app', true), { ...on('mac', 'site'), project: project([frontend], null) }]);
        expect(waiting!.waiting).toHaveLength(1);
        expect(waiting!.waiting![0]!.label).toBeNull();
    });

    test('the project on screen keeps its own rows beside what waits elsewhere', () => {
        const sections = buildSidebarEverywhere({ project: project([backend], null), expandedIds: new Set() }, [on('mac', 'app', true), on('mac', 'site')]);
        expect(sections[0]!.rows.map((row) => row.rowId)).toEqual(['needs:claude', `${on('mac', 'site').key}:needs:same-node`]);
        expect(sections[0]!.rows[0]!.target).toBeUndefined();
        expect(sections[1]!.kind).toBe('views');
    });

    test('until the project on screen is among the groups, only its own rows show', () => {
        const sections = buildSidebarEverywhere({ project: project([backend], null), expandedIds: new Set() }, [on('mac', 'site')]);
        expect(sections[0]!.rows.map((row) => row.rowId)).toEqual(['needs:claude']);
    });
});

describe('a chat nobody wrote in yet', () => {
    test('has no row, on screen or not, and the rows after it keep their place in the file', () => {
        const hidden = { ...standalone('fresh', 'needs-you'), hidden: true };
        const project: SidebarProject = { views: [standalone('first'), hidden, standalone('last')], activeViewId: 'fresh', openViewIds: ['fresh'] };

        const sections = buildSidebar({ project, expandedIds: new Set() });

        expect(sections.map((section) => section.kind)).toEqual(['views']);
        expect(sections[0]!.rows.map((row) => (row.type === 'view' ? [row.view.id, row.index] : null))).toEqual([
            ['first', 0],
            ['last', 2]
        ]);
        expect(sections[0]!.viewCount).toBe(3);
    });
});

describe('a chat an extension draws', () => {
    const drawn = (id: string, status: AgentStatus | null): SidebarView => ({ ...standalone(id, status), hidden: true, drawnBy: 'ruimte.plans' });

    test('waits under "Needs you" while the list leaves it out', () => {
        const project: SidebarProject = { views: [standalone('first'), drawn('inbox', 'needs-you')], activeViewId: 'first', openViewIds: ['first'] };

        const sections = buildSidebar({ project, expandedIds: new Set() });

        expect(sections[0]!.rows.map((row) => row.rowId)).toEqual(['needs:inbox']);
        expect(sections[1]!.rows.map((row) => row.rowId)).toEqual(['view:first']);
        expect(sections[1]!.viewCount).toBe(2);
    });

    test('of another project, sent apart from its views, waits under "Needs you" too and moves no drop', () => {
        const project: SidebarProject = { views: [standalone('first')], drawn: [drawn('inbox', 'needs-you')], activeViewId: null, openViewIds: [] };

        const sections = buildSidebar({ project, expandedIds: new Set() });

        expect(sections[0]!.rows.map((row) => row.rowId)).toEqual(['needs:inbox']);
        expect(sections[1]!.viewCount).toBe(1);
    });

    test('that does not wait has no row at all', () => {
        const project: SidebarProject = { views: [standalone('first'), drawn('inbox', 'running')], activeViewId: 'first', openViewIds: ['first'] };

        expect(buildSidebar({ project, expandedIds: new Set() }).map((section) => section.kind)).toEqual(['views']);
    });
});

describe('where a dragged row lands', () => {
    // A and B, a hidden chat at 2 that has no row, then C: the rows by their index in the file and the middle of each.
    const rows = [
        { index: 0, middle: 10 },
        { index: 1, middle: 30 },
        { index: 3, middle: 50 }
    ];

    test('above the row whose top half the pointer is in, and under the last row the end of the list, past a view it hides', () => {
        expect(gapIndex(rows, 5, 4)).toBe(0);
        expect(gapIndex(rows, 45, 4)).toBe(3);
        expect(gapIndex(rows, 70, 4)).toBe(4);
    });
});
