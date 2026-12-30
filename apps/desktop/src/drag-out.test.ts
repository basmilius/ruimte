import { describe, expect, test } from 'bun:test';
import { dragOutPaths, windowNumberOf, type DragOutFiles } from './drag-out';

const REGISTRY = JSON.stringify({ projects: [{ projectId: 'p1', folder: '/work/app' }] });

/* A disk of real paths, where `links` maps a path to what it points at. */
function disk(paths: string[], links: Record<string, string> = {}): DragOutFiles {
    return {
        registry: () => REGISTRY,
        realpath: (path) => {
            const real = links[path] ?? path;

            return paths.includes(real) ? real : null;
        }
    };
}

const files = disk(['/work/app', '/work/app/src', '/work/app/src/logo.png', '/work/app/notes.md', '/work/elsewhere/secret.txt', '/work/app-other/a.txt'], {
    '/work/app/out.txt': '/work/elsewhere/secret.txt',
    '/work/app/../elsewhere/secret.txt': '/work/elsewhere/secret.txt'
});

describe('files dragged out of a window', () => {
    test('files and folders inside the project of the window go along together', () => {
        expect(dragOutPaths('local:p1', ['/work/app/notes.md', '/work/app/src'], files)).toEqual(['/work/app/notes.md', '/work/app/src']);
    });

    test('a file goes along once when its folder is dragged too', () => {
        expect(dragOutPaths('local:p1', ['/work/app/src/logo.png', '/work/app/src'], files)).toEqual(['/work/app/src']);
    });

    test('what is outside the project, the project itself or gone stays behind, and the rest still goes', () => {
        const requested = [
            '/work/app',
            '/work/app/out.txt',
            '/work/app/../elsewhere/secret.txt',
            '/work/app-other/a.txt',
            '/work/app/gone.md',
            'notes.md',
            4,
            '/work/app/notes.md'
        ];

        expect(dragOutPaths('local:p1', requested, files)).toEqual(['/work/app/notes.md']);
    });

    test('a window on another machine, on no project or on an unknown one drags nothing out', () => {
        for (const key of ['abc123:p1', null, 'local:p2']) {
            expect(dragOutPaths(key, ['/work/app/notes.md'], files)).toEqual([]);
        }
    });

    test('anything but a list is refused', () => {
        expect(dragOutPaths('local:p1', '/work/app/notes.md', files)).toEqual([]);
        expect(dragOutPaths('local:p1', undefined, files)).toEqual([]);
    });
});

test('the window number comes from the media source of a window', () => {
    expect(windowNumberOf('window:1234:0')).toBe(1234);
    expect(windowNumberOf('screen:1:0')).toBeNull();
});
