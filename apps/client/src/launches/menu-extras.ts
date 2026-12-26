import { only, submenu, t } from '@/commands/menu-builders';
import type { MenuExtra } from '@/commands/menu-extras';

/* The palette's row per launch, which starts one at rest and restarts or stops one that runs. */
export const LAUNCH_START_PREFIX = 'launch-start-';
export const LAUNCH_RESTART_PREFIX = 'launch-restart-';
export const LAUNCH_STOP_PREFIX = 'launch-stop-';

/* The Run menu's row per launch, which puts that launch on the chip. */
export const LAUNCH_CHOOSE_PREFIX = 'launch-choose-';

/* The Run menu's row per task that may prepare a new worktree before a chat starts there. */
export const BEFORE_START_PREFIX = 'launch-before-start-';

/* The Run menu's row per task that may run after a worktree chat settles. */
export const AFTER_SETTLE_PREFIX = 'launch-after-settle-';

export const LAUNCH_MENU_EXTRAS: readonly MenuExtra[] = [
    {
        menu: 'run',
        group: 'choose',
        order: 10,
        build: (context, command) =>
            context.launches.map((launch) =>
                command(`${LAUNCH_CHOOSE_PREFIX}${launch.id}`, launch.name, { checked: launch.id === context.chosenLaunch, radio: true })
            )
    },
    {
        menu: 'run',
        group: 'setup',
        order: 5,
        build: (context, _command, itemsOf) =>
            only(context.beforeStart.tasks.length > 0, submenu('launches-before-start', t('launchesBeforeStart'), itemsOf('launches-before-start')))
    },
    {
        menu: 'launches-before-start',
        group: 'tasks',
        order: 10,
        build: (context, command) =>
            context.beforeStart.tasks.map((task) =>
                command(`${BEFORE_START_PREFIX}${task.id}`, task.name, { checked: task.id === context.beforeStart.chosen, radio: true })
            )
    },
    {
        menu: 'run',
        group: 'setup',
        order: 10,
        build: (context, _command, itemsOf) =>
            only(context.afterSettle.tasks.length > 0, submenu('launches-after-settle', t('launchesAfterSettle'), itemsOf('launches-after-settle')))
    },
    {
        menu: 'launches-after-settle',
        group: 'tasks',
        order: 10,
        build: (context, command) =>
            context.afterSettle.tasks.map((task) =>
                command(`${AFTER_SETTLE_PREFIX}${task.id}`, task.name, { checked: task.id === context.afterSettle.chosen, radio: true })
            )
    }
];
