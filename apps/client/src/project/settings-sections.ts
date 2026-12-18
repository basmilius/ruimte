import { lazyNamed } from '@adecore/ui';
import i18next from 'i18next';
import { FolderGit2, SlidersHorizontal, Users } from 'lucide-react';
import { projectSettingsWords, type ProjectSettingsSectionDefinition } from '@/registry/project-settings-sections';

/* The sections of Project settings this folder brings, in the order of the navigation. */
export const PROJECT_SETTINGS_SECTIONS: readonly ProjectSettingsSectionDefinition[] = [
    {
        id: 'general',
        icon: SlidersHorizontal,
        label: projectSettingsWords('sections.general.label'),
        description: projectSettingsWords('sections.general.description'),
        pane: lazyNamed(() => import('@/project/ProjectGeneralPane'), 'ProjectGeneralPane'),
        rows: [
            { id: 'general.name', label: projectSettingsWords('name') },
            { id: 'general.color', label: projectSettingsWords('color') },
            { id: 'general.icon', label: () => i18next.t('common:icon.label') },
            { id: 'general.symbol', label: () => i18next.t('common:icon.symbol') }
        ]
    },
    {
        id: 'accounts',
        icon: Users,
        label: projectSettingsWords('accounts'),
        description: projectSettingsWords('accountsNote'),
        pane: lazyNamed(() => import('@/project/ProjectAccountsPane'), 'ProjectAccountsPane'),
        rows: [],
        // The accounts come with the project this window holds, and the Chats project follows the machine.
        available: ({ scratch, onScreen }) => !scratch && onScreen
    },
    {
        id: 'repositories',
        icon: FolderGit2,
        label: projectSettingsWords('repositories.label'),
        description: projectSettingsWords('repositories.description'),
        pane: lazyNamed(() => import('@/project/ProjectRepositoriesPane'), 'ProjectRepositoriesPane'),
        rows: [],
        available: ({ scratch }) => !scratch
    }
];
