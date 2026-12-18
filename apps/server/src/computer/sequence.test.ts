import { describe, expect, test } from 'bun:test';
import { ok as assert } from 'node:assert/strict';
import { codeOf } from '../fs/test-boundary.ts';
import { CALL_BUDGET_MS } from './approvals.ts';
import { computerSetup, FakeHelper, SAMPLE_STATE, SAMPLE_WINDOW, TEXT_EDIT, until } from './computer-test-helpers.ts';
import type { HelperRequest, SequenceStepResult } from './helper-protocol.ts';
import type { SequenceStep } from './sequence.ts';
import type { ProcessRow } from './terminal-apps.ts';

const OWNER = 'chat-1';
const APP = 'TextEdit';

const FIELDS: [SequenceStep, SequenceStep, SequenceStep] = [
    { element: 1, value: 'Ada' },
    { element: 2, value: 'Byron' },
    { element: 3, value: 'London' }
];

function confirmed(request: HelperRequest): SequenceStepResult {
    return { attempted: true, confirmed: true, sequenceToken: `after-${request.element}` };
}

async function prepared(choice: 'once' | 'always' = 'once') {
    const helper = new FakeHelper();
    helper.sequence = true;
    helper.desktop = { token: 'original', unavailable: false };
    helper.sequenceStep = async (request) => confirmed(request);

    helper.state = {
        ...SAMPLE_STATE,
        screenshot: {},
        elements: 4,
        tree: [SAMPLE_WINDOW, '  [1] TextField "First"', '  [2] TextField "Last"', '  [3] TextField "City"'],
        instance: 'helper-run',
        windowID: 'first',
        sequenceToken: 'internal',
        sequenceElements: [1, 2, 3, 99]
    };

    const processes: ProcessRow[] = [{ pid: TEXT_EDIT.pid, ppid: 1, tty: null }];
    const setup = await computerSetup({ helper, overrides: { processes: async () => processes } });
    const { computer } = setup;
    const pending = computer.operate(OWNER, 'state', APP, { screenshot: false });
    await until(() => computer.pendingApprovals().length === 1);
    const [approval] = computer.pendingApprovals();

    assert(approval);

    await computer.answer(approval.requestId, choice);
    const state = await pending;
    const reference = state.sequenceToken;

    assert(reference);

    computer.treeView(OWNER, state, 'full');
    const run = (steps: SequenceStep[] = FIELDS) => computer.sequence(OWNER, APP, reference, steps);

    return { ...setup, state, reference, run, processes };
}

