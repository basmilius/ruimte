import { describe, expect, test } from 'bun:test';
import { auxWindowKey } from '@ruimte/desktop-bridge';
import { dockMenuOf, dockMenuTemplate } from './dock-menu';

describe('dockMenuOf', () => {
    test('takes at most ten projects and cuts a long name', () => {
        const projects = Array.from({ length: 30 }, (_, index) => ({ key: `local:p${index}`, label: 'x'.repeat(500) }));
        const menu = dockMenuOf({ newWindow: 'New Window', projects });

        expect(menu?.projects).toHaveLength(10);
        expect(menu?.projects[0]).toEqual({ key: 'local:p0', label: 'x'.repeat(120) });
    });

    test('leaves out a row that names no project', () => {
        const projects = [
            null,
            { key: 3, label: 'A' },
            { key: 'local:p1', label: ' ' },
            { key: auxWindowKey('local:p1', 'a'), label: 'A' },
            { key: 'local:p2', label: 'B' }
        ];

        expect(dockMenuOf({ newWindow: 'New Window', projects })?.projects).toEqual([{ key: 'local:p2', label: 'B' }]);
    });

    test.each([null, 'menu', {}, { newWindow: '', projects: [] }, { newWindow: 'New Window', projects: 'p1' }])('refuses %p', (value) => {
        expect(dockMenuOf(value)).toBeNull();
    });
});

test('a name keeps its ampersand, and no line stands above New Window without projects', () => {
    const clicks = { openProject: () => undefined, openWindow: () => undefined };
    const labels = (projects: { key: string; label: string }[]) =>
        dockMenuTemplate({ newWindow: 'New Window', projects }, clicks).map((item) => item.label ?? item.type);

    expect(labels([{ key: 'local:p1', label: 'R&D' }])).toEqual(['R&&D', 'separator', 'New Window']);
    expect(labels([])).toEqual(['New Window']);
});
