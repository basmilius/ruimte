import { describe, expect, test } from 'bun:test';
import type { Dispatcher, UsageCount } from '../dispatcher.ts';
import { databaseArea } from './database.ts';
import { fsArea } from './fs.ts';
import { gitArea } from './git.ts';
import { gitDepsWith } from './test-helpers.ts';

/* What each request declares it counts, read from the registration itself without answering anything. */
function declaredCounts(): (type: string, payload?: unknown) => readonly UsageCount[] {
    const declared = new Map<string, unknown>();
    const recorder = {
        register: (type: string, _handler: unknown, options?: { count?: unknown }) => void declared.set(type, options?.count)
    } as unknown as Dispatcher;
    const unused = {} as never;
    for (const area of [
        databaseArea({ service: unused, connections: unused, agents: unused, changes: unused, sql: unused }),
        fsArea({ watcher: unused, grep: unused, boundaryOf: unused, machineHome: unused, language: unused, timers: unused }),
        gitArea(gitDepsWith())
    ]) {
        area.handlers?.(recorder);
    }

    return (type, payload) => {
        const count = declared.get(type);

        return typeof count === 'function' ? (count(payload) as readonly UsageCount[]) : ((count as readonly UsageCount[] | undefined) ?? []);
    };
}

describe('what a request counts once it was answered', () => {
    const counts = declaredCounts();

    test('a git action counts what it did, and one that only fetches, checks out or branches counts nothing', () => {
        expect(counts('git.action', { kind: 'commit-push' })).toEqual(['git.commits', 'git.pushes']);
        expect(counts('git.action', { kind: 'checkout' })).toEqual([]);
    });

    test('a database request counts a query only when it executes one', () => {
        expect(counts('database.request', { id: 'd1', method: 'execute' })).toEqual(['actions.database', 'database.queries']);
        expect(counts('database.request', { id: 'd2', method: 'tables' })).toEqual(['actions.database']);
        expect(counts('database.request', 'not an object')).toEqual(['actions.database']);
    });

    test('a file read counts once per file a day, however often a client reads it again', () => {
        expect(counts('fs.read', { path: '/work/a.ts' })).toEqual([{ counter: 'files.opened', once: '/work/a.ts' }]);
    });
});
