import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeProjectSlug } from '@adecore/agents/chat';
import { defaultClaudeMemoryFolder } from './claude-memory.ts';

let root: string;
let config: string;
let env: Record<string, string>;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-claude-memory-')));
    config = join(root, '.claude');
    env = { HOME: root };
    await mkdir(config);
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

async function folder(...parts: string[]): Promise<string> {
    const path = join(root, ...parts);
    await mkdir(path, { recursive: true });

    return path;
}

function memoryOf(path: string): string {
    return join(config, 'projects', claudeProjectSlug(path), 'memory');
}

/* Folder names Claude Code 2.1.354 gave these paths, read from what it says at its start. */
describe('the name Claude Code gives a folder', () => {
    const named = (path: string): string => join(config, 'projects', path, 'memory');

    test('has a dash for everything that is no letter or digit, an accent composed first', () => {
        const expected = named('-private-tmp-ruimte-mem-Rax5-caf-');

        expect(defaultClaudeMemoryFolder('/private/tmp/ruimte-mem.Rax5/cafe\u0301', env)).toBe(expected);
        expect(defaultClaudeMemoryFolder('/private/tmp/ruimte-mem.Rax5/caf\u00e9', env)).toBe(expected);
    });

    test('is cut at 200 characters and ends in a hash of the whole path', () => {
        const path = `/private/tmp/ruimte-mem.Rax5/${'abcdefghij'.repeat(20)}/${'klmno'.repeat(10)}`;

        expect(defaultClaudeMemoryFolder(path, env)).toBe(named(`-private-tmp-ruimte-mem-Rax5-${'abcdefghij'.repeat(20).slice(0, 171)}-8vm0kd`));
    });
});

describe('the folder the default account keeps its memory of a project in', () => {
    test('is that of the project folder outside a repository', async () => {
        const project = await folder('work');

        expect(defaultClaudeMemoryFolder(project, env)).toBe(memoryOf(project));
    });

    test('is that of the repository for a folder in it and for a worktree of it', async () => {
        const repo = await folder('repo');
        const sub = await folder('repo', 'packages', 'one');
        const worktree = await folder('elsewhere', 'fix');
        const kept = await folder('repo', '.git', 'worktrees', 'fix');
        await writeFile(join(kept, 'commondir'), '../..\n');
        await writeFile(join(worktree, '.git'), `gitdir: ${kept}\n`);

        expect(defaultClaudeMemoryFolder(sub, env)).toBe(memoryOf(repo));
        expect(defaultClaudeMemoryFolder(worktree, env)).toBe(memoryOf(repo));
    });

    test('is that of the bare repository for a worktree of one', async () => {
        const bare = await folder('bare.git');
        const worktree = await folder('checkout');
        const kept = await folder('bare.git', 'worktrees', 'checkout');
        await writeFile(join(kept, 'commondir'), '../..\n');
        await writeFile(join(worktree, '.git'), `gitdir: ${kept}\n`);

        expect(defaultClaudeMemoryFolder(worktree, env)).toBe(memoryOf(bare));
    });

    test('is that of the submodule itself for a submodule', async () => {
        await folder('host', '.git', 'modules', 'sub');
        const sub = await folder('host', 'sub');
        await writeFile(join(sub, '.git'), 'gitdir: ../.git/modules/sub\n');

        expect(defaultClaudeMemoryFolder(sub, env)).toBe(memoryOf(sub));
    });

    test('is the one a person set for that account, when they did', async () => {
        const project = await folder('work');
        const settings = join(config, 'settings.json');

        await writeFile(settings, JSON.stringify({ autoMemoryDirectory: '~/notes' }));
        expect(defaultClaudeMemoryFolder(project, env)).toBe(join(root, 'notes'));

        await writeFile(settings, JSON.stringify({ autoMemoryDirectory: 'notes' }));
        expect(defaultClaudeMemoryFolder(project, env)).toBe(memoryOf(project));

        await writeFile(settings, '{ not json');
        expect(defaultClaudeMemoryFolder(project, env)).toBe(memoryOf(project));
    });
});
