import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useUsageStore } from '@adecore/agents-react/state';
import { UsageLimits } from '@adecore/agents-react/usage';
import type { UsageLimitsSnapshot } from '@ruimte/contracts';
import { act } from 'react';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { chatScopeOf } from '@/workspace/chat-scope';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';

const NOW = Date.UTC(2026, 9, 30, 10);
const known: UsageLimitsSnapshot = {
    providers: [
        {
            kind: 'claude',
            plan: 'max',
            checkedAt: NOW - 600_000,
            source: 'probe',
            windows: [{ id: 'session', kind: 'session', label: 'Session', used: 0.3, resetsAt: null, durationMs: null }],
            cost: null,
            unavailable: { reason: 'failed', message: 'CLI unavailable' }
        }
    ]
};
let page: Mounted;
let machine: FakeMachine;
let release: () => void;

function readButton(): HTMLButtonElement | undefined {
    return [...document.querySelectorAll('button')].find((button) => button.textContent === 'Read limits again');
}

beforeEach(async () => {
    setSystemTime(NOW);
    machine = new FakeMachine();
    machine.answer('usage.limits', () => known);
    release = connectFakeMachine(machine);
    page = mount();
    await page.render(<UsageLimits />);
    await until(() => document.querySelectorAll('[role="progressbar"]').length === 1);
});

afterEach(async () => {
    await page.unmount();
    release();
    useUsageStore.getState().forget(chatScopeOf(LOCAL_ENDPOINT_ID).id);
    setSystemTime();
});

describe('reading account limits from the usage section', () => {
    test('keeps failed values and their age, then serializes taps and permits retry after refusal', async () => {
        expect(page.host.textContent).toContain('Last known numbers');
        expect(page.host.textContent).toContain('May be out of date');
        expect(page.host.textContent).toContain('Could not check the limits.');
        expect(page.host.textContent).not.toContain('CLI unavailable');
        const pending = Promise.withResolvers<UsageLimitsSnapshot>();
        machine.answer('usage.refreshLimits', () => pending.promise);
        const button = readButton()!;
        await clickOn(button);
        await clickOn(button);
        expect(machine.requests('usage.refreshLimits')).toHaveLength(1);
        expect(button.disabled).toBe(true);
        await act(async () => pending.reject(new Error('Temporary read failure')));
        await until(() => page.host.textContent?.includes('Could not read limits. Try again.') === true);
        expect(page.host.querySelector('[role="alert"]')?.textContent).toBe('Could not read limits. Try again.');
        expect(page.host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
        machine.answer('usage.refreshLimits', () => ({ providers: [{ ...known.providers[0]!, checkedAt: NOW, unavailable: null }] }));
        await clickOn(readButton()!);
        await until(() => !page.host.textContent?.includes('Last known numbers'));
        expect(machine.requests('usage.refreshLimits')).toHaveLength(2);
        expect(page.host.textContent).toContain('Last updated · now');
    });

    test('a later snapshot clears an earlier request failure', async () => {
        machine.answer('usage.refreshLimits', () => {
            throw new Error('Technical read failure');
        });
        await clickOn(readButton()!);
        await until(() => page.host.querySelector('[role="alert"]') !== null);
        await act(async () => machine.emit('usage.limitsChanged', { providers: [{ ...known.providers[0]!, checkedAt: NOW, unavailable: null }] }));
        await until(() => page.host.querySelector('[role="alert"]') === null);
        expect(page.host.textContent).not.toContain('Last known numbers');
    });

    test('a missing initial snapshot offers an honest manual read instead of permanent loading', async () => {
        await page.unmount();
        useUsageStore.getState().forget(chatScopeOf(LOCAL_ENDPOINT_ID).id);
        const previous = machine.requests('usage.limits').length;
        machine.answer('usage.limits', () => {
            throw new Error('Snapshot unavailable');
        });
        machine.answer('usage.refreshLimits', () => ({ providers: [{ ...known.providers[0]!, unavailable: null, checkedAt: NOW }] }));
        page = mount();
        await page.render(<UsageLimits />);
        await until(() => machine.requests('usage.limits').length > previous);
        expect(page.host.textContent).toContain('No plan limits read yet.');
        expect(page.host.textContent).not.toContain('Loading limits');
        await clickOn(readButton()!);
        await until(() => page.host.querySelectorAll('[role="progressbar"]').length === 1);
        expect(page.host.textContent).not.toContain('No plan limits read yet.');
    });

    test('keeps an answer that comes in after the page closed', async () => {
        const pending = Promise.withResolvers<UsageLimitsSnapshot>();
        const answer = { providers: [{ ...known.providers[0]!, checkedAt: NOW, unavailable: null }] };
        machine.answer('usage.refreshLimits', () => pending.promise);
        await clickOn(readButton()!);
        await page.unmount();
        await act(async () => pending.resolve(answer));
        expect(useUsageStore.getState().byScope[chatScopeOf(LOCAL_ENDPOINT_ID).id]?.limits).toEqual(answer);
        page = mount();
    });

    test('drops an answer of a machine that was forgotten meanwhile', async () => {
        const pending = Promise.withResolvers<UsageLimitsSnapshot>();
        const answer = { providers: [{ ...known.providers[0]!, checkedAt: NOW, unavailable: null }] };
        machine.answer('usage.refreshLimits', () => pending.promise);
        await clickOn(readButton()!);
        await page.unmount();
        useUsageStore.getState().forget(chatScopeOf(LOCAL_ENDPOINT_ID).id);
        await act(async () => pending.resolve(answer));
        expect(useUsageStore.getState().byScope[chatScopeOf(LOCAL_ENDPOINT_ID).id]?.limits).toBeUndefined();
        page = mount();
    });

    test('disconnect disables the control and sends no forced read', async () => {
        await act(async () => machine.drop());
        await until(() => readButton()?.disabled === true);
        await clickOn(readButton()!);
        expect(machine.requests('usage.refreshLimits')).toHaveLength(0);
    });
});
