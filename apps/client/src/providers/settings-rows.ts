import { type SettingsSearchRow } from '@/registry/settings-sections';

export const PROVIDER_SETTINGS_ROWS: readonly SettingsSearchRow[] = [
    // On the detail of the CLI the pane opens on.
    {
        id: 'providers.defaults.model',
        label: 'agent-providers:cli.defaults.model',
        description: 'agent-providers:cli.defaults.usesCliDefault'
    },
    {
        id: 'providers.acpServer',
        label: 'settings:providers.acpServer.searchLabel',
        description: 'settings:providers.acpServer.description'
    }
];
