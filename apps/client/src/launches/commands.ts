import { isInFloatingLayer } from '@adecore/ui';
import i18next from 'i18next';
import { defineBehaviors, takeKey, type Command } from '@/commands/behavior';
import type { CommandMoment } from '@/commands/moment';
import {
    chooseAfterSettle,
    chooseBeforeStart,
    chosenLaunchId,
    launchTarget,
    offersBeforeStart,
    projectOnScreen,
    runChosenLaunch,
    showLaunchOutput,
    startLaunch,
    stopAllLaunches,
    stopChosenLaunch,
    stopLaunch,
    worktreeTaskCandidates
} from '@/launches/actions';
import { AFTER_SETTLE_PREFIX, BEFORE_START_PREFIX, LAUNCH_RESTART_PREFIX, LAUNCH_START_PREFIX, LAUNCH_STOP_PREFIX } from '@/launches/menu-extras';
import { launchViews, shownLaunches } from '@/launches/model';
import { useLaunches } from '@/launches/state';
import { isScratchProject, useProject } from '@/state/project';

function launchesOfProject(): { key: string; document: NonNullable<ReturnType<typeof useLaunches.getState>['documents'][string]> } | null {
    const at = launchTarget(projectOnScreen());
    const document = at === null ? undefined : useLaunches.getState().documents[at.key];

    return at === null || document === undefined ? null : { key: at.key, document };
}

function hasLaunches(moment: CommandMoment): boolean {
    return moment.inWorkspace && !moment.scratch && launchesOfProject() !== null;
}

/* From anywhere but a popup, a terminal included: restarting the server is what you do while typing. */
function launchKey(run: () => void): (press: Parameters<typeof takeKey>[0]) => boolean {
    return (press) => {
        // The Chats project has no launches, and its keys fall through to whatever has the focus.
        if (isScratchProject(useProject.getState().current)) {
            return true;
        }
        if (!isInFloatingLayer(press.event.target)) {
            takeKey(press, run);
        }

        return true;
    };
}

export const LAUNCH_BEHAVIORS = defineBehaviors({
    'launch-run': { run: runChosenLaunch, key: launchKey(runChosenLaunch) },
    'launch-stop': { run: stopChosenLaunch, key: launchKey(stopChosenLaunch) },
    'launches-stop-all': { run: stopAllLaunches },
    'launches-output': { run: () => showLaunchOutput() },
    'launches-edit': {
        run: () => useLaunches.getState().setDialog({ kind: 'edit', launchId: chosenLaunchId() }),
        offered: hasLaunches
    },
    'launches-before-start-off': {
        run: () => void chooseBeforeStart(null),
        offered: (moment) => hasLaunches(moment) && offersBeforeStart() && launchesOfProject()?.document.beforeStart !== undefined
    },
    'launches-after-settle-off': {
        run: () => void chooseAfterSettle(null),
        offered: (moment) => hasLaunches(moment) && launchesOfProject()?.document.afterSettle !== undefined
    }
});

function paletteLaunches(moment: CommandMoment): ReturnType<typeof launchesOfProject> {
    return !moment.inWorkspace || moment.scratch ? null : launchesOfProject();
}

/* One row per launch that says what a press does to it now, so a launch that runs offers its restart and its stop. */
export function launchPaletteRows(moment: CommandMoment): Command[] {
    const found = paletteLaunches(moment);
    if (found === null) {
        return [];
    }
    const { key, document } = found;
    const views = launchViews(document, useLaunches.getState().statuses[key] ?? {});

    return shownLaunches(document).flatMap((launch): Command[] =>
        views.get(launch.id)?.live === true
            ? [
                  {
                      id: `${LAUNCH_RESTART_PREFIX}${launch.id}`,
                      label: i18next.t('launches:palette.restart', { name: launch.name }),
                      run: () => void startLaunch(launch.id, { restart: true })
                  },
                  {
                      id: `${LAUNCH_STOP_PREFIX}${launch.id}`,
                      label: i18next.t('launches:palette.stop', { name: launch.name }),
                      run: () => void stopLaunch(launch.id)
                  }
              ]
            : [
                  {
                      id: `${LAUNCH_START_PREFIX}${launch.id}`,
                      label: i18next.t('launches:palette.start', { name: launch.name }),
                      run: () => void startLaunch(launch.id)
                  }
              ]
    );
}

const WORKTREE_TASKS = {
    beforeStart: {
        prefix: BEFORE_START_PREFIX,
        label: 'launches:palette.beforeStart',
        approve: 'launches:palette.beforeStartApprove',
        choose: chooseBeforeStart
    },
    afterSettle: {
        prefix: AFTER_SETTLE_PREFIX,
        label: 'launches:palette.afterSettle',
        approve: 'launches:palette.afterSettleApprove',
        choose: chooseAfterSettle
    }
} as const;

/* The tasks that may run in the worktree of a chat; the chosen one comes back only while it waits on approval again. */
function worktreeTaskRows(moment: CommandMoment, when: keyof typeof WORKTREE_TASKS): Command[] {
    const document = paletteLaunches(moment)?.document;

    if (document === undefined) {
        return [];
    }

    const chosen = document[when];
    const { prefix, label, approve, choose } = WORKTREE_TASKS[when];

    return worktreeTaskCandidates(document)
        .filter((launch) => chosen?.launchId !== launch.id || !chosen.approved)
        .map((launch) => ({
            id: `${prefix}${launch.id}`,
            label: i18next.t(chosen?.launchId === launch.id ? approve : label, { name: launch.name }),
            run: () => void choose(launch.id)
        }));
}

export function beforeStartPaletteRows(moment: CommandMoment): Command[] {
    return offersBeforeStart() ? worktreeTaskRows(moment, 'beforeStart') : [];
}

export function afterSettlePaletteRows(moment: CommandMoment): Command[] {
    return worktreeTaskRows(moment, 'afterSettle');
}
