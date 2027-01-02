import { expect, test } from 'bun:test';
import { routineEntry } from '../../testing/routine-fixtures';
import { awaitingApproval } from './run-looks';

test('a routine said no to is no longer waiting for approval', () => {
    const held = { approved: false, held: 'agent' as const };

    expect(awaitingApproval([routineEntry('morning', 'Morning summary', held)])).toHaveLength(1);
    expect(awaitingApproval([routineEntry('morning', 'Morning summary', { ...held, local: { declined: 'digest-morning' } })])).toHaveLength(0);
});
