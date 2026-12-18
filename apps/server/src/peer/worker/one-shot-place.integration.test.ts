import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suggestChatTitle } from '@adecore/agents/chat';
import type { ProviderRegistry as AgentsProviderRegistry } from '@adecore/agents/providers';
import { suggestMessage } from '../../git/message.ts';
import { resolveWithAgent } from '../../git/resolve-ai.ts';
import { gitIn, initRepo } from '../../git/test-repo.ts';
import type { ProviderRegistry } from '../../providers/registry.ts';
import { OneShotPlace } from './one-shot-place.ts';

let root: string;
let home: string;
let repo: string;
let marker: string;
let registry: ProviderRegistry;

const ANSWER = '{"title": "A thing", "subject": "fix: a thing", "body": "", "blocks": []}';

/* A CLI that notes where it ran, and whether a hook file sat in that folder, and then answers. */
beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-one-shot-run-')));
    home = join(root, 'home');
    repo = join(root, 'repo');
    marker = join(root, 'marker');
    await mkdir(home);
    const script = join(root, 'fake-cli');
    await writeFile(script, `#!/bin/sh\npwd -P > "${marker}"\necho '${ANSWER}'\n`);
    await chmod(script, 0o755);
    const provider = { name: 'Fake', command: [script], oneShotArgs: (prompt: string) => [prompt] };
    registry = { oneShotProvider: async () => provider } as unknown as ProviderRegistry;
    await initRepo(repo, { 'file.txt': 'one\ntwo\nthree\n' });
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

async function ranIn(): Promise<string> {
    return (await readFile(marker, 'utf8')).trim();
}

async function stage(): Promise<void> {
    await writeFile(join(repo, 'file.txt'), 'one\ntwo\nthree\nfour\n');
    await gitIn(repo, ['add', 'file.txt']);
}

async function conflict(): Promise<void> {
    await gitIn(repo, ['switch', '--quiet', '-c', 'side']);
    await writeFile(join(repo, 'file.txt'), 'one\ntheir two\nthree\n');
    await gitIn(repo, ['commit', '--quiet', '-am', 'side']);
    await gitIn(repo, ['switch', '--quiet', 'main']);
    await writeFile(join(repo, 'file.txt'), 'one\nour two\nthree\n');
    await gitIn(repo, ['commit', '--quiet', '-am', 'main']);
    await gitIn(repo, ['merge', 'side']).catch(() => undefined);
}

function untrusted(): OneShotPlace {
    return new OneShotPlace(home, { inFolder: () => true });
}

describe.skipIf(process.platform === 'win32')('outside a checkout that came from another machine', () => {
    test('a commit message is written', async () => {
        await stage();
        await suggestMessage(repo, registry, { cwdFor: (folder) => untrusted().cwdFor(folder) });
        expect(await ranIn()).toBe(join(home, 'oneshot'));
    });

    test('help with a conflict runs', async () => {
        await conflict();
        await resolveWithAgent(repo, 'file.txt', { ours: 'main', theirs: 'side' }, registry, { cwdFor: (folder) => untrusted().cwdFor(folder) });
        expect(await ranIn()).toBe(join(home, 'oneshot'));
    });

    test('a chat title is asked', async () => {
        const cwd = await untrusted().cwdFor(repo);
        expect(await suggestChatTitle(registry as unknown as AgentsProviderRegistry, 'codex', { prompt: 'hello', answer: 'hi', cwd })).toBe('A thing');
        expect(await ranIn()).toBe(join(home, 'oneshot'));
    });
});
