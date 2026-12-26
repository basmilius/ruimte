import { describe, expect, test } from 'bun:test';
import { shortcut } from '@adecore/ui';
import { DEFAULT_KEYS } from '@/surface/default-keys';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { keyboardGroups } from './keyboard-groups';
import { NO_KEY } from './shortcuts';

// The workspace's behaviors, as they stand with no chat open and so no row of a chat on offer.
installWorkspaceRegistries();

describe('keyboardGroups with no chat open', () => {
    const rows = keyboardGroups(true).flatMap((group) => group.shortcuts);

    test('lists the turn rows with no key, so a person can bind them', () => {
        expect(rows.filter((row) => row.id === 'chat-turn-previous' || row.id === 'chat-turn-next')).toEqual([
            { id: 'chat-turn-previous', keys: NO_KEY, label: 'Previous turn' },
            { id: 'chat-turn-next', keys: NO_KEY, label: 'Next turn' }
        ]);
    });

    test('lists the rows of a canvas with no canvas in front, on the key a person gave them', () => {
        const chord = shortcut('Mod+Alt+Y');
        const rebound = keyboardGroups(true, { keys: new Map([['add-terminal', chord]]) }).flatMap((group) => group.shortcuts);

        expect(rebound.filter((row) => row.id === 'add-terminal')).toEqual([{ id: 'add-terminal', keys: chord, label: 'New terminal' }]);
        expect(rows.find((row) => row.id === 'camera-back')?.keys).toEqual(DEFAULT_KEYS['camera-back']);
    });

    test('leaves out what only the desktop app does while there is none', () => {
        expect(rows.map((row) => row.id)).not.toContain('window-new');
    });
});
