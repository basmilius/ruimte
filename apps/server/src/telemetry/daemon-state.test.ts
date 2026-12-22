import { describe, expect, test } from 'bun:test';
import { DaemonStateReader } from './daemon-state.ts';

describe('DaemonStateReader', () => {
    test('knows nothing until the daemon is wired, then counts again once a minute', () => {
        const reader = new DaemonStateReader();

        expect(reader.recent(0)).toBeNull();

        let sessions = 1;
        reader.provide(() => ({ sessions, chats: 2, gitWatches: 3 }));

        expect(reader.recent(1000)).toEqual({ sessions: 1, chats: 2, gitWatches: 3 });

        sessions = 5;

        expect(reader.recent(60_999)?.sessions).toBe(1);
        expect(reader.recent(61_000)?.sessions).toBe(5);
    });
});
