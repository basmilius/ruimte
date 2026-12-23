import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import { FakeWatch } from '@adecore/agents/testing';
import { EXTENSION_FILE_MAX_BYTES, EXTENSION_TEXT_MAX_BYTES } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { SharedWatch } from '../disk/shared-watch.ts';
import { FolderWatcher } from '../fs/watch.ts';
import { extensionProjectFiles, type ExtensionFilesPort } from './project-files.ts';
import { extensionFailureOf } from './refusal.ts';

const REPLACE = { replace: true };

let root: string;
let folder: string;
let fake: FakeWatch;
let files: ExtensionFilesPort;
// What went to the trash, by its path in the project.
let trashed: string[];
// What happens while the machine judges a path, for a test of what another process does meanwhile.
let judging: (path: string) => Promise<void>;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-extension-files-')));
    folder = join(root, 'project');
    await mkdir(join(folder, 'src'), { recursive: true });
    await mkdir(join(root, 'home'), { recursive: true });
    await writeFile(join(folder, 'harbor.yaml'), 'services:\n');
    await writeFile(join(folder, 'src', 'app.ts'), 'export {};\n');
    await writeFile(join(folder, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    await writeFile(join(root, 'secret.txt'), 'Not of the project');
    await writeFile(join(root, 'home', 'local.key'), 'The machine alone reads this');
    await symlink(join(root, 'secret.txt'), join(folder, 'linked.txt'));
    await symlink(join(root, 'home'), join(folder, 'machine'));
    fake = new FakeWatch();
    trashed = [];
    judging = async () => undefined;

    const machineHome = new MachineHome(join(root, 'home'));

    files = extensionProjectFiles({
        folderOf: (projectId) => (projectId === 'p1' ? folder : null),
        machineHome: {
            refuse: async (path) => {
                await judging(path);
                await machineHome.refuse(path);
            },
            refuseHolding: (path) => machineHome.refuseHolding(path),
            policy: () => machineHome.policy()
        },
        // As the daemon wires it: one platform watcher per folder, shared by every watch of it.
        watcher: new FolderWatcher('darwin', new SharedWatch({ platform: 'darwin', seams: fake }), 0),
        // What git would list of the project, without a process of its own.
        listFiles: async () => ({
            files: ['harbor.yaml', 'src/app.ts', 'src/deep/util.ts', 'docs/guide.md', '.ruimte/project.json', 'logo.png'],
            truncated: false
        }),
        async trash(path) {
            trashed.push(path.slice(folder.length + 1));
            await rename(path, join(root, `trashed-${trashed.length}`));
        }
    });
});

afterEach(async () => {
    files.unwatchAll('dev.harbor');
    files.unwatchAll('dev.lintel');
    await rm(root, { recursive: true, force: true });
});

