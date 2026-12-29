import { describe, expect, test } from 'bun:test';
import type { RequestType } from '@ruimte/contracts';
import type { BrowserState } from '../clients/browser/registry';
import { machineAnswers } from '../transport/features';
import { pageStateOf } from './page-hold';

function row(patch: Partial<BrowserState> = {}): BrowserState {
    return {
        url: 'https://example.com',
        title: 'Example',
        loading: false,
        canGoBack: true,
        canGoForward: false,
        favicon: 'data:image/png;base64,AA==',
        error: null,
        streamError: null,
        signIn: null,
        streamId: null,
        ...patch
    };
}

describe('pageStateOf', () => {
    test('what the machine is told about a page is the page, not what this client draws it with', () => {
        expect(pageStateOf('page-1', row())).toEqual({
            browserId: 'page-1',
            url: 'https://example.com',
            title: 'Example',
            loading: false,
            canGoBack: true,
            canGoForward: false,
            error: null
        });
    });

    test('a load that failed travels as the sentence the browser gave it, with its code', () => {
        const failed = pageStateOf('page-1', row({ error: { url: 'https://example.com', code: -105, description: 'ERR_NAME_NOT_RESOLVED' } }));
        expect(failed.error).toBe('ERR_NAME_NOT_RESOLVED (-105)');
    });

    test('a page rendered on the machine fails without a code, and that sentence travels too', () => {
        expect(pageStateOf('page-1', row({ streamError: 'The machine stopped drawing this page' })).error).toBe('The machine stopped drawing this page');
    });

    test('a page that waits for a password says that only the person can give it', () => {
        const waiting = pageStateOf('page-1', row({ loading: true, signIn: { id: 1, origin: 'https://example.com', again: false } }));
        expect(waiting.error).toContain('only the person can fill those in');
    });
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
