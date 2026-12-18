import { describe, expect, test } from 'bun:test';
import { shortcut, shortcutParts, type Shortcut, isApplePlatform } from '@adecore/ui';
import { commandIds, commandSpec } from '@/commands/registry';
import { arrangeShortcuts } from '@/settings/arrange-shortcuts';
import { commandArea, editorShortcutRows, isEditorCommand } from '@/settings/editor-shortcuts';
import { KEYBOARD_AREAS, NO_KEY, shortcutGroups, type ShortcutGroup } from '@/settings/shortcuts';
import { UNBOUND_KEY_ROWS } from '@/surface/default-keys';
import type { OverrideSnapshot } from '@/surface/shortcut-overrides';

const EDITOR_AREAS = ['editor', 'navigation', 'code'];

const COMMAND_ROWS = commandIds()
    .filter((id) => commandSpec(id).palette !== false && commandSpec(id).shortcut !== undefined)
    .map((id) => ({
        id,
        label: `row ${id}`,
        shortcut: commandSpec(id).shortcut
    }));

function labelsOf(groups: readonly ShortcutGroup[], area?: string): string[] {
    return groups.filter((group) => area === undefined || group.id === area).flatMap((group) => group.shortcuts.map((row) => row.label));
}

function signatureOf(keys: Shortcut, apple: boolean): string {
    return shortcutParts(keys, apple).join('+');
}

describe.each([true, false])('arrangeShortcuts, apple %p', (apple) => {
    const groups = arrangeShortcuts(apple, COMMAND_ROWS);

    test('names every key with words', () => {
        for (const label of labelsOf(groups)) {
            expect(label).not.toContain('shortcuts.');
        }
    });

    test('lists no command row of the editor, and the rest in the category of its menu', () => {
        const rows = arrangeShortcuts(apple, [
            { id: 'toggle-line-comment', label: 'Command row comment', shortcut: shortcut('Mod+/') },
            { id: 'settings', label: 'Settings', shortcut: shortcut('Mod+,') },
            { id: 'find', label: 'Find', shortcut: shortcut('Mod+F') }
        ]);
        expect(labelsOf(rows)).not.toContain('Command row comment');
        expect(labelsOf(rows, 'general')).toContain('Settings');
        expect(labelsOf(rows, 'editor')).toContain('Find');
    });

    test('leaves out no row and lists none twice', () => {
        const kept = COMMAND_ROWS.filter((row) => !isEditorCommand(row.id));
        const fixed = shortcutGroups(apple).flatMap((group) => group.shortcuts);
        const listed = groups.flatMap((group) => group.shortcuts);
        expect(listed.length).toBe(fixed.length + kept.length + UNBOUND_KEY_ROWS.length + editorShortcutRows(apple).length);
        const identities = listed.map((row) => `${row.label}|${signatureOf(row.keys, apple)}|${row.then ?? ''}`);
        expect(new Set(identities).size).toBe(identities.length);
        for (const row of kept) {
            expect(labelsOf(groups)).toContain(row.label);
        }
    });

    // The command table resolves its keys once, for the platform the module loaded on.
    test.skipIf(apple !== isApplePlatform())('keeps the key of every command row of the editor among the editor keys', () => {
        const editorKeys = new Set(
            groups.filter((group) => EDITOR_AREAS.includes(group.id)).flatMap((group) => group.shortcuts.map((row) => signatureOf(row.keys, apple)))
        );
        for (const row of COMMAND_ROWS.filter((entry) => isEditorCommand(entry.id))) {
            expect(editorKeys.has(signatureOf(row.shortcut!, apple))).toBe(true);
        }
    });

    test('gives the rows a person may rebind their id, and the rest none', () => {
        const rows = groups.flatMap((group) => group.shortcuts);

        expect(rows.find((row) => row.label === 'Command palette')?.id).toBe('palette');
        expect(rows.find((row) => row.label === 'Go to definition')?.id).toBe('goToDefinition');
        expect(rows.find((row) => row.label === 'Delete selection')?.id).toBeUndefined();
    });

    test('lists a row once, and a rebindable id only once', () => {
        const ids = groups.flatMap((group) => group.shortcuts.flatMap((row) => (row.id === undefined ? [] : [row.id])));

        expect(new Set(ids).size).toBe(ids.length);
    });

    test('puts every command row in a category of the pane', () => {
        for (const row of COMMAND_ROWS) {
            expect(KEYBOARD_AREAS).toContain(commandArea(row.id));
        }
    });
});

describe('a row that ships with no key', () => {
    // No command rows at all, as when the palette offers none of them at this moment.
    const rows = (snapshot?: OverrideSnapshot) =>
        arrangeShortcuts(true, [], snapshot)
            .flatMap((group) => group.shortcuts)
            .filter((row) => row.id === 'chat-turn-next');

    test('is listed with an id and no key, whatever the palette offers', () => {
        expect(rows()).toEqual([{ id: 'chat-turn-next', keys: NO_KEY, label: 'Next turn' }]);
    });

    test('shows the key a person gave it', () => {
        const chord = shortcut('Mod+Alt+Y');

        expect(rows({ keys: new Map([['chat-turn-next', chord]]) })).toEqual([{ id: 'chat-turn-next', keys: chord, label: 'Next turn' }]);
    });

    test('is in the category of its menu once, beside the other chat rows', () => {
        const groups = arrangeShortcuts(true, []);

        expect(labelsOf(groups, 'chat')).toEqual(expect.arrayContaining(['Previous turn', 'Next turn']));
        expect(labelsOf(groups).filter((label) => label === 'Next turn')).toHaveLength(1);
    });
});

describe('arrangeShortcuts per platform', () => {
    test('leaves out a key the platform has no chord for', () => {
        expect(labelsOf(arrangeShortcuts(true, []), 'navigation')).toContain('Move to line start');
        expect(labelsOf(arrangeShortcuts(false, []), 'navigation')).not.toContain('Move to line start');
    });
});
