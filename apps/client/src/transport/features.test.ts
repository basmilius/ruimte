import { describe, expect, test } from 'bun:test';
import { machineAnswers } from './features';

describe('machineAnswers', () => {
    test('is true only for a request the machine named at open, and false while the link has not told yet', () => {
        expect(machineAnswers({ features: ['chat.list', 'session.attach'] }, 'chat.list')).toBe(true);
        expect(machineAnswers({ features: ['chat.list'] }, 'session.attach')).toBe(false);
        expect(machineAnswers({}, 'chat.list')).toBe(false);
        expect(machineAnswers(undefined, 'chat.list')).toBe(false);
    });
});
