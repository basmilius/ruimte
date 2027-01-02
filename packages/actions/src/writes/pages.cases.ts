import { operatedView, type WriteCases } from './case.ts';

export const cases: WriteCases = {
    'browser.navigate': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { nodeId: 'browser-1', url: 'https://ruimte.app' },
        refused: { 'an empty address': { nodeId: 'browser-1', url: '' }, 'no node': { url: 'https://ruimte.app' } },
        restricted: operatedView
    },
    'browser.back': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { nodeId: 'browser-1' },
        refused: { 'an empty node': { nodeId: '' } },
        restricted: operatedView
    },
    'browser.forward': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { nodeId: 'browser-1' },
        refused: { 'an empty node': { nodeId: '' } },
        restricted: operatedView
    },
    'browser.reload': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { nodeId: 'browser-1', hard: true },
        refused: { 'no answer to hard': { nodeId: 'browser-1' } },
        restricted: operatedView
    },
    'browser.run': {
        actors: ['agent'],
        input: {
            url: 'http://localhost:3000/login',
            browsers: ['chrome', 'chrome@390x844'],
            steps: [
                { do: 'fill', label: 'Email', value: 'a@b.co' },
                { do: 'click', role: 'button', name: 'Sign in' },
                { do: 'press', key: 'Enter' },
                { do: 'wait', text: 'Welcome', seconds: 5 }
            ]
        },
        refused: {
            'no list of steps': { url: 'http://localhost:3000' },
            'a twenty-first step': { session: 's1', steps: Array.from({ length: 21 }, () => ({ do: 'look' })) },
            'a step it has not': { session: 's1', steps: [{ do: 'drag', css: 'a' }] },
            'a field of another step': { session: 's1', steps: [{ do: 'click', css: 'a', value: 'x' }] },
            'two targets': { session: 's1', steps: [{ do: 'click', css: 'a', text: 'Open' }] },
            'no target': { session: 's1', steps: [{ do: 'hover' }] },
            'a name without a role': { session: 's1', steps: [{ do: 'click', name: 'Sign in' }] },
            'a wait for nothing': { session: 's1', steps: [{ do: 'wait' }] },
            'a wait past what a call holds': { session: 's1', steps: [{ do: 'wait', seconds: 41 }] }
        }
    },
    'browserRun.control': {
        actors: ['person'],
        input: { endpointId: 'endpoint-1', sessionId: 's1', action: 'stop' },
        refused: {
            'an action the card has not': { endpointId: 'endpoint-1', sessionId: 's1', action: 'takeOver' },
            'no session': { endpointId: 'endpoint-1', action: 'pause' }
        }
    },
    'browser.stop': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { nodeId: 'browser-1' },
        refused: { 'no node': {} },
        restricted: operatedView
    }
};
