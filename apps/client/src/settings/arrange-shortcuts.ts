import i18next from 'i18next';
import type { Command } from '@/commands/behavior';
import { commandKey, commandSpec } from '@/commands/registry';
import { commandArea, editorShortcutRows, isEditorCommand } from '@/settings/editor-shortcuts';
import {
    areaTitle,
    KEYBOARD_AREAS,
    NO_KEY,
    shellPlatform,
    shortcutGroups,
    type KeyboardArea,
    type ShortcutGroup,
    type ShortcutRow
} from '@/settings/shortcuts';
import { hasDefaultKey, isUnboundKeyRow, UNBOUND_KEY_ROWS } from '@/surface/default-keys';
import { overridesSnapshot, type OverrideSnapshot } from '@/surface/shortcut-overrides';

/*
 * Every category of the Keyboard pane: the shortcuts the handlers bind, the commands that carry one in the
 * category of their menu, and the editor's keymap. A command whose key the editor's keymap lists is not a
 * command row here, so nothing shows twice. A command row of a key a hand row already lists is that row.
 */
export function arrangeShortcuts(
    apple: boolean,
    commands: readonly Pick<Command, 'id' | 'label' | 'shortcut'>[],
    snapshot: OverrideSnapshot = overridesSnapshot(),
    shell: string | null = shellPlatform()
): ShortcutGroup[] {
    const rows = new Map<KeyboardArea, ShortcutRow[]>(KEYBOARD_AREAS.map((area) => [area, []]));
    const listed = new Set<string>();

    for (const group of shortcutGroups(apple, snapshot, shell)) {
        rows.get(group.id)!.push(...group.shortcuts);

        for (const row of group.shortcuts) {
            if (row.id !== undefined) {
                listed.add(row.id);
            }
        }
    }

    for (const command of commands) {
        // The rows that ship with no key come below, since the palette leaves out a row that cannot act now.
        if (command.shortcut === undefined || isUnboundKeyRow(command.id) || isEditorCommand(command.id) || listed.has(command.id)) {
            continue;
        }

        rows.get(commandArea(command.id))!.push({
            ...(hasDefaultKey(command.id) ? { id: command.id } : {}),
            keys: command.shortcut,
            label: command.label
        });
    }

    // Listed at any moment, key or none, so a person can give one a key with no chat open.
    for (const id of UNBOUND_KEY_ROWS) {
        rows.get(commandArea(id))!.push({
            id,
            keys: commandKey(id, snapshot) ?? NO_KEY,
            label: i18next.t(`shell:palette.commands.${commandSpec(id).key}`)
        });
    }

    for (const { area, row } of editorShortcutRows(apple, snapshot)) {
        rows.get(area)!.push(row);
    }

    return KEYBOARD_AREAS.map((area) => ({ id: area, title: areaTitle(area), shortcuts: rows.get(area)! }));
}
