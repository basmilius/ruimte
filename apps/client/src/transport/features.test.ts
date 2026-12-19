import { describe, expect, test } from 'bun:test';
import type { RequestType } from '@ruimte/contracts';
import { machineAnswers } from './features';

describe('machineAnswers', () => {
    test('is true only for a request the machine named at open, and false while the link has not told yet', () => {
        expect(machineAnswers({ features: ['chat.list', 'session.attach'] }, 'chat.list')).toBe(true);
        expect(machineAnswers({ features: ['chat.list'] }, 'session.attach')).toBe(false);
        expect(machineAnswers({}, 'chat.list')).toBe(false);
        expect(machineAnswers(undefined, 'chat.list')).toBe(false);
    });

    test('checks each browser control request against the machine request list', () => {
        const requests: RequestType[] = [
            'browser.controlSet',
            'browser.controlState',
            'browser.controlReply',
            'browser.controlEvent',
            'browser.controlClose',
            'browser.controlClosed'
        ];
        for (const request of requests) {
            expect(machineAnswers({ features: requests }, request)).toBe(true);
            expect(machineAnswers({ features: ['browser.hold'] }, request)).toBe(false);
            expect(machineAnswers({ features: requests.filter((feature) => feature !== request) }, request)).toBe(false);
        }
    });
});
