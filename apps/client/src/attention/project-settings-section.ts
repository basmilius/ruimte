import { lazyNamed } from '@adecore/ui';
import { BellRing } from 'lucide-react';
import { projectSettingsWords, type ProjectSettingsSectionDefinition } from '@/registry/project-settings-sections';

export const SOUND_PROJECT_SETTINGS_SECTION: ProjectSettingsSectionDefinition = {
    id: 'sounds',
    icon: BellRing,
    label: projectSettingsWords('sounds'),
    description: projectSettingsWords('soundsNote'),
    pane: lazyNamed(() => import('@/attention/ProjectSoundsPane'), 'ProjectSoundsPane'),
    rows: [{ id: 'sounds.pack', label: projectSettingsWords('soundsPack') }]
};
