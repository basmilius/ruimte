import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { FsLocatePayload, RequestType } from '@ruimte/contracts';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { normalizedPath, openFileLink, parseFileRef, resolveFileRef, useFileChoice } from '@/surface/panels/file-links';
import { machineTransport } from '@/transport/index';

describe('parseFileRef', () => {
    test('takes a path with a separator, whatever the extension is', () => {
        expect(parseFileRef('apps/client/src/main.tsx')).toEqual({ path: 'apps/client/src/main.tsx', directory: false });
        expect(parseFileRef('apps/server/src/pty/adapter.odd')).toEqual({ path: 'apps/server/src/pty/adapter.odd', directory: false });
    });

    test('takes a bare name only when its extension is one a project writes', () => {
        expect(parseFileRef('README.md')).toEqual({ path: 'README.md', directory: false });
        expect(parseFileRef('site.tar.gz')).toEqual({ path: 'site.tar.gz', directory: false });
        expect(parseFileRef('useFiles.getState')).toBeNull();
        expect(parseFileRef('v1.2')).toBeNull();
    });

    test('takes a dotfile and the files a project spells without an extension', () => {
        expect(parseFileRef('.env')).toEqual({ path: '.env', directory: false });
        expect(parseFileRef('Dockerfile')).toEqual({ path: 'Dockerfile', directory: false });
        expect(parseFileRef('.')).toBeNull();
        expect(parseFileRef('..')).toBeNull();
    });

    test('retains the line and column a reference names', () => {
        expect(parseFileRef('src/state/files.ts:42')).toEqual({ path: 'src/state/files.ts', line: 42, directory: false });
        expect(parseFileRef('src/state/files.ts:42:7')).toEqual({ path: 'src/state/files.ts', line: 42, column: 7, directory: false });
        expect(parseFileRef('src/state/files.ts#L42')).toEqual({ path: 'src/state/files.ts', line: 42, directory: false });
    });

    test('spaces, quoted paths, columns and inclusive ranges share one location', () => {
        for (const text of ['"src/a file.ts:12:4-16"', '"src/a file.ts":12:4-16', '`src/a file.ts#L12C4-L16`']) {
            expect(parseFileRef(text)).toEqual({ path: 'src/a file.ts', line: 12, column: 4, endLine: 16, directory: false });
        }
        expect(parseFileRef('a file.ts:12-16', true)).toEqual({ path: 'a file.ts', line: 12, endLine: 16, directory: false });
        expect(parseFileRef('missing.ts:3')).toEqual({ path: 'missing.ts', line: 3, directory: false });
        for (const text of ['file.ts:0', 'file.ts:2:0', 'src/a.ts:12-4', 'file.ts#L0-L2']) {
            expect(parseFileRef(text)).toBeNull();
        }
    });

    test('an absolute path keeps its root, on either kind of machine', () => {
        expect(parseFileRef('/Users/bas/project/main.ts')).toEqual({ path: '/Users/bas/project/main.ts', directory: false });
        expect(parseFileRef('C:\\project\\main.ts')).toEqual({ path: 'C:\\project\\main.ts', directory: false });
    });

    test('a trailing separator is a directory and carries no line', () => {
        expect(parseFileRef('apps/server/src/usage/')).toEqual({ path: 'apps/server/src/usage/', directory: true });
    });

    test('leaves a url, a mail address and a home-relative path alone', () => {
        expect(parseFileRef('https://ruimte.app/docs.md')).toBeNull();
        expect(parseFileRef('mailto:someone@example.com')).toBeNull();
        expect(parseFileRef('~/.ruimte/sessions/a.txt')).toBeNull();
    });

    test('leaves prose, globs and anything with a space alone', () => {
        expect(parseFileRef('the files.ts and the rest')).toBeNull();
        expect(parseFileRef('src/**/*.ts')).toBeNull();
        expect(parseFileRef('e.g.')).toBeNull();
        expect(parseFileRef('')).toBeNull();
    });

    test('drops the punctuation a sentence leaves behind and the ./ that says nothing', () => {
        expect(parseFileRef('see src/main.ts.')).toBeNull();
        expect(parseFileRef('src/main.ts,')).toEqual({ path: 'src/main.ts', directory: false });
        expect(parseFileRef('./vite.config.ts')).toEqual({ path: 'vite.config.ts', directory: false });
    });
});

