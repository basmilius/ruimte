import { describe, expect, test } from 'bun:test';
import { shortcut, shortcutText } from '@adecore/ui';
import { overridesSnapshot } from '@/surface/shortcut-overrides';
import { filterShortcuts, shortcutGroupOf, shortcutGroups, shortcutRowId, type ShortcutGroup } from './shortcuts.ts';

describe('shortcutGroups', () => {
    const labels = (apple: boolean): string[] => shortcutGroups(apple).flatMap((group) => group.shortcuts.map((row) => row.label));

    test('the line motions of a terminal are listed on macOS only', () => {
        expect(labels(true)).toContain('Back one word');
        expect(labels(false)).not.toContain('Back one word');
        expect(labels(false)).toContain('Clear screen and scrollback');
    });

    describe('the keys of the shell menu', () => {
        const general = (apple: boolean, shell: string | null): string[] =>
            shortcutGroups(apple, overridesSnapshot(), shell)
                .find((group) => group.id === 'general')!
                .shortcuts.map((row) => `${row.label} ${shortcutText(row.keys)}`);

        test('macOS lists the app and window menu at their keys', () => {
            expect(general(true, 'darwin')).toEqual(expect.arrayContaining(['Hide Ruimte Mod+H', 'Minimize window Mod+M', 'Quit Ruimte Mod+Q']));
        });

        test('Linux quits on Mod+Q and Windows redoes in a text field on Mod+Y instead, each outside the editor that shares the key', () => {
            const shared = ['Cut Mod+X', 'Full screen F11', 'Developer tools Mod+Shift+I'];

            expect(general(false, 'linux')).toEqual(expect.arrayContaining([...shared, 'Quit Ruimte (outside a code file) Mod+Q']));
            expect(general(false, 'linux').some((row) => row.startsWith('Redo'))).toBe(false);
            expect(general(false, 'win32')).toEqual(expect.arrayContaining([...shared, 'Redo in a text field (outside the editor) Mod+Y']));
            expect(general(false, 'win32').some((row) => row.startsWith('Quit Ruimte'))).toBe(false);
        });

        test('Windows and Linux list no minimize key, since the menu has no such role there', () => {
            for (const shell of ['win32', 'linux']) {
                expect(
                    general(false, shell).some((row) => row.startsWith('Minimize')),
                    shell
                ).toBe(false);
            }
        });

        test('a row drops the editor once a person moved the editor off its key', () => {
            const moved = {
                keys: new Map([
                    ['matchBrace', shortcut('Ctrl+Alt+M')],
                    ['deleteLine', shortcut('Ctrl+Alt+Y')],
                    ['quickInfo', shortcut('Ctrl+Alt+Q')]
                ])
            };
            const rows = (shell: string): string[] =>
                shortcutGroups(false, moved, shell)
                    .find((group) => group.id === 'general')!
                    .shortcuts.map((row) => `${row.label} ${shortcutText(row.keys)}`);

            expect(rows('win32')).toContain('Redo in a text field Mod+Y');
            expect(rows('linux')).toContain('Quit Ruimte Mod+Q');
        });

        test.each([true, false])('a browser tab lists cut and no key of a shell it lacks, apple %p', (apple) => {
            const rows = general(apple, null);

            expect(rows).toContain('Cut Mod+X');
            expect(rows.filter((row) => /^(Hide|Minimize|Full screen|Developer tools|Quit|Redo)/.test(row))).toEqual([]);
        });
    });
});

describe('shortcutRowId', () => {
    test('names the category a search result has to open', () => {
        expect(shortcutGroupOf(shortcutRowId('drawing', 3))).toBe('drawing');
        expect(shortcutGroupOf('keyboard.commands.2')).toBeNull();
    });
});

describe('filterShortcuts', () => {
    const mac = shortcutGroups(true);
    const other = shortcutGroups(false);
    const found = (groups: ReturnType<typeof shortcutGroups>): string[] => groups.flatMap((group) => group.shortcuts.map((row) => row.label));

    test('an empty query returns every group untouched', () => {
        expect(filterShortcuts(mac, '   ', true)).toEqual(mac);
    });

    test('matches on the label, case-insensitively, and drops groups that end up empty', () => {
        const groups = filterShortcuts(mac, 'ZOOM', true);
        expect(groups.map((group) => group.title)).toEqual(['Canvas']);
        expect(found(groups)).toEqual(['Zoom at pointer', 'Zoom in', 'Zoom out']);
    });

    test('matches on the keys as this platform prints them, with or without spaces', () => {
        expect(found(filterShortcuts(mac, '⌘z', true))).toEqual(['Undo', 'Redo']);
        expect(found(filterShortcuts(mac, '⇧ ⌘ z', true))).toEqual(['Redo']);
        expect(found(filterShortcuts(other, 'ctrl+shift+z', false))).toEqual(['Redo']);
        expect(found(filterShortcuts(other, '⌘z', false))).toEqual([]);
    });

    describe('keys in any order, under any name of a modifier', () => {
        const rows: ShortcutGroup[] = [
            {
                id: 'general',
                title: 'General',
                shortcuts: [
                    { keys: shortcut('Mod+Shift+K'), label: 'Delete branch' },
                    { keys: shortcut('Mod+K'), label: 'Palette' },
                    { keys: shortcut('Ctrl+Alt+ArrowLeft'), label: 'Back' }
                ]
            }
        ];

        test.each(['shift cmd k', 'cmd shift k', 'command+shift+k', '⌘ ⇧ k', '⇧⌘k', 'K Shift Command'])('finds Cmd+Shift+K on macOS for "%s"', (query) => {
            expect(found(filterShortcuts(rows, query, true))).toEqual(['Delete branch']);
        });

        test.each(['shift ctrl k', 'k control shift', 'ctrl+shift+k'])('finds Ctrl+Shift+K elsewhere for "%s"', (query) => {
            expect(found(filterShortcuts(rows, query, false))).toEqual(['Delete branch']);
        });

        test('reads option and opt as alt, and control as ctrl', () => {
            expect(found(filterShortcuts(rows, 'option control', true))).toEqual(['Back']);
            expect(found(filterShortcuts(rows, 'opt control', true))).toEqual(['Back']);
            expect(found(filterShortcuts(rows, 'alt ctrl', false))).toEqual(['Back']);
        });

        test('lists every row that holds all the keys asked for', () => {
            expect(found(filterShortcuts(rows, 'cmd k', true))).toEqual(['Delete branch', 'Palette']);
        });

        test('does not read cmd as ctrl off macOS', () => {
            expect(found(filterShortcuts(rows, 'cmd k', false))).toEqual([]);
        });
    });
});
