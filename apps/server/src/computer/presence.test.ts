import { describe, expect, test } from 'bun:test';
import type { ComputerApproval } from '@ruimte/contracts';
import { until } from './computer-test-helpers.ts';
import { presenceWords } from './overlay-words.ts';
import { SessionPresence, type PresenceShow } from './presence.ts';

function card(nodeId: string, app: string): ComputerApproval {
    return {
        requestId: `request-${nodeId}`,
        nodeId,
        surface: 'chat',
        nodeTitle: null,
        projectId: null,
        projectName: null,
        app: { name: app, bundleId: `com.example.${app.toLowerCase()}` },
        command: 'state',
        createdAt: 1,
        expiresAt: 2
    };
}

function setup(options: { language?: string; fail?: boolean } = {}) {
    const shown: string[] = [];
    const logs: string[] = [];
    const node = { alive: true, ends: 0 };
    let waiting: (() => void)[] = [];
    // Makes every send wait until the test lets it go.
    const gate = {
        held: false,
        release: () => {
            gate.held = false;
            const due = waiting;
            waiting = [];
            for (const run of due) {
                run();
            }
        }
    };
    const presence = new SessionPresence({
        nodeId: 'chat-1',
        send: async (show: PresenceShow) => {
            if (gate.held) {
                await new Promise<void>((resume) => waiting.push(resume));
            }
            shown.push(show.label === undefined ? show.state : `${show.state}: ${show.label}`);
            if (options.fail) {
                throw new Error('the helper went away');
            }
        },
        words: () => presenceWords(options.language),
        alive: () => node.alive,
        onEnd: () => {
            node.ends++;
        },
        log: (message) => logs.push(message)
    });
    // Has the agent act once and waits until its cursor thinks.
    const act = async (): Promise<void> => {
        presence.calling();
        presence.acting();
        presence.acted();
        await until(() => shown.at(-1) === 'think');
    };

    return { presence, shown, logs, node, gate, act };
}

/* Lets the sends that are out land; a send never waits on a clock. */
async function settled(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

describe('the presence of an agent at work', () => {
    test('works between actions, waits on the person and is done when the turn ends', async () => {
        const { presence, shown, node } = setup();
        presence.status('running');
        presence.calling();
        presence.acting();
        await settled();
        // The helper shows the action itself.
        expect(shown).toEqual([]);
        presence.acted();
        await until(() => shown.length === 1);
        presence.status('needs-you');
        await until(() => shown.length === 2);
        presence.status('running');
        await until(() => shown.length === 3);
        presence.status('running');
        presence.status('idle');
        await until(() => shown.length === 4);
        expect(shown).toEqual(['think', 'waiting', 'think', 'done']);
        expect(node.ends).toBe(1);
        // The next turn of the same chat shows nothing until it acts again.
        presence.status('running');
        await settled();
        expect(shown).toHaveLength(4);
    });

    test('shows what the agent waits for from before its first action', async () => {
        const { presence, act, shown } = setup();
        presence.status('needs-you');
        presence.calling();
        presence.acting();
        presence.acted();
        await until(() => shown.at(-1) === 'waiting');
        presence.status('exited');
        await until(() => shown.at(-1) === 'end');
        presence.status('running');
        await act();
    });

    test('goes on after the helper ended a session with a call still out, and lets go without one', () => {
        const { presence, node } = setup();
        presence.begin();
        presence.calling();
        presence.helperEnded();
        expect(presence.working).toBe(true);
        presence.acted();
        presence.helperEnded();
        expect(presence.working).toBe(false);
        expect(node.ends).toBe(1);
    });

    test('asks for permission with the app while its own card stands, and never for a card of another', async () => {
        const { presence, shown } = setup();
        presence.begin();
        presence.approvals([card('chat-1', 'TextEdit')]);
        await until(() => shown.length === 1);
        expect(shown).toEqual(['permission: Waiting for permission for TextEdit']);
        presence.approvals([card('chat-1', 'TextEdit'), card('chat-2', 'Notes')]);
        presence.approvals([card('chat-2', 'Notes')]);
        await until(() => shown.length === 2);
        expect(shown.at(-1)).toBe('think');
    });

    test('shows why the session ends when the agent stops with an error', async () => {
        const { presence, shown, act } = setup({ language: 'nl' });
        await act();
        presence.status('error');
        await until(() => shown.length === 2);
        expect(shown.at(-1)).toBe('error: De agent stopte met een fout');
        await act();
        presence.turnEnded('error');
        await until(() => shown.length === 4);
        expect(shown.at(-1)).toBe('error: De agent stopte met een fout');
    });

    test('ends the session when the turn is interrupted, the node closes or it goes without a word', async () => {
        const { presence, shown, node, act } = setup();
        await act();
        presence.turnEnded('aborted');
        await until(() => shown.at(-1) === 'end');
        await act();
        presence.closed();
        await until(() => shown.at(-1) === 'end');
        await act();
        node.alive = false;
        presence.status('running');
        await until(() => shown.at(-1) === 'end');
        expect(presence.working).toBe(false);
    });

    test('ends the session only once the helper answered the call it still runs', async () => {
        const { presence, shown, node } = setup();
        presence.calling();
        presence.acting();
        presence.turnEnded('aborted');
        await settled();
        expect(shown).toEqual([]);
        expect(node.ends).toBe(0);
        presence.answered();
        await until(() => shown.length === 1);
        presence.acted();
        await settled();
        expect(shown).toEqual(['end']);
        expect(node.ends).toBe(1);

        // A node that goes waits for the helper as well, and shows nothing meanwhile.
        presence.acting();
        node.alive = false;
        presence.closed();
        await settled();
        expect(shown).toEqual(['end']);
        presence.answered();
        await until(() => shown.length === 2);
        expect(node.ends).toBe(2);
    });

    test('sends only the newest state while one is out, in order', async () => {
        const { presence, shown, gate } = setup();
        presence.calling();
        presence.acting();
        gate.held = true;
        presence.acted();
        await settled();
        presence.status('needs-you');
        presence.status('running');
        presence.status('needs-you');
        gate.release();
        await until(() => shown.length === 2);
        await settled();
        expect(shown).toEqual(['think', 'waiting']);
    });

    test('logs a send that failed and carries on', async () => {
        const { presence, shown, logs } = setup({ fail: true });
        presence.calling();
        presence.acting();
        presence.acted();
        await until(() => logs.length === 1);
        expect(logs[0]).toBe('Showing think at the computer use cursor failed: the helper went away');
        presence.status('needs-you');
        await until(() => shown.length === 2);
    });

    test('says nothing more once the session was dropped', async () => {
        const { presence, shown } = setup();
        presence.calling();
        presence.acting();
        presence.drop();
        presence.acted();
        presence.status('idle');
        await settled();
        expect(shown).toEqual([]);
    });
});