describe('parseFileRef on the lines tools print', () => {
    const file = (path: string, position: object = {}) => ({ path, ...position, directory: false });

    test.each([
        ['src/app.ts(12,5)', file('src/app.ts', { line: 12, column: 5 })],
        ['file.cpp(12)', file('file.cpp', { line: 12 })],
        ['src/app.ts(12,5):', file('src/app.ts', { line: 12, column: 5 })],
        ['src/my file.ts(3,1)', file('src/my file.ts', { line: 3, column: 1 })]
    ])('a parenthesized position, %s', (text, expected) => {
        expect(parseFileRef(text, true)).toEqual(expected);
    });

    test.each(['fn(2)', 'useFiles.getState(3)', 'src/app.ts(0)', 'src/app.ts(0,1)'])('a call or a zero position stays text, %s', (text) => {
        expect(parseFileRef(text, true)).toBeNull();
    });

    test.each([
        ['File "x.py", line 12', file('x.py', { line: 12 })],
        ['File "/home/me/my app/x.py", line 12, in main', file('/home/me/my app/x.py', { line: 12 })],
        ['File "src/x.py", line 3', file('src/x.py', { line: 3 })]
    ])('a Python traceback frame, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each(['File "notes", line 3', 'File "x.py", line 0', 'File "x.py" is gone'])('a frame that names no file or line stays text, %s', (text) => {
        expect(parseFileRef(text)).toBeNull();
    });

    test.each([
        ['in /var/www/x.php on line 12', file('/var/www/x.php', { line: 12 })],
        ['in /var/www/my site/x.php on line 12.', file('/var/www/my site/x.php', { line: 12 })],
        ['in C:\\www\\x.php on line 7', file('C:\\www\\x.php', { line: 7 })],
        ['in index.php on line 3', file('index.php', { line: 3 })]
    ])('a PHP message, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each(['in the end on line 3', 'in src/a.ts and src/b.ts on line 3', 'in /x.php on line 0'])(
        'a sentence that looks like a PHP message stays text, %s',
        (text) => {
            expect(parseFileRef(text)).toBeNull();
        }
    );

    test.each([
        ['(/path/file.js:10:5)', file('/path/file.js', { line: 10, column: 5 })],
        ['(src/file.js:10)', file('src/file.js', { line: 10 })],
        ['(src/file.js)', file('src/file.js')],
        ['(file:///path/file.js:10:5)', file('/path/file.js', { line: 10, column: 5 })]
    ])('a Node stack frame wraps its location, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each([
        ['file:///abs/path/x.ts:12', file('/abs/path/x.ts', { line: 12 })],
        ['file:///abs/my%20dir/x.ts:3:4', file('/abs/my dir/x.ts', { line: 3, column: 4 })],
        ['file://localhost/abs/x.ts', file('/abs/x.ts')],
        ['file:///C:/project/x.ts#L9', file('C:/project/x.ts', { line: 9 })],
        ['file:///abs/dir/', { path: '/abs/dir/', directory: true }]
    ])('a file URL, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each(['file://server/share/x.ts', 'file:///abs/%zz/x.ts', 'file:///abs/%00/x.ts', 'http://example.com/x.ts'])(
        'a URL that is not a local path stays text, %s',
        (text) => {
            expect(parseFileRef(text)).toBeNull();
        }
    );

    test.each([
        ['src/a.ts#L10C5-L20C3', file('src/a.ts', { line: 10, column: 5, endLine: 20 })],
        ['src/a.ts#L10C5-L20', file('src/a.ts', { line: 10, column: 5, endLine: 20 })],
        ['src/a.ts#L10-20', file('src/a.ts', { line: 10, endLine: 20 })],
        ['src/a.ts#L10C5', file('src/a.ts', { line: 10, column: 5 })]
    ])('a GitHub position, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each(['src/a.ts#L20C3-L10', 'src/a.ts#L10C0'])('a range that runs backward or has no column stays text, %s', (text) => {
        expect(parseFileRef(text)).toBeNull();
    });

    test.each(['.gitignore', '.editorconfig', '.env.example', '.env.local', '.env.production', 'Pipfile', 'Tiltfile', 'Rakefile', 'Jenkinsfile'])(
        'a name without an extension, %s',
        (text) => {
            expect(parseFileRef(text)).toEqual(file(text));
        }
    );

    test.each(['.foo.bar', 'Pipfiles', 'Tiltfiles', 'file'])('a name that only looks like one stays text, %s', (text) => {
        expect(parseFileRef(text)).toBeNull();
    });

    test.each([
        ['src/foo.ts:const', file('src/foo.ts')],
        ['foo.ts:const', file('foo.ts')],
        ['src/foo.ts:12:const', file('src/foo.ts', { line: 12 })],
        ['src/foo.ts:12:5:const', file('src/foo.ts', { line: 12, column: 5 })],
        ['C:\\project\\foo.ts:const', file('C:\\project\\foo.ts')]
    ])('grep output links the file and drops the matched text, %s', (text, expected) => {
        expect(parseFileRef(text)).toEqual(expected);
    });

    test.each(['mailto:me@example.com', 'https://ruimte.app/docs.md', 'localhost:3000', 'error:something', 'src/foo.ts:0:const'])(
        'a colon that is not grep output stays text, %s',
        (text) => {
            expect(parseFileRef(text)).toBeNull();
        }
    );
});

