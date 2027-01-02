import { UsageLimitsCard } from '@adecore/agents-react/usage';
import { IconButton, WorkspaceRail, WorkspaceRailSeparator, WorkspaceRailSpacer } from '@adecore/ui';
import clsx from 'clsx';
import { ChartNoAxesColumn, Search, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCaptureAbility } from '@/capture/availability';
import { CaptureButton } from '@/capture/CaptureButton';
import { LaunchChip } from '@/launches/LaunchChip';
import { useConnectionDotShown } from '@/machines/connection-dot';
import { ConnectionDot } from '@/machines/ConnectionDot';
import { PanelControls } from '@/shell/PanelControls';
import { useToolbarPanels } from '@/shell/panels';
import { UpdateButtons } from '@/shell/UpdateButtons';
import { useUpdatesShown } from '@/shell/updates-shown';
import { useUsagePeekShown } from '@/shell/usage-peek';
import { isScratchProject, useProject } from '@/state/project';
import { useShownPanel, useUi } from '@/state/ui';
import { useKeyOf } from '@/surface/shortcut-overrides';
import { usageDialog } from '@/usage/dialog';
import { useVoice } from '@/voice/state';
import { VoiceButton } from '@/voice/VoiceButton';

export function ShellRail() {
    const { t } = useTranslation('shell');
    const paletteOpen = useUi((s) => s.paletteOpen);
    const usagePeek = useUsagePeekShown((s) => s.shown);
    const planOpen = useUi((s) => s.planOpen);
    const panelOpen = useShownPanel().open;
    const paletteKey = useKeyOf('palette');
    const settingsKey = useKeyOf('settings');
    // The Chats project has no folder to show, so no files, git, devices or launches either.
    const scratch = useProject((s) => isScratchProject(s.current));
    const hasPanelButtons = useToolbarPanels(scratch).length > 0;
    // These draw nothing while they have nothing to say, and their separator goes with them.
    const voice = useVoice((s) => s.credential?.configured === true);
    const capture = useCaptureAbility();
    const updates = useUpdatesShown();
    const connectionDot = useConnectionDotShown();

    return (
        <WorkspaceRail
            aria-label={t('rail.label')}
            className={clsx(
                // Closes the title bar before the search button. An open panel has the rail's own line there.
                !planOpen &&
                    !panelOpen &&
                    "relative before:absolute before:top-3.5 before:left-0 before:h-(--workspace-title-line) before:w-px before:bg-border before:content-['']"
            )}
        >
            <IconButton
                icon={Search}
                label={t('toolbar.search')}
                kbd={paletteKey}
                tooltipSide="left"
                active={paletteOpen}
                onClick={() => useUi.getState().setPaletteOpen(true)}
            />
            <WorkspaceRailSeparator />
            {!scratch && <LaunchChip />}
            {hasPanelButtons && (
                <>
                    {!scratch && <WorkspaceRailSeparator />}
                    <PanelControls />
                </>
            )}
            <WorkspaceRailSpacer />
            <UpdateButtons />
            <ConnectionDot />
            <VoiceButton />
            <CaptureButton />
            {(voice || capture.screenshot || capture.video || updates || connectionDot) && <WorkspaceRailSeparator />}
            <UsageLimitsCard side="left" open={usagePeek}>
                <IconButton icon={ChartNoAxesColumn} label={t('sidebar.usage')} tooltip={false} onClick={() => usageDialog.set(true)} />
            </UsageLimitsCard>
            <IconButton
                icon={Settings}
                label={t('settingsDialog.title')}
                kbd={settingsKey}
                tooltipSide="left"
                onClick={() => useUi.getState().setSettings({ open: true })}
            />
        </WorkspaceRail>
    );
}
