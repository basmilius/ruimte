import { beforeEach, describe, expect, test } from 'bun:test';
import { taskOf } from '../../testing/task';
import { childTask, edgeTask, useTasks } from './tasks';

beforeEach(() => {
    useTasks.setState({ byEndpoint: {} });
});

describe('tasks', () => {
    test('a project answer replaces that project only, and an event lands on top of it', () => {
        const store = useTasks.getState();
        store.setProjectTasks('local', 'project', [taskOf('a'), taskOf('b', { projectId: 'other' })]);
        store.setProjectTasks('local', 'project', [taskOf('c')]);
        expect(Object.keys(useTasks.getState().byEndpoint.local ?? {}).sort()).toEqual(['b', 'c']);
        store.putTask('local', taskOf('c', { status: 'done' }));
        expect(useTasks.getState().byEndpoint.local?.c?.status).toBe('done');
        store.forget('local');
        expect(useTasks.getState().byEndpoint).toEqual({});
    });

    test('a node and a line show the newest task that is theirs', () => {
        const tasks = {
            old: taskOf('old', { createdAt: 1, status: 'done' }),
            fresh: taskOf('fresh', { createdAt: 5 }),
            elsewhere: taskOf('elsewhere', { createdAt: 9, parentId: 'other', childId: 'third' })
        };
        expect(childTask(tasks, 'helper')?.id).toBe('fresh');
        expect(edgeTask(tasks, 'lead', 'helper')?.id).toBe('fresh');
        expect(edgeTask(tasks, 'helper', 'lead')).toBeNull();
        expect(childTask(undefined, 'helper')).toBeNull();
    });

    test('a node whose task settled shows the one it is given next, also when both were given in the same millisecond', () => {
        const store = useTasks.getState();
        store.setProjectTasks('local', 'project', [taskOf('first', { status: 'done', settledAt: 1 })]);
        store.putTask('local', taskOf('second'));
        expect(childTask(useTasks.getState().byEndpoint.local, 'helper')?.id).toBe('second');
        // The first one settling again, as an event late for it, does not take the mark back.
        store.putTask('local', taskOf('first', { status: 'done', settledAt: 2 }));
        expect(childTask(useTasks.getState().byEndpoint.local, 'helper')?.id).toBe('second');
    });
});
