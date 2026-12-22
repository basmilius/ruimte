import '../../../apps/client/testing/pets-load';
import { describe, expect, test } from 'bun:test';
import english from '../locales/en.json';
import dutch from '../locales/nl.json';
import { petSettingsFrom } from './pet-settings';

describe('pets', () => {
    test.each([
        ['pets', false],
        ['petsVisitor', true],
        ['petsInViews', true],
        ['petsSubagents', true]
    ] as const)('read %s as its default %p unless a stored boolean says otherwise', (key, fallback) => {
        expect(petSettingsFrom({})[key]).toBe(fallback);
        expect(petSettingsFrom({ [key]: !fallback })[key]).toBe(!fallback);
        expect(petSettingsFrom({ [key]: 'no' as unknown as boolean })[key]).toBe(fallback);
    });

    test.each([
        ['petsBeam', 'gather', 'portal'],
        ['petsPlace', 'nodes', 'screen']
    ] as const)('read %s as %p unless a stored choice it knows says otherwise', (key, fallback, other) => {
        expect(petSettingsFrom({})[key]).toBe(fallback);
        expect(petSettingsFrom({ [key]: other })[key]).toBe(other);
        expect(petSettingsFrom({ [key]: 'warp' as never })[key]).toBe(fallback);
    });

    test('start as the buddies and keep the sets a person picked, custom ones for the pets to look up', () => {
        expect(petSettingsFrom({}).petsSets).toEqual(['buddies']);
        expect(petSettingsFrom({ petsSets: ['animals', 'custom:abc'] }).petsSets).toEqual(['animals', 'custom:abc']);
        expect(petSettingsFrom({ petsSets: ['animals', 'animals', '', 3 as unknown as string] }).petsSets).toEqual(['animals']);
        expect(petSettingsFrom({ petsSets: [] }).petsSets).toEqual(['buddies']);
        expect(petSettingsFrom({ petsSets: 'animals' as unknown as string[] }).petsSets).toEqual(['buddies']);
    });

    test('keep a hand-edited list of sets small', () => {
        const many = Array.from({ length: 1000 }, (_, i) => `custom:${i}`);
        expect(petSettingsFrom({ petsSets: many }).petsSets).toHaveLength(32);
        expect(petSettingsFrom({ petsSets: [`custom:${'x'.repeat(100)}`, 'animals'] }).petsSets).toEqual(['animals']);
    });

    test('take the one choice of a client from before sets could be combined as a set of one', () => {
        const legacy = (petsSprite: unknown) => petSettingsFrom({ petsSprite } as Parameters<typeof petSettingsFrom>[0]).petsSets;
        expect(legacy('animals')).toEqual(['animals']);
        expect(legacy('custom:abc')).toEqual(['custom:abc']);
        expect(legacy('')).toEqual(['buddies']);
        expect(legacy(3)).toEqual(['buddies']);
        // Once sets are stored, they are what counts.
        expect(petSettingsFrom({ petsSets: ['buddies', 'animals'], petsSprite: 'custom:abc' } as Parameters<typeof petSettingsFrom>[0]).petsSets).toEqual([
            'buddies',
            'animals'
        ]);
    });

    test('keep the figure given to each CLI, and leave out what is no name of a set', () => {
        expect(petSettingsFrom({}).petsByAgent).toEqual({});
        expect(petSettingsFrom({ petsByAgent: { claude: 'custom:tabby', codex: 'animals' } }).petsByAgent).toEqual({
            claude: 'custom:tabby',
            codex: 'animals'
        });
        expect(petSettingsFrom({ petsByAgent: { claude: 3, codex: '', '': 'animals' } as unknown as Record<string, string> }).petsByAgent).toEqual({});
        expect(petSettingsFrom({ petsByAgent: ['animals'] as unknown as Record<string, string> }).petsByAgent).toEqual({});
    });
});

describe('the words of the pets', () => {
    function keysOf(words: object, prefix = ''): string[] {
        return Object.entries(words).flatMap(([key, value]) =>
            typeof value === 'object' && value !== null ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`]
        );
    }

    test('hold the same keys in English and Dutch', () => {
        // The English words of the manifest stand in manifest.json itself.
        const inDutch = keysOf(dutch).filter((key) => !key.startsWith('manifest.'));

        expect(inDutch.toSorted()).toEqual(keysOf(english).toSorted());
    });
});
