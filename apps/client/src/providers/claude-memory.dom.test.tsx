import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { EndpointInfo, ProviderInfo } from '@ruimte/contracts';
import { act } from 'react';
import { useServers } from '@/state/server';
import { useUi } from '@/state/ui';
import { startServerInfo } from '@/workspace/server-info';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { emptyCanvas } from '../../testing/project-fixtures';

const MACHINE = 'fake-machine';
const LABEL = 'Same memory for every account';

const CLAUDE: ProviderInfo = {
    kind: 'claude',
    name: 'Claude Code',
    installed: true,
    version: '2.1.354',
    models: [],
    defaultModel: null,
    capabilities: {
        chat: true,
        terminal: true,
        hooks: true,
        streamsToolOutput: false,
        diffs: 'none',
        attachments: false,
        mentions: false,
        denyReason: false,
        allowAlways: true,
        asyncQuestions: false,
        compaction: 'none',
        reportsCost: false,
        reportsContextWindow: false,
        reportsThinking: false,
        slashCommands: false
    },
    resumeCommand: 'claude {flags} --resume {id}'
};

let machine: FakeMachine;
let canvas: CanvasPage;
/* What the machine says about the switch; undefined for one from before it. */
let shared: boolean | undefined;
let stopInfo: () => void;

function info(): EndpointInfo {
    return {
        id: MACHINE,
        label: 'Fake machine',
        platform: 'darwin',
        version: '1',
        reachability: 'lan',
        authenticated: true,
        ...(shared === undefined ? {} : { shareClaudeMemory: shared })
    };
}

function memorySwitch(): HTMLElement | null {
    return document.querySelector(`[role="switch"][aria-label="${LABEL}"]`);
}

async function openClaude(): Promise<void> {
    canvas = await openCanvasPage(machine, [emptyCanvas()], () => useServers.getState().byEndpoint[MACHINE] !== undefined);
    await act(async () => useUi.getState().setSettings({ open: true, section: 'providers' }));
    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Claude Code') === true);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('endpoint.info', () => info());
    machine.answer('endpoint.setIdentity', (payload) => {
        shared = payload.shareClaudeMemory ?? shared;

        return info();
    });
    stopInfo = startServerInfo();
});

afterEach(async () => {
    await act(async () => useUi.getState().setSettings({ open: false, section: 'appearance', target: null }));
    await canvas.close();
    stopInfo();
    useServers.getState().forget(MACHINE);
});

test('a person has every account share one memory on the page of Claude Code, and reads that the others stay', async () => {
    shared = false;
    await openClaude();
    await until(() => memorySwitch() !== null);
    expect(document.body.textContent).toContain('When you turn this off, each account gets its own back.');
    expect(memorySwitch()!.getAttribute('aria-checked')).toBe('false');

    await clickOn(memorySwitch());
    await until(() => memorySwitch()!.getAttribute('aria-checked') === 'true');
    expect(machine.requests('endpoint.setIdentity').map((payload) => payload.shareClaudeMemory)).toEqual([true]);
});

test('a machine from before the switch does not show it', async () => {
    shared = undefined;
    await openClaude();
    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Defaults for new chats') === true);
    expect(memorySwitch()).toBeNull();
});
