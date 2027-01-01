import { describe, expect, test } from 'bun:test';
import type { ComputerUseStatus } from '@ruimte/contracts';
import { cursorColor, indicatorLook, nodeSessionMode } from './indicator';

function status(session: ComputerUseStatus['session']): ComputerUseStatus {
    return {
        enabled: true,
        present: true,
        running: true,
        accessibility: true,
        screenRecording: true,
        session
    };
}

describe('the indicator of computer use on a node', () => {
    test('shows only on the node of a machine that lets one agent at a time', () => {
        expect(nodeSessionMode(status({ mode: 'running', nodeId: 'chat-1' }), 'chat-1')).toBe('running');
        expect(nodeSessionMode(status({ mode: 'running', nodeId: 'chat-1' }), 'chat-2')).toBeNull();
        expect(nodeSessionMode(status(null), 'chat-1')).toBeNull();
        expect(nodeSessionMode(undefined, 'chat-1')).toBeNull();
    });

    test('shows on every node whose agent is at work, each with how its own session stands', () => {
        const several: ComputerUseStatus = {
            ...status({ mode: 'running', nodeId: 'chat-1' }),
            sessions: [
                { nodeId: 'chat-1', mode: 'running', app: null },
                { nodeId: 'chat-2', mode: 'paused', app: { name: 'Mail', bundleId: 'com.apple.mail' } }
            ]
        };

        expect(['chat-1', 'chat-2', 'chat-3'].map((nodeId) => nodeSessionMode(several, nodeId))).toEqual(['running', 'paused', null]);
    });

    test('is the project color with pause while the agent acts, and muted with resume while the person holds the Mac', () => {
        expect(indicatorLook('running', 'Studio')).toEqual({ tone: 'project', label: 'Operating Studio', actions: ['pause', 'stop'] });
        expect(indicatorLook('paused', 'Studio')).toEqual({ tone: 'muted', label: 'Paused', actions: ['resume', 'stop'] });
        expect(indicatorLook('takenOver', 'Studio')).toEqual({ tone: 'muted', label: 'You have control', actions: ['resume', 'stop'] });
    });

    test('wears the project color on either theme, and the default one for a project without a color', () => {
        // Yellow on white is too faint for a sign, so only there it is darkened.
        expect(cursorColor('#f5b83d')).toMatch(/^light-dark\(#(?!f5b83d)[0-9a-f]{6}, #f5b83d\)$/);
        expect(cursorColor(null)).toBe(cursorColor('#7c74ff'));
        expect(cursorColor('purple')).toBe(cursorColor('#7c74ff'));
    });
});
