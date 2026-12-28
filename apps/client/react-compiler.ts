import { fileURLToPath } from 'node:url';
import type { ReactCompilerOptions } from 'oxc-transform-react';
import { escapeRegExp } from './src/find/escape-regexp.ts';

/*
 * Which modules the React Compiler takes, for the Vite build and the tests alike: the client's own
 * source and the TypeScript of ADE CORE's React packages, which the `source` condition hands the app
 * in place of the `dist` they compile the same way.
 */

/* Match the native compiler filter in @vitejs/plugin-react. */
export const MAY_HOLD_REACT = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

/* What the compiled code imports in place of `react/compiler-runtime`. */
export const COMPILER_RUNTIME = fileURLToPath(new URL('./src/compiler-runtime.ts', import.meta.url));

/* From npm, Vite would pre-bundle these, which runs no plugin over them; served as modules they compile the way a linked checkout does. */
export const REACT_COMPILED_PACKAGES = ['@adecore/ui', '@adecore/terminal', '@adecore/agents-react', '@adecore/editor-react', '@adecore/charts'];

// Bun passes native paths and Vite uses forward slashes even on Windows.
function sourcePattern(directory: string, local = false): RegExp {
    const prefix = directory
        .split(/[\\/]/)
        .map(escapeRegExp)
        .join(String.raw`[\\/]`);

    return new RegExp(String.raw`${local ? '^' : ''}${prefix}.*\.tsx?(?:$|\?)`);
}

const localSources = ['./src/', '../../extensions/'].map((path) => fileURLToPath(new URL(path, import.meta.url)));
const packageSources = REACT_COMPILED_PACKAGES.flatMap((name) => [`/adecore/packages/${name.slice('@adecore/'.length)}/src/`, `/node_modules/${name}/src/`]);

export const REACT_COMPILED = [...localSources.map((path) => sourcePattern(path, true)), ...packageSources.map((path) => sourcePattern(path))];

// The native Vite plugin also handles Fast Refresh. Linked database views need refresh alone.
export const REACT_DEV_SOURCES = [...REACT_COMPILED, sourcePattern('/adecore/packages/database/src/')];

export const REACT_COMPILER_OPTIONS = {
    target: '19',
    // A function the compiler cannot prove safe stays as written instead of failing the build.
    panicThreshold: 'none',
    // Oxc otherwise skips installed packages. Keep refresh-only views out of the compiler.
    sources: [...localSources, ...packageSources].flatMap((path) => [path.replaceAll('\\', '/'), path.replaceAll('/', '\\')])
} satisfies ReactCompilerOptions;

export const REACT_COMPILER_LEFT_OUT = [/\.test\.tsx?(?:$|\?)/, /[\\/]src[\\/]worker[\\/]/];

export function compiledByReactCompiler(path: string): boolean {
    return REACT_COMPILED.some((pattern) => pattern.test(path)) && !REACT_COMPILER_LEFT_OUT.some((pattern) => pattern.test(path));
}
