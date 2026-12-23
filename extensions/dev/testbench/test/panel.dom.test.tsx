import { expect, test } from 'bun:test';
import { ExtensionError } from '@ruimte/extension/client';
import { createTestHost, type TestHost, type TestHostOptions } from '@ruimte/extension/testing';
import { parseReport } from '../server/report';
import type { Overview } from '../server/types';
import { REPORT } from './report-fixture';

const FOLDER = '/work/shop';
const FILES = ['src/cart.test.ts', 'src/mail.test.ts', 'src/new.test.ts'];
const EMPTY: Overview = { files: FILES, truncated: false, results: [], running: null, last: null, terminal: null };
const RAN: Overview = {
    ...EMPTY,
    results: parseReport(REPORT, FOLDER) ?? [],
    last: { scope: { kind: 'all' }, finishedAt: 0, durationMs: 900, outcome: 'done', exitCode: 1, tail: '' },
    terminal: { id: 'terminal-1' }
};

interface Bench {
    host: TestHost;
    called: unknown[][];
    now: { overview: Overview };
}

async function open(overview: Overview, options: TestHostOptions = {}): Promise<Bench> {
    const now = { overview };
    const called: unknown[][] = [];

    const host = await createTestHost({
        project: { id: 'shop', name: 'Shop', folder: FOLDER },
        ...options,
        answers: {
            server: {
                overview: () => now.overview,
                failing: () => now.overview.results.filter((result) => result.state === 'failed').length,
                marks: () => [5],
                brief: () => ({ title: 'sends', prompt: 'Look at it' }),
                run: (...args: unknown[]) => void called.push(['run', ...args]),
                runAt: (...args: unknown[]) => void called.push(['runAt', ...args]),
                stop: (...args: unknown[]) => void called.push(['stop', ...args])
            },
            ...options.answers
        }
    });

    return { host, called, now };
}

test('before a run, the panel lists the test files and runs them all', async () => {
    const { host, called } = await open(EMPTY);
    const screen = await host.render(host.panel('tests'));

    expect(screen.text()).toContain('new.test.ts');

    await screen.click('Run all tests');

    expect(called).toEqual([['run', { kind: 'all' }]]);
});

test('without test files it says how to start', async () => {
    const { host } = await open({ ...EMPTY, files: [] });
    const screen = await host.render(host.panel('tests'));

    expect(screen.text()).toContain('No tests yet');
});

test('a listing that fails shows why, and tries again', async () => {
    let fails = true;

    const { host } = await open(EMPTY, {
        answers: {
            server: {
                failing: () => 0,
                overview: () => {
                    if (fails) {
                        throw new Error('The machine is busy');
                    }

                    return EMPTY;
                }
            }
        }
    });

    const screen = await host.render(host.panel('tests'));

    expect(screen.text()).toContain('The machine is busy');

    fails = false;
    await screen.click('Try again');
    await screen.until(() => screen.text().includes('cart.test.ts'));

    expect(screen.text()).not.toContain('The machine is busy');
});

test('failing files stand open, and a failing test shows its output and goes to an agent', async () => {
    const { host } = await open(RAN, { answers: { 'agents.start': () => ({ id: 'chat-1' }) } });
    const screen = await host.render(host.panel('tests'));

    expect(screen.text()).toContain('2 failed');
    expect(screen.text()).toContain('totals');

    await screen.click('rounds "up" <half>');

    expect(screen.text()).toContain('Received: 1');

    await screen.click('Open file (line 7)');

    expect(host.opened).toContainEqual({ kind: 'file', id: 'src/cart.test.ts', params: { line: 7 } });

    await screen.click('Ask an agent');
    await screen.until(() => host.notifications.length > 0);

    expect(host.agents.calls[0]?.args).toEqual([{ title: 'sends', prompt: 'Look at it' }]);
    expect(host.notifications[0]).toMatchObject({ text: 'An agent is looking at the test', action: 'Show' });
});

