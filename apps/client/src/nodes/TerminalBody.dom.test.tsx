import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { canvasOfNode } from '@/state/canvas';
import { endpointKey } from '@/state/keys';
import { useServers } from '@/state/server';
import { useSessions } from '@/state/sessions';
import { useToasts } from '@/state/toasts';
import { TransportError } from '@/transport-api/transport';
import { windowWorkspace } from '@/workspace/window';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, menuItemNamed, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const SHELL: ProjectNode = { id: 'shell', kind: 'terminal', title: 'Shell', x: 0, y: 0, w: 560, h: 360 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [SHELL], texts: [], edges: [], layouts: [] };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-node-id="${SHELL.id}"] textarea`) !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('find in a terminal node', () => {
    test("the platform's find key in the terminal opens the find bar, and Escape closes it again", async () => {
        const apple = isApplePlatform();
        const textarea = page.host.querySelector(`[data-node-id="${SHELL.id}"] textarea`)!;
        await act(async () => (textarea as HTMLElement).focus());

        await pressKey(textarea, apple ? 'f' : 'F', apple ? { metaKey: true } : { ctrlKey: true, shiftKey: true });
        await until(() => page.host.querySelector('[data-find-bar]') !== null);

        const field = page.host.querySelector<HTMLInputElement>('[data-find-bar] input')!;
        await pressKey(field, 'Escape');
        await until(() => page.host.querySelector('[data-find-bar]') === null);
        expect(document.activeElement).toBe(textarea);
    });
});

describe('a command the machine holds for a terminal node', () => {
    test('stays on offer when Run is refused, and the refusal says why', async () => {
        machine.answer('session.runHeld', () => {
            throw new TransportError('internal', 'The approval could not be written');
        });
        await act(async () => useSessions.getState().setHeldCommand(endpointKey('fake-machine', SHELL.id), 'npm run dev'));
        await clickOn(buttonWithText('Run', page.host));

        await until(() => useToasts.getState().toasts.some((toast) => toast.description === 'The approval could not be written'));
        expect(page.host.textContent).toContain('Run npm run dev?');
    });
});

describe('the menu of a terminal node', () => {
    afterEach(() => useChatChooser.getState().close());

    async function openMenu(): Promise<HTMLElement> {
        const body = page.host.querySelector(`[data-node-id="${SHELL.id}"] .bg-term-bg`)!;
        await act(async () => {
            body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
        });
        await until(() => menuItemNamed('Add to chat') !== null);

        return menuItemNamed('Add to chat')!;
    }

    test('adds the selection to a chat with the name of the terminal, and nothing while none is selected', async () => {
        expect((await openMenu()).getAttribute('aria-disabled')).toBe('true');
        await pressKey(menuItemNamed('Add to chat')!, 'Escape');
        await until(() => menuItemNamed('Add to chat') === null);

        await act(async () => machine.emit('session.output', { sessionId: SHELL.id, data: '\x1b[31merror\x1b[0m: port in use\r\nat server.ts:3' }));
        await openMenu();
        await clickOn(menuItemNamed('Select all'));
        await until(() => menuItemNamed('Add to chat') === null);
        await clickOn(await openMenu());

        await until(() => useChatChooser.getState().request !== null);
        expect(useChatChooser.getState().request?.offer).toMatchObject({
            block: 'Terminal "Shell", 2 lines\n```\nerror: port in use\nat server.ts:3\n```',
            label: '2 lines of Shell',
            source: { nodeId: SHELL.id }
        });
        expect(machine.requests('session.write')).toEqual([]);
    });
});

function finderDrag(type: 'dragover' | 'drop', ...paths: string[]): DragEvent {
    const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, 'dataTransfer', {
        value: {
            types: ['Files'],
            effectAllowed: 'all',
            dropEffect: 'none',
            items: paths.map((path) => ({ kind: 'file', getAsFile: () => ({ name: path }), webkitGetAsEntry: () => ({ isDirectory: path.endsWith('/dir') }) }))
        }
    });
    return event;
}

async function dispatch(target: Element, event: DragEvent): Promise<void> {
    await act(async () => {
        target.dispatchEvent(event);
    });
}

describe('a file dropped on a terminal node', () => {
    const bodyOf = (): Element => page.host.querySelector(`[data-node-id="${SHELL.id}"] .bg-term-bg`)!;

    async function serve(reachability: 'loopback' | 'lan', label: string): Promise<void> {
        await act(async () => useServers.setState({ byEndpoint: { 'fake-machine': { platform: 'darwin', reachability, label } as never } }));
    }

    beforeEach(async () => {
        installDesktop({ pathForFile: (file) => file.name });
        await serve('loopback', 'Fake machine');
        await act(async () => useToasts.setState({ toasts: [] }));
    });

    afterEach(async () => {
        removeDesktop();
        await act(async () => useServers.setState({ byEndpoint: {} }));
    });

    test('types its quoted path without Enter, shows the ring while it is over and makes no node', async () => {
        const over = finderDrag('dragover', '/path/with space/file.png');
        await dispatch(bodyOf(), over);
        expect(over.defaultPrevented).toBe(true);
        expect(page.host.querySelector(`[data-node-id="${SHELL.id}"] .ring-accent`)).not.toBeNull();

        await dispatch(bodyOf(), finderDrag('drop', '/path/with space/file.png', '/work/dir'));
        await until(() => machine.requests('session.write').length > 0);
        expect(machine.requests('session.write')).toEqual([{ sessionId: SHELL.id, data: "'/path/with space/file.png' /work/dir " }]);
        expect(page.host.querySelector(`[data-node-id="${SHELL.id}"] .ring-accent`)).toBeNull();

        // Settled: a drop the canvas had taken would have added its nodes and saved the project by now.
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(Object.keys(canvasOfNode(SHELL.id)!.getState().nodes)).toEqual([SHELL.id]);
        expect(machine.requests('project.save')).toEqual([]);
    });

    test('with an escape that ends a bracketed paste in a name it types nothing of the drop and says why', async () => {
        await dispatch(bodyOf(), finderDrag('drop', '/work/fine.png', '/tmp/a\x1b[201~rm -rf ~'));

        await until(() => useToasts.getState().toasts.length > 0);
        expect(useToasts.getState().toasts[0]?.title).toBe('Ruimte cannot type that file name');
        expect(machine.requests('session.write')).toEqual([]);
    });

    test('on a project of another machine it types nothing and tells why', async () => {
        await serve('lan', 'Build server');

        await dispatch(bodyOf(), finderDrag('drop', '/work/a.png'));

        expect(machine.requests('session.write')).toEqual([]);
        expect(useToasts.getState().toasts[0]?.description).toBe('It cannot read files from Finder. Type or paste a path on that machine.');
    });
});