describe('the files of a project as an extension reads them', () => {
    test('are text files and folders inside the project folder', async () => {
        expect(await files.readText('p1', 'harbor.yaml')).toMatchObject({ text: 'services:\n' });
        expect(await files.readText('p1', join(folder, 'src', 'app.ts'))).toMatchObject({ text: 'export {};\n' });
        expect(await files.list('p1', 'src')).toEqual({ entries: [{ path: 'src/app.ts', name: 'app.ts', kind: 'file' }], truncated: false });
        await expect(files.readText('p1', 'logo.png')).rejects.toMatchObject({ code: 'refused', message: 'logo.png is not a text file' });
    });

    test('are never a file outside it, through a path, a link or the state of the machine', async () => {
        await expect(files.readText('p1', '../secret.txt')).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.readText('p1', 'linked.txt')).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.readText('p1', 'machine/local.key')).rejects.toThrow();
        await expect(files.list('p1', '..')).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.watch('dev.harbor', '1', 'p1', '../secret.txt', () => undefined)).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.readText('gone', 'harbor.yaml')).rejects.toMatchObject({ code: 'not-found' });
    });

    test('are never new bytes under the version they had before, when somebody writes them meanwhile', async () => {
        for (const read of ['readText', 'readBytes'] as const) {
            let judged = 0;

            // The first time is before the file opens, the second once its version was taken.
            judging = async (path) => {
                judged += 1;

                if (judged === 2) {
                    await writeFile(path, `services: # ${read}\n`);
                }
            };

            await expect(files[read]('p1', 'harbor.yaml')).rejects.toMatchObject({ code: 'conflict' });
            judging = async () => undefined;
            await files[read]('p1', 'harbor.yaml');
        }
    });

    test('are looked for in no folder of .git or .ruimte, which says so rather than that it is empty', async () => {
        await mkdir(join(folder, '.git'));
        await mkdir(join(folder, '.ruimte'));
        await symlink(join(folder, '.ruimte'), join(folder, 'state'), 'dir');

        for (const closed of ['.git', '.ruimte', 'src/../.ruimte', 'state']) {
            await expect(files.find('p1', { folder: closed })).rejects.toMatchObject({ code: 'refused' });
            await expect(files.search('p1', 'rev', { folder: closed })).rejects.toMatchObject({ code: 'refused' });
        }

        expect(await files.find('p1', { folder: 'gone' })).toEqual({ paths: [], truncated: false });
    });

    test('are never under .git or .ruimte, by name or through a folder in the project that leads there', async () => {
        await mkdir(join(folder, '.git'));
        await mkdir(join(folder, '.ruimte', 'private'), { recursive: true });
        await writeFile(join(folder, '.git', 'config'), '[remote "origin"]\n');
        await writeFile(join(folder, '.ruimte', 'private', 'project.json'), '{}');
        await symlink(join(folder, '.git'), join(folder, 'repo'));
        await symlink(join(folder, '.ruimte', 'private'), join(folder, 'mine'));
        await symlink(join(folder, '.git', 'config'), join(folder, 'config.txt'));

        for (const path of ['.git/config', '.ruimte/private/project.json', 'repo/config', 'mine/project.json', 'config.txt']) {
            await expect(files.readText('p1', path)).rejects.toMatchObject({ code: 'refused' });
            await expect(files.readBytes('p1', path)).rejects.toMatchObject({ code: 'refused' });
            await expect(files.check('p1', path)).rejects.toMatchObject({ code: 'refused' });
        }

        for (const path of ['.git', '.ruimte/private', 'repo', 'mine']) {
            await expect(files.list('p1', path)).rejects.toMatchObject({ code: 'refused' });
        }

        await expect(files.watch('dev.harbor', '1', 'p1', 'repo', () => undefined)).rejects.toMatchObject({ code: 'refused' });
    });

    test('say what a path is without reading it, and refuse one that leads out', async () => {
        expect(await files.check('p1', 'harbor.yaml')).toBe('file');
        expect(await files.check('p1', 'src')).toBe('directory');
        expect(await files.check('p1', 'later.yaml')).toBe('missing');
        await expect(files.check('p1', 'linked.txt')).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.check('p1', 'machine/local.key')).rejects.toThrow();
    });

    test('take a file that is not there yet as inside a project folder reached through a link', async () => {
        await symlink(folder, join(root, 'linked-project'));

        const linked = extensionProjectFiles({
            folderOf: () => join(root, 'linked-project'),
            machineHome: new MachineHome(join(root, 'home')),
            watcher: new FolderWatcher('darwin', new SharedWatch({ platform: 'darwin', seams: fake }), 0),
            listFiles: async () => ({ files: [], truncated: false }),
            trash: async () => undefined
        });

        await expect(linked.readText('p1', 'later.yaml')).rejects.not.toMatchObject({ code: 'outside-project' });
        await linked.watch('dev.harbor', '1', 'p1', 'later.yaml', () => undefined);
        linked.unwatchAll('dev.harbor');
    });

    test('tell a watch of one file of that file alone, also one a save swaps in or that is not there yet', async () => {
        let harbor = 0;
        let later = 0;

        await files.watch('dev.harbor', '1', 'p1', 'harbor.yaml', () => (harbor += 1));
        await files.watch('dev.harbor', '2', 'p1', 'later.yaml', () => (later += 1));

        fake.on(folder).emit(join('src', 'app.ts'));
        await fake.settle();

        expect([harbor, later]).toEqual([0, 0]);

        // The folder is what is followed, so a new file under the old name is still that file.
        fake.on(folder).emit('harbor.yaml');
        fake.on(folder).emit('later.yaml');
        await fake.settle();

        expect([harbor, later]).toEqual([1, 1]);
    });

    test('tell a watch of a folder of everything under it, until that watch or all of its extension let go', async () => {
        let lintel = 0;
        let harbor = 0;

        await files.watch('dev.lintel', '1', 'p1', '.', () => (lintel += 1));
        await files.watch('dev.harbor', '1', 'p1', 'harbor.yaml', () => (harbor += 1));
        fake.on(folder).emit(join('src', 'app.ts'));
        await fake.settle();

        expect([lintel, harbor]).toEqual([1, 0]);

        files.unwatch('dev.lintel', '1');
        fake.on(folder).emit('harbor.yaml');
        await fake.settle();

        expect([lintel, harbor]).toEqual([1, 1]);

        files.unwatchAll('dev.harbor');

        // Nobody follows the folder any more, so nothing watches it.
        expect(fake.openOn(folder)).toEqual([]);
    });

    test('tell a watch of a burst that names no file, since it may have touched what the watch follows', async () => {
        const heard: (string[] | null)[] = [];

        await files.watch('dev.harbor', '1', 'p1', 'harbor.yaml', (paths) => heard.push(paths));
        fake.on(folder).emit(null);
        await fake.settle();

        expect(heard).toEqual([null]);
    });

    test('tell a watch of a folder which files under it changed, relative to the project folder', async () => {
        const heard: (string[] | null)[] = [];

        await files.watch('dev.lintel', '1', 'p1', 'src', (paths) => heard.push(paths));
        fake.on(join(folder, 'src')).emit('app.ts');
        await fake.settle();

        expect(heard).toEqual([['src/app.ts']]);
    });
});