describe('resolveFileRef', () => {
    test('a relative reference counts from the folder it was read in, even when it climbs out of it', () => {
        expect(resolveFileRef('/repo', { path: 'src/main.ts', directory: false })).toBe('/repo/src/main.ts');
        expect(resolveFileRef('/repo/apps/client', { path: '../server/main.ts', directory: false })).toBe('/repo/apps/server/main.ts');
    });

    test('an absolute reference needs no folder, a relative one has nowhere to go without it', () => {
        expect(resolveFileRef(null, { path: '/repo/src/main.ts', directory: false })).toBe('/repo/src/main.ts');
        expect(resolveFileRef(null, { path: 'src/main.ts', directory: false })).toBeNull();
    });

    test('a directory resolves without its trailing separator, the way a tab and a reveal name one', () => {
        expect(resolveFileRef('/repo', { path: 'src/usage/', directory: true })).toBe('/repo/src/usage');
        expect(resolveFileRef(null, { path: '/repo/src/usage/', directory: true })).toBe('/repo/src/usage');
    });
});

describe('normalizedPath', () => {
    test('takes out the dots, so one file reached two ways is one path', () => {
        expect(normalizedPath('/repo/./src/../lib/a.ts')).toBe('/repo/lib/a.ts');
        expect(normalizedPath('/repo/src/')).toBe('/repo/src');
        expect(normalizedPath('/../a.ts')).toBe('/a.ts');
        expect(normalizedPath('C:\\repo\\src\\..\\a.ts')).toBe('C:\\repo\\a.ts');
        expect(normalizedPath('../a.ts')).toBe('../a.ts');
    });

    test('a backslash in a POSIX path stays part of its name', () => {
        expect(normalizedPath('/repo/a \\ b/./same.ts')).toBe('/repo/a \\ b/same.ts');
        expect(resolveFileRef('/repo/a \\ b', { path: 'same.ts', directory: false })).toBe('/repo/a \\ b/same.ts');
        expect(normalizedPath('C:/repo\\src/..\\a.ts')).toBe('C:/repo/a.ts');
    });
});

