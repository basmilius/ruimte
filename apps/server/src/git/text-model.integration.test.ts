import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderRegistry } from '../providers/registry.ts';
import { ShortTextModels } from '../short-text/model.ts';
import { readCapabilities } from './capabilities.ts';
import { suggestMessage } from './message.ts';
import { resolveWithAgent } from './resolve-ai.ts';
import { gitIn, initRepo } from './test-repo.ts';

test('a commit message comes from the prepared writer and leaves the staged diff alone', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ruimte-text-message-'));
    const prompts: string[] = [];

    try {
        await initRepo(home, { 'a.txt': 'before\n' });
        await writeFile(join(home, 'a.txt'), 'after\n');
        await gitIn(home, ['add', 'a.txt']);

        const before = await gitIn(home, ['diff', '--cached']);
        const result = await suggestMessage(home, {} as never, {
            writer: {
                provider: new ProviderRegistry({ providers: [] }).get('codex'),
                run: async (_cwd, prompt) => {
                    prompts.push(prompt);

                    return { code: 0, stdout: '{"subject":"Update text","body":""}', stderr: '' };
                }
            }
        });

        expect(result).toEqual({ subject: 'Update text', body: '' });
        expect(prompts[0]).toContain('+after');
        expect(await gitIn(home, ['diff', '--cached'])).toBe(before);
    } finally {
        await rm(home, { recursive: true, force: true });
    }
});

test('capabilities report an explicit pick even when no CLI is installed', async () => {
    const detect = async () => ({ installed: false, version: null });
    const registry = new ProviderRegistry({ providers: [], detect });

    expect((await readCapabilities(registry, 'codex')).messageProvider).toBe('codex');
    expect((await readCapabilities(registry)).messageProvider).toBeNull();
});

describe.skipIf(process.platform === 'win32')('what Claude Code is started with', () => {
    const PRINT = ['-p', '--output-format', 'text'];
    const MODEL = ['--model', 'claude-haiku-5-5'];
    let root: string;
    let repo: string;
    let registry: ProviderRegistry;

    /* A checkout in the middle of a merge, which has both a change to describe and a conflict, and a CLI that notes its arguments. */
    beforeAll(async () => {
        root = await mkdtemp(join(tmpdir(), 'ruimte-claude-args-'));
        repo = join(root, 'repo');
        const script = join(root, 'fake-claude');
        await writeFile(
            script,
            `#!/bin/sh\ncat > /dev/null\nprintf '%s\\n' "$@" > "${join(root, 'args')}"\necho '{"subject": "fix: a thing", "blocks": []}'\n`
        );
        await chmod(script, 0o755);
        const claude = new ProviderRegistry().get('claude');
        registry = new ProviderRegistry({ providers: [{ ...claude, executable: script }], detect: async () => ({ installed: true, version: null }) });

        await initRepo(repo, { 'a.txt': 'before\n' });
        await gitIn(repo, ['switch', '--quiet', '-c', 'side']);
        await writeFile(join(repo, 'a.txt'), 'theirs\n');
        await gitIn(repo, ['commit', '--quiet', '-am', 'side']);
        await gitIn(repo, ['switch', '--quiet', 'main']);
        await writeFile(join(repo, 'a.txt'), 'ours\n');
        await gitIn(repo, ['commit', '--quiet', '-am', 'main']);
        await expect(gitIn(repo, ['merge', 'side'])).rejects.toThrow();
    });

    afterAll(async () => {
        await rm(root, { recursive: true, force: true });
    });

    async function startedWith(): Promise<string[]> {
        return (await readFile(join(root, 'args'), 'utf8')).split('\n').slice(0, -1);
    }

    async function chosenWriter() {
        const models = new ShortTextModels({
            choice: () => ({ provider: 'claude', model: 'claude-haiku-5-5' }),
            registry,
            accounts: {
                snapshot: () => ({ accounts: { claude: { kind: 'claude' } }, statuses: [] }) as never,
                envFor: (_kind, _account, env) => ({ ...env }),
                launched: () => undefined
            },
            cwdFor: async (folder) => folder
        });

        return (await models.prepare())!;
    }

    test('a commit message starts it with what reads the commit rules, and without MCP servers', async () => {
        await suggestMessage(repo, registry);
        expect(await startedWith()).toEqual([...PRINT, '--tools', 'Read,Skill', '--strict-mcp-config']);

        await suggestMessage(repo, registry, { writer: await chosenWriter() });
        expect(await startedWith()).toEqual([...PRINT, '--tools', 'Read,Skill', '--strict-mcp-config', ...MODEL]);
    });

    test('help with a conflict keeps every tool and server', async () => {
        const sides = { ours: 'main', theirs: 'side' };

        await resolveWithAgent(repo, 'a.txt', sides, registry);
        expect(await startedWith()).toEqual(PRINT);

        await resolveWithAgent(repo, 'a.txt', sides, registry, { writer: await chosenWriter() });
        expect(await startedWith()).toEqual([...PRINT, ...MODEL]);
    });
});
