import { afterEach, expect, test } from 'bun:test';
import i18next from 'i18next';
import { storeEntryHere } from '@/extensions/manifest-words';
import type { ExtensionStoreEntry } from '@/extensions/store';

const ENTRY = {
    id: 'acme.notes',
    name: 'Notes',
    version: '1.0.0',
    description: 'Lists your notes.',
    permissions: { 'files.read': 'Reads your notes', storage: 'Keeps the order' },
    words: { nl: { description: 'Toont je notities.', permissions: { 'files.read': 'Leest je notities', 'chats.read': 'Leest je chats' } } }
} as unknown as ExtensionStoreEntry;

afterEach(async () => {
    await i18next.changeLanguage('en');
});

test('a row of the store reads in the language of the person, and never names a permission the extension does not ask for', async () => {
    await i18next.changeLanguage('nl');

    const { description, permissions } = storeEntryHere(ENTRY);

    expect(description).toBe('Toont je notities.');
    expect(permissions).toEqual({ 'files.read': 'Leest je notities', storage: 'Keeps the order' });
});

test('a row without words in the language says what its manifest says', async () => {
    await i18next.changeLanguage('en');

    expect(storeEntryHere(ENTRY).description).toBe('Lists your notes.');
});
