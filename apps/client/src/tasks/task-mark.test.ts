import { describe, expect, test } from 'bun:test';
import { taskOf } from '../../testing/task';
import { showsTaskMark } from './task-mark';

describe('showsTaskMark', () => {
    test('a working agent hides the mark of its task, whatever state the task is in', () => {
        expect(showsTaskMark(taskOf('task'), 'turn', false)).toBe(false);
        expect(showsTaskMark(taskOf('task', { status: 'done' }), 'turn', false)).toBe(false);
        expect(showsTaskMark(taskOf('task', { status: 'failed' }), 'delegating', false)).toBe(false);
    });

    test('a done task beside the unseen check leaves the check to say it once, a failed one still shows since it says more', () => {
        expect(showsTaskMark(taskOf('task', { status: 'done' }), null, true)).toBe(false);
        expect(showsTaskMark(taskOf('task', { status: 'done' }), null, false)).toBe(true);
        expect(showsTaskMark(taskOf('task', { status: 'failed' }), null, true)).toBe(true);
    });

    test('a row that cannot tell whether its agent works keeps the mark', () => {
        expect(showsTaskMark(taskOf('task'), undefined, false)).toBe(true);
    });
});
