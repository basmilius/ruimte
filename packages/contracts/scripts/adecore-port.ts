import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

/*
 * The ADE CORE packages the port fixtures call. They are loaded by path from the client's manifest, since this package
 * does not depend on them and its type check must not read them; each caller types only what it uses.
 */
const fromClient = createRequire(resolve(import.meta.dir, '../../../apps/client/package.json'));

export function adecore<T>(name: string): Promise<T> {
    return import(fromClient.resolve(name)) as Promise<T>;
}

/** The folder a package sits in, for a package whose entry is a bundle in a subfolder. */
export function adecoreEntry(name: string): string {
    return dirname(fromClient.resolve(name));
}

export function seeded(seed: number): () => number {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), state | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

/** A fixture file with one line per case, so a hundred cases stay readable in a diff. */
export function compactFixture(groups: Record<string, readonly unknown[]>): string {
    const body = Object.entries(groups).map(
        ([name, cases]) => `  ${JSON.stringify(name)}: [\n${cases.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n')}\n  ]`
    );

    return `{\n${body.join(',\n')}\n}\n`;
}

/** A package as another package of ADE CORE resolves it, so both read one module instance (i18next keeps its words there). */
export function adecoreDependency<T>(name: string, of: string): Promise<T> {
    // Resolved the way an `import` does, since the package would otherwise load a second copy in its CommonJS form.
    return import(Bun.resolveSync(name, dirname(fromClient.resolve(of)))) as Promise<T>;
}

export function adecorePackageRoot(name: string): string {
    let folder = dirname(fromClient.resolve(name));

    while (!existsSync(resolve(folder, 'package.json'))) {
        folder = dirname(folder);
    }

    return folder;
}

/** A function that picks an element of a list by the given random source, so a seeded fixture stays repeatable. */
export function pickBy(random: () => number): <T>(list: readonly T[]) => T {
    return (list) => list[Math.floor(random() * list.length)]!;
}
