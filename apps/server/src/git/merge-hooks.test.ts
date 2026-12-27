import { describe, expect, test } from 'bun:test';
import { configuredHooks } from './merge-hooks.ts';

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
