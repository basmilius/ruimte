import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { errorText } from '../error-text.ts';
import type { Timers } from '../timers.ts';
import { CALL_BUDGET_MS } from './approvals.ts';
import { SequenceStepResultSchema, StateResultSchema, type HelperRequest, type StateResult } from './helper-protocol.ts';
import type { ComputerHelper } from './helper.ts';
import { handleOf } from './tree-diff.ts';

export interface SequenceStep {
    element: number;
    value: string;
}

export interface SequenceResult {
    confirmed: number[];
    uncertain: number | null;
    skipped: number[];
    reason: string | null;
    state: StateResult | null;
    stateError: string | null;
}

export interface SequenceReference {
    reference: string;
    token: string;
    bundleId: string;
    pid: number;
    instance: string;
    windowID: string;
    elements: ReadonlySet<number>;
    expires: number;
}

export interface ComputerTurn {
    callerId: string;
    run: string;
    sessionID: string;
    desktopToken: string | undefined;
    reference: SequenceReference | null;
}

// Matches the helper's idle session. Only the issuer and its turn can redeem this, once.
const REFERENCE_MS = 120_000;

/* The model gets a reference to what it saw, never the rotating token the helper accepts. */
export function sequenceReference(state: StateResult, bundleId: string, pid: number | null, now: number): SequenceReference | null {
    const { instance, windowID, sequenceToken, sequenceElements } = state;

    if (
        !instance ||
        !windowID ||
        !sequenceToken ||
        !sequenceElements?.length ||
        state.hidden ||
        state.window.sheet !== undefined ||
        state.app.bundleId !== bundleId ||
        state.app.pid !== pid ||
        state.screenshot.path !== undefined
    ) {
        return null;
    }

    const shown = new Set(state.tree.map(handleOf));
    const elements = new Set(sequenceElements.filter((id) => shown.has(id)));

    return elements.size === 0
        ? null
        : { reference: randomUUID(), token: sequenceToken, bundleId, pid, instance, windowID, elements, expires: now + REFERENCE_MS };
}

export function checkedSteps(reference: SequenceReference, steps: readonly SequenceStep[]): SequenceStep[] {
    const distinct = new Set(steps.map((step) => step.element));

    if (
        steps.length < 1 ||
        steps.length > 5 ||
        distinct.size !== steps.length ||
        steps.some(({ element, value }) => !reference.elements.has(element) || value.length > 500 || /\p{Cc}/u.test(value))
    ) {
        throw new CodedError(
            'bad-arguments',
            'Use 1 to 5 different editable fields from the state and up to 500 characters without control characters per field'
        );
    }

    return steps.map(({ element, value }) => ({ element, value }));
}

interface SequenceOptions {
    helper: ComputerHelper;
    turn: ComputerTurn;
    reference: SequenceReference;
    steps: SequenceStep[];
    now: () => number;
    timers: Timers;
    // The local checks run again when the socket connects, after the asynchronous checks on the app.
    check: () => void;
    verify: (check: () => void) => Promise<void>;
    call: <Result>(work: () => Promise<Result>) => Promise<Result>;
    words: (message: string) => string;
}

/* Once a write might have reached the helper it is never retried. Only an explicit answer can move it
 * out of uncertain. The final tree has a separate error so that a lost read never undoes confirmation. */
export async function runSequence(options: SequenceOptions): Promise<SequenceResult> {
    const { helper, turn, reference, steps, now, timers, check, verify, call, words } = options;
    const deadline = Math.min(now() + CALL_BUDGET_MS, reference.expires);
    const answer: SequenceResult = { confirmed: [], uncertain: null, skipped: steps.map((step) => step.element), reason: null, state: null, stateError: null };
    const timeout = new CodedError('timeout', 'The state expired or the sequence reached its 45 second limit');
    let closed = false;

    const guard = (): void => {
        if (closed || now() >= deadline) {
            throw timeout;
        }

        check();
    };

    const { promise: expiry, reject } = Promise.withResolvers<never>();

    const cancel = timers.set(() => {
        closed = true;
        reject(timeout);
    }, deadline - now());

    let token = reference.token;

    const request = (command: 'sequence-step' | 'sequence-state'): HelperRequest => ({
        command,
        sessionID: turn.sessionID,
        desktopToken: turn.desktopToken,
        app: String(reference.pid),
        sequenceToken: token,
        deadlineMs: deadline,
        timeout: (deadline - now()) / 1000,
        screenshot: false
    });

    let reading = false;

    try {
        for (const step of steps) {
            guard();
            await Promise.race([verify(guard), expiry]);
            guard();

            const sending = (): void => {
                if (!closed) {
                    // Called for the transport and again immediately before the socket write.
                    answer.uncertain = null;
                }

                guard();
                answer.uncertain = step.element;
            };

            const input = { ...request('sequence-step'), ...step };
            const reply = await Promise.race([call(() => helper.ask(input, SequenceStepResultSchema, sending)), expiry]);

            if (reply === null || (reply.confirmed && !reply.attempted)) {
                throw new Error('The helper did not return a valid confirmation');
            }

            if (!reply.attempted || reply.confirmed) {
                answer.uncertain = null;
            }

            if (reply.confirmed) {
                answer.confirmed.push(step.element);
            }

            if (reply.note || !reply.confirmed) {
                answer.reason = reply.note ? words(reply.note) : 'The field did not confirm the requested value';
            }

            if (!reply.sequenceToken || reply.sequenceToken === token) {
                answer.reason ??= 'The helper ended the sequence';

                return answer;
            }

            token = reply.sequenceToken;

            if (answer.reason !== null) {
                break;
            }
        }

        reading = true;
        guard();
        await Promise.race([verify(guard), expiry]);
        guard();
        const state = await Promise.race([call(() => helper.ask(request('sequence-state'), StateResultSchema, guard)), expiry]);
        guard();

        if (
            !state ||
            state.instance !== reference.instance ||
            state.windowID !== reference.windowID ||
            state.app.pid !== reference.pid ||
            state.app.bundleId !== reference.bundleId ||
            state.screenshot.path !== undefined ||
            state.sequenceToken !== undefined
        ) {
            throw new Error('The original window could not be verified. Read a fresh computer_state');
        }

        answer.state = state;
    } catch (error) {
        if (reading) {
            answer.stateError = errorText(error);
        } else {
            answer.reason = errorText(error);
        }
    } finally {
        closed = true;
        cancel();
        answer.skipped = answer.skipped.filter((id) => id !== answer.uncertain && !answer.confirmed.includes(id));
    }

    return answer;
}
