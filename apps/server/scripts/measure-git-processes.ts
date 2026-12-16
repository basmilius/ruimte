import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import { GitStatusWatcher } from '../src/git/status-watcher.ts';
import { gitIn, initRepo } from '../src/git/test-repo.ts';

/*
 * How many git processes the status watcher starts: one `git.status` round of one client, twenty clients
 * that come back at once the way the `git.watch` handler serves them (a watch, then a status), and a commit
 * in another worktree of the same repository while the main checkout and a second worktree are watched.
 * Counts every `Bun.spawn` of git while a scenario runs; the commits that set a scenario up are not counted.
 *
 *   bun apps/server/scripts/measure-git-processes.ts
 *
 * The last scenario uses the platform's file watcher and waits for its bursts on the real clock.
 */

const CLIENTS = 20;
// Past the watcher's settle time and a status run, so a burst it took for one is over.
const BURST_WAIT_MS = 1500;

const spawn = Bun.spawn;
let counting = false;
const started: string[] = [];

Object.assign(Bun, {
    spawn: (...args: Parameters<typeof Bun.spawn>) => {
        const [command] = args;
        const argv = Array.isArray(command) ? command : command.cmd;

        if (counting && argv[0] === 'git') {
            started.push(argv.slice(1).find((arg) => !arg.startsWith('-')) ?? '?');
        }

        return spawn(...args);
    }
});

function pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function measure(name: string, scenario: () => Promise<void>): Promise<void> {
    started.length = 0;
    counting = true;

    try {
        await scenario();
    } finally {
        counting = false;
    }

    const bySubcommand = new Map<string, number>();

    for (const subcommand of started) {
        bySubcommand.set(subcommand, (bySubcommand.get(subcommand) ?? 0) + 1);
    }

    const breakdown = [...bySubcommand]
        .sort((left, right) => right[1] - left[1])
        .map(([subcommand, count]) => `${subcommand} ${count}`)
        .join(', ');

    console.log(`${name.padEnd(56)} ${String(started.length).padStart(4)}   ${breakdown}`);
}

function watchAndStatus(watcher: GitStatusWatcher, clientId: string, cwd: string): Promise<unknown> {
    return watcher.watch(clientId, cwd).then(() => watcher.status(cwd));
}

const root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-measure-git-')));
const repo = join(root, 'repo');
const busy = join(root, 'busy');
const other = join(root, 'other');

try {
    await initRepo(repo, { 'tracked.txt': 'one\n' });
    await gitIn(repo, ['worktree', 'add', '--quiet', '-b', 'busy', busy]);
    await gitIn(repo, ['worktree', 'add', '--quiet', '-b', 'other', other]);

    const fake = new FakeWatch();
    const first = new GitStatusWatcher(process.platform, fake);

    await measure('git.status, first of the daemon', async () => {
        await first.status(repo);
    });
    await measure('git.status, once more', async () => {
        await first.status(repo);
    });
    await measure('git.watch with status, one client', async () => {
        await watchAndStatus(first, 'c1', repo);
    });
    first.detachAll('c1');

    const wave = new GitStatusWatcher(process.platform, fake);

    await measure(`git.watch with status, ${CLIENTS} clients at once`, async () => {
        await Promise.all(Array.from({ length: CLIENTS }, (_, i) => watchAndStatus(wave, `c${i}`, repo)));
    });
    await measure(`git.status, the same ${CLIENTS} clients again`, async () => {
        await Promise.all(Array.from({ length: CLIENTS }, () => wave.status(repo)));
    });

    for (let i = 0; i < CLIENTS; i++) {
        wave.detachAll(`c${i}`);
    }

    const live = new GitStatusWatcher(process.platform);

    await watchAndStatus(live, 'main', repo);
    await watchAndStatus(live, 'other', other);
    await pause(BURST_WAIT_MS);

    await measure('a commit in another worktree, two checkouts watched', async () => {
        await writeFile(join(busy, 'tracked.txt'), 'two\n');
        counting = false;
        await gitIn(busy, ['commit', '--quiet', '--all', '--message', 'busy']);
        counting = true;
        await pause(BURST_WAIT_MS);
    });
    await measure('a commit in the main checkout, two checkouts watched', async () => {
        await writeFile(join(repo, 'tracked.txt'), 'three\n');
        counting = false;
        await gitIn(repo, ['commit', '--quiet', '--all', '--message', 'main']);
        counting = true;
        await pause(BURST_WAIT_MS);
    });

    live.detachAll('main');
    live.detachAll('other');
} finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
