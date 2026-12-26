import { describe, expect, test } from 'bun:test';
import { ActionRegistry } from '@ruimte/actions';
import type { LaunchConfigEntry } from '@ruimte/contracts';
import { PERSON_ACTION_CALL, VOICE_ACTION_CALL } from '@/action-port/perform';
import { TransportError } from '@/transport-api/transport';
import { FakeMachine } from '../../testing/fake-machine';
import { launchActions } from './launch-actions';

const web = { id: 'web', name: 'Web', kind: 'service', command: 'bun dev', shared: true } as unknown as LaunchConfigEntry;

function fake(answer: () => { rev: number }) {
    const machine = new FakeMachine();
    machine.answer('launches.save', answer);
    return { registry: new ActionRegistry<void>(launchActions({ transport: () => machine })), sent: machine.sent };
}

describe('launch actions', () => {
    test('a person saves the launches against the rev they were read at', async () => {
        const { registry, sent } = fake(() => ({ rev: 4 }));
        const input = { projectId: 'atlas', baseRev: 3, launches: [web], imported: ['web'] };
        expect(await registry.execute('launch.save', input, PERSON_ACTION_CALL)).toMatchObject({ status: 'completed', output: { rev: 4 } });
        expect(sent).toEqual([{ type: 'launches.save', payload: input }]);
    });

    test('a save that moved on refuses with the machine’s own code', async () => {
        const { registry } = fake(() => {
            throw new TransportError('rev-conflict', 'The launches moved on.');
        });
        expect(await registry.execute('launch.save', { projectId: 'atlas', baseRev: 1, launches: [], imported: [] }, PERSON_ACTION_CALL)).toMatchObject({
            error: { code: 'rev-conflict' }
        });
    });

    test('nobody but a person saves, since a save approves', async () => {
        const { registry, sent } = fake(() => ({ rev: 2 }));
        expect(await registry.execute('launch.save', { projectId: 'atlas', baseRev: 1, launches: [web], imported: [] }, VOICE_ACTION_CALL)).toMatchObject({
            error: { code: 'forbidden-action' }
        });
        expect(sent).toEqual([]);
    });
});
