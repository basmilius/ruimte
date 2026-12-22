import { mock } from 'bun:test';
import { EXTENSION_POINTS, type ExtensionManifest } from '@ruimte/contracts';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import * as ui from '@/extensions/host/extension-ui';
import { speak } from '@/extensions/host/words';

/*
 * Loads a development extension's `client/index.ts` the way a pack does, with the imports a pack rewrites answered by
 * the real API. A module evaluates once, and a lazy surface imports the API later, so a test file holds one extension.
 */
async function loadDevelopment(folder: string, id: string, name: string): Promise<LoadedExtension> {
    const { default: written } = (await import(`../../../extensions/${folder}/manifest.json`)) as {
        default: Pick<ExtensionManifest, 'permissions' | 'provides' | 'proposed'>;
    };
    const proposed = written.proposed ?? [];
    // What it supplies registers as the module loads, so the permissions of its points come along; the rest waits for a test.
    const supplies = Object.fromEntries(
        Object.entries(written.permissions ?? {}).filter(([permission]) => Object.values(EXTENSION_POINTS).some((point) => point.permission === permission))
    );
    const manifest: ExtensionManifest = {
        id,
        name,
        version: '0.1.0',
        api: '1.0',
        permissions: supplies,
        ...(written.provides === undefined ? {} : { provides: written.provides }),
        ...(proposed.length === 0 ? {} : { proposed })
    };
    // From the folder, so no request to a page that is not there decides how long a surface takes. One without words has none.
    const words = {
        en: () => import(`../../../extensions/${folder}/locales/en.json`),
        nl: () => import(`../../../extensions/${folder}/locales/nl.json`)
    };
    // One that names a proposed part is linked by `bun dev`, which is where such a part works.
    const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null, words, ...(proposed.length === 0 ? {} : { dev: true }) };
    const client = clientApiFor(extension);

    await speak(extension);

    await mock.module('@ruimte/extension/client', () => client);
    await mock.module('@ruimte/extension/ui', () => ui);
    await import(`../../../extensions/${folder}/client/index.ts`);

    return extension;
}

/* One of `extensions/poc`, with only the permissions of what it supplies until a test gives it more. */
export function loadPoc(name: string): Promise<LoadedExtension> {
    return loadDevelopment(`poc/${name}`, `poc.${name}`, `POC ${name}`);
}

/* One of the products in `extensions/dev`, under the name a person reads, with only the permissions of what it supplies until a test gives it more. */
export function loadProduct(name: string, title: string): Promise<LoadedExtension> {
    return loadDevelopment(`dev/${name}`, `dev.${name}`, title);
}
