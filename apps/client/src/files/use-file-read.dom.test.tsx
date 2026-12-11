import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { folderWatches } from '@/controllers/fs-watch';
import type { HeldWatch } from '@/controllers/held-watches';
import { TransportError } from '@/transport-api/transport';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { useFileRead } from './use-file-read';

function pending() {
    let resolve!: () => void;
    const promise = new Promise<Record<string, never>>((done) => {
        resolve = () => done({});
    });
    return { promise, resolve };
}

function Reader({ path }: { path: string }) {
    const { state } = useFileRead(path);
    return <output>{state.status === 'ready' && state.read.kind === 'text' ? state.read.text : state.status}</output>;
}

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let parent: HeldWatch;
let gates: ReturnType<typeof pending>[];

async function render(path: string): Promise<void> {
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            <Reader path={path} />
        </ConnectionProvider>
    );
}

beforeEach(async () => {
    machine = new FakeMachine();
    gates = [];
    machine.answer('fs.watch', ({ path }) => {
        if (path === '/watch-test') {
            return {};
        }
        const gate = pending();
        gates.push(gate);
        return gate.promise;
    });
    machine.answer('fs.read', () => ({ kind: 'text', text: 'fresh', encoding: 'utf-8', size: 5, mtime: 1 }) as const);
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    parent = folderWatches.watch(windowWorkspace()!.connection.endpointId, '/watch-test');
    await parent.ready;
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    parent.release();
    workspace.close();
});

test('a read follows a replacement readiness barrier before requesting file content', async () => {
    await render('/watch-test/src/file.txt');
    expect(gates).toHaveLength(1);
    await act(async () => parent.release());
    expect(gates).toHaveLength(2);
    await act(async () => gates[0]!.resolve());
    expect(machine.requests('fs.read')).toHaveLength(0);
    await act(async () => gates[1]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'fresh');
});

test('closing before readiness cancels the file request', async () => {
    await render('/watch-test/src/file.txt');
    await page.unmount();
    await act(async () => gates[0]!.resolve());
    expect(machine.requests('fs.read')).toHaveLength(0);
});

test('switching paths before readiness reads only the path still on screen', async () => {
    await render('/watch-test/src/first.txt');
    await render('/watch-test/src/second.txt');
    await act(async () => gates[0]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'fresh');
    expect(machine.requests('fs.read')).toEqual([{ path: '/watch-test/src/second.txt' }]);
});

test('an in-flight response from the old watch is not shown after its barrier changes', async () => {
    let finish!: () => void;
    const old = new Promise<{ kind: 'text'; text: string; encoding: 'utf-8'; size: number; mtime: number }>((resolve) => {
        finish = () => resolve({ kind: 'text', text: 'old', encoding: 'utf-8', size: 3, mtime: 1 });
    });
    let reads = 0;
    machine.answer('fs.read', () => (++reads === 1 ? old : Promise.resolve({ kind: 'text', text: 'fresh', encoding: 'utf-8', size: 5, mtime: 2 } as const)));
    await render('/watch-test/src/file.txt');
    await act(async () => gates[0]!.resolve());
    expect(reads).toBe(1);
    await act(async () => parent.release());
    await act(async () => finish());
    expect(page.host.querySelector('output')?.textContent).toBe('loading');
    await act(async () => gates[1]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'fresh');
});

test('a precise save re-reads its editor while unrelated files in the folder stay untouched', async () => {
    await render('/watch-test/src/file.txt');
    await act(async () => gates[0]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'fresh');

    await act(async () => {
        machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'], changedPaths: ['/watch-test/src/other.txt'] });
    });
    expect(machine.requests('fs.read')).toHaveLength(1);

    for (const changedPaths of [['/watch-test/src/file.txt'], ['/watch-test/src'], undefined]) {
        const before = machine.requests('fs.read').length;
        await act(async () => {
            machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'], ...(changedPaths === undefined ? {} : { changedPaths }) });
        });
        await until(() => machine.requests('fs.read').length === before + 1);
    }
});

test('an older machine with only a root directory hint refreshes a nested editor conservatively', async () => {
    await render('/watch-test/src/file.txt');
    await act(async () => gates[0]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'fresh');
    await act(async () => machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test'] }));
    await until(() => machine.requests('fs.read').length === 2);
});

test('a re-read names the version it holds and keeps its text on unchanged', async () => {
    let file: { text: string; size: number; mtime: number; version?: string } = { text: 'v1', size: 2, mtime: 100, version: 'first' };
    machine.answer('fs.read', (payload) => {
        if (payload.knownVersion !== undefined && payload.knownVersion === file.version) {
            return { kind: 'unchanged' as const, mtime: file.mtime, size: file.size };
        }
        return { kind: 'text' as const, encoding: 'utf-8' as const, ...file };
    });

    await render('/watch-test/src/file.txt');
    await act(async () => gates[0]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'v1');
    expect(machine.requests('fs.read')).toEqual([{ path: '/watch-test/src/file.txt' }]);

    await act(async () => machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'] }));
    await until(() => machine.requests('fs.read').length === 2);
    expect(machine.requests('fs.read')[1]).toEqual({ path: '/watch-test/src/file.txt', knownVersion: 'first' });
    expect(page.host.querySelector('output')?.textContent).toBe('v1');

    // Same size and mtime, and no version: the machine read it moments after it changed.
    file = { text: 'v2', size: 2, mtime: 100 };
    await act(async () => machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'] }));
    await until(() => page.host.querySelector('output')?.textContent === 'v2');
    expect(machine.requests('fs.read')[2]).toEqual({ path: '/watch-test/src/file.txt', knownVersion: 'first' });

    await act(async () => machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'] }));
    await until(() => machine.requests('fs.read').length === 4);
    expect(machine.requests('fs.read')[3]).toEqual({ path: '/watch-test/src/file.txt' });
});

test('a read text stays through a dropped link and is asked for by its version after the reconnect', async () => {
    let dropRead!: () => void;
    machine.answer('fs.read', (payload) => {
        if (payload.knownVersion === undefined) {
            return { kind: 'text' as const, encoding: 'utf-8' as const, text: 'v1', size: 2, mtime: 100, version: 'first' };
        }

        if (machine.requests('fs.read').length === 2) {
            return new Promise<never>((_resolve, reject) => {
                dropRead = () => reject(new TransportError('disconnected', 'The connection closed before the machine answered'));
            });
        }

        return { kind: 'unchanged' as const, mtime: 100, size: 2 };
    });

    await render('/watch-test/src/file.txt');
    await act(async () => gates[0]!.resolve());
    await until(() => page.host.querySelector('output')?.textContent === 'v1');
    await act(async () => machine.emit('fs.changed', { root: '/watch-test', paths: ['/watch-test/src'] }));
    await until(() => machine.requests('fs.read').length === 2);

    await act(async () => {
        machine.drop();
        dropRead();
    });
    expect(page.host.querySelector('output')?.textContent).toBe('v1');

    await act(async () => machine.reopen());
    await act(async () => gates.at(-1)!.resolve());
    await until(() => machine.requests('fs.read').length === 3);

    expect(machine.requests('fs.read')[2]).toEqual({ path: '/watch-test/src/file.txt', knownVersion: 'first' });
    expect(page.host.querySelector('output')?.textContent).toBe('v1');
});
