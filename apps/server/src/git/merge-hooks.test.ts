import { describe, expect, test } from 'bun:test';
import { configuredHooks, mergeHookEvents } from './merge-hooks.ts';

describe('mergeHookEvents', () => {
    test('a merge commit fires the merge and message hooks in the target, and the commit hooks only for loose work', () => {
        expect(mergeHookEvents('merge', false)).toEqual({
            worktree: [],
            target: ['pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-merge', 'reference-transaction', 'post-index-change']
        });
        expect(mergeHookEvents('merge', true).worktree).toEqual([
            'pre-commit',
            'prepare-commit-msg',
            'commit-msg',
            'post-commit',
            'reference-transaction',
            'post-index-change'
        ]);
    });

    test('a squash fires post-merge and the commit of the squash in the target', () => {
        expect(mergeHookEvents('squash', false).target).toEqual([
            'post-merge',
            'pre-commit',
            'prepare-commit-msg',
            'commit-msg',
            'post-commit',
            'reference-transaction',
            'post-index-change'
        ]);
    });

    test('a rebase fires its hooks in the worktree and a fast-forward in the target', () => {
        expect(mergeHookEvents('rebase', false)).toEqual({
            worktree: ['pre-rebase', 'post-checkout', 'prepare-commit-msg', 'post-commit', 'post-rewrite', 'reference-transaction', 'post-index-change'],
            target: ['post-merge', 'reference-transaction', 'post-index-change']
        });
    });
});

describe('configuredHooks', () => {
    test('reads each hook of the configuration with its events, the last command and whether it is on', () => {
        const output = [
            'hook.lint.command\nnpx lint --fix',
            'hook.lint.event\npre-commit',
            'hook.lint.event\npost-merge',
            'hook.lint.command\nnpx lint',
            'hook.team.v2.command\n./notify.sh',
            'hook.team.v2.event\npost-merge',
            'hook.off.command\nrm -rf build',
            'hook.off.event\npost-merge',
            'hook.off.enabled\nfalse',
            ''
        ].join('\0');

        expect([...configuredHooks(output)]).toEqual([
            ['lint', { command: 'npx lint', events: ['pre-commit', 'post-merge'], enabled: true }],
            ['team.v2', { command: './notify.sh', events: ['post-merge'], enabled: true }],
            ['off', { command: 'rm -rf build', events: ['post-merge'], enabled: false }]
        ]);
    });

    test('no configuration reads as no hooks', () => {
        expect(configuredHooks('').size).toBe(0);
    });
});
