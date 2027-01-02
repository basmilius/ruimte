import { describe, expect, test } from 'bun:test';
import {
    EXTENSION_STORAGE_MAX_BYTES,
    extensionKeysIn,
    machineSettingKey,
    nodeDataVersion,
    projectKeyPrefix,
    projectSettingKey,
    storageKeyProblem,
    storedTextProblem
} from './extension-storage.ts';

describe('the keys an extension keeps on a machine', () => {
    test('stay where they were written before, for a project and its settings', () => {
        expect(projectSettingKey('project-1', 'service')).toBe('project:project-1:setting.service');
        expect(`${projectKeyPrefix('project-1')}drafts`).toBe('project:project-1:drafts');
    });

    test('are listed per scope, without a setting or the keys of another project', () => {
        const kept = [
            'drafts',
            'archive',
            machineSettingKey('at'),
            projectSettingKey('p1', 'service'),
            `${projectKeyPrefix('p1')}open`,
            `${projectKeyPrefix('p10')}other`
        ];

        expect(extensionKeysIn(kept, null)).toEqual(['archive', 'drafts']);
        expect(extensionKeysIn(kept, 'p1')).toEqual(['open']);
    });

    test('are refused where they would read as one Ruimte keeps', () => {
        expect(storageKeyProblem('storage.machine.set', 'drafts')).toBeNull();

        for (const key of ['', 4, 'project:p1:open', 'setting:at', 'setting.at', 'x'.repeat(257)]) {
            expect(storageKeyProblem('storage.machine.set', key)).toContain('storage.machine.set');
        }
    });

    test('count as bytes against what one extension keeps, not as characters', () => {
        const half = 'é'.repeat(EXTENSION_STORAGE_MAX_BYTES / 2);

        expect(storedTextProblem(half)).toBeNull();
        expect(storedTextProblem(`${half}é`)).toContain('32 MB');
    });
});

describe('the version of the data of a node', () => {
    test('follows what the data says, not the order of its keys', () => {
        const version = nodeDataVersion({ count: 1, by: { a: 1, b: [2, 3] } });

        expect(nodeDataVersion({ by: { b: [2, 3], a: 1 }, count: 1 })).toBe(version);
        expect(nodeDataVersion({ count: 2, by: { a: 1, b: [2, 3] } })).not.toBe(version);
        expect(nodeDataVersion({ count: 1, by: { a: 1, b: [3, 2] } })).not.toBe(version);
    });

    test('is one for a node without data, however it lacks them', () => {
        expect(nodeDataVersion(undefined)).toBe(nodeDataVersion(null));
    });
});
