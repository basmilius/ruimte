import { ExtensionManifestSchema, type ExtensionManifest } from '@ruimte/contracts';
import { GENERATED_BUILT_INS } from './generated/built-ins.js';

/* An extension that comes with the daemon: its manifest and its `server/` bundled into one module, carried as text. */
export interface MachineBuiltIn {
    manifest: ExtensionManifest;
    server: string;
}

/*
 * The built-ins of `BUILT_IN_EXTENSION_FOLDERS` as the generator bundled them. A manifest that no longer reads is a
 * stale bundle, which `bun run check` fails on, so it throws here rather than leave a built-in out without a word.
 */
export function machineBuiltIns(): readonly MachineBuiltIn[] {
    return GENERATED_BUILT_INS.map(({ folder, manifest, server }) => {
        const parsed = ExtensionManifestSchema.safeParse(manifest);

        if (!parsed.success) {
            throw new Error(`The built-in of ${folder} has a manifest this daemon cannot read. Run bun run generate:extension-runtimes`);
        }

        return { manifest: parsed.data, server };
    });
}
