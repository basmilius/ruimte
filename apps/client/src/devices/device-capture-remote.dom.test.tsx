import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { swapPeerLinker } from '@/clients/project/peer-linker';
import { useDocument } from '@/state/document';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { serverInfoOf, useServers } from '@/state/server';
import { phoneCanvas } from '../../testing/device-dom';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { button, buttonWithText } from '../../testing/dom-helpers';
import { answerDevices, FAKE_SIMULATOR, type FakeDevices } from '../../testing/fake-devices';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const REMOTE = 'machine-b';
const MAIN = phoneCanvas(REMOTE);

let here: FakeMachine;
let there: FakeMachine;
let devices: FakeDevices;
let workspace: FakeWorkspace;
let disconnectThere: () => void;
let page: Mounted;
let restoreLinker: () => void;

beforeEach(async () => {
    restoreLinker = swapPeerLinker(async () => undefined);
    here = new FakeMachine();
    there = new FakeMachine();
    devices = answerDevices(there);
    useEndpoints.getState().add(remoteEndpoint(REMOTE, 'Mac Studio'));
    disconnectThere = connectFakeMachine(there, REMOTE);
    workspace = await openFakeWorkspace(here, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => button('Device tools') !== null);
    await clickOn(button('Device tools'));
    await until(() => button('Place screenshot on canvas') !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    devices.restore();
    disconnectThere();
    restoreLinker();
    useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
    useEndpoints.getState().remove(REMOTE);
});

describe('a screenshot of a device on another machine', () => {
    test('is kept on the machine of the project before a view of it goes on the canvas', async () => {
        here.answer('device.importCapture', () => ({ path: '/home-a/.ruimte/device-captures/phone-2.png', width: 1206, height: 2622 }));

        await clickOn(button('Place screenshot on canvas'));
        await until(() => useDocument.getState().views.some((view) => view.kind === 'file'));

        expect(there.requests('device.capture')).toHaveLength(1);
        expect(devices.read).toEqual([`/home/.ruimte/device-captures/${FAKE_SIMULATOR.deviceId}-1.png`]);
        expect(here.requests('device.importCapture')).toEqual([{ deviceId: FAKE_SIMULATOR.deviceId, data: btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47)) }]);
        expect(useDocument.getState().views.find((view) => view.kind === 'file')).toMatchObject({ path: '/home-a/.ruimte/device-captures/phone-2.png' });
    });

    test('is refused with a reason when the machine of the project cannot keep it', async () => {
        await act(async () => here.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'device.importCapture')));

        await clickOn(button('Place screenshot on canvas'));
        await until(() => document.body.textContent?.includes('Screenshots of a device on another machine cannot go in this project') === true);

        expect(here.requests('device.importCapture')).toEqual([]);
        expect(useDocument.getState().views.some((view) => view.kind === 'file')).toBe(false);
    });
});

describe('picking an app for a device on another machine', () => {
    test('starts in the home folder of that machine', async () => {
        there.answer('fs.browse', () => ({ parentPath: '/Users/b', entries: [] }));
        there.answer('fs.list', ({ path }) => ({
            path,
            entries: [{ name: 'Atlas.app', path: `${path}/Atlas.app`, kind: 'directory' as const, size: null, mtime: 1, hidden: false, ignored: false }],
            truncated: false
        }));

        await clickOn(buttonWithText('Install app…'));
        await until(() => buttonWithText('Atlas.app') !== null);

        expect(there.requests('fs.browse')).toEqual([{ partialPath: '~/' }]);
        expect(there.requests('fs.list')).toEqual([{ path: '/Users/b' }]);
        await clickOn(button('Up one folder'));
        await until(() => there.requests('fs.list').length === 2);
        expect(there.requests('fs.list')[1]).toEqual({ path: '/Users' });
    });

    test('starts in the home folder once the start folder set for that machine is gone', async () => {
        await act(async () => useServers.setState({ byEndpoint: { [REMOTE]: { ...serverInfoOf(REMOTE), startFolder: '/Volumes/Work' } } }));
        there.answer('fs.browse', ({ partialPath }) =>
            partialPath === '~/' ? { parentPath: '/Users/b', entries: [], exists: true } : { parentPath: '/Volumes/Work', entries: [], exists: false }
        );
        there.answer('fs.list', ({ path }) => ({ path, entries: [], truncated: false }));

        await clickOn(buttonWithText('Install app…'));
        await until(() => there.requests('fs.list').length === 1);

        expect(there.requests('fs.list')).toEqual([{ path: '/Users/b' }]);
    });
});
