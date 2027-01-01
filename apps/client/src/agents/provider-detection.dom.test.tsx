import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProviderInfo } from '@ruimte/contracts';
import { act } from 'react';
import { startProviderDetection } from '@/transport/provider-detection';
import { clickOn, mount, openSubmenu, until, type Mounted } from '../../testing/dom';
import { menuLabels } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

// A canvas with something on it, since an empty one offers the agents itself and would ask before the test does.
const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [],
    texts: [{ id: 'label', x: 0, y: 0, text: 'Note', size: 16 }],
    edges: [],
    layouts: []
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopDetection: () => void;
let grokInstalled: boolean;

function providers(): ProviderInfo[] {
    return [fakeProvider('claude', 'Claude Code'), fakeProvider('grok', 'Grok', grokInstalled ? {} : { installed: false, version: null })];
}

beforeEach(async () => {
    grokInstalled = false;
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: providers() }));
    machine.answer('provider.detect', () => ({ providers: providers() }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    stopDetection = startProviderDetection();
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    stopDetection();
    await page.unmount();
    workspace.close();
});

describe('looking for agent CLIs again', () => {
    test('a CLI installed while the window was away shows up in the new-chat menu once the window has the focus again', async () => {
        expect(machine.requests('provider.detect').length).toBe(0);
        grokInstalled = true;
        await act(async () => {
            window.dispatchEvent(new Event('focus'));
        });
        await until(() => machine.requests('provider.detect').length === 1);

        // The canvas is a chunk of its own, which may still be loading.
        await until(() => page.host.querySelector('[aria-label="Add"]') !== null);
        await clickOn(page.host.querySelector('[aria-label="Add"]'));
        await until(() => document.querySelector('[role="menu"]') !== null);
        await openSubmenu('Agent (Chat)');
        await until(() => menuLabels().includes('Grok'));
        expect(menuLabels()).toContain('Claude Code');
        expect(machine.requests('provider.detect').length).toBe(1);
    });

    test('a machine that does not answer provider.detect is asked for its list instead', async () => {
        await act(async () => machine.answersOnly(['provider.list']));
        const lists = machine.requests('provider.list').length;
        await act(async () => {
            window.dispatchEvent(new Event('focus'));
        });
        await until(() => machine.requests('provider.list').length > lists);
        expect(machine.requests('provider.detect').length).toBe(0);
    });
});
