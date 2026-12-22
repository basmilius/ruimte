import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VoicePreferences } from '@ruimte/contracts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import type { SessionEvent } from '../wire.ts';
import { VoicePreferencesStore } from './preferences-store.ts';

let home: string;

const newHome = tempHomes('ruimte-voice-preferences-');

beforeEach(async () => {
    home = await newHome();
});

describe('the preferences of Voice on the machine', () => {
    test('start empty, and a set is written whole beside the key and read again by the next daemon', async () => {
        const store = new VoicePreferencesStore(home);
        expect(store.get()).toBeNull();
        const chosen: VoicePreferences = { language: 'nl', voice: 'cedar', speechEagerness: 'low' };
        expect(store.set(chosen)).toEqual(chosen);
        expect(JSON.parse(await readFile(join(home, 'voice', 'preferences.json'), 'utf8'))).toEqual(chosen);
        if (process.platform !== 'win32') {
            expect((await stat(join(home, 'voice'))).mode & 0o777).toBe(0o700);
        }
        expect(new VoicePreferencesStore(home).get()).toEqual(chosen);
    });

    test('a file from before speech eagerness reads as medium, and a set from an older client keeps the stored one', async () => {
        await mkdir(join(home, 'voice'), { recursive: true });
        await writeFile(join(home, 'voice', 'preferences.json'), JSON.stringify({ language: 'nl', voice: 'cedar' }));
        const store = new VoicePreferencesStore(home);
        expect(store.get()).toEqual({ language: 'nl', voice: 'cedar', speechEagerness: 'medium' });
        store.set({ language: 'nl', voice: 'cedar', speechEagerness: 'high' });
        expect(store.set({ language: 'de', voice: 'marin' })).toEqual({ language: 'de', voice: 'marin', speechEagerness: 'high' });
    });

    test('a file that will not read counts as none', async () => {
        await mkdir(join(home, 'voice'), { recursive: true });
        await writeFile(join(home, 'voice', 'preferences.json'), JSON.stringify({ language: 'klingon', voice: 'marin' }));
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            expect(new VoicePreferencesStore(home).get()).toBeNull();
        } finally {
            warn.mockRestore();
        }
    });

    test('every subscribed client hears a change, and one that left hears nothing', () => {
        const store = new VoicePreferencesStore();
        const phone: SessionEvent[] = [];
        const desktop: SessionEvent[] = [];
        store.subscribe('phone', (event) => phone.push(event));
        const leave = store.subscribe('desktop', (event) => desktop.push(event));
        store.set({ language: 'de', voice: 'marin' });
        leave();
        store.set({ language: 'en', voice: 'cedar' });
        expect(phone).toEqual([
            { event: 'voice.preferences', payload: { preferences: { language: 'de', voice: 'marin', speechEagerness: 'medium' } } },
            { event: 'voice.preferences', payload: { preferences: { language: 'en', voice: 'cedar', speechEagerness: 'medium' } } }
        ]);
        expect(desktop).toEqual([{ event: 'voice.preferences', payload: { preferences: { language: 'de', voice: 'marin', speechEagerness: 'medium' } } }]);
    });
});
