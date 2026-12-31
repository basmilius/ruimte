import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { RequestType } from '@ruimte/contracts';
import { act } from 'react';
import type { MachineStopPreview } from '@/desktop/bridge';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { machineBridge } from '../../testing/machine-bridge';
import { StopMachineRow } from './StopMachineRow';

const BUSY: MachineStopPreview = { work: { agents: 2, terminals: 0 }, home: '~/.ruimte', commandLine: false };

let page: Mounted;
let order: string[];
let preview: Promise<MachineStopPreview>;
let previewFails: boolean;
let release: (() => void) | null;

function boxLabel(): HTMLElement | null {
    return box()?.closest('label') ?? null;
}

function box(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="checkbox"]');
}

async function open(choose: () => Promise<void> = async () => void order.push('choose'), settleWindows = async (): Promise<boolean> => true): Promise<void> {
    installDesktop({
        machine: machineBridge('local', {
            stopPreview: () => (previewFails ? Promise.reject(new Error('no answer')) : preview),
            choose,
            settleWindows,
            calledOff: () => void order.push('called off')
        })
    });
    page = mount();
    await page.render(<StopMachineRow />);
    await clickOn(buttonWithText('Stop using…'));
}

beforeEach(() => {
    order = [];
    preview = Promise.resolve(BUSY);
    previewFails = false;
    release = null;
    useServers.getState().setAccount(LOCAL_ENDPOINT_ID, 'account-1');
});

afterEach(async () => {
    await page.unmount();
    release?.();
    useServers.getState().setAccount(LOCAL_ENDPOINT_ID, null);
    removeDesktop();
});

function connect(failLeave = false): FakeMachine {
    const machine = new FakeMachine();
    // What the machine says about itself on connecting overwrites the account a test set by hand.
    const request = machine.request.bind(machine);
    machine.request = (async (type: RequestType, payload: never) => {
        const result = await request(type, payload);
        return type === 'endpoint.info' ? { ...(result as object), accountId: useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.accountId ?? null } : result;
    }) as typeof machine.request;
    machine.answer('endpoint.leaveAccount', async () => {
        order.push('leave');
        if (failLeave) {
            throw new Error('the account refused');
        }
        return { revoked: 0 };
    });
    release = connectFakeMachine(machine);
    return machine;
}

