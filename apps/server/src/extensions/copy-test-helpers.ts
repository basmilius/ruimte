import { cpSync, existsSync, symlinkSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

const LEFT_OUT = ['dist', 'node_modules', 'test'];

/*
 * A copy of an extension of this repository to build in. A build writes `dist` beside the source, and in the checkout that is the
 * one a running Ruimte Dev shows its panels from.
 */
export function copyExtension(folder: string, into: string): string {
    const copy = join(into, folder.split(sep).slice(-2).join('-'));

    if (existsSync(copy)) {
        return copy;
    }

    cpSync(folder, copy, { recursive: true, filter: (source) => source === folder || !LEFT_OUT.includes(basename(source)) });

    if (existsSync(join(folder, 'node_modules'))) {
        // A junction, which Windows lets anyone make.
        symlinkSync(join(folder, 'node_modules'), join(copy, 'node_modules'), 'junction');
    }

    return copy;
}
