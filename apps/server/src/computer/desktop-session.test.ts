import { describe, expect, test } from 'bun:test';
import { ok as assert } from 'node:assert/strict';
import { codeOf } from '../fs/test-boundary.ts';
import { CALL_BUDGET_MS } from './approvals.ts';
import { computerSetup, FakeHelper, TEXT_EDIT, until } from './computer-test-helpers.ts';
import type { ComputerUse } from './computer-use.ts';
import type { HelperRequest } from './helper-protocol.ts';

const OWNER = 'chat-1';

class DelayedHelper extends FakeHelper {
    readonly connected = Promise.withResolvers<void>();
    readonly write = Promise.withResolvers<void>();

    override async send(request: HelperRequest, canSend?: () => void): Promise<unknown> {
        if (request.command === 'type') {
            this.connected.resolve();
            await this.write.promise;
        }

        canSend?.();

        return super.send(request);
    }
}

async function approve(computer: ComputerUse): Promise<void> {
    await until(() => computer.pendingApprovals().length === 1);
    const [card] = computer.pendingApprovals();

    assert(card);

    await computer.answer(card.requestId, 'once');
}

async function prepared() {
    const helper = new DelayedHelper();
    helper.desktop = { token: 'original', unavailable: false };
    const setup = await computerSetup({ helper });
    const { computer } = setup;
    const state = computer.operate(OWNER, 'state', TEXT_EDIT.name, { screenshot: false });
    await approve(computer);
    await state;

    return { ...setup, helper };
}

describe('the desktop an agent saw', () => {
    test('an unavailable desktop refuses even app discovery and raises no grant card', async () => {
        const helper = new FakeHelper();
        helper.desktop = { token: 'locked', unavailable: true };
        const { computer } = await computerSetup({ helper });

        expect(await codeOf(computer.apps(OWNER))).toBe('desktop-unavailable');
        expect(await codeOf(computer.operate(OWNER, 'state', TEXT_EDIT.name, {}))).toBe('desktop-unavailable');
        expect(computer.pendingApprovals()).toEqual([]);
        expect(helper.requests.some((request) => request.command === 'apps')).toBe(false);

        helper.desktop = { token: 'back', unavailable: false };
        const state = computer.operate(OWNER, 'state', TEXT_EDIT.name, {});
        await approve(computer);
        await state;

        expect(helper.requests.find((request) => request.command === 'apps')?.desktopToken).toBe('back');
        expect(helper.acted[0]).toMatchObject({ command: 'state', desktopToken: 'back' });
    });

    test('disabling computer use while a status check connects prevents a late helper launch', async () => {
        const { computer, helper, launches } = await prepared();
        const send = helper.send.bind(helper);

        helper.send = async (request) => {
            if (request.command === 'doctor') {
                await computer.setEnabled(false, 'en');
            }

            return send(request);
        };

        expect(await codeOf(computer.apps(OWNER))).toBe('computer-use-off');
        expect(launches).toEqual([]);
    });

    test('an answer after lock and unlock cannot send the waiting command', async () => {
        const helper = new FakeHelper();
        helper.desktop = { token: 'original', unavailable: false };
        const { computer } = await computerSetup({ helper });
        const outcome = codeOf(computer.operate(OWNER, 'click', TEXT_EDIT.name, { element: 1 }));
        await until(() => computer.pendingApprovals().length === 1);
        helper.desktop = { token: 'back', unavailable: false };
        await computer.refreshStatus();
        await approve(computer);

        expect(await outcome).toBe('desktop-changed');
        expect(helper.acted).toEqual([]);
    });

    test.each([
        ['desktop', 'desktop-changed'],
        ['inactive', 'desktop-changed'],
        ['revoke', 'declined'],
        ['expire', 'timeout'],
        ['exit', 'not-in-session'],
        ['stop', 'stopped'],
        ['pause', 'paused'],
        ['disconnect', 'desktop-changed'],
        ['disable', 'computer-use-off']
    ])('checks again at the socket write after %s', async (change, expected) => {
        const { computer, helper, timers, runs, launches } = await prepared();
        const result = codeOf(computer.operate(OWNER, 'type', TEXT_EDIT.name, { text: 'hello' }));
        await helper.connected.promise;

        switch (change) {
            case 'desktop':
            case 'inactive':
                helper.desktop = change === 'desktop' ? { token: 'back', unavailable: false } : { token: 'original', unavailable: true };
                await computer.refreshStatus();
                break;
            case 'revoke':
                await computer.revoke(TEXT_EDIT.bundleId, 'thisTime', OWNER);
                break;
            case 'expire':
                timers.now += CALL_BUDGET_MS;
                break;
            case 'exit':
                runs.delete(OWNER);
                break;
            case 'pause':
            case 'stop':
                await computer.control(change);
                timers.now += 10_000;
                break;
            case 'disconnect':
                helper.running = false;
                break;
            case 'disable':
                await computer.setEnabled(false, 'en');
                break;
        }

        helper.write.resolve();

        expect(await result).toBe(expected);
        expect(helper.acted.map((request) => request.command)).toEqual(['state']);
        expect(launches).toEqual([]);
    });

    test('a turn ending before app resolution retires the call even when the chat id stays the same', async () => {
        const { computer, helper } = await prepared();
        const send = helper.send.bind(helper);

        helper.send = async (request) => {
            if (request.command === 'apps') {
                computer.turnEnded(OWNER, 'done');
            }

            return send(request);
        };

        const outcome = codeOf(computer.operate(OWNER, 'state', TEXT_EDIT.name, {}));

        expect(await outcome).toBe('not-in-session');
        expect(computer.pendingApprovals()).toEqual([]);
        expect(helper.acted).toHaveLength(1);
    });

    test('revocation while reading withholds the reply', async () => {
        const { computer, helper } = await prepared();
        const send = helper.send.bind(helper);

        helper.send = async (request) => {
            const answer = await send(request);

            if (request.command === 'read') {
                await computer.revoke(TEXT_EDIT.bundleId, 'thisTime', OWNER);
            }

            return answer;
        };

        expect(await codeOf(computer.operate(OWNER, 'read', TEXT_EDIT.name, { element: 1 }))).toBe('declined');
        expect(helper.acted.map((request) => request.command)).toEqual(['state', 'read']);
    });

    test('a helper refusal ends the call without replay and retires its session', async () => {
        const { computer, helper, timers } = await prepared();
        helper.error = 'desktop changed';
        helper.errorCode = 'desktop-changed';
        helper.write.resolve();

        expect(await codeOf(computer.operate(OWNER, 'type', TEXT_EDIT.name, { text: 'hello' }))).toBe('desktop-changed');

        helper.error = null;
        await computer.operate(OWNER, 'state', TEXT_EDIT.name, {});
        const [first, write, last] = helper.acted;

        expect(helper.acted).toHaveLength(3);
        expect(write).toMatchObject({ command: 'type', desktopToken: 'original', sessionID: first?.sessionID });
        expect(write?.deadlineMs).toBeGreaterThan(timers.now);
        expect(write?.deadlineMs).toBeLessThanOrEqual(timers.now + CALL_BUDGET_MS);
        expect(last?.sessionID).not.toBe(first?.sessionID);
    });
});
