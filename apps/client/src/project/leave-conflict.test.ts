import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { ProjectDocument } from '@ruimte/contracts';
import { useProject } from '@/state/project';
import { showProject } from '../../testing/show-project';
import { confirmLeavingConflict, useLeaveConflict } from './leave-conflict';

const conflict: ProjectDocument = { version: 3, rev: 9, name: 'p', color: '#000', views: [] };

afterEach(() => {
    useProject.getState().setConflict(null);
    useLeaveConflict.setState({ answer: null });
    showProject(null);
});

describe('leaving a project', () => {
    test('asks nothing without an open conflict', async () => {
        expect((await confirmLeavingConflict())?.dropsConflict()).toBe(false);
        expect(useLeaveConflict.getState().answer).toBeNull();
    });

    test('with an open conflict waits for the person, and closes the question on the answer', async () => {
        useProject.getState().setConflict(conflict);
        const leaving = confirmLeavingConflict();
        expect(useLeaveConflict.getState().answer).not.toBeNull();

        useLeaveConflict.getState().answer!(true);
        expect((await leaving)?.dropsConflict()).toBe(true);
        expect(useLeaveConflict.getState().answer).toBeNull();
    });

    test('a second question stays for the first', async () => {
        useProject.getState().setConflict(conflict);
        const first = confirmLeavingConflict();
        const second = confirmLeavingConflict();

        expect(await first).toBeNull();
        useLeaveConflict.getState().answer!(false);
        expect(await second).toBeNull();
    });

    test('follows the conflict no longer once the person stays', async () => {
        useProject.getState().setConflict(conflict);
        const stop = mock();
        const subscribe = spyOn(useProject, 'subscribe').mockReturnValue(stop);
        const staying = confirmLeavingConflict();
        useLeaveConflict.getState().answer!(false);
        await staying;
        subscribe.mockRestore();

        expect(stop).toHaveBeenCalledTimes(1);
    });

    test('the answer holds while the file moves on under the conflict, and not for the next one', async () => {
        useProject.getState().setConflict(conflict);
        const leaving = confirmLeavingConflict();
        useLeaveConflict.getState().answer!(true);
        const answer = await leaving;

        useProject.getState().setConflict({ ...conflict, rev: 10 });
        expect(answer?.dropsConflict()).toBe(true);

        useProject.getState().setConflict(null);
        useProject.getState().setConflict({ ...conflict, rev: 11 });
        expect(answer?.dropsConflict()).toBe(false);
    });

    test('the answer is about the project it was asked in, also when the next one opens on a conflict of its own', async () => {
        showProject('a');
        useProject.setState({ conflict });
        const leaving = confirmLeavingConflict();
        useLeaveConflict.getState().answer!(true);
        const answer = await leaving;

        useProject.setState({ current: { ...useProject.getState().current!, projectId: 'b' } });
        expect(answer?.dropsConflict()).toBe(false);
    });

    test('a conflict that comes up after nothing was asked is not covered', async () => {
        const answer = await confirmLeavingConflict();
        useProject.getState().setConflict(conflict);
        expect(answer?.dropsConflict()).toBe(false);
    });
});