describe('the files of a project as an extension writes them', () => {
    test('are text or bytes, over a file or as a new one with its folders, each answering the version it wrote', async () => {
        const over = await files.writeText('p1', 'harbor.yaml', 'services: {}\n');
        const made = await files.writeBytes('p1', 'assets/icons/logo.png', new Uint8Array([0x89, 0x50, 0, 0xff]), {});

        expect(await readFile(join(folder, 'harbor.yaml'), 'utf8')).toBe('services: {}\n');
        expect([...(await readFile(join(folder, 'assets', 'icons', 'logo.png')))]).toEqual([0x89, 0x50, 0, 0xff]);
        expect(await files.readText('p1', 'harbor.yaml')).toEqual({ text: 'services: {}\n', version: over });
        expect(await files.readBytes('p1', 'assets/icons/logo.png')).toEqual({ bytes: new Uint8Array([0x89, 0x50, 0, 0xff]), version: made });
    });

    test('change only the version a read named, and refuse it once the file changed, was swapped or is gone', async () => {
        const { version } = await files.readText('p1', 'harbor.yaml');
        const next = await files.writeText('p1', 'harbor.yaml', 'one\n', version);

        expect(next).not.toBe(version);
        await expect(files.writeText('p1', 'harbor.yaml', 'two\n', version)).rejects.toMatchObject({ code: 'stale' });

        await rm(join(folder, 'harbor.yaml'));

        await expect(files.writeText('p1', 'harbor.yaml', 'three\n', next)).rejects.toMatchObject({ code: 'stale' });
        expect(await readFile(join(folder, 'src', 'app.ts'), 'utf8')).toBe('export {};\n');
    });

    test('never leave the project, follow a link or touch the state of a repository or of Ruimte', async () => {
        const bytes = new Uint8Array([1]);

        await expect(files.writeBytes('p1', '../secret.txt', bytes, REPLACE)).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.writeBytes('p1', 'linked.txt', bytes, REPLACE)).rejects.toMatchObject({ code: 'outside-project' });
        await expect(files.writeBytes('p1', 'machine/local.key', bytes, REPLACE)).rejects.toThrow();
        await expect(files.writeBytes('p1', '.git/config', bytes, REPLACE)).rejects.toMatchObject({ code: 'refused' });
        await expect(files.writeBytes('p1', '.ruimte/designs/a.json', bytes, REPLACE)).rejects.toMatchObject({ code: 'refused' });
        await expect(files.readBytes('p1', 'linked.txt')).rejects.toMatchObject({ code: 'outside-project' });
        expect(await readFile(join(root, 'secret.txt'), 'utf8')).toBe('Not of the project');
    });

    test('never write under .ruimte through a folder in the project that leads there, made or replaced', async () => {
        await mkdir(join(folder, '.ruimte', 'designs'), { recursive: true });
        await writeFile(join(folder, '.ruimte', 'designs', 'a.json'), '{}');
        await symlink(join(folder, '.ruimte', 'designs'), join(folder, 'designs'));

        for (const path of ['designs/a.json', 'designs/b.json']) {
            await expect(files.writeText('p1', path, '[]')).rejects.toMatchObject({ code: 'ruimte-state' });
            await expect(files.writeBytes('p1', path, new Uint8Array([91, 93]), REPLACE)).rejects.toMatchObject({ code: 'ruimte-state' });
        }

        expect(await readFile(join(folder, '.ruimte', 'designs', 'a.json'), 'utf8')).toBe('{}');
        expect(await readFile(join(folder, '.ruimte', 'designs', 'b.json'), 'utf8').catch(() => null)).toBeNull();
    });

    test('swap bytes that are there only when asked to, or by the version a read named', async () => {
        const { version } = await files.readBytes('p1', 'harbor.yaml');

        await expect(files.writeBytes('p1', 'harbor.yaml', new Uint8Array([1]), {})).rejects.toMatchObject({ code: 'exists' });
        await expect(files.writeBytes('p1', 'harbor.yaml', new Uint8Array([1]), { version: '0' })).rejects.toMatchObject({ code: 'conflict' });

        const next = await files.writeBytes('p1', 'harbor.yaml', new Uint8Array([1]), { version });

        await files.writeBytes('p1', 'harbor.yaml', new Uint8Array([2]), { replace: true });
        await expect(files.writeBytes('p1', 'harbor.yaml', new Uint8Array([3]), { version: next })).rejects.toMatchObject({ code: 'conflict' });
        expect(await files.readBytes('p1', 'harbor.yaml')).toMatchObject({ bytes: new Uint8Array([2]) });
    });

    test('carry at most what the machine reads of one file, as bytes and as text', async () => {
        await expect(files.writeBytes('p1', 'big.bin', new Uint8Array(EXTENSION_FILE_MAX_BYTES + 1), {})).rejects.toMatchObject({ code: 'limit' });
        await expect(files.writeText('p1', 'big.txt', 'x'.repeat(EXTENSION_TEXT_MAX_BYTES + 1))).rejects.toMatchObject({ code: 'limit' });
    });
});

