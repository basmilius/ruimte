import { setSystemTime } from 'bun:test';
import { createTestServer, type TestServer, type TestServerOptions } from '@ruimte/extension/testing';
import type server from '../server';

export type Machine = TestServer<typeof server>;

const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

/** Monday, December 21, 2026. */
export const MONDAY = new Date(2026, 11, 21, 9);

export const SHOP = { id: 'shop', name: 'Shop', folder: '/work/shop' };
export const BLOG = { id: 'blog', name: 'Blog', folder: '/work/blog' };

export function statusOn(branch: string) {
    return { repository: true, root: SHOP.folder, branch, upstream: null, ahead: 0, behind: 0, files: [], truncated: false };
}

export function chatState(id: string, state: { working: boolean; background?: number; subagents?: number }) {
    return {
        id,
        title: id,
        provider: 'claude',
        model: 'opus',
        mode: 'auto' as const,
        queued: 0,
        waitsOn: null,
        subagents: 0,
        background: 0,
        ...state
    };
}

/** A machine at `at`, with Shop open on `main` and no agent at work. */
export async function startMachine({ answers, ...options }: TestServerOptions = {}, at = MONDAY): Promise<Machine> {
    setSystemTime(at);

    const machine = await createTestServer<typeof server>({
        project: SHOP,
        ...options,
        answers: {
            'git.status': () => statusOn('main'),
            'worktrees.list': () => [],
            'chats.list': () => [],
            'chats.inspect': ({ id }) => chatState(id, { working: true }),
            ...answers
        }
    });

    machine.fire('project.opened', { project: SHOP });
    await turn();

    return machine;
}

/** Lets the calls an event started answer. */
export async function turn(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/** Time goes by for the clock of the extension and for `Date` alike, which `clock.advance` alone leaves where it was. */
export async function pass(machine: Machine, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 30 * SECOND) {
        const step = Math.min(left, 30 * SECOND);

        setSystemTime(Date.now() + step);
        await machine.clock.advance(step);
    }
}

/** The machine sleeps: `Date` moves on and nothing runs. */
export function sleep(ms: number): void {
    setSystemTime(Date.now() + ms);
}

export async function report(machine: Machine, node: string, status: 'running' | 'idle' | 'needsYou' | 'stopped', project = SHOP.id): Promise<void> {
    machine.fire('agent.status', { project: { id: project }, node: { id: node }, status });
    await turn();
}

/** Each row of the week as `day project branch h:mm`. */
export async function rowsOf(machine: Machine, day: string | null = null): Promise<string[]> {
    const week = await machine.call('week', day);

    if (!week.ok) {
        throw new Error(week.error.message);
    }

    return week.value.rows.map((row) => `${row.day} ${row.projectName} ${row.branch ?? '-'} ${row.minutes}`);
}
