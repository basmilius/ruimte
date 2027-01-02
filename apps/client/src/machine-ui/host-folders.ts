import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { create } from 'zustand';
import { desktop } from '@/desktop/bridge';
import { usePulsarAccount } from '@/pulsar/account';
import { hasQuietHost } from '@/state/local-machine';
import { startHostLink } from '@/transport/host-transport';

/* A folder of this computer the app named on its quiet machine, as a project its machine sources are asked about. */
export interface HostFolder {
    projectId: string;
    name: string;
    folder: string;
}

interface HostFoldersStore {
    folders: HostFolder[];
    /* The folder the Machines pane shows, set when a person picked one; `turn` brings the same one back. */
    focused: { projectId: string; turn: number } | null;
    /* Why the last pick did not get as far as a place to start. */
    failure: string | null;
}

export const useHostFolders = create<HostFoldersStore>(() => ({ folders: [], focused: null, failure: null }));

/*
 * An app that runs no machine of its own has nothing open for a machine source to look at, so a person picks a folder
 * through the shell's picker and the quiet machine is asked about that.
 */
export function offersHostFolders(): boolean {
    return hasQuietHost() && desktop()?.pickFolder !== undefined;
}

function failed(failure: string): false {
    useHostFolders.setState({ failure });

    return false;
}

/*
 * Picks a folder, starts the quiet machine when it does not run, and names the folder there. The Machines pane then
 * lists what its sources offer for it. False when nothing was picked or nothing can start a machine for it.
 */
export async function pickHostFolder(): Promise<boolean> {
    const bridge = desktop();

    useHostFolders.setState({ failure: null });

    if (bridge === null || !offersHostFolders() || usePulsarAccount.getState().account === null) {
        return failed(i18next.t('settings:machines.devcontainer.signedOut'));
    }

    try {
        const folder = await bridge.pickFolder();

        if (folder === null) {
            return false;
        }

        const link = await startHostLink();
        const named = await link.request('extension.machineFolder', { folder });
        const { candidates } = await link.request('extension.machineList', { projectId: named.projectId });

        if (candidates.length === 0) {
            return failed(i18next.t('settings:machines.devcontainer.nothing', { folder }));
        }

        useHostFolders.setState((before) => ({
            folders: [...before.folders.filter((each) => each.projectId !== named.projectId), { ...named, folder }],
            focused: { projectId: named.projectId, turn: (before.focused?.turn ?? 0) + 1 }
        }));

        return true;
    } catch (e) {
        return failed(messageOf(e));
    }
}
