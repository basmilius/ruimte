import { installCapture } from '@/capture/install';
import { offerDatabaseSelection } from '@/chat-offer/database-selection';
import { provideDatabaseSelection } from '@/database/selection-port';
import { InlineEditFeature } from '@/editor-ai/inline-edit';
import { provideInlineEdit } from '@/language/ruimte-editor-language';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { provideLaunchApprovalAnswers } from '@/prompts/ruimte-prompts';
import { installPanels } from '@/wiring/panels';
import { installWorkspaceCommands } from '@/wiring/workspace-commands';
import { installWorkspaceDialogs } from '@/wiring/workspace-dialogs';
import { installWorkspaceEffects } from '@/wiring/workspace-effects';

let installed = false;

/*
 * What only a workspace needs and a test can have without a browser: the panels, the dialogs, the
 * commands, the answers to a launch's approval card and what runs beside a workspace. A unit test of something only a workspace has installs this
 * itself; `installWorkspace` adds what a workspace draws by kind.
 */
export function installWorkspaceRegistries(): void {
    if (installed) {
        return;
    }
    installed = true;
    provideInlineEdit((language) => new InlineEditFeature(language));
    provideLaunchApprovalAnswers(launchApprovalAnswers);
    provideDatabaseSelection(offerDatabaseSelection);
    installCapture();
    installPanels();
    installWorkspaceEffects();
    installWorkspaceDialogs();
    installWorkspaceCommands();
}
