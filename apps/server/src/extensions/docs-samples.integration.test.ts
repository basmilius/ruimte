import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { packExtension } from './pack.ts';
import { scaffoldFiles } from './scaffold.ts';

const REPOSITORY = resolve(import.meta.dir, '../../../..');
const DOCS = join(REPOSITORY, 'apps/site/src/app/docs/extensions');
// What a new extension installs is there for the extensions of this repository, so nothing comes from the network.
const INSTALLED = join(REPOSITORY, 'extensions/dev/harbor/node_modules');
const TYPESCRIPT = join(REPOSITORY, 'node_modules/typescript/bin/tsc');

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ruimte-docs-')));

interface Sample {
    language: string;
    code: string;
    // The paragraph above it, which names the file it is.
    above: string;
}

function pageOf(name: string): string {
    // A checkout on Windows may hold the page with its own line ends.
    return readFileSync(join(DOCS, name, 'page.mdx'), 'utf8').replaceAll('\r\n', '\n');
}

function samplesOf(page: string): Sample[] {
    return [...page.matchAll(/([^\n]*)\n\n```(\w+)\n([\s\S]*?)\n```/g)].map(([, above = '', language = '', code = '']) => ({
        language,
        code: `${code}\n`,
        above
    }));
}

function write(folder: string, files: Record<string, string>): void {
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), content);
    }
}

function projectIn(name: string, files: Record<string, string>): string {
    const folder = join(root, name);

    write(folder, files);
    // A junction needs no rights of its own on Windows, and is a plain link elsewhere.
    symlinkSync(INSTALLED, join(folder, 'node_modules'), 'junction');

    return folder;
}

/* Runs a program of the project to its end, with what it said for the failure. */
async function run(folder: string, args: string[]): Promise<{ code: number; said: string }> {
    const child = Bun.spawn([process.execPath, ...args], { cwd: folder, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);

    return { code, said: `${out}${err}` };
}

function typecheck(folder: string): Promise<{ code: number; said: string }> {
    return run(folder, [TYPESCRIPT, '-p', 'tsconfig.json', '--pretty', 'false']);
}

/* The project of the page: what `create` wrote, with each file the page shows in its place and without what it takes the place of. */
function projectOfPage(page: string, { id, name }: { id: string; name: string }): Record<string, string> {
    const files = scaffoldFiles({ id, name, description: '', parts: 'both', surface: 'panel', git: false });

    for (const { language, code, above } of samplesOf(page)) {
        if (language === 'bash') {
            continue;
        }

        const [path, replaced] = [...above.matchAll(/`([\w-]+(?:\/[\w.-]+)*\.(?:json|tsx?|css))`/g)].map(([, name]) => name);

        if (path === undefined) {
            throw new Error(`The page does not say which file this is:\n${code}`);
        }

        if (above.includes('takes the place of') && replaced !== undefined) {
            if (files[replaced] === undefined) {
                throw new Error(`The page says ${path} takes the place of ${replaced}, which create does not write`);
            }

            delete files[replaced];
        }

        files[path] = code;
    }

    return files;
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

const WHOLE = [
    {
        page: 'how-to/whole',
        id: 'acme.loose-ends',
        name: 'Loose ends',
        create: 'bunx ruimte extension create --yes --name "Loose ends" --id acme.loose-ends --parts both --surface panel',
        passes: '3 pass',
        // Only this one brings a stylesheet.
        packed: ['manifest.json', 'client/index.js', 'client/index.css', 'server/index.js']
    },
    {
        page: 'how-to/service',
        id: 'acme.tickets',
        name: 'Tickets',
        create: 'bunx ruimte extension create --yes --name Tickets --id acme.tickets --parts both --surface panel',
        passes: '4 pass',
        packed: ['manifest.json', 'client/index.js', 'server/index.js']
    }
];

describe.each(WHOLE)('the extension of $page', ({ page, id, name, create, passes, packed: parts }) => {
    let folder: string;

    beforeAll(() => {
        folder = projectIn(id, projectOfPage(pageOf(page), { id, name }));
    });

    test('starts from what the command on the page makes', () => {
        expect(samplesOf(pageOf(page)).find(({ language }) => language === 'bash')?.code).toStartWith(create);
    });

    test('holds to the types of the API under strict', async () => {
        expect(await typecheck(folder)).toEqual({ code: 0, said: '' });
    });

    test('passes its own tests', async () => {
        const { code, said } = await run(folder, [join(REPOSITORY, 'apps/server/src/main.ts'), 'extension', 'test']);

        expect(said).toContain(passes);
        expect(code).toBe(0);
    });

    test('packs both parts', async () => {
        const packed = await packExtension(folder);
        const { files } = JSON.parse(gunzipSync(readFileSync(packed.path)).toString('utf8')) as { files: Record<string, string> };

        expect(packed.path.endsWith(`${id}-1.0.0.rex`)).toBe(true);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(parts));
    });
});

test('the samples of a terminal profile and of the files of a project hold to the types under strict', async () => {
    const page = pageOf('server');
    const sampleUnder = (heading: string): string => samplesOf(page.slice(page.indexOf(`\n## ${heading}\n`)))[0]?.code ?? '';
    const scaffold = scaffoldFiles({ id: 'acme.shell', name: 'Shell', description: '', parts: 'server', surface: 'none', git: false });
    const [profile, files] = [sampleUnder('Terminal profiles'), sampleUnder('Files')];

    expect(profile).toStartWith('defineTerminalProfile({');
    expect(files).toStartWith('const { files } = inProject(project);');

    const folder = projectIn('server-page', {
        'tsconfig.json': scaffold['tsconfig.json'] ?? '',
        'server/index.ts': `import { defineTerminalProfile } from '@ruimte/extension/server';\n\n${profile}`,
        // The page has a project at hand there.
        'server/files.ts': `import { inProject, log, type ProjectInfo } from '@ruimte/extension/server';\n\ndeclare const project: ProjectInfo;\n\n${files}`
    });

    expect(await typecheck(folder)).toEqual({ code: 0, said: '' });
});
