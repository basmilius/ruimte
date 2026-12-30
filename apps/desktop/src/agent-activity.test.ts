import { describe, expect, test } from 'bun:test';
import type { AgentActivityGroup, AgentActivityItem } from '@ruimte/desktop-bridge';
import { appActivity, windowActivityOf, type WindowActivity } from './agent-activity';

function agent(id: string, group: AgentActivityGroup): AgentActivityItem {
    return { id, title: `Agent ${id}`, project: 'Atlas', window: 'local:atlas', group };
}

function reported(value: unknown): WindowActivity {
    const activity = windowActivityOf(value);

    if (activity === null) {
        throw new Error('The report was refused');
    }

    return activity;
}

describe('the report of a window', () => {
    test('counts nothing for a share that is not a count, and is refused when it is no report', () => {
        expect(windowActivityOf({ working: Number.NaN, attention: -2 })).toEqual({ working: 0, attention: 0, items: [] });
        expect(windowActivityOf({ working: 2, attention: 1, items: 'all' })).toEqual({ working: 2, attention: 1, items: [] });
        expect(windowActivityOf(null)).toBeNull();
        expect(windowActivityOf('3')).toBeNull();
    });

    test('keeps only agents it can read, and only a hundred of them', () => {
        const good = agent('local:a', 'needs-you');
        const bad = [null, 'local:b', { ...good, id: '' }, { ...good, id: 'x'.repeat(513) }, { ...good, group: 'done' }];
        const many = Array.from({ length: 150 }, (_, index) => agent(`local:${index}`, 'working'));

        expect(reported({ working: 0, attention: 1, items: [...bad, good] }).items).toEqual([good]);
        expect(reported({ working: 150, attention: 0, items: many }).items).toHaveLength(100);
    });

    test('puts a name on one line and cuts a long one', () => {
        const { items } = reported({
            working: 0,
            attention: 1,
            items: [{ ...agent('local:a', 'needs-you'), title: ' Fix\n the\tbuild ', project: 'x'.repeat(5_000) }]
        });

        expect(items[0]?.title).toBe('Fix the build');
        expect(items[0]?.project).toHaveLength(200);
    });
});

describe('what the windows report together', () => {
    test('adds up windows that name no agents', () => {
        expect(
            appActivity([
                [1, { working: 2, attention: 1, items: [] }],
                [2, { working: 1, attention: 3, items: [] }]
            ])
        ).toEqual({ known: true, working: 3, attention: 4, agents: [] });
    });

    test('counts and lists an agent of two windows once, under its most urgent group', () => {
        const total = appActivity([
            [1, { working: 1, attention: 1, items: [agent('a', 'needs-you'), agent('b', 'working')] }],
            [2, { working: 2, attention: 0, items: [agent('a', 'working'), agent('b', 'working')] }]
        ]);

        expect(total).toEqual({
            known: true,
            working: 1,
            attention: 1,
            agents: [
                { ...agent('a', 'needs-you'), windowIds: [1, 2] },
                { ...agent('b', 'working'), windowIds: [1, 2] }
            ]
        });
    });

    test('still counts the agents a window left unnamed', () => {
        expect(appActivity([[1, { working: 150, attention: 2, items: [agent('a', 'working'), agent('b', 'unseen')] }]])).toMatchObject({
            working: 150,
            attention: 2
        });
    });
});
