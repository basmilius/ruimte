import { describe, expect, test } from 'bun:test';
import { ManualTimers } from './computer-test-helpers.ts';
import { APP_IDLE_MS, AppLanes } from './lanes.ts';

const MAIL = 'com.example.mail';
const NOTES = 'com.example.notes';

function setup() {
    const timers = new ManualTimers();
    const held = new Set<string>();
    const outcomes: string[] = [];
    const lanes = new AppLanes({ now: () => timers.now, timers, held: (nodeId) => held.has(nodeId), changed: () => undefined });
    const wait = (bundleId: string, nodeId: string): (() => void) => lanes.wait(bundleId, nodeId, (outcome) => outcomes.push(`${nodeId} ${outcome}`));

    return { timers, held, outcomes, lanes, wait };
}

describe('who acts in an app', () => {
    test('is one agent per app, and any number of agents in different apps', () => {
        const { lanes } = setup();

        expect(lanes.take(MAIL, 'a')).toBe(true);
        expect(lanes.take(MAIL, 'b')).toBe(false);
        expect(lanes.take(NOTES, 'b')).toBe(true);
        expect(lanes.take(MAIL, 'a')).toBe(true);
        expect([lanes.holder(MAIL), lanes.holder(NOTES)]).toEqual(['a', 'b']);
    });

    test('goes to the line in the order it asked, and nobody jumps it', () => {
        const { lanes, outcomes, wait } = setup();
        lanes.take(MAIL, 'a');
        const leave = wait(MAIL, 'b');
        wait(MAIL, 'c');

        lanes.release('a', 'gone');

        expect(outcomes).toEqual(['b yours']);
        expect(lanes.take(MAIL, 'd')).toBe(false);
        expect(lanes.waiting).toEqual(['c']);

        // Leaving a line it is no longer in changes nothing.
        leave();
        lanes.release('b', 'gone');

        expect(outcomes).toEqual(['b yours', 'c yours']);
    });

    test('changes when another waits and the agent did nothing there for a while', () => {
        const { lanes, timers, outcomes, wait } = setup();
        lanes.take(MAIL, 'a');
        timers.advance(APP_IDLE_MS / 2);
        wait(MAIL, 'b');
        timers.advance(APP_IDLE_MS / 2 - 1);

        expect(outcomes).toEqual([]);

        timers.advance(1);

        expect(outcomes).toEqual(['b yours']);
        expect(lanes.holder(MAIL)).toBe('b');
    });

    test('stays while the agent still acts there or the person holds it, however long that takes', () => {
        const { lanes, timers, held, outcomes, wait } = setup();
        lanes.take(MAIL, 'a');
        const acted = lanes.acting(MAIL, 'a');
        wait(MAIL, 'b');

        for (let i = 0; i < 30; i++) {
            timers.advance(1_000);
        }

        acted();
        held.add('a');

        for (let i = 0; i < 30; i++) {
            timers.advance(1_000);
        }

        expect(outcomes).toEqual([]);

        held.delete('a');

        for (let i = 0; i < APP_IDLE_MS / 1_000 + 1; i++) {
            timers.advance(1_000);
        }

        expect(outcomes).toEqual(['b yours']);
    });

    test('two agents that each want the app of the other both get it in the end', () => {
        const { lanes, timers, outcomes, wait } = setup();
        lanes.take(MAIL, 'a');
        lanes.take(NOTES, 'b');
        wait(NOTES, 'a');
        wait(MAIL, 'b');

        timers.advance(APP_IDLE_MS);

        expect(outcomes.toSorted()).toEqual(['a yours', 'b yours']);
        expect([lanes.holder(MAIL), lanes.holder(NOTES)]).toEqual(['b', 'a']);
    });

    test('is nobody once all are dropped, and a waiting agent hears how its place ended', () => {
        const { lanes, timers, outcomes, wait } = setup();
        lanes.take(MAIL, 'a');
        wait(MAIL, 'b');
        wait(MAIL, 'c');
        lanes.release('b', 'gone');
        lanes.drop();

        expect(outcomes).toEqual(['b gone', 'c dropped']);
        expect(lanes.holder(MAIL)).toBeNull();
        expect(lanes.waiting).toEqual([]);
        expect(timers.waiting).toBe(0);
    });
});

describe('what an agent read of an app', () => {
    test('is outdated once another agent acts there, until it reads again', () => {
        const { lanes } = setup();
        lanes.reading(MAIL, 'a');
        lanes.acting(MAIL, 'a')();

        expect(lanes.outdated(MAIL, 'a')).toBe(false);

        lanes.acting(NOTES, 'b')();

        expect(lanes.outdated(MAIL, 'a')).toBe(false);

        lanes.acting(MAIL, 'b')();

        expect(lanes.outdated(MAIL, 'a')).toBe(true);

        const failed = lanes.reading(MAIL, 'a');
        failed();

        expect(lanes.outdated(MAIL, 'a')).toBe(true);

        lanes.reading(MAIL, 'a');

        expect(lanes.outdated(MAIL, 'a')).toBe(false);
    });

    test('is outdated as well when it was read halfway an action', () => {
        const { lanes } = setup();
        const acted = lanes.acting(MAIL, 'b');
        lanes.reading(MAIL, 'a');
        acted();

        expect(lanes.outdated(MAIL, 'a')).toBe(true);
    });
});
