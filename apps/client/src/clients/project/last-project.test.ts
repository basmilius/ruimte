import { expect, test } from 'bun:test';
import { memoryStorage } from '../../../testing/memory-storage';
import { readLastProject, rememberProject } from './last-project';

test('a full storage keeps the last project as it was, and does not stop the project that closes', () => {
    const storage = memoryStorage();
    rememberProject('vps', 'project', storage);
    storage.setItem = () => {
        throw new DOMException('Full', 'QuotaExceededError');
    };

    rememberProject('vps', null, storage);

    expect(readLastProject(storage)).toEqual({ endpointId: 'vps', projectId: 'project' });
});