test('shows only what fails, and says so when nothing does', async () => {
    const { host, now } = await open(RAN);
    const screen = await host.render(host.panel('tests'));

    await screen.click('Failing only');

    expect(screen.text()).not.toContain('adds a line');
    expect(screen.text()).not.toContain('new.test.ts');

    now.overview = { ...RAN, results: RAN.results.filter((result) => result.state !== 'failed') };
    host.emit('results.changed', { project: 'shop', failing: 0 });
    await screen.until(() => screen.text().includes('Nothing fails'));
});

test('follows a run to its end and keeps the tree on screen meanwhile', async () => {
    const { host, called, now } = await open(RAN);
    const screen = await host.render(host.panel('tests'));

    now.overview = { ...RAN, running: { id: 'run-1', folder: FOLDER, scope: { kind: 'file', path: 'src/cart.test.ts' }, startedAt: 0 } };
    host.emit('results.changed', { project: 'shop', failing: 2 });

    expect(screen.text()).toContain('mail.test.ts');

    await screen.until(() => screen.text().includes('Running cart.test.ts'));
    await screen.click('Stop');

    expect(called.at(-1)?.[0]).toBe('stop');
});

test('a broken command shows the end of what it printed', async () => {
    const { host } = await open({
        ...EMPTY,
        last: { scope: { kind: 'all' }, finishedAt: 0, durationMs: 10, outcome: 'broken', exitCode: 127, tail: 'check: not found' }
    });
    const screen = await host.render(host.panel('tests'));

    expect(screen.text()).toContain('failed with code 127');
    expect(screen.text()).toContain('check: not found');
});

test('the badge counts the failing tests of the project in front', async () => {
    const { host } = await open(RAN);
    const screen = await host.render(host.panel('tests'));

    await screen.until(() => host.panels['tests']?.badge === '2');

    host.emit('results.changed', { project: 'another', failing: 9 });
    expect(host.panels['tests']?.badge).toBe('2');

    host.emit('results.changed', { project: 'shop', failing: 0 });
    expect(host.panels['tests']?.badge).toBeNull();
});

test('the editor marks a failing test and runs the one at the cursor', async () => {
    const { host, called } = await open(RAN);
    const screen = await host.render(host.panel('tests'));
    const editor = host.openEditor('src/cart.test.ts');

    await screen.until(() => editor.decorations().length > 0);

    expect(editor.decorations()).toEqual([{ decoration: 'failures', line: 5, endLine: 5, kind: 'error' }]);

    const file = { path: 'src/cart.test.ts', absolutePath: `${FOLDER}/src/cart.test.ts`, name: 'cart.test.ts', extension: 'ts' };
    const code = { path: 'src/cart.ts', absolutePath: `${FOLDER}/src/cart.ts`, name: 'cart.ts', extension: 'ts' };
    const selection = { path: 'src/cart.test.ts', line: 3, column: 1, endLine: 3, endColumn: 1, text: '' };

    expect(await host.run(host.action('run-test'), 'editorMenu', { file, selection })).toEqual({ ok: true, value: undefined });
    expect(called.at(-1)).toEqual(['runAt', 'src/cart.test.ts', 3]);
    expect(host.slot(host.action('run-file'), 'editorToolbar', { file: code })).toBeNull();

    editor.select({ line: 9 });
    // `select` answers before React drew it, and nothing on the page tells which line it is.
    await screen.until(() => true);
    await screen.click(screen.container.querySelector('[aria-label="Run the test at the cursor"]') ?? '');

    expect(called.at(-1)?.at(-1)).toBe(9);
});

test('a refused run tells the person why, in their language', async () => {
    const { host } = await open(EMPTY, {
        language: 'nl',
        answers: {
            server: {
                overview: () => EMPTY,
                failing: () => 0,
                run: () => {
                    throw new ExtensionError('conflict', { t: 'error.running' });
                }
            }
        }
    });

    await host.run(host.action('run-all'), 'commandPalette');

    expect(host.notifications).toMatchObject([{ detail: 'Er is nog een run bezig. Stop die eerst.', tone: 'error' }]);
});
