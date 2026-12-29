import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { Spinner } from '@adecore/ui';
import { act } from 'react';
import { projectSwitch } from '@/project/open';
import type { SwitchTarget } from '@/project/project-switch';
import { DormantScreen, ProjectSwitchScreen } from '@/project/ProjectSwitchScreen';
import { usePulsarAccount } from '@/pulsar/account';
import { announceArrival, watchArrival } from '@/splash/arrival';
import { drawSpinner } from '@/splash/spinner';
import { usePulsarMachines } from '@/state/pulsar-machines';
import type { AccountStatus } from '@/station';
import { useWindow } from '@/workspace/window';
import { mount, until, untilUnderFakeClock, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace } from '../../testing/fake-workspace';
import { machineBridge } from '../../testing/machine-bridge';
import { emptyCanvas } from '../../testing/project-fixtures';
import { turnOver } from '../../testing/settle';

let page: Mounted;
let shown: string[];

const TARGET: SwitchTarget = { endpointId: 'studio', folder: '/Users/robin/acme', summary: null };

/* Home of a client without a machine of its own, which has only the account to wait for. */
function useAccountOnly(status: AccountStatus): void {
    installDesktop({ machine: machineBridge('none') });
    useWindow.getState().setBooting(false);
    usePulsarAccount.setState({ status });
}

beforeEach(() => {
    localStorage.clear();
    shown = [];
    watchArrival(window, () => shown.push(document.body.textContent ?? ''));
    page = mount();
});

afterEach(async () => {
    // Takes the listeners of a test the app never arrived in.
    announceArrival();
    await page.unmount();
    removeDesktop();

    usePulsarAccount.setState({ status: 'loading', error: null });
    usePulsarMachines.setState({ machines: null, error: null });
    projectSwitch.store.setState({ kind: 'idle' }, true);
    useWindow.setState({ booting: true, bootFailure: null, dormant: null });
});

describe('the app makes the splash screen go', () => {
    test('once the project of the window is drawn', async () => {
        const workspace = await openFakeWorkspace(new FakeMachine(), { views: [emptyCanvas()] }, { activeViewId: 'main', views: {} });

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(document.querySelector('[data-splash-landing] svg')).not.toBeNull();
        workspace.close();
    });

    test('on a first run that asks where agents run', async () => {
        installDesktop({ machine: machineBridge('ask') });
        useWindow.getState().setBooting(false);

        await page.renderApp();
        await until(() => shown.length > 0);
        expect(shown[0]).toContain('Welcome to Ruimte');
    });

    test('on Home only once it has something to show, and at once for a person who has to sign in', async () => {
        useAccountOnly('loading');

        await page.renderApp();
        await act(turnOver);
        expect(document.querySelector('[data-splash-landing] svg')).not.toBeNull();
        expect(shown).toEqual([]);

        await act(async () => usePulsarAccount.setState({ status: 'signed-out' }));
        await until(() => shown.length > 0);
    });

    test('on Home of an account whose machines cannot be read', async () => {
        useAccountOnly('signed-in');

        await page.renderApp();
        await act(turnOver);
        expect(shown).toEqual([]);

        await act(async () => usePulsarMachines.setState({ error: 'The address book did not answer' }));
        await until(() => shown.length > 0);
    });

    test('on Home of a client whose address book never answers', async () => {
        jest.useFakeTimers();

        try {
            useAccountOnly('signed-in');

            await page.renderApp();
            await untilUnderFakeClock(() => document.querySelector('[data-splash-landing] svg') !== null);
            await act(async () => jest.advanceTimersByTime(29_000));
            expect(shown).toEqual([]);

            await act(async () => jest.advanceTimersByTime(1_000));
            expect(shown).toHaveLength(1);
        } finally {
            jest.useRealTimers();
        }
    });

    test('on Home with the project the start could not open', async () => {
        useAccountOnly('loading');
        useWindow.getState().setBootFailure({ endpointId: 'studio', projectId: 'acme', reason: 'The machine did not answer' });

        await page.renderApp();
        await until(() => shown.length > 0);
    });

    test('on the card of a project that waits, and of one that did not open', async () => {
        projectSwitch.store.setState({ kind: 'connecting', target: TARGET, visible: true });
        await page.render(<ProjectSwitchScreen />);
        expect(shown).toEqual([]);

        await act(async () => projectSwitch.store.setState({ kind: 'failed', target: TARGET, step: 'opening', reason: 'The folder is gone' }));
        expect(shown).toHaveLength(1);
        expect(shown[0]).toContain('The folder is gone');
    });

    test('on a window of the last session that waits for the focus', async () => {
        useWindow.getState().setDormant({ endpointId: 'studio', projectId: 'acme' });
        await page.render(<DormantScreen />);
        expect(shown).toHaveLength(1);
    });
});

describe('a client that fails while it loads', () => {
    let root: HTMLElement;

    beforeEach(() => {
        root = document.createElement('div');
        root.id = 'root';
        document.body.append(root);
    });

    afterEach(() => root.remove());

    test('makes it go when it throws before it drew anything', () => {
        window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
        expect(shown).toHaveLength(1);
    });

    test('makes it go when a script of it does not load', () => {
        const script = document.createElement('script');

        root.append(document.createElement('p'));
        document.body.append(script);
        script.dispatchEvent(new Event('error'));
        expect(shown).toEqual([]);

        root.replaceChildren();
        script.dispatchEvent(new Event('error'));
        expect(shown).toHaveLength(1);
        script.remove();
    });

    test('leaves it be for a picture that does not load', () => {
        const picture = document.createElement('img');

        document.body.append(picture);
        picture.dispatchEvent(new Event('error'));
        expect(shown).toEqual([]);
        picture.remove();
    });
});

test('its spinner is the one of the app', async () => {
    await page.render(<Spinner size={20} label="Loading" />);

    expect(drawSpinner(20, 'Loading').isEqualNode(page.host.querySelector('.spinner'))).toBe(true);
});
