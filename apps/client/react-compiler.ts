import { fileURLToPath } from 'node:url';
import type { ReactCompilerOptions } from 'oxc-transform-react';
import { escapeRegExp } from './src/find/escape-regexp.ts';

/*
 * Which modules the React Compiler takes, for the Vite build and the tests alike: the client's own
 * source and the TypeScript of ADE CORE's React packages, which the `source` condition hands the app
 * in place of the `dist` they compile the same way.
 */

export const REACT_COMPILER_OPTIONS = {
    target: '19',
    // A function the compiler cannot prove safe stays as written instead of failing the build.
    panicThreshold: 'none',
    // Vite and the Bun preload already select the files. Override Oxc's exclusion of installed packages.
    sources: ['']
} satisfies ReactCompilerOptions;

/* Match the native compiler filter in @vitejs/plugin-react. */
export const MAY_HOLD_REACT = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;

/* What the compiled code imports in place of `react/compiler-runtime`. */
export const COMPILER_RUNTIME = fileURLToPath(new URL('./src/compiler-runtime.ts', import.meta.url));

/* From npm, Vite would pre-bundle these, which runs no plugin over them; served as modules they compile the way a linked checkout does. */
export const REACT_COMPILED_PACKAGES = ['@adecore/ui', '@adecore/terminal', '@adecore/agents-react', '@adecore/editor-react', '@adecore/charts'];

/* A linked checkout (`adecore/packages/ui/src`) or an install (`node_modules/@adecore/ui/src`). */
const ADECORE_SOURCES = new RegExp(
    String.raw`[\\/](?:adecore[\\/]packages|node_modules[\\/]@adecore)[\\/](?:${REACT_COMPILED_PACKAGES.map((name) => name.slice('@adecore/'.length)).join('|')})[\\/]src[\\/].*\.tsx?(?:$|\?)`
);

const CLIENT_SOURCES = new RegExp(`^${escapeRegExp(fileURLToPath(new URL('./src/', import.meta.url)))}.*\\.tsx?(?:$|\\?)`);

// A built-in is the client's own code, wherever its folder sits.
const BUILT_IN_SOURCES = new RegExp(`^${escapeRegExp(fileURLToPath(new URL('../../extensions/', import.meta.url)))}.*\\.tsx?(?:$|\\?)`);

export const REACT_COMPILED = [CLIENT_SOURCES, BUILT_IN_SOURCES, ADECORE_SOURCES];

export const REACT_COMPILER_LEFT_OUT = [/\.test\.tsx?(?:$|\?)/, /[\\/]src[\\/]worker[\\/]/];

export function compiledByReactCompiler(path: string): boolean {
    return REACT_COMPILED.some((pattern) => pattern.test(path)) && !REACT_COMPILER_LEFT_OUT.some((pattern) => pattern.test(path));
}
