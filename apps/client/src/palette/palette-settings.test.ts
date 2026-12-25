import { describe, expect, test } from 'bun:test';
import { searchSettings } from '@/settings/search';
import { useUi } from '@/state/ui';
import { namesSetting, orderBelowJumps, settingsEntries } from './palette-settings';

describe('settings in the palette', () => {
    test('a row opens the dialog on its pane with the row as target', () => {
        const [entry] = settingsEntries(searchSettings('accent'));
        expect(entry).toMatchObject({ id: 'setting-appearance-appearance.accent', hint: 'Appearance' });
        entry!.run();
        expect(useUi.getState().settings).toMatchObject({ open: true, section: 'appearance', target: 'appearance.accent' });
    });

    test('a pane opens without a target and hints with its description', () => {
        useUi.getState().setSettings({ target: 'appearance.accent' });
        const entry = settingsEntries(searchSettings('dictation')).find((candidate) => candidate.id === 'setting-voice-pane');
        expect(entry).toMatchObject({ hint: 'Microphone, dictation and Voice Control.' });
        entry!.run();
        expect(useUi.getState().settings).toMatchObject({ open: true, section: 'voice', target: null });
    });

    test("a query that starts a setting's label puts settings above the loose matches", () => {
        expect(namesSetting('  ACC', settingsEntries(searchSettings('accent')))).toBe(true);
        expect(namesSetting('zzzz', settingsEntries(searchSettings('accent')))).toBe(false);
    });

    test('a query without the accents of a label still names the setting', () => {
        const setting = { ...settingsEntries(searchSettings('accent'))[0]!, label: 'Één venster' };
        expect(namesSetting('een v', [setting])).toBe(true);
        expect(namesSetting('venster', [setting])).toBe(false);
    });

    test('projects rank above a setting the query names, which ranks above files', () => {
        const parts = { settings: ['setting'], files: ['file'], rest: ['project'] };
        expect(orderBelowJumps({ named: true, ...parts })).toEqual(['project', 'setting', 'file']);
        expect(orderBelowJumps({ named: false, ...parts })).toEqual(['file', 'project', 'setting']);
    });
});
