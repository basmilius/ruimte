import type { ActionHandlers } from '@ruimte/actions';
import { connectedTo, refusing, type Requester } from '@/actions/refusal';
import { windowWorkspace } from '@/workspace/window';

/* What the database actions reach outside the document; a test hands in a fake. */
export interface DatabaseMachine {
    transport(): Requester | null;
}

const LIVE_MACHINE: DatabaseMachine = {
    transport: () => windowWorkspace()?.connection.transport ?? null
};

export function databaseActions(overrides: Partial<DatabaseMachine> = {}): ActionHandlers<void> {
    const machine: DatabaseMachine = { ...LIVE_MACHINE, ...overrides };
    return {
        'database.request': async ({ request }) => {
            const transport = connectedTo(machine.transport());
            return { output: { response: await refusing(transport.request('database.request', request)) } };
        }
    };
}