describe('guarded computer use sequence', () => {
    test('binds a single use reference to visible targets and rotates the helper token after each write', async () => {
        const { computer, helper, timers, reference, state, run } = await prepared();

        expect(computer.supportsSequence()).toBe(true);
        expect(reference).toBeTruthy();
        expect(reference).not.toBe('internal');
        expect(state.sequenceElements).toEqual([1, 2, 3]);

        helper.sequenceStep = async (request) => {
            assert(request.element !== undefined);

            helper.state.tree[request.element] += ` value="${request.value}"`;
            timers.now += 1000;

            return confirmed(request);
        };

        const answer = await run();

        expect(answer).toMatchObject({ confirmed: [1, 2, 3], uncertain: null, skipped: [], reason: null, stateError: null });
        expect(answer.state?.screenshot).toEqual({});
        assert(answer.state);
        expect(computer.treeView(OWNER, answer.state, 'diff')).toMatchObject({ kind: 'diff', added: 0, gone: 0, changed: 3 });

        const [initial, ...calls] = helper.acted;

        expect(initial?.sessionID).toBeTruthy();
        expect(calls.map((request) => request.command)).toEqual(['sequence-step', 'sequence-step', 'sequence-step', 'sequence-state']);
        expect(calls.map((request) => request.sequenceToken)).toEqual(['internal', 'after-1', 'after-2', 'after-3']);
        expect(calls.map((request) => request.timeout)).toEqual([45, 44, 43, 42]);

        for (const request of calls) {
            expect(request).toMatchObject({
                app: '501',
                desktopToken: 'original',
                sessionID: initial?.sessionID,
                screenshot: false,
                deadlineMs: 1_000 + CALL_BUDGET_MS
            });
            expect(request.front).toBeUndefined();
        }

        expect(await codeOf(run())).toBe('stale-state');
        expect(helper.acted).toHaveLength(5);
    });

    test('a desktop change between writes ends the sequence even when the helper stays alive', async () => {
        const { helper, run } = await prepared();

        helper.sequenceStep = async (request) => {
            helper.desktop = { token: 'another', unavailable: false };

            return confirmed(request);
        };

        const answer = await run();

        expect(answer).toMatchObject({ confirmed: [1], uncertain: null, skipped: [2, 3], state: null });
        expect(helper.acted.map((request) => request.command)).toEqual(['state', 'sequence-step']);
    });

    test('without an eligible full state or on an older helper there is no reference', async () => {
        const { computer, helper, run } = await prepared();

        for (const input of [{}, { screenshot: false, within: 1 }, { screenshot: false, find: 'Last' }, { screenshot: false, front: true }]) {
            const state = await computer.operate(OWNER, 'state', APP, input);

            expect(state.sequenceToken).toBeUndefined();
            expect(state.sequenceElements).toBeUndefined();
        }

        expect(await codeOf(run())).toBe('stale-state');

        helper.sequence = false;
        const old = await computer.operate(OWNER, 'state', APP, { screenshot: false });

        expect(old.sequenceToken).toBeUndefined();
        expect(computer.supportsSequence()).toBe(false);
        expect(await codeOf(run())).toBe('unavailable');
    });

    test('rejects all invalid input before sending the first field', async () => {
        const { helper, run } = await prepared();

        for (const steps of [
            [],
            [...FIELDS, FIELDS[1]],
            [...FIELDS, { element: 99, value: 'new' }],
            [{ element: 1, value: 'line\n' }],
            [{ element: 1, value: 'x'.repeat(501) }]
        ]) {
            expect(await codeOf(run(steps))).toBe('bad-arguments');
        }

        expect(helper.acted).toHaveLength(1);
    });

    test('refuses another agent and an intervening app command retires the reference', async () => {
        const { computer, reference, helper, run } = await prepared();

        expect(await codeOf(computer.sequence('term-1', APP, reference, FIELDS))).toBe('stale-state');

        await computer.operate(OWNER, 'read', APP, { element: 2 });

        expect(await codeOf(run())).toBe('stale-state');
        expect(helper.acted.map((request) => request.command)).toEqual(['state', 'read']);
    });

    test('a new turn in the same chat gets a new session even with a lasting grant', async () => {
        const { computer, helper, run } = await prepared('always');
        computer.turnEnded(OWNER, 'done');

        expect(await codeOf(run())).toBe('stale-state');

        await computer.operate(OWNER, 'state', APP, { screenshot: false });

        expect(helper.acted[1]?.sessionID).not.toBe(helper.acted[0]?.sessionID);
    });

    test('the original process and turn must still match and the reference expires', async () => {
        const { computer, helper, timers, runs, run } = await prepared();
        runs.set(OWNER, 'chat:b');

        expect(await codeOf(run())).toBe('stale-state');

        runs.set(OWNER, 'chat:a');
        timers.now += 120_000;

        expect(await codeOf(run())).toBe('stale-state');

        const fresh = await computer.operate(OWNER, 'state', APP, { screenshot: false });
        helper.apps = [{ ...TEXT_EDIT, pid: 502 }];

        assert(fresh.sequenceToken);

        const changed = await computer.sequence(OWNER, APP, fresh.sequenceToken, FIELDS);

        expect(changed).toMatchObject({ confirmed: [], uncertain: null, skipped: [1, 2, 3], state: null });
        expect(changed.reason).toContain('process');
        expect(helper.acted).toHaveLength(2);
    });

    test('an app that now runs a shell is refused even mid-sequence', async () => {
        const { helper, run, processes } = await prepared();

        helper.sequenceStep = async (request) => {
            processes.push({ pid: 502, ppid: TEXT_EDIT.pid, tty: 'ttys001' });

            return confirmed(request);
        };

        const result = await run();

        expect(result).toMatchObject({ confirmed: [1], uncertain: null, skipped: [2, 3], state: null });
        expect(result.reason).toContain('runs shells');
        expect(helper.acted).toHaveLength(2);
    });

    test('a restarted helper receives no further writes or final read', async () => {
        const { helper, run } = await prepared();

        helper.sequenceStep = async (request) => {
            helper.instance = 'restarted';

            return confirmed(request);
        };

        const result = await run();

        expect(result).toMatchObject({ confirmed: [1], uncertain: null, skipped: [2, 3], state: null });
        expect(result.reason).toContain('restarted');
        expect(helper.acted).toHaveLength(2);
    });

    test('a lost confirmation is explicit and the next step stays untouched', async () => {
        const { helper, run } = await prepared();

        helper.sequenceStep = async (request) =>
            request.element === 1 ? confirmed(request) : { attempted: true, confirmed: false, note: 'value not confirmed', sequenceToken: 'final' };

        const result = await run();

        expect(result).toMatchObject({ confirmed: [1], uncertain: 2, skipped: [3], reason: 'value not confirmed' });
        expect(helper.acted.map((request) => request.command)).toEqual(['state', 'sequence-step', 'sequence-step', 'sequence-state']);
    });

    test('a changed field before writing is skipped and a dialog stops a confirmed step too', async () => {
        for (const attempted of [true, false]) {
            const { helper, run, computer } = await prepared();

            helper.sequenceStep = async (request) => {
                if (request.element === 1) {
                    return confirmed(request);
                }

                helper.state.window = { ...helper.state.window, sheet: 'Save' };

                return { attempted, confirmed: attempted, note: 'A sheet opened', sequenceToken: 'final' };
            };

            const result = await run();

            expect(result).toMatchObject({ confirmed: attempted ? [1, 2] : [1], uncertain: null, skipped: attempted ? [3] : [2, 3], reason: 'A sheet opened' });
            assert(result.state);
            expect(computer.treeView(OWNER, result.state, 'diff')).toEqual({ kind: 'full', reason: 'a new sheet' });
            expect(helper.acted.some((request) => request.element === 3)).toBe(false);
        }
    });

    test('a different window or helper cannot supply the final state', async () => {
        for (const changed of [{ windowID: 'other' }, { instance: 'restarted' }]) {
            const { helper, run } = await prepared();
            helper.state = { ...helper.state, ...changed };
            const result = await run();

            expect(result).toMatchObject({ confirmed: [1, 2, 3], state: null });
            expect(result.stateError).toContain('original window');
        }
    });

    test('revocation, takeover, stop, permission loss and turn end prevent both the next action and final read', async () => {
        for (const interruption of ['revoke', 'takeover', 'stop', 'grant', 'turn', 'disabled', 'paused']) {
            const { computer, helper, run } = await prepared();

            helper.sequenceStep = async (request) => {
                switch (interruption) {
                    case 'revoke':
                        await computer.revoke(TEXT_EDIT.bundleId, 'thisTime', OWNER);

                        break;
                    case 'takeover':
                        helper.hold('takenOver');

                        break;
                    case 'stop':
                        await computer.control('stop');

                        break;
                    case 'grant':
                        helper.accessibility = false;

                        break;
                    case 'turn':
                        computer.turnEnded(OWNER, 'aborted');

                        break;
                    case 'disabled':
                        await computer.setEnabled(false, undefined);

                        break;
                    case 'paused':
                        await computer.control('pause');
                        await computer.control('resume');

                        break;
                }

                return confirmed(request);
            };

            const result = await run();

            expect(result).toMatchObject({ confirmed: [1], uncertain: null, skipped: [2, 3], state: null });
            expect(result.reason).toBeTruthy();
            expect(helper.acted).toHaveLength(2);
        }
    });

    test('no concurrent command interleaves, even from the holder, and a delayed write cannot be retried', async () => {
        const { computer, helper, timers, run } = await prepared();
        const delayed = Promise.withResolvers<SequenceStepResult>();
        helper.sequenceStep = () => delayed.promise;
        const pending = run();
        await until(() => helper.acted.length === 2);

        expect(await codeOf(run())).toBe('busy');
        expect(await codeOf(computer.operate(OWNER, 'click', APP, { element: 2 }))).toBe('busy');
        expect(await codeOf(computer.operate('term-1', 'click', APP, { element: 3 }))).toBe('busy');

        timers.advance(CALL_BUDGET_MS);
        const result = await pending;

        expect(result).toMatchObject({ confirmed: [], uncertain: 1, skipped: [2, 3], state: null });
        expect(result.reason).toContain('45 second');
        assert(helper.acted[1]);

        delayed.resolve(confirmed(helper.acted[1]));
        await new Promise<void>((resolve) => setImmediate(resolve));

        expect(await codeOf(run())).toBe('stale-state');
        expect(helper.acted).toHaveLength(2);
        expect(timers.waitingFor(CALL_BUDGET_MS)).toBe(0);
    });

    test('revocation while connecting prevents even the first write from reaching the helper', async () => {
        const { computer, helper, run } = await prepared('always');
        const send = helper.send.bind(helper);

        helper.send = async (request, canSend?: () => void) => {
            if (request.command === 'sequence-step') {
                await computer.revoke(TEXT_EDIT.bundleId, 'always');
                canSend?.();
            }

            return send(request);
        };

        expect(await run()).toMatchObject({ confirmed: [], uncertain: null, skipped: [1, 2, 3], state: null });
        expect(helper.acted).toHaveLength(1);
    });

    test('the one deadline also covers app checks and ignores their late answers', async () => {
        const { helper, timers, run } = await prepared();
        const send = helper.send.bind(helper);
        const delayed = Promise.withResolvers<void>();
        let checking = false;

        helper.send = async (request) => {
            if (request.command === 'apps') {
                checking = true;
                await delayed.promise;
            }

            return send(request);
        };

        const pending = run();
        await until(() => checking);
        timers.advance(CALL_BUDGET_MS);

        expect(await pending).toMatchObject({ confirmed: [], uncertain: null, skipped: [1, 2, 3], state: null });

        delayed.resolve();
        await new Promise<void>((resolve) => setImmediate(resolve));

        expect(helper.acted).toHaveLength(1);
    });

    test('revocation during the final read withholds content and preserves confirmed writes', async () => {
        const { computer, helper, run } = await prepared();
        const send = helper.send.bind(helper);

        helper.send = async (request) => {
            const result = await send(request);

            if (request.command === 'sequence-state') {
                await computer.revoke(TEXT_EDIT.bundleId, 'thisTime', OWNER);
            }

            return result;
        };

        const result = await run();

        expect(result).toMatchObject({ confirmed: [1, 2, 3], skipped: [], uncertain: null, state: null });
        expect(result.stateError).toBeTruthy();
    });

    test('a helper that disappears is not relaunched to finish the sequence', async () => {
        const { helper, launches, run } = await prepared();
        helper.running = false;
        const result = await run();

        expect(result).toMatchObject({ confirmed: [], uncertain: null, skipped: [1, 2, 3], state: null });
        expect(launches).toEqual([]);
        expect(helper.acted).toHaveLength(1);
    });
});
