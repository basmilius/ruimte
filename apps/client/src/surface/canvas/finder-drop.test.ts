import { afterEach, describe, expect, test } from 'bun:test';
import { useServers } from '@/state/server';
import { useToasts } from '@/state/toasts';
import { finderPaths } from '@/surface/canvas/finder-drop';

const globals = globalThis as { window?: unknown };
const previousWindow = globals.window;

interface FakeItem {
    path: string;
    directory: boolean;
}

/* A drag out of the file manager: the shell names each file, and the entry says whether it is a folder. */
function dragOf(...items: FakeItem[]): DataTransfer {
    return {
        items: items.map((item) => ({
            kind: 'file',
            getAsFile: () => ({ name: item.path }),
            webkitGetAsEntry: () => ({ isDirectory: item.directory })
        }))
    } as unknown as DataTransfer;
}

function serve(reachability: 'loopback' | 'lan'): void {
    useServers.setState({ byEndpoint: { machine: { platform: 'darwin', reachability, label: 'Build server' } as never } });
}

function bridge(): void {
    globals.window = { ruimteDesktop: { platform: 'darwin', pathForFile: (file: { name: string }) => file.name } };
}

afterEach(() => {
    globals.window = previousWindow;
    useServers.setState({ byEndpoint: {} });
    useToasts.setState({ toasts: [] });
});

describe('finderPaths', () => {
    test('a canvas leaves a folder out and a terminal keeps it, since it can change into it', () => {
        bridge();
        serve('loopback');
        const transfer = dragOf({ path: '/work/a.png', directory: false }, { path: '/work/dir', directory: true });

        expect(finderPaths(transfer, 'machine')).toEqual(['/work/a.png']);
        expect(finderPaths(transfer, 'machine', { folders: true })).toEqual(['/work/a.png', '/work/dir']);
    });

    test('a project on another machine types nothing and says so in the words of a terminal', () => {
        bridge();
        serve('lan');

        expect(finderPaths(dragOf({ path: '/work/a.png', directory: false }), 'machine', { folders: true, refusal: 'terminal' })).toEqual([]);
        const [toast] = useToasts.getState().toasts;
        expect(toast?.title).toBe('This project runs on Build server');
        expect(toast?.description).toBe('It cannot read files from Finder. Type or paste a path on that machine.');
    });

    test('a window without the desktop shell takes nothing and words the toast for the target', () => {
        globals.window = {};
        serve('loopback');

        expect(finderPaths(dragOf({ path: '/work/a.png', directory: false }), 'machine', { refusal: 'terminal' })).toEqual([]);
        finderPaths(dragOf({ path: '/work/a.png', directory: false }), 'machine');
        expect(useToasts.getState().toasts.map((toast) => toast.description)).toEqual(['Type or paste the path.', 'Open it from the Files panel.']);
    });
});
