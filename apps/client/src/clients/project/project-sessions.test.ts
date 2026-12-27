import { describe, expect, test } from 'bun:test';
import { closeWarning, closingCount } from './project-sessions';

describe('closingCount', () => {
    test('the document on screen counts its own sessions, over the copy the machine has of it', () => {
        expect(closingCount({ sessions: 1, otherClients: 0 }, 3)).toEqual({ sessions: 3, otherClients: 0 });
    });

    test('a project this window is not showing has no count of its own', () => {
        expect(closingCount({ sessions: 1, otherClients: 0 }, null)).toEqual({ sessions: 1, otherClients: 0 });
    });

    test('a project another client keeps ends nothing, whatever the document on screen holds', () => {
        expect(closingCount({ sessions: 0, otherClients: 2 }, 3)).toEqual({ sessions: 0, otherClients: 2 });
    });
});

describe('closeWarning', () => {
    test('says how many sessions end, that none run, or that another client keeps them', () => {
        expect(closeWarning(3, 0)).toStartWith('Closing ends its 3 running sessions.');
        expect(closeWarning(0, 0)).toStartWith('Nothing is running.');
        expect(closeWarning(3, 2)).toStartWith('This project is still open on 2 other devices');
    });
});
