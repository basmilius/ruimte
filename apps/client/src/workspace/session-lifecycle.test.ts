import { afterAll, afterEach, expect, spyOn, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import type { Terminal } from '@xterm/xterm';
import { browserRegistry } from '@/clients/browser/registry';
import { registerTerminal, screenOf } from '@/clients/terminal/registry';
import { forgetProjectSessions } from '@/workspace/session-lifecycle';

const destroy = spyOn(browserRegistry, 'destroy').mockImplementation(() => undefined);

afterAll(() => {
    destroy.mockRestore();
});

afterEach(() => {
    destroy.mockClear();
});

test("closing a project ends this client's pages of it, on a canvas and as a view", () => {
    const views = [
        {
            kind: 'canvas',
            id: 'canvas',
            name: 'Canvas',
            nodes: [
                { id: 'page', kind: 'browser', title: 'Docs', x: 0, y: 0, w: 400, h: 300, url: 'https://example.com' },
                { id: 'note', kind: 'note', title: 'Note', x: 0, y: 0, w: 200, h: 100 }
            ],
            texts: [],
            edges: [],
            layouts: []
        },
        { kind: 'browser', id: 'page-view', name: 'Site', url: 'https://example.com' }
    ] as unknown as ProjectView[];

    forgetProjectSessions('machine-1', views);

    expect(destroy.mock.calls.map(([key]) => key).sort()).toEqual(['machine-1:page', 'machine-1:page-view']);
});

test('closing a project forgets the last screen of a terminal on the machine it ran on', () => {
    const screenOnClose = (machine: string, id: string): string[] | null => {
        const term = { buffer: { active: { length: 1, getLine: () => ({ translateToString: () => 'done' }) } }, rows: 24 } as unknown as Terminal;
        registerTerminal(machine, id, term)();
        const views = [
            {
                kind: 'canvas',
                id: 'canvas',
                name: 'Canvas',
                nodes: [{ id, kind: 'terminal', title: 'Tests', x: 0, y: 0, w: 400, h: 300, ...(machine === 'machine-1' ? {} : { machine }) }],
                texts: [],
                edges: [],
                layouts: []
            }
        ] as unknown as ProjectView[];

        forgetProjectSessions('machine-1', views);

        return screenOf(machine, id);
    };

    expect(screenOnClose('machine-1', 'here')).toBeNull();
    expect(screenOnClose('machine-2', 'there')).toBeNull();
});