describe('openFileLink', () => {
    beforeEach(() => {
        // Without a project id, the tabs stay out of the storage the test environment does not have.
        useFiles.setState({ projectId: null, tabs: [], focusRequest: null, reveal: null, revealLine: null });
        useDocument.getState().load(null, null);
        useProject.setState({ current: { folder: '/repo' } as never });
    });

    afterEach(() => {
        useProject.setState({ current: null });
    });

    test('a file opens as a tab, and a host takes a cell of the grid', async () => {
        await openFileLink('/repo', { path: 'src/main.ts', directory: false });
        expect(useFiles.getState().tabs.map((tab) => tab.key)).toEqual(['/repo/src/main.ts']);
        expect(useDocument.getState().activeViewId).toBe('/repo/src/main.ts');
    });

    test('the line or range a reference names travels to the viewer, once per ask', async () => {
        await openFileLink('/repo', { path: 'src/main.ts', line: 42, directory: false });
        expect(useFiles.getState().revealLine).toEqual({ key: '/repo/src/main.ts', line: 42, nonce: 1 });
        await openFileLink('/repo', { path: 'src/main.ts', line: 12, column: 4, endLine: 16, directory: false });
        expect(useFiles.getState().revealLine).toEqual({ key: '/repo/src/main.ts', line: 12, column: 4, endLine: 16, nonce: 2 });
    });

    test('a file without a line leaves the jump that was asked for before it alone', async () => {
        await openFileLink('/repo', { path: 'src/main.ts', line: 42, directory: false });
        await openFileLink('/repo', { path: 'src/other.ts', directory: false });
        expect(useFiles.getState().revealLine?.line).toBe(42);
    });

    test('a folder is brought into view in the files panel instead of opened as a tab', async () => {
        await openFileLink('/repo', { path: 'src/usage/', directory: true });
        expect(useFiles.getState().tabs).toEqual([]);
        expect(useFiles.getState().reveal?.path).toBe('/repo/src/usage');
    });

    test('a relative reference with no folder to count from opens nothing', async () => {
        await openFileLink(null, { path: 'src/main.ts', directory: false });
        expect(useFiles.getState().tabs).toEqual([]);
        expect(useDocument.getState().layout).toBeNull();
    });
});

describe('openFileLink on a machine that locates files', () => {
    const asked: FsLocatePayload[] = [];
    let matches: string[] = [];
    let restore: () => void = () => undefined;

    beforeEach(() => {
        asked.length = 0;
        useFiles.setState({ projectId: null, tabs: [], focusRequest: null, reveal: null, revealLine: null });
        useDocument.getState().load(null, null);
        useProject.setState({ current: { folder: '/repo' } as never, currentEndpointId: currentEndpointId() });
        useFileChoice.setState({ choice: null });
        useToasts.setState({ toasts: [] } as never);
        const transport = machineTransport(currentEndpointId());
        Object.defineProperty(transport, 'connection', { configurable: true, get: () => ({ status: 'open', features: ['fs.locate'] }) });
        const request = spyOn(transport, 'request').mockImplementation((async (type: RequestType, payload: unknown) => {
            if (type === 'fs.locate') {
                asked.push(payload as FsLocatePayload);
                return { matches };
            }
            throw new Error(`unexpected ${type}`);
        }) as never);
        restore = () => {
            request.mockRestore();
            delete (transport as unknown as Record<string, unknown>).connection;
        };
    });

    afterEach(() => {
        restore();
        useProject.setState({ current: null, currentEndpointId: null });
        useFileChoice.setState({ choice: null });
    });

    test("asks with the agent's folder and the project's, and opens the one place the machine names", async () => {
        matches = ['/repo/lib/src/a.ts'];
        await openFileLink('/worktree', { path: 'src/a.ts', line: 3, directory: false });
        expect(asked).toEqual([{ path: 'src/a.ts', cwd: '/worktree', folder: '/repo' }]);
        expect(useFiles.getState().tabs.map((tab) => tab.key)).toEqual(['/repo/lib/src/a.ts']);
        expect(useFiles.getState().revealLine?.line).toBe(3);
    });

    test('a path that is nowhere opens nothing and says so', async () => {
        matches = [];
        await openFileLink('/repo', { path: 'src/gone.ts', directory: false });
        expect(useFiles.getState().tabs).toEqual([]);
        expect(useToasts.getState().toasts.map((toast) => toast.title)).toEqual(['src/gone.ts is not on this machine']);
    });

    test('more than one place asks the person which one', async () => {
        matches = ['/repo/lib/src/a.ts', '/repo/other/src/a.ts'];
        await openFileLink('/repo', { path: 'src/a.ts', directory: false });
        expect(useFiles.getState().tabs).toEqual([]);
        expect(useFileChoice.getState().choice?.matches).toEqual(matches);
    });
});
