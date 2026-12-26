import { expect, test } from 'bun:test';
import { memoryStorage } from '../../testing/memory-storage';
import { projectSummary } from '../../testing/project-fixtures';
import { fakeStorageTarget } from '../../testing/storage-target';
import { followReopenedProjects, forgetClosedProject, rememberClosedProject, withClientClosedProject } from './closed-projects';

const summary = { ...projectSummary('project', 'Project', '/repo'), lastOpenedAt: 10 };

test('an offline close survives fresh daemon lists until this client opens the project again', () => {
    const storage = memoryStorage(new Map());
    rememberClosedProject('vps', 'project', storage, 20);
    expect(withClientClosedProject('vps', summary, storage).closedAt).toBe(20);
    expect(withClientClosedProject('other', summary, storage).closedAt).toBeNull();
    expect(withClientClosedProject('vps', { ...summary, lastOpenedAt: 30 }, storage).closedAt).toBe(20);
    forgetClosedProject('vps', 'project', storage);
    expect(withClientClosedProject('vps', summary, storage).closedAt).toBeNull();
});

test('another window that opens a closed project tells this one which machine to ask again', () => {
    const otherWindows = fakeStorageTarget();
    const reopened: string[] = [];
    const stop = followReopenedProjects((endpointId) => reopened.push(endpointId), otherWindows.target);

    otherWindows.write('ruimte.closedProject.["vps","project"]', '20');
    otherWindows.write('ruimte.theme');
    otherWindows.write(null);
    otherWindows.write('ruimte.closedProject.["vps","project"]');
    stop();
    otherWindows.write('ruimte.closedProject.["local","other"]');

    expect(reopened).toEqual(['vps']);
});
