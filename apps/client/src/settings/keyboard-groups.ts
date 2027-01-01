import i18next from 'i18next';
import { canRecord, canTakeScreenshots } from '@/capture/availability';
import type { Command } from '@/commands/behavior';
import { commandRows } from '@/commands/palette-rows';
import { commandKey, commandSpec } from '@/commands/registry';
import { canOpenWindows } from '@/project/windows';
import { arrangeShortcuts } from '@/settings/arrange-shortcuts';
import { shellPlatform, type ShortcutGroup } from '@/settings/shortcuts';
import { DEFAULT_KEYS } from '@/surface/default-keys';
import { overridesSnapshot, type OverrideSnapshot } from '@/surface/shortcut-overrides';

/* The rows a window without the shell for them never offers, whatever is on screen. */
const NEEDS_SHELL: Readonly<Record<string, () => boolean>> = {
    'window-new': () => canOpenWindows(),
    'capture-record': canRecord,
    'capture-screenshot': canTakeScreenshots
};

/*
 * The rows with a key of their own that the palette leaves out while they cannot act, such as those of a canvas while a
 * chat is in front: their keys stay a person's to change, to restore and to run into.
 */
function restingRows(offered: readonly Command[], snapshot: OverrideSnapshot): Pick<Command, 'id' | 'label' | 'shortcut'>[] {
    const present = new Set(offered.map((row) => row.id));

    return Object.keys(DEFAULT_KEYS)
        .filter((id) => !present.has(id) && commandSpec(id).palette && (NEEDS_SHELL[id]?.() ?? true))
        .map((id) => ({ id, label: i18next.t(`shell:palette.commands.${commandSpec(id).key}`), shortcut: commandKey(id, snapshot) }));
}

/* Every category of the Keyboard pane. The commands follow canvas state (layouts, locks), so read this when it is drawn. */
export function keyboardGroups(apple: boolean, snapshot: OverrideSnapshot = overridesSnapshot(), shell: string | null = shellPlatform()): ShortcutGroup[] {
    const offered = commandRows();

    return arrangeShortcuts(apple, [...offered, ...restingRows(offered, snapshot)], snapshot, shell);
}
