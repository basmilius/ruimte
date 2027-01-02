import { chatsProjects, openableRows, type ProjectMenuRow } from '@/clients/project/list';
import { offersHostFolders, pickHostFolder } from '@/machine-ui/host-folders';
import { useOffersNewChat } from '@/project/new-chat';
import { usePulsarAccount } from '@/pulsar/account';
import { createDialogState } from '@/registry/dialog-state';
import { useEndpoints } from '@/state/endpoints';
import { hasLocalMachine } from '@/state/local-machine';
import { useProjectList } from '@/state/project-list';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { useUi } from '@/state/ui';
import { stationBoot } from '@/station';
import { useOpenEndpoints } from '@/transport/status';

export const addMachineDialog = createDialogState<'add' | 'link'>();

interface Ways {
    /* What a client without a machine of its own still waits for; null once a person can open something. */
    before: 'sign-in' | 'signing-in' | 'loading' | null;
    /* Signing in stands beside the other ways where this computer is a machine already. */
    offersSignIn: boolean;
    offersChat: boolean;
    /* In the app that runs no machine of its own: a folder of this computer, in a dev container with a machine of its own. */
    offersContainer: boolean;
    chats: ProjectMenuRow[];
}

/* A pick that went nowhere says why in the same place as what it found. */
export function openInContainer(): void {
    void pickHostFolder().then(() => useUi.getState().setSettings({ open: true, section: 'machines' }));
}

/* The ways to start from here, which an empty page leads with and the first column ends with otherwise. */
export function useWays(): Ways {
    const endpoints = useEndpoints((state) => state.endpoints);
    const projects = useProjectList((state) => state.projects);
    const connected = useOpenEndpoints();
    const accountStatus = usePulsarAccount((state) => state.status);
    const machines = usePulsarMachines((state) => state.machines);
    const offersChat = useOffersNewChat();
    const boot = stationBoot({ withoutMachine: !hasLocalMachine(), accountStatus, machines });

    return {
        before: boot === 'machines' ? null : boot,
        offersSignIn: boot === null && accountStatus === 'signed-out',
        offersChat,
        offersContainer: offersHostFolders() && accountStatus === 'signed-in',
        chats: openableRows(chatsProjects(projects, endpoints, connected))
    };
}
