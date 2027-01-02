import { messageOf } from '@adecore/ui';
import { extensionProvenanceOf, type ExtensionInfo, type ExtensionProvenance } from '@ruimte/contracts';
import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import { create } from 'zustand';

export interface ExtensionsState {
    installed: readonly InstalledClientExtension[];
    // What failed to load, by id, shown on its row in Settings.
    failures: Readonly<Record<string, string>>;

    /* Whether `installed` is what this computer has, or only the empty list of before it came. */
    listed?: boolean;

    /* Where the machine says each came from, by id. Absent until a machine that tells it answered. */
    provenance?: Readonly<Record<string, ExtensionProvenance>>;

    /* The built-ins of the machine on this computer, which come with it and are in no list of the shell. */
    machineBuiltIns?: readonly MachineBuiltInEntry[];

    /* What the quiet machine of an app in machine mode `none` holds, by id. Absent until it answered once. */
    onHost?: readonly string[];
}

/* A built-in of a machine as Settings lists it: only its `server/` runs, on that machine. */
export interface MachineBuiltInEntry {
    manifest: ExtensionInfo['manifest'];
    enabled: boolean;
}

/* The built-ins a machine listed: the provenance it gives them is the machine's own word, never the manifest's. */
export function machineBuiltInsOf(listed: readonly ExtensionInfo[]): MachineBuiltInEntry[] {
    return listed.flatMap((info) => (extensionProvenanceOf(info.provenance) === 'built-in' ? [{ manifest: info.manifest, enabled: info.enabled }] : []));
}

export function provenanceOf(listed: readonly ExtensionInfo[]): Record<string, ExtensionProvenance> {
    return Object.fromEntries(
        listed.flatMap((info) => {
            const provenance = extensionProvenanceOf(info.provenance);

            return provenance === undefined ? [] : [[info.manifest.id, provenance]];
        })
    );
}

/* Kept apart from the loader, so a list that reads it does not load the extension runtime. */
export const useInstalledExtensions = create<ExtensionsState>(() => ({ installed: [], failures: {} }));

export function extensionFailed(id: string, e: unknown): void {
    useInstalledExtensions.setState(({ failures }) => ({ failures: { ...failures, [id]: messageOf(e) } }));
}
