import { matchesShortcut, type KeyLike, type Shortcut } from '@adecore/ui';
import { shortcutProblem } from '@ruimte/contracts';
import { runAction } from '@/extensions/action-runs';
import { baseContext, nodeInfoOf } from '@/extensions/slots';
import { focusedCanvas } from '@/state/canvas';
import { useContributions, type SlotEntry } from '@/state/extension-registry';

const MODIFIERS = new Set(['mod', 'shift', 'alt']);

/* Refuses what the rule of every shortcut refuses: a key on its own. */
export function assertShortcut(shortcut: string): void {
    const problem = shortcutProblem(shortcut);

    if (problem !== null) {
        throw new Error(problem);
    }
}

/* An extension writes its key in any case, `enter` as well as `Enter`, so it takes the spelling of `other`, the key it is held against. */
export function extensionShortcut(written: string, other: string): Shortcut {
    const parts = written.toLowerCase().split('+');
    const key = parts.find((part) => !MODIFIERS.has(part)) ?? '';

    return {
        mod: parts.includes('mod'),
        ctrl: false,
        meta: false,
        alt: parts.includes('alt'),
        shift: parts.includes('shift'),
        key: other.toLowerCase() === key ? other : key.toUpperCase()
    };
}

export function matchesExtensionShortcut(shortcut: string, event: KeyLike, apple: boolean): boolean {
    return matchesShortcut(extensionShortcut(shortcut, event.key), event, apple);
}

/* Asked by the app's one listener, so a key an extension took is that listener's to swallow. */
export function runActionShortcut(event: KeyboardEvent, apple: boolean): boolean {
    const entry = useContributions
        .getState()
        .slotEntries.find((each: SlotEntry) => each.shortcut !== undefined && matchesExtensionShortcut(each.shortcut, event, apple));

    if (entry === undefined) {
        return false;
    }

    event.preventDefault();
    void runAction(entry, { ...baseContext(), nodes: focusedCanvas().getState().selection.map(nodeInfoOf) }, 'shortcut');

    return true;
}
