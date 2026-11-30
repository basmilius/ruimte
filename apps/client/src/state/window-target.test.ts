import { expect, test } from 'bun:test';
import { readWindowTarget, windowSearch } from './window-target';

test.each([
    ['a project from its key', '?project=local%3Ap1', { kind: 'project', endpointId: 'local', projectId: 'p1' }],
    [
        'the view a window opened on a project shows first',
        '?project=local%3Ap1&view=chat-1',
        { kind: 'project', endpointId: 'local', projectId: 'p1', viewId: 'chat-1' }
    ],
    ['no view beside the start screen', '?start=1&view=chat-1', { kind: 'start' }],
    ['a bare address as what a cold start opens', '', { kind: 'last' }],
    ['a key without a machine as no project', '?project=p1', { kind: 'last' }],
    ['a key without a project as no project', '?project=local%3A&start=1', { kind: 'start' }],
    ['dormant beside a project', '?project=local%3Ap1&dormant=1', { kind: 'project', endpointId: 'local', projectId: 'p1', dormant: true }],
    ['no dormant beside the start screen', '?start=1&dormant=1', { kind: 'start' }],
    ['an auxiliary window of a project by its own id', '?project=local%3Ap1&aux=w1', { kind: 'project', endpointId: 'local', projectId: 'p1', aux: 'w1' }],
    ['no auxiliary window without a project', '?aux=w1', { kind: 'last' }]
] as const)('reads %s', (_name, search, target) => {
    expect(readWindowTarget(search)).toEqual(target);
});

test.each([
    ['a project', '', 'daemon-b:q1', '?project=daemon-b%3Aq1'],
    ['the start screen without the project', '?project=local%3Ap1', null, '?start=1'],
    ['a claim awake', '?project=local%3Ap1&dormant=1', 'local:p1', '?project=local%3Ap1'],
    [
        'a claim without the view the shell asked for, so a reload keeps what the window shows',
        '?project=local%3Ap1&view=chat-1',
        'local:p1',
        '?project=local%3Ap1'
    ],
    ['what else the address carried', '?debug=1&start=1', 'local:p1', '?debug=1&project=local%3Ap1'],
    ['an auxiliary window through a claim, so a reload opens the same window', '?project=local%3Ap1&aux=w1&dormant=1', 'local:p1', '?aux=w1&project=local%3Ap1']
])('writes %s', (_name, search, key, written) => {
    expect(windowSearch(search, key)).toBe(written);
});
