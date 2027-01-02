import { formatDuration, formatNumber } from '@adecore/ui/format';
import type { LaunchStatus } from '@ruimte/contracts';
import i18next from 'i18next';
import { linesLabel, oneLine, outsideBlock } from '@/chat-offer/outside-text';
import { offerSelection, type SelectionOffer } from '@/chat-offer/selection-to-chat';
import { launchTarget, nameOfLaunch, projectOnScreen } from '@/launches/actions';
import { worktreeRunKey } from '@/launches/model';
import { useLaunches, type LaunchOwner } from '@/launches/state';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { toastFailure } from '@/state/toasts';
import { lastLinesOfScreen } from '@/terminal/screen-lines';
import { sessionClientFor } from '@/workspace/connections';

const FAILED_LINES = 80;

/* A launch is no node, so a new chat works where it ran. `linesOfText` says how much of the output `text` is. */
function launchOffer(name: string, status: LaunchStatus, folder: string, text: string, linesOfText: string): SelectionOffer {
    const silent = text.trim() === '';
    const lines = silent ? i18next.t('launches:toChat.noOutput') : linesOfText;
    const origin =
        status.state === 'exited'
            ? i18next.t('launches:toChat.ended', {
                  name,
                  lines,
                  code: status.exitCode ?? '?',
                  duration: formatDuration((status.endedAt ?? status.startedAt) - status.startedAt)
              })
            : i18next.t('launches:toChat.origin', { name, lines });

    return {
        block: silent ? origin : outsideBlock(origin, text, 'end'),
        label: silent ? i18next.t('launches:toChat.silent', { name }) : i18next.t('chat:selection.linesOf', { lines, name }),
        source: { folder: status.worktree ?? folder }
    };
}

/* The selected output of a launch of the project on screen, for the draft of a chat. */
export function offerLaunchSelection(owner: LaunchOwner, status: LaunchStatus, text: string, at: { x: number; y: number }, returnFocus: () => void): void {
    const folder = useProject.getState().current?.folder;

    if (folder !== undefined && launchTarget(projectOnScreen(), owner) !== null) {
        offerSelection({ ...launchOffer(oneLine(nameOfLaunch(owner, status.launchId)), status, folder, text, linesLabel(text)), returnFocus }, at);
    }
}

/* The end of the output of a launch that failed, read from the machine since no panel has to show it. */
export async function offerFailedLaunch(owner: LaunchOwner, status: LaunchStatus, at: { x: number; y: number }): Promise<void> {
    const name = oneLine(nameOfLaunch(owner, status.launchId));
    // A start reuses the session, so after one its screen is no longer the run that failed.
    const stillThatRun = (): boolean => {
        const key = endpointKey(owner.endpointId, owner.projectId);
        const { statuses, worktreeRuns } = useLaunches.getState();
        const inWorktree = status.worktree === undefined ? undefined : worktreeRuns[key]?.[worktreeRunKey(status.launchId, status.worktree)];
        // A machine that keeps one run per launch lists a run in a worktree among the others.
        const now = inWorktree ?? statuses[key]?.[status.launchId];

        return now?.state === 'exited' && now.startedAt === status.startedAt && launchTarget(projectOnScreen(), owner) !== null;
    };

    const sessions = sessionClientFor(owner.endpointId);

    if (!stillThatRun() || sessions === null) {
        return;
    }

    try {
        const lines = await lastLinesOfScreen(await sessions.readEnded(status.sessionId), FAILED_LINES);
        const folder = useProject.getState().current?.folder;

        if (folder === undefined || !stillThatRun()) {
            return;
        }

        const label = i18next.t('launches:toChat.lastLines', { count: lines.length, formatted: formatNumber(lines.length) });

        offerSelection(launchOffer(name, status, folder, lines.join('\n'), label), at);
    } catch (error) {
        toastFailure(i18next.t('launches:toChat.failed', { name }), error);
    }
}