describe('stopping the machine this app runs', () => {
    test('names what ends and where the data stays, and sends none', async () => {
        connect();
        await open();
        await until(() => everything().includes('2 agents end now.'));
        expect(everything()).toContain('stay in ~/.ruimte');
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => order.length > 0);
        expect(order).toEqual(['choose']);
    });

    test('waits for the machine to say what runs before it can be confirmed', async () => {
        connect();
        let answer: (value: MachineStopPreview) => void = () => undefined;
        preview = new Promise((resolve) => (answer = resolve));
        await open();
        expect(everything()).toContain('Checking what is running…');
        expect(buttonWithText('Stop and restart')?.disabled).toBe(true);
        answer({ work: { agents: 0, terminals: 0 }, home: '~/.ruimte', commandLine: false });
        await until(() => everything().includes('No agents or terminals are running.'));
        expect(buttonWithText('Stop and restart')?.disabled).toBe(false);
    });

    test('takes the machine off the account first when asked', async () => {
        connect();
        await open();
        await until(() => box() !== null);
        expect(box()?.getAttribute('aria-checked')).toBe('false');
        await clickOn(boxLabel());
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => order.length === 2);
        expect(order).toEqual(['leave', 'choose']);
    });

    test('a recording or unsaved work the person stays for leaves the machine on the account and running', async () => {
        connect();
        let asked = 0;
        await open(undefined, async () => {
            asked++;

            return false;
        });
        await until(() => box() !== null);
        await clickOn(boxLabel());
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => asked === 1);
        await until(() => !everything().includes('Stop using this computer as a machine?'));
        expect(order).toEqual([]);
    });

    test('an account that refuses keeps the question open and stops nothing', async () => {
        connect(true);
        await open();
        await until(() => box() !== null);
        await clickOn(boxLabel());
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => everything().includes('the account refused'));
        expect(order).toEqual(['leave', 'called off']);
        expect(everything()).toContain('Stop using this computer as a machine?');
    });

    test('an account that refuses after the person canceled leaves the next attempt alone', async () => {
        const refusal = Promise.withResolvers<never>();
        const settled = Promise.withResolvers<boolean>();
        let asked = 0;
        connect().answer('endpoint.leaveAccount', () => {
            order.push('leave');

            return refusal.promise;
        });
        await open(undefined, () => (++asked === 1 ? Promise.resolve(true) : settled.promise));
        await until(() => box() !== null);
        await clickOn(boxLabel());
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => order.includes('leave'));

        await clickOn(buttonWithText('Cancel'));
        order.push('canceled');
        await clickOn(buttonWithText('Stop using…'));
        await until(() => buttonWithText('Stop and restart')?.disabled === false);
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => asked === 2);
        await act(async () => refusal.reject(new Error('the account refused')));
        await act(async () => settled.resolve(true));

        await until(() => order.includes('choose'));
        expect(order).toEqual(['leave', 'called off', 'canceled', 'choose']);
    });

    test('an attempt the person canceled goes no further once the account answers', async () => {
        const left = Promise.withResolvers<{ revoked: number }>();
        connect().answer('endpoint.leaveAccount', () => {
            order.push('leave');

            return left.promise;
        });
        await open();
        await until(() => box() !== null);
        await clickOn(boxLabel());
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => order.includes('leave'));

        await clickOn(buttonWithText('Cancel'));
        await act(async () => left.resolve({ revoked: 0 }));
        await until(() => useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.accountId === null);

        expect(order).not.toContain('choose');
    });

    test('an attempt that was replaced leaves the question of the next one open, with its failure', async () => {
        const answers = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
        let asked = 0;
        connect();
        await open(
            () => Promise.reject(new Error('A window keeps the app open')),
            () => answers[asked++]!.promise
        );
        await until(() => buttonWithText('Stop and restart')?.disabled === false);
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => asked === 1);

        await clickOn(buttonWithText('Cancel'));
        await clickOn(buttonWithText('Stop using…'));
        await until(() => buttonWithText('Stop and restart')?.disabled === false);
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => asked === 2);
        await act(async () => answers[0]!.resolve(false));
        await act(async () => answers[1]!.resolve(true));

        await until(() => everything().includes('A window keeps the app open'));
    });

    test('a machine that cannot be reached stays on the account, and says so', async () => {
        await open();
        await until(() => box() !== null);
        expect(box()?.hasAttribute('disabled') || box()?.getAttribute('aria-disabled') === 'true').toBe(true);
        expect(everything()).toContain('This machine does not answer, so it stays on your account.');
    });

    test('a machine from the command line is left running, and the checkbox is not offered without an account', async () => {
        useServers.getState().setAccount(LOCAL_ENDPOINT_ID, null);
        connect();
        preview = Promise.resolve({ work: null, home: '~/.ruimte', commandLine: true });
        await open();
        await until(() => everything().includes('keeps running'));
        expect(box()).toBeNull();
    });

    test('a machine that cannot say what runs still gets its question, with no path in it', async () => {
        connect();
        previewFails = true;
        await open();
        await until(() => everything().includes('stay on this computer'));
        expect(everything()).not.toContain('~/.ruimte');
        expect(buttonWithText('Stop and restart')?.disabled).toBe(false);
    });

    test('a failure of the shell itself is told in our own words', async () => {
        connect();
        await open(() => Promise.reject(new Error("Error invoking remote method 'machine:choose': Error: EACCES")));
        await until(() => buttonWithText('Stop and restart') !== null);
        await clickOn(buttonWithText('Stop and restart'));
        await until(() => everything().includes('Could not restart Ruimte. Try again.'));
        expect(everything()).not.toContain('Error invoking');
    });
});
