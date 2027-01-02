import { describe, expect, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import { endpoint } from '../../testing/fake-link';
import { projectSummary } from '../../testing/project-fixtures';
import type { ProjectRow } from '../state/project-list';
import { moveTargetsOf } from './move-targets';

function summary(projectId: string, patch: Partial<ProjectSummary> = {}): ProjectSummary {
    return { ...projectSummary(projectId, projectId, `/repo/${projectId}`), ...patch };
}

const endpoints = [endpoint('a'), endpoint('b')];

function rows(endpointId: string, ...summaries: ProjectSummary[]): ProjectRow[] {
    return summaries.map((entry) => ({ endpointId, summary: entry }));
}

describe('where a chat can move without a dialog', () => {
    test('names the projects touched last, five at most', () => {
        const all = Array.from({ length: 7 }, (_, i) => summary(`p${i}`, { lastOpenedAt: i }));
        expect(moveTargetsOf(rows('a', ...all), endpoints, 'a').map((entry) => entry.projectId)).toEqual(['p6', 'p5', 'p4', 'p3', 'p2']);
    });

    test('leaves out the Chats project, a project whose folder is gone and the projects of another machine', () => {
        const list = [
            ...rows(
                'a',
                summary('chats', { scratch: true, lastOpenedAt: 9 }),
                summary('gone', { available: false, lastOpenedAt: 8 }),
                summary('kept', { lastOpenedAt: 1 })
            ),
            ...rows('b', summary('elsewhere', { lastOpenedAt: 7 }))
        ];
        expect(moveTargetsOf(list, endpoints, 'a').map((entry) => entry.projectId)).toEqual(['kept']);
    });

    test('puts a project that was just closed where its touch puts it', () => {
        const list = rows('a', summary('open', { lastOpenedAt: 5 }), summary('closed', { lastOpenedAt: 1, closedAt: 9 }));
        expect(moveTargetsOf(list, endpoints, 'a').map((entry) => entry.projectId)).toEqual(['closed', 'open']);
    });

    test('names nothing for a machine this client does not know', () => {
        expect(moveTargetsOf(rows('c', summary('p1')), endpoints, 'c')).toEqual([]);
    });
});
