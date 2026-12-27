import type { BunPlugin } from 'bun';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { transform } from 'oxc-transform-react';
import { builtInModule } from '../built-ins';
import { COMPILER_RUNTIME, compiledByReactCompiler, MAY_HOLD_REACT, REACT_COMPILED, REACT_COMPILED_PACKAGES, REACT_COMPILER_OPTIONS } from '../react-compiler';
import { withViteGlobs } from './vite-glob-transform';

const compiled = new Map<string, Promise<string>>();

async function compile(path: string): Promise<string> {
    const code = await Bun.file(path).text();

    if (!compiledByReactCompiler(path) || !MAY_HOLD_REACT.test(code)) {
        return code;
    }

    const result = await transform(path, code, { reactCompiler: REACT_COMPILER_OPTIONS });

    if (result.fatal) {
        throw new Error(`${path}: ${result.errors.map((error) => error.message).join('\n')}`);
    }

    return result.code;
}

function compiledOnce(path: string): Promise<string> {
    let code = compiled.get(path);
    if (code === undefined) {
        code = compile(path);
        compiled.set(path, code);
    }
    return code;
}

/*
 * Compiles every module up front, for a run whose tests draw the window or bundle the client: the lazy
 * views would otherwise be compiled inside the first test that opens them, against its timeout.
 */
export async function compileReactSourcesAhead(): Promise<void> {
    const client = join(import.meta.dir, '..');
    const extensions = join(client, '..', '..', 'extensions');
    const builtIns = [...ownModules(extensions, '**/package.json')].map(dirname);
    const roots = [join(client, 'src'), extensions, ...packageSources([client, ...builtIns])];
    const pending: Promise<string>[] = [];

    for (const root of roots) {
        for (const file of ownModules(root, '**/*.{ts,tsx}')) {
            if (compiledByReactCompiler(file)) {
                pending.push(compiledOnce(file));
            }
        }
    }

    await Promise.all(pending);
}

/*
 * The source of every copy of the compiled packages that the client and the built-ins reach. An install
 * keeps a copy per set of peers, and `@adecore/agents-react` reaches another `@adecore/ui` than the client.
 */
function packageSources(starts: readonly string[]): string[] {
    const found = new Set<string>();
    const pending = [...starts];
    while (pending.length > 0) {
        const from = pending.pop()!;
        for (const name of REACT_COMPILED_PACKAGES) {
            const folder = installedFrom(from, name);
            if (folder !== null && !found.has(folder)) {
                found.add(folder);
                pending.push(folder);
            }
        }
    }
    return [...found].map((folder) => join(folder, 'src')).filter((source) => existsSync(source));
}

function installedFrom(folder: string, name: string): string | null {
    for (let current = folder; ; current = dirname(current)) {
        const candidate = join(current, 'node_modules', name);
        if (existsSync(candidate)) {
            return realpathSync(candidate);
        }
        if (dirname(current) === current) {
            return null;
        }
    }
}

/* The modules under `root` that are its own: what a built-in installed is found through `packageSources`. */
function* ownModules(root: string, pattern: string): Generator<string> {
    for (const file of new Bun.Glob(pattern).scanSync({ cwd: root })) {
        if (!file.split(/[\\/]/).includes('node_modules')) {
            yield join(root, file);
        }
    }
}

const STOCK_RUNTIME = /(from\s*)(["'])react\/compiler-runtime\2/g;

/* Bun's runtime plugins leave a bare import to the package, whatever `onResolve` says, so a test points the compiled code at the client's runtime itself. */
function withClientRuntime(path: string, code: string): string {
    return path === COMPILER_RUNTIME ? code : code.replace(STOCK_RUNTIME, (_, from: string) => `${from}${JSON.stringify(COMPILER_RUNTIME)}`);
}

export const reactCompilerPlugin: BunPlugin = {
    name: 'react-compiler',
    setup(build) {
        build.onResolve({ filter: /^react\/compiler-runtime$/ }, (args) => (args.importer === COMPILER_RUNTIME ? undefined : { path: COMPILER_RUNTIME }));
        build.onLoad({ filter: new RegExp(REACT_COMPILED.map((pattern) => pattern.source).join('|')) }, async (args) => {
            // A query, such as a built-in's `?activate`, names another module of the same file.
            const [path = args.path] = args.path.split('?');
            const code = withClientRuntime(path, await withViteGlobs(path, await compiledOnce(path)));

            return { contents: builtInModule(args.path, code) ?? code, loader: path.endsWith('.tsx') ? 'tsx' : 'ts' };
        });
    }
};
