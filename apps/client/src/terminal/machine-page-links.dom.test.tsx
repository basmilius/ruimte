import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode, SessionPort } from '@ruimte/contracts';
import { act } from 'react';
import { openTerminalLink } from '@/clients/terminal/links';
import { canvasOfNode } from '@/state/canvas';
import { useServers } from '@/state/server';
import { adoptEndpointInfo } from '@/workspace/server-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { machineInfo } from '../../testing/machine-row';
import { openTerminalLinkOnMachine } from './open-in-ruimte';

const MACHINE = 'fake-machine';
const SHELL: ProjectNode = { id: 'shell', kind: 'terminal', title: 'Shell', x: 0, y: 0, w: 560, h: 360 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [SHELL], texts: [], edges: [], layouts: [] };
const VITE: SessionPort = { pid: 7, startTime: 1, port: 5173, host: '127.0.0.1' };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let outside: string[];
let refused: number;

function pill(): HTMLButtonElement | null {
    return [...page.host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes(':5173')) ?? null;
}

function browsers(): (string | undefined)[] {
    return Object.values(canvasOfNode(SHELL.id)!.getState().nodes)
        .filter((node) => node.kind === 'browser')
        .map((node) => node.url);
}

function follow(uri: string): void {
    openTerminalLink(uri, MACHINE, {
        unavailable: () => {
            refused++;
        },
        openOnMachine: (url) => openTerminalLinkOnMachine(url, MACHINE, SHELL.id)
    });
}

beforeEach(async () => {
    outside = [];
    refused = 0;
    installDesktop({
        openExternal: async (url: string) => void outside.push(url),
        bindBrowserRoute: async () => true,
        onBrowserRouteBlocked: () => () => undefined,
        openMachinePorts: async () => ({ id: 'session-1', partition: 'ruimte-machine-feed' }),
        closeMachinePorts: () => undefined,
        machinePortsSend: () => undefined,
        onMachinePorts: () => () => undefined
    });
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('session.ports', () => ({ status: 'ready' as const, ports: [VITE] }));
    machine.answer('session.verifyPort', () => ({ url: 'http://127.0.0.1:5173/', machineId: MACHINE, validForMs: 5000 }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => pill() !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    removeDesktop();
    useServers.getState().forget(MACHINE);
});

test('the port of a terminal on another machine opens in a browser node beside it', async () => {
    expect(pill()!.disabled).toBe(false);

    await clickOn(pill());
    await until(() => browsers().length === 1);
    expect(browsers()).toEqual(['http://127.0.0.1:5173/']);
    expect(outside).toEqual([]);
});

test('a localhost link of that terminal opens in a browser node, and never in the system browser', async () => {
    await act(async () => follow('http://localhost:5173/docs'));
    await until(() => browsers().length === 1);

    expect(browsers()).toEqual(['http://localhost:5173/docs']);
    expect(outside).toEqual([]);
    expect(refused).toBe(0);
});

test('a machine that does not open its local servers keeps refusing both', async () => {
    await act(async () => adoptEndpointInfo(MACHINE, machineInfo({ id: MACHINE, devicesOpenLocalServers: false })));
    await until(() => pill()?.disabled === true);
    await act(async () => follow('http://localhost:5173/docs'));

    expect(browsers()).toEqual([]);
    expect(outside).toEqual([]);
    expect(refused).toBe(1);
});
