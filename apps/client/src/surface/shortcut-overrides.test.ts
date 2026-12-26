import { afterEach, describe, expect, test } from 'bun:test';
import { KEYMAP_IDS } from '@adecore/editor/keymap';
import { shortcut, shortcutText, type Shortcut } from '@adecore/ui';
import { DEFAULT_KEYS } from '@/surface/default-keys';
import {
    createShortcutOverrides,
    currentEditorKeymap,
    isRebound,
    keyIn,
    keyOf,
    overridesSnapshot,
    rebind,
    removeOverrideOf,
    SHORTCUT_OVERRIDES_KEY
} from '@/surface/shortcut-overrides';
import { memoryStorage } from '../../testing/memory-storage';

function storedOverrides(initial?: unknown) {
    const storage = memoryStorage();

    if (initial !== undefined) {
        storage.setItem(SHORTCUT_OVERRIDES_KEY, typeof initial === 'string' ? initial : JSON.stringify(initial));
    }

    return storage;
}

function writtenBy(storage: ReturnType<typeof storedOverrides>): Record<string, unknown> {
    return JSON.parse(storage.values.get(SHORTCUT_OVERRIDES_KEY) ?? '{}') as Record<string, unknown>;
}

function textOf(found: Shortcut | undefined): string | undefined {
    return found === undefined ? undefined : shortcutText(found);
}

describe('the stored overrides', () => {
    test('read the entries that parse and ignore the rest', () => {
        const storage = storedOverrides({ palette: 'Mod+Shift+K', find: 'Mod+Bogus', fit: 5, 'split-right': 'Mod', 'view-new': '' });
        const { snapshot } = createShortcutOverrides(() => storage);

        expect([...snapshot().keys.keys()]).toEqual(['palette']);
        expect(textOf(snapshot().keys.get('palette'))).toBe('Mod+Shift+K');
    });

    test('keep an entry they ignore, and an id this release does not know, through a write', () => {
        const storage = storedOverrides({ find: 'Mod+Bogus', 'a-future-row': 'Mod+9', fit: 5 });
        const overrides = createShortcutOverrides(() => storage);

        overrides.set('palette', shortcut('Mod+Shift+K'));
        overrides.remove('palette');
        overrides.set('sidebar', shortcut('Mod+Alt+K'));

        expect(writtenBy(storage)).toEqual({ find: 'Mod+Bogus', 'a-future-row': 'Mod+9', fit: 5, sidebar: 'Mod+Alt+K' });
    });

    test('start empty over a storage that is missing, broken or not a map', () => {
        for (const storage of [storedOverrides(), storedOverrides('{nope'), storedOverrides('[1,2]')]) {
            expect(createShortcutOverrides(() => storage).snapshot().keys.size).toBe(0);
        }

        expect(createShortcutOverrides(() => null).snapshot().keys.size).toBe(0);
    });

    test('keep a change for the session when the storage refuses it', () => {
        const refusing = {
            getItem: () => null,
            setItem: () => {
                throw new Error('full');
            },
            removeItem: () => undefined
        };
        const overrides = createShortcutOverrides(() => refusing);

        overrides.set('palette', shortcut('Mod+Shift+K'));

        expect(textOf(overrides.snapshot().keys.get('palette'))).toBe('Mod+Shift+K');
    });

    test('restore only the ids they are given', () => {
        const storage = storedOverrides({ palette: 'Mod+Shift+K', find: 'Mod+Alt+K', 'a-future-row': 'Mod+9' });
        const overrides = createShortcutOverrides(() => storage);

        overrides.removeMany(['palette', 'find']);

        expect(writtenBy(storage)).toEqual({ 'a-future-row': 'Mod+9' });
    });

    test('tell a listener about a change, hand it a new snapshot, and stop at unsubscribe', () => {
        const overrides = createShortcutOverrides(() => storedOverrides());
        const before = overrides.snapshot();
        let heard = 0;
        const stop = overrides.subscribe(() => heard++);

        overrides.set('palette', shortcut('Mod+Shift+K'));
        expect(heard).toBe(1);
        expect(overrides.snapshot()).not.toBe(before);

        overrides.removeMany(['unknown']);
        expect(heard).toBe(1);

        stop();
        overrides.remove('palette');
        expect(heard).toBe(1);
    });

    test('follow a write of another window when told to read again', () => {
        const storage = storedOverrides();
        const overrides = createShortcutOverrides(() => storage);
        let heard = 0;
        overrides.subscribe(() => heard++);

        storage.setItem(SHORTCUT_OVERRIDES_KEY, JSON.stringify({ palette: 'Mod+Shift+K' }));
        overrides.reload();

        expect(textOf(overrides.snapshot().keys.get('palette'))).toBe('Mod+Shift+K');
        expect(heard).toBe(1);
    });
});

describe('the key of a row', () => {
    test('is the override of a command row and of a key of the editor', () => {
        const { snapshot } = createShortcutOverrides(() => storedOverrides({ palette: 'Mod+Shift+K', goToSymbol: 'Mod+Alt+Y' }));

        expect(textOf(keyIn(snapshot(), 'palette'))).toBe('Mod+Shift+K');
        expect(textOf(keyIn(snapshot(), 'goToSymbol'))).toBe('Mod+Alt+Y');
        expect(textOf(keyIn(snapshot(), 'find'))).toBe('Mod+F');
    });

    test('is the keymap of the editor with its overrides, on every platform', () => {
        const { snapshot } = createShortcutOverrides(() => storedOverrides({ goToSymbol: 'Mod+Alt+Y', palette: 'Mod+Shift+K' }));
        const keymap = currentEditorKeymap(snapshot());

        expect(keymap.goToSymbol).toMatchObject({ mac: 'Mod+Alt+Y', other: 'Mod+Alt+Y' });
        expect(keymap.selectionToChat.mac).toBe('Mod+Alt+K');
        expect(currentEditorKeymap(snapshot())).toBe(keymap);
    });

    test('has no id that is both a command row and a key of the editor', () => {
        const keymapIds = new Set<string>(KEYMAP_IDS);

        expect(Object.keys(DEFAULT_KEYS).filter((id) => keymapIds.has(id))).toEqual([]);
    });
});

describe('a rebind of the app', () => {
    afterEach(() => {
        removeOverrideOf(['palette', 'goToSymbol']);
    });

    test('is the key of its row at once, and the default again when the default is recorded', () => {
        rebind('palette', shortcut('Mod+Alt+Y'));
        expect(textOf(keyOf('palette'))).toBe('Mod+Alt+Y');
        expect(isRebound(overridesSnapshot(), 'palette')).toBe(true);

        rebind('palette', shortcut('Mod+K'));
        expect(keyOf('palette')).toBe(DEFAULT_KEYS.palette);
        expect(isRebound(overridesSnapshot(), 'palette')).toBe(false);
    });

    test('reaches the keymap an open editor reads on every key press', () => {
        const before = currentEditorKeymap();

        rebind('goToSymbol', shortcut('Mod+Alt+Y'));

        expect(currentEditorKeymap().goToSymbol).toMatchObject({ mac: 'Mod+Alt+Y', other: 'Mod+Alt+Y' });
        expect(currentEditorKeymap()).not.toBe(before);
        expect(before.goToSymbol.mac).not.toBe('Mod+Alt+Y');
    });
});
