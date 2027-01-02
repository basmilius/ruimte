import { ListChecks, Rocket } from 'lucide-react';
import type { GeneratedCommands } from '@/commands/generated';
import { chooseAfterSettle, chooseBeforeStart, chooseLaunch } from '@/launches/actions';
import {
    AFTER_SETTLE_PREFIX,
    BEFORE_START_PREFIX,
    LAUNCH_CHOOSE_PREFIX,
    LAUNCH_RESTART_PREFIX,
    LAUNCH_START_PREFIX,
    LAUNCH_STOP_PREFIX
} from '@/launches/menu-extras';

/* The rows made once per launch, apart from the palette's, so the start screen's chunk holds no command of a workspace. */
export const LAUNCH_GENERATED: readonly GeneratedCommands[] = [
    { prefix: LAUNCH_START_PREFIX, usage: 'launchStart' },
    { prefix: LAUNCH_RESTART_PREFIX, usage: 'launchRestart' },
    { prefix: LAUNCH_STOP_PREFIX, usage: 'launchStopListed' },
    { prefix: LAUNCH_CHOOSE_PREFIX, usage: 'launchChoose', icon: Rocket, run: (launchId) => chooseLaunch(launchId) },
    { prefix: BEFORE_START_PREFIX, usage: 'launchBeforeStart', icon: ListChecks, run: (taskId) => void chooseBeforeStart(taskId) },
    { prefix: AFTER_SETTLE_PREFIX, usage: 'launchAfterSettle', icon: ListChecks, run: (taskId) => void chooseAfterSettle(taskId) }
];
