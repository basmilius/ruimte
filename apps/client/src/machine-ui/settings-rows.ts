import { desktop, isDesktop } from '@/desktop/bridge';
import { offersHostFolders } from '@/machine-ui/host-folders';
import { type SettingsSearchRow } from '@/registry/settings-sections';
import { hasLocalMachine, hasOpenedMachine } from '@/state/local-machine';

export const MACHINE_SETTINGS_ROWS: readonly SettingsSearchRow[] = [
    // On the account row of the Account pane.
    { id: 'machines.signIn', label: 'settings:machines.account.title', description: 'settings:machines.account.description' },
    {
        id: 'machines.thisComputer',
        label: 'settings:machines.thisComputer.setUp.label',
        description: 'settings:machines.thisComputer.setUp.description',
        available: () => isDesktop() && !hasLocalMachine()
    },
    { id: 'machines.add', label: 'settings:machines.add.title', description: 'settings:machines.add.description' },
    {
        id: 'machines.devcontainer',
        label: 'settings:machines.devcontainer.label',
        description: 'settings:machines.devcontainer.description',
        available: offersHostFolders
    },
    // On the detail of a machine this client opened: the one picked, else this machine.
    {
        id: 'machines.machine.identity',
        label: 'settings:machineDialog.identity.title',
        description: 'settings:machineDialog.identity.description',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.broker',
        label: 'settings:machine.broker.label',
        description: 'settings:machine.broker.description',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.lanDoor',
        label: 'settings:machine.lanDoor.label',
        description: 'settings:machine.lanDoor.search',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.reach',
        label: 'settings:machine.reach.label',
        description: 'settings:machine.reach.search',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.direct',
        label: 'settings:machine.direct.label',
        description: 'settings:machine.direct.description',
        available: hasLocalMachine
    },
    {
        id: 'machines.machine.streaming',
        label: 'settings:machine.streaming.label',
        description: 'settings:machine.streaming.description',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.localServers',
        label: 'settings:machine.localServers.label',
        description: 'settings:machine.localServers.description',
        available: hasLocalMachine
    },
    // On the Storage tab of a machine's detail.
    {
        id: 'machines.machine.storage.output',
        label: 'settings:storage.output.title',
        description: 'settings:storage.output.description',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.storage.cleanup',
        label: 'settings:storage.cleanup.title',
        description: 'settings:storage.cleanup.description',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.storage.projects',
        label: 'settings:storage.projects.title',
        description: 'settings:storage.projects.footer',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.startFolder',
        label: 'settings:machine.startFolder.label',
        description: 'settings:machine.startFolder.search',
        available: hasOpenedMachine
    },
    {
        id: 'machines.machine.usageStats',
        label: 'settings:machine.usageStats.label',
        description: 'settings:machine.usageStats.search',
        available: hasLocalMachine
    },
    {
        id: 'machines.machine.keepRunning',
        label: 'settings:backgroundService.keepRunning.label',
        description: 'settings:backgroundService.keepRunning.description',
        available: () => hasLocalMachine() && desktop()?.backgroundService !== undefined
    },
    {
        id: 'machines.machine.stopRunning',
        label: 'settings:backgroundService.stopRunning.label',
        description: 'settings:backgroundService.stopRunning.description',
        available: () => hasLocalMachine() && desktop()?.machine !== undefined
    }
];
