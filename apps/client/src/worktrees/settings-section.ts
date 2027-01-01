import { lazyNamed } from '@adecore/ui';
import { GitBranch } from 'lucide-react';
import { projectSettingsWords, type ProjectSettingsSectionDefinition } from '@/registry/project-settings-sections';

export const WORKTREES_PROJECT_SETTINGS_SECTION: ProjectSettingsSectionDefinition = {
    id: 'worktrees',
    icon: GitBranch,
    label: projectSettingsWords('worktrees.label'),
    description: projectSettingsWords('worktrees.description'),
    pane: lazyNamed(() => import('@/worktrees/ProjectWorktreesPane'), 'ProjectWorktreesPane'),
    rows: [
        { id: 'worktrees.files', label: projectSettingsWords('worktrees.files') },
        { id: 'worktrees.port', label: projectSettingsWords('worktrees.port') },
        { id: 'worktrees.portVariable', label: projectSettingsWords('worktrees.portVariable') },
        { id: 'worktrees.peers', label: projectSettingsWords('worktrees.peers') }
    ],
    available: ({ scratch }) => !scratch
};
