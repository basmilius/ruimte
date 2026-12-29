import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import type { BrowserDriveResult, BrowserPageState, RequestType } from '@ruimte/contracts';
import { startPageHolds } from '@/browser/page-hold';
import { browserRegistry } from '@/clients/browser/registry';
import { currentEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { settleAll } from '../../testing/settle';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let key: string;
let element: HTMLElement;
let stop: () => void;

beforeEach(async () => {
    installDesktop();
    machine = new FakeMachine();
    machine.answer('browser.hold', () => ({}));
    machine.answer('browser.release', () => ({}));
    machine.answer('browser.driveResult', () => ({}));
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} }, {}, { thisMachine: true });
    key = endpointKey(currentEndpointId(), 'page');
    element = browserRegistry.ensure(key, 'http://localhost:5199/')!;
    Object.assign(element, {
        getURL: () => 'http://localhost:5199/orders',
        getTitle: () => 'Orders',
        canGoBack: () => false,
        canGoForward: () => false,
        executeJavaScript: async () => 'Your orders'
    });
    stop = startPageHolds();
    element.dispatchEvent(new Event('did-navigate'));
});

afterEach(() => {
    stop();
    browserRegistry.destroy(key);
    workspace.close();
    removeDesktop();
});

function throwInPage(): void {
    element.dispatchEvent(
        Object.assign(new Event('console-message'), { level: 3, message: 'Uncaught TypeError: bad', line: 12, sourceId: 'http://localhost:5199/app.js?v=9f' })
    );
}

function lastHold(): BrowserPageState | undefined {
    return (machine.requests('browser.hold') as { state: BrowserPageState }[]).at(-1)?.state;
}

test('the machine hears how many errors a page here has, also when nothing else about it changed', () => {
    expect(lastHold()?.pageErrors).toMatchObject({ errors: 0, warnings: 0 });
    jest.useFakeTimers();

    try {
        throwInPage();
        jest.advanceTimersByTime(1_000);
    } finally {
        jest.useRealTimers();
    }

    expect(lastHold()?.pageErrors).toMatchObject({ errors: 1, warnings: 0 });
});

test('the client refuses an unapproved drive from a machine that supports browser control', async () => {
    machine.emit('browser.drive', { askId: 'unapproved', browserId: 'page', action: { kind: 'text' } });
    await settleAll();
    expect(machine.requests('browser.driveResult')).toEqual([]);
});

test('a legacy machine that reads the page gets its errors beside its text, also the one of a moment ago', async () => {
    machine.answersOnly(machine.connection.features!.filter((type) => type !== 'browser.controlSet') as RequestType[]);
    throwInPage();
    machine.emit('browser.drive', { askId: 'ask-1', browserId: 'page', action: { kind: 'text' } });
    await until(() => machine.requests('browser.driveResult').length > 0);

    expect(machine.requests('browser.driveResult') as BrowserDriveResult[]).toMatchObject([
        {
            askId: 'ask-1',
            text: 'Your orders',
            state: { pageErrors: { errors: 1, warnings: 0 } },
            pageErrors: { errors: 1, entries: [{ level: 'error', text: 'Uncaught TypeError: bad', source: 'http://localhost:5199/app.js:12' }] }
        }
    ]);
});