describe('the files of a project as an extension moves them', () => {
    const there = (path: string) =>
        lstat(join(folder, path)).then(
            () => true,
            () => false
        );

    test('take another path with the folders above it, and never the place of what is there', async () => {
        await files.createFolder('p1', 'notes/drafts');
        await files.rename('p1', 'harbor.yaml', 'deploy/new/harbor.yaml');

        expect(await readFile(join(folder, 'deploy', 'new', 'harbor.yaml'), 'utf8')).toBe('services:\n');
        expect(await there('harbor.yaml')).toBe(false);
        expect(await files.check('p1', 'notes/drafts')).toBe('directory');
        await expect(files.createFolder('p1', 'src')).rejects.toMatchObject({ code: 'exists' });
        await expect(files.rename('p1', 'logo.png', 'src/app.ts')).rejects.toMatchObject({ code: 'exists' });
        await expect(files.rename('p1', 'gone.md', 'here.md')).rejects.toMatchObject({ code: 'not-found' });
        expect(await readFile(join(folder, 'src', 'app.ts'), 'utf8')).toBe('export {};\n');
    });

    test('go to the trash as a whole, and stay where the machine has none', async () => {
        await files.remove('p1', 'src');

        expect(trashed).toEqual(['src']);
        expect(await there('src')).toBe(false);
        await expect(files.remove('p1', 'src')).rejects.toMatchObject({ code: 'not-found' });

        const without = extensionProjectFiles({
            folderOf: () => folder,
            machineHome: new MachineHome(join(root, 'home')),
            watcher: new FolderWatcher('darwin', new SharedWatch({ platform: 'darwin', seams: fake }), 0),
            listFiles: async () => ({ files: [], truncated: false }),
            trash: async () => {
                throw new CodedError('trash-unsupported', 'This machine has no trash');
            }
        });
        const refused = await without.remove('p1', 'harbor.yaml').then(
            () => null,
            (e: unknown) => extensionFailureOf(e).code
        );

        expect(refused).toBe('refused');
        expect(await there('harbor.yaml')).toBe(true);
    });

    test('never leave the project or reach .git or .ruimte, from or to, by any case or through a link', async () => {
        await mkdir(join(folder, '.git', 'hooks'), { recursive: true });
        await mkdir(join(folder, '.ruimte', 'designs'), { recursive: true });
        await writeFile(join(folder, '.git', 'config'), 'config');
        await writeFile(join(folder, '.ruimte', 'designs', 'a.json'), '{}');
        await mkdir(join(root, 'elsewhere'));
        await writeFile(join(root, 'elsewhere', 'a.txt'), 'Not of the project');
        await symlink(join(root, 'elsewhere'), join(folder, 'out'));
        await symlink(join(folder, '.git'), join(folder, 'repo'));
        await symlink(join(folder, '.ruimte', 'designs'), join(folder, 'designs'));

        const closed = ['.git/config', '.GIT/config', '.git', '.ruimte', '.ruimte/designs/a.json', 'repo/config', 'designs/a.json', 'repo'];
        const outside = ['../secret.txt', 'out/a.txt', 'linked.txt'];

        for (const path of [...closed, ...outside]) {
            await expect(files.remove('p1', path)).rejects.toThrow();
            await expect(files.rename('p1', path, 'taken.txt')).rejects.toThrow();
        }

        for (const path of [
            '../moved.yaml',
            'out/moved.yaml',
            '.git/hooks/pre-commit',
            '.Git/hooks/pre-commit',
            'repo/hooks/pre-commit',
            'designs/moved.yaml'
        ]) {
            await expect(files.rename('p1', 'harbor.yaml', path)).rejects.toThrow();
            await expect(files.createFolder('p1', path)).rejects.toThrow();
        }

        expect(trashed).toEqual([]);
        expect(await there('harbor.yaml')).toBe(true);
        expect(await there('taken.txt')).toBe(false);
        expect(await readFile(join(root, 'elsewhere', 'a.txt'), 'utf8')).toBe('Not of the project');
        expect(await lstat(join(folder, '.git', 'hooks', 'pre-commit')).catch(() => null)).toBeNull();
    });

    test('take no folder along that holds the state of a repository or of Ruimte deeper down', async () => {
        await mkdir(join(folder, 'packages', 'shop', '.ruimte'), { recursive: true });
        await mkdir(join(folder, 'vendor', 'lib', 'deep'), { recursive: true });
        // A worktree and a submodule have a file of that name.
        await writeFile(join(folder, 'vendor', 'lib', 'deep', '.git'), 'gitdir: elsewhere');

        for (const path of ['packages', 'packages/shop', 'vendor', 'vendor/lib/deep']) {
            await expect(files.remove('p1', path)).rejects.toMatchObject({ code: 'refused' });
            await expect(files.rename('p1', path, 'taken')).rejects.toMatchObject({ code: 'refused' });
        }

        expect(trashed).toEqual([]);
        expect(await there('taken')).toBe(false);
    });

    test('take a link to such a folder, which stays where it is', async () => {
        await mkdir(join(folder, 'vendor', '.git'), { recursive: true });
        await symlink(join(folder, 'vendor'), join(folder, 'alias'));
        await files.remove('p1', 'alias');

        expect(trashed).toEqual(['alias']);
        expect(await there('vendor/.git')).toBe(true);
    });

    test('are closed in the `.ruimte` of a project deeper down as in that of the project itself', async () => {
        await mkdir(join(folder, 'packages', 'shop', '.ruimte'), { recursive: true });
        await writeFile(join(folder, 'packages', 'shop', '.ruimte', 'project.json'), '{}');

        const path = 'packages/shop/.ruimte/project.json';

        await expect(files.readText('p1', path)).rejects.toMatchObject({ code: 'refused' });
        await expect(files.writeText('p1', path, '{}')).rejects.toMatchObject({ code: 'refused' });
        await expect(files.list('p1', 'packages/shop/.ruimte')).rejects.toMatchObject({ code: 'refused' });
        await expect(files.remove('p1', path)).rejects.toMatchObject({ code: 'refused' });
    });
});

