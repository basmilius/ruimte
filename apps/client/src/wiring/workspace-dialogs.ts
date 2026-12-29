import { AGENT_WORKSPACE_DIALOGS } from '@/agents/workspace-dialogs';
import { BROWSER_CONTROL_DIALOGS } from '@/browser/control-ui';
import { CANVAS_DIALOGS } from '@/canvas/dialogs';
import { CAPTURE_DIALOGS } from '@/capture/dialogs';
import { CHAT_WORKSPACE_DIALOGS } from '@/chat/workspace-dialogs';
import { COMPUTER_DIALOGS } from '@/computer/dialogs';
import { CONFLICT_DIALOGS } from '@/conflicts/dialog';
import { DATABASE_DIALOGS } from '@/database/dialogs';
import { DESIGN_DIALOGS } from '@/design/dialogs';
import { DEVICE_DIALOGS } from '@/devices/dialogs';
import { FILE_DIALOGS } from '@/files/dialogs';
import { LAUNCH_DIALOGS } from '@/launches/dialogs';
import { MACHINE_DIALOGS } from '@/machine-ui/dialogs';
import { NODE_DIALOGS } from '@/nodes/dialogs';
import { ATTENTION_DIALOGS } from '@/overview/dialogs';
import { PALETTE_WORKSPACE_DIALOGS } from '@/palette/workspace-dialogs';
import { PROJECT_DIALOGS } from '@/project/dialogs';
import { workspaceDialogs } from '@/registry/dialogs';
import { ROUTINE_DIALOGS } from '@/routines/dialogs';
import { VIEW_DIALOGS } from '@/views/dialogs';
import { WORKTREE_DIALOGS } from '@/worktrees/dialogs';

/* The dialogs about the project that is open, each in a boundary of its own, in the order they mount. */
export function installWorkspaceDialogs(): void {
    workspaceDialogs.add(
        ...CANVAS_DIALOGS,
        ...BROWSER_CONTROL_DIALOGS,
        ...CHAT_WORKSPACE_DIALOGS,
        ...COMPUTER_DIALOGS,
        ...NODE_DIALOGS,
        ...VIEW_DIALOGS,
        ...AGENT_WORKSPACE_DIALOGS,
        ...FILE_DIALOGS,
        ...CONFLICT_DIALOGS,
        ...WORKTREE_DIALOGS,
        ...LAUNCH_DIALOGS,
        ...DATABASE_DIALOGS,
        ...PROJECT_DIALOGS,
        ...MACHINE_DIALOGS,
        ...DEVICE_DIALOGS,
        ...ROUTINE_DIALOGS,
        ...DESIGN_DIALOGS,
        ...ATTENTION_DIALOGS,
        ...PALETTE_WORKSPACE_DIALOGS,
        // Last, so the picker lies over every other dialog of the project.
        ...CAPTURE_DIALOGS
    );
}
