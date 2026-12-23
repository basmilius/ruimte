import { describe, expect, test } from 'bun:test';
import { TerminalExits, type TerminalExit } from './terminal-exits.ts';

function exitsOf() {
    const told: TerminalExit[] = [];

    return { told, exits: new TerminalExits((exit) => void told.push(exit)) };
}

const OPENED = { openedBy: 'acme.tests', projectId: 'project-1' };

describe('the end of a terminal an extension opened', () => {
    test('is told once each time it ran, and a stop before the exit of the shell it kills', () => {
        const { exits, told } = exitsOf();

        exits.started('terminal-1', OPENED);
        exits.ended('terminal-1', null);
        exits.ended('terminal-1', 129);
        exits.started('terminal-1', OPENED);
        exits.ended('terminal-1', 2);

        expect(told.map(({ exitCode }) => exitCode)).toEqual([null, 2]);
        expect(told[0]).toEqual({ extension: 'acme.tests', projectId: 'project-1', nodeId: 'terminal-1', exitCode: null });
    });

    test('is not told of a terminal a person opened, or whose profile a person picked', () => {
        const { exits, told } = exitsOf();

        exits.started('terminal-1', null);
        exits.started('terminal-2', { projectId: 'project-1' });
        exits.ended('terminal-1', 0);
        exits.ended('terminal-2', 0);

        expect(told).toEqual([]);
    });

    test('waits until the extension knows which terminal it opened', () => {
        const { exits, told } = exitsOf();

        exits.hold('terminal-1');
        exits.started('terminal-1', OPENED);
        exits.ended('terminal-1', 0);

        expect(told).toEqual([]);

        exits.release('terminal-1');
        exits.release('terminal-1');

        expect(told).toHaveLength(1);
    });
});
