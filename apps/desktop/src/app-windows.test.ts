import { describe, expect, test } from 'bun:test';
import { auxWindowKey, splitAuxWindowKey } from '@ruimte/desktop-bridge';
import {
    auxIdsOf,
    isWindowKey,
    isWindowMessage,
    isWindowState,
    isWindowView,
    outliveProject,
    tabStripOf,
    totalActivity,
    windowPointOf,
    windowUrl
} from './app-windows';

describe('windowUrl', () => {
    const base = 'http://127.0.0.1:4210/';

    test('a project window carries its key whole, colon included, its first view and whether it is dormant', () => {
        const query = new URL(windowUrl(base, 'local:p1', false, 'chat-1', '["local:p1"]', true)).searchParams;
        expect(query.get('project')).toBe('local:p1');
        expect(query.get('view')).toBe('chat-1');
        expect(query.get('dormant')).toBe('1');
        expect(query.get('state')).toBe('["local:p1"]');
        expect(query.has('aux')).toBe(false);
        expect(new URL(windowUrl(base, 'local:p1', true)).searchParams.has('dormant')).toBe(false);
    });

    test('a window without a project opens on the start screen, unless it is the first of a start without a session', () => {
        expect(windowUrl(base, null, false, 'chat-1', null, true)).toBe('http://127.0.0.1:4210/?start=1');
        expect(windowUrl(base, null, true)).toBe(base);
        expect(new URL(windowUrl(base, null, true, null, 'x')).searchParams.has('start')).toBe(false);
        expect(new URL(windowUrl(base, null, false, null, 'x')).searchParams.get('start')).toBe('1');
    });
});

describe('what a page hands the shell', () => {
    test.each([
        ['isWindowState', isWindowState, '[]', 8193],
        ['isWindowView', isWindowView, `link:${'x'.repeat(16_000)}`, 16_385],
        ['isWindowKey', isWindowKey, 'local:p1', 513],
        ['isWindowMessage', isWindowMessage, '{"type":"ready"}', 262_145]
    ] as const)('%s takes text up to its limit and nothing else', (_name, check, valid, tooLong) => {
        expect(check(valid)).toBe(true);
        expect(check('x'.repeat(tooLong))).toBe(false);
        expect(check(3)).toBe(false);
    });

    test('a window state may be null, and a view, key or message may not be empty', () => {
        expect(isWindowState(null)).toBe(true);
        expect(isWindowView('')).toBe(false);
        expect(isWindowKey('')).toBe(false);
        expect(isWindowMessage('')).toBe(false);
    });

    test('a tab strip is a box with a size, and a point two finite numbers', () => {
        expect(tabStripOf({ x: 80, y: 8, width: 600, height: 32 })).toEqual({ x: 80, y: 8, width: 600, height: 32 });
        expect(tabStripOf({ x: 80, y: 8, width: 0, height: 32 })).toBeNull();
        expect(tabStripOf(null)).toBeNull();
        expect(windowPointOf({ x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
        expect(windowPointOf({ x: Number.NaN, y: 2 })).toBeUndefined();
        expect(windowPointOf(null)).toBeUndefined();
    });
});

test('the activity of the app adds up the windows, counting nothing for a share that is not a count', () => {
    expect(
        totalActivity([
            { working: 2, attention: 1 },
            { working: Number.NaN, attention: -2 },
            { working: 1, attention: 3 }
        ])
    ).toEqual({ working: 3, attention: 4 });
});

describe('an auxiliary window', () => {
    const base = 'http://127.0.0.1:4210/';
    const key = auxWindowKey('local:p1', 'w1');

    test('loads the address of its project with its own id beside it', () => {
        const query = new URL(windowUrl(base, key, false)).searchParams;

        expect(query.get('project')).toBe('local:p1');
        expect(query.get('aux')).toBe('w1');
    });

    test('is listed by its id among the windows of its project, and of no other', () => {
        const keys = [null, 'local:p1', key, auxWindowKey('local:p1', 'w2'), auxWindowKey('local:p2', 'w3')];

        expect(auxIdsOf(keys, 'local:p1')).toEqual(['w1', 'w2']);
        expect(auxIdsOf(keys, 'local:p3')).toEqual([]);
        expect(splitAuxWindowKey('local:p1')).toBeNull();
    });

    test('go with their project, so only another window outlives it', () => {
        expect(outliveProject([auxWindowKey('local:p1', 'w1')], 'local:p1')).toBe(false);
        expect(outliveProject([auxWindowKey('local:p1', 'w1'), 'local:p2'], 'local:p1')).toBe(true);
        expect(outliveProject([auxWindowKey('local:p2', 'w1')], 'local:p1')).toBe(true);
        expect(outliveProject([null], 'local:p1')).toBe(true);
        expect(outliveProject([], 'local:p1')).toBe(false);
    });
});
