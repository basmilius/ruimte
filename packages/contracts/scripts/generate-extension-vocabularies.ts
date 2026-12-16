/*
 * Writes the closed vocabularies of `@ruimte/extension` that the host needs at runtime, from the `.d.ts` an author reads:
 * the error codes a call can answer, the places a slot can go and the components of `ui`. The `.d.ts` keeps the types and the prose, so it is the
 * source and the host's lists follow it. `--check` fails on a stale file, and when the two `.d.ts` files name other codes.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..', '..');
const CLIENT = join(ROOT, 'packages', 'extension', 'client.d.ts');
const SERVER = join(ROOT, 'packages', 'extension', 'server.d.ts');
const UI = join(ROOT, 'packages', 'extension', 'ui.d.ts');
const OUTPUT = join(ROOT, 'packages', 'contracts', 'src', 'extension-vocabularies.generated.ts');
const PRINT_WIDTH = 160;

export function errorCodesOf(declarations: string): string[] {
    const union = /export type ExtensionErrorCode =([^;]+);/.exec(declarations)?.[1];

    if (union === undefined) {
        throw new Error('No ExtensionErrorCode found');
    }

    return [...union.matchAll(/'([a-z-]+)'/g)].map((match) => match[1] as string);
}

export function slotNamesOf(declarations: string): string[] {
    const body = /export interface SlotContexts \{\n([\s\S]*?)\n\}/.exec(declarations)?.[1];

    if (body === undefined) {
        throw new Error('No SlotContexts found');
    }

    return [...body.matchAll(/^ {4}(\w+): /gm)].map((match) => match[1] as string);
}

/* The values `ui.d.ts` exports, in its order: every name of its `export { ... }` blocks that is no type. */
export function uiNamesOf(declarations: string): string[] {
    const blocks = [...declarations.matchAll(/^export \{([^}]*)\}/gm)].map((match) => match[1] as string);

    if (blocks.length === 0) {
        throw new Error('No export of components found');
    }

    return blocks.flatMap((block) =>
        block
            .split(',')
            .map((name) => name.trim())
            .filter((name) => name !== '' && !name.startsWith('type '))
    );
}

/* The way the formatter prints a list of strings: on one line while it fits, one per line past that. */
function list(name: string, items: readonly string[]): string {
    const quoted = items.map((item) => `'${item}'`);
    const line = `export const ${name} = [${quoted.join(', ')}] as const;`;

    return line.length <= PRINT_WIDTH ? line : `export const ${name} = [\n${quoted.map((item) => `    ${item}`).join(',\n')}\n] as const;`;
}

export function render(errorCodes: readonly string[], slotNames: readonly string[], uiNames: readonly string[]): string {
    return [
        '// Generated from packages/extension/client.d.ts and ui.d.ts by packages/contracts/scripts/generate-extension-vocabularies.ts. Do not edit.',
        '',
        '/* Why a call of an extension came back without its answer, the `ExtensionErrorCode` of `@ruimte/extension`. */',
        list('EXTENSION_ERROR_CODES', errorCodes),
        '',
        '/* Every place an extension may put an action, a menu or a widget: the `SlotName` of `@ruimte/extension/client`. */',
        list('EXTENSION_SLOT_NAMES', slotNames),
        '',
        '/* What `@ruimte/extension/ui` hands an extension, which a host answers with those of ADE CORE and nothing more. */',
        list('EXTENSION_UI_NAMES', uiNames),
        ''
    ].join('\n');
}

if (import.meta.main) {
    const client = await readFile(CLIENT, 'utf8');
    const server = await readFile(SERVER, 'utf8');
    const errorCodes = errorCodesOf(client);

    if (errorCodesOf(server).join() !== errorCodes.join()) {
        throw new Error('ExtensionErrorCode differs between packages/extension/client.d.ts and server.d.ts. Make them the same.');
    }

    const contents = render(errorCodes, slotNamesOf(client), uiNamesOf(await readFile(UI, 'utf8')));

    if (!process.argv.includes('--check')) {
        await writeFile(OUTPUT, contents);
    } else if ((await readFile(OUTPUT, 'utf8').catch(() => '')) !== contents) {
        throw new Error(`Stale generated file: ${relative(process.cwd(), OUTPUT)}. Run bun packages/contracts/scripts/generate-extension-vocabularies.ts`);
    }

    console.log(`${process.argv.includes('--check') ? 'Checked' : 'Generated'} the extension vocabularies.`);
}