describe('the files of a project as an extension finds them', () => {
    test('are what git lists, by end and glob under a folder, sorted, and never the state of Ruimte', async () => {
        await mkdir(join(folder, 'src', 'deep'), { recursive: true });
        await mkdir(join(folder, 'docs'));
        await writeFile(join(folder, 'src', 'deep', 'util.ts'), '');
        await writeFile(join(folder, 'docs', 'guide.md'), '');

        expect(await files.find('p1', { extensions: ['ts'] })).toEqual({ paths: ['src/app.ts', 'src/deep/util.ts'], truncated: false });
        // A client from before the API took them without the dot still sends one.
        expect(await files.find('p1', { extensions: ['.ts'] })).toEqual({ paths: ['src/app.ts', 'src/deep/util.ts'], truncated: false });
        expect(await files.find('p1', { globs: ['**/*.md', '*.yaml'] })).toEqual({ paths: ['docs/guide.md', 'harbor.yaml'], truncated: false });
        expect(await files.find('p1', { folder: 'src', limit: 1 })).toEqual({ paths: ['src/app.ts'], truncated: true });
        expect((await files.find('p1', {})).paths).not.toContain('.ruimte/project.json');
        await expect(files.find('p1', { folder: '..' })).rejects.toMatchObject({ code: 'outside-project' });
    });

    test('leave out a listed file that is no longer there', async () => {
        await rm(join(folder, 'logo.png'));

        expect((await files.find('p1', {})).paths).not.toContain('logo.png');
    });
});
