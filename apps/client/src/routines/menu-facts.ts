import type { MenuFacts } from '@/commands/menu-context';
import { currentEndpointId } from '@/state/current-endpoint';
import { pool } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { windowWorkspace } from '@/workspace/window';

declare module '@/commands/menu-context' {
    interface MenuFacts {
        /* The project's machine answers routines (`routine.list`). */
        routines: boolean;
    }
}

export function machineHasRoutines(): boolean {
    return machineAnswers(pool.statusOf(currentEndpointId()), 'routine.list');
}

export function routineFacts(): Pick<MenuFacts, 'routines'> {
    return { routines: windowWorkspace() !== null && machineHasRoutines() };
}
