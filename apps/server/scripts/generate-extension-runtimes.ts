import type { BunPlugin } from 'bun';
/*
 * Bundles what an extension's own process runs, what `ruimte extension test` preloads, and the `server/` of every
 * built-in of the machine, each into a file the daemon carries as text: a compiled daemon has no source tree to import
 * from. `--check` fails on a stale one.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { bundleServerModule } from '../src/extensions/pack.ts';
import { BUILT_IN_EXTENSION_FOLDERS } from '../src/extensions/provenance.ts';

const SOURCE = join(import.meta.dir, '..', 'src', 'extensions');
const BUNDLES = [
    { entry: 'server-runtime.ts', output: 'generated/server-runtime.js' },
    { entry: 'test-runtime.ts', output: 'generated/test-runtime.js' }
];
const BUILT_IN_FOLDER = 'generated/built-ins';
const BUILT_IN_INDEX = 'generated/built-ins.js';
// Under `packages/contracts`, from `SOURCE`, since the shell and the client import no file of the daemon.
const MANIFESTS = '../../../../packages/contracts/src/machine-built-ins.generated.ts';
// The author's project brings its own React, which a test of a surface draws with.
const EXTERNAL = ['react', 'react-dom', 'react-dom/server'];
const PRAGMA = '// @bun\n';

// The bundle names each module by its path from here, so the output is the same from whichever folder this runs.
process.chdir(join(import.meta.dir, '..', '..', '..'));

function headed(text: string, from: string): string {
    const header = `// Generated from ${from} by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.\n`;

    // The pragma stays first, where Bun reads it.
    return text.startsWith(PRAGMA) ? `${PRAGMA}${header}${text.slice(PRAGMA.length)}` : `${header}${text}`;
}

/*
 * ADE CORE comes from npm or from its linked checkout, which brings a zod of its own. One zod and one name for each of its
 * modules keep the bundle the same either way, so `--check` holds a commit made on a linked checkout too.
 */
const ONE_ZOD: BunPlugin = {
    name: 'one-zod',
    setup(build) {
        build.onResolve({ filter: /^zod(\/|$)/ }, ({ path }) => ({ path: Bun.resolveSync(path, SOURCE) }));
    }
};
const ADECORE_MODULE = /^\/\/ \S*?(?:adecore\/packages|node_modules\/@adecore)\/(\S+)$/gm;

async function bundled(entry: string): Promise<string> {
    const build = await Bun.build({ entrypoints: [join(SOURCE, entry)], target: 'bun', format: 'esm', external: EXTERNAL, plugins: [ONE_ZOD] });
    const [output] = build.outputs;

    if (!build.success || output === undefined) {
        throw new Error(`${entry} did not bundle: ${build.logs.join('\n')}`);
    }

    return headed((await output.text()).replaceAll(ADECORE_MODULE, '// @adecore/$1'), `apps/server/src/extensions/${entry}`);
}

/* Every file of the built-ins by its path under `SOURCE`: one module per built-in, and the index that names them all. */
async function builtInFiles(): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    const imports: string[] = [];
    const entries: string[] = [];
    const manifests: object[] = [];

    for (const [at, folder] of BUILT_IN_EXTENSION_FOLDERS.entries()) {
        const { manifest, source } = await bundleServerModule(folder);
        const file = `${manifest.id}.js`;

        manifests.push(manifest);
        files.set(`${BUILT_IN_FOLDER}/${file}`, headed(source, `${folder}/server`));
        imports.push(`import server${at} from './built-ins/${file}' with { type: 'text' };`);
        entries.push(`    { folder: ${JSON.stringify(folder)}, manifest: ${JSON.stringify(manifest)}, server: server${at} }`);
    }

    const list = entries.length === 0 ? '[]' : `[\n${entries.join(',\n')}\n]`;

    files.set(
        BUILT_IN_INDEX,
        headed(`${imports.map((line) => `${line}\n`).join('')}export const GENERATED_BUILT_INS = ${list};\n`, 'BUILT_IN_EXTENSION_FOLDERS')
    );
    files.set(MANIFESTS, manifestsModule(manifests));

    return files;
}

/*
 * The manifests alone, for the desktop shell and the client, which decide from them whether the quiet machine of mode
 * `none` is needed without starting it. A JSON text in one quoted line, the way the formatter keeps it.
 */
function manifestsModule(manifests: readonly object[]): string {
    const text = JSON.stringify(manifests).replaceAll('\\', '\\\\').replaceAll("'", "\\'");

    return headed(
        [
            '/* The manifests of the built-ins of the machine (`BUILT_IN_EXTENSION_FOLDERS`), read without starting a machine. */',
            'export const MACHINE_BUILT_IN_MANIFESTS: readonly unknown[] = JSON.parse(',
            `    '${text}'`,
            ');',
            ''
        ].join('\n'),
        'BUILT_IN_EXTENSION_FOLDERS'
    );
}

const check = process.argv.includes('--check');
const wanted = await builtInFiles();

for (const { entry, output } of BUNDLES) {
    wanted.set(output, await bundled(entry));
}

const builtInFolder = join(SOURCE, BUILT_IN_FOLDER);
const present = (await readdir(builtInFolder).catch(() => [])).map((name) => `${BUILT_IN_FOLDER}/${name}`);
const stale = present.filter((path) => !wanted.has(path));

for (const [path, contents] of wanted) {
    const destination = join(SOURCE, path);

    if (!check) {
        await mkdir(join(destination, '..'), { recursive: true });
        await writeFile(destination, contents);
    } else if ((await readFile(destination, 'utf8').catch(() => '')) !== contents) {
        throw new Error(`Stale generated file: ${relative(process.cwd(), destination)}. Run bun run generate:extension-runtimes`);
    }
}

if (check && stale.length > 0) {
    throw new Error(`Generated files of no built-in: ${stale.join(', ')}. Run bun run generate:extension-runtimes`);
}

for (const path of stale) {
    await rm(join(SOURCE, path));
}

console.log(`${check ? 'Checked' : 'Generated'} the extension runtimes and built-ins.`);
