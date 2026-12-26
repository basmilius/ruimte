import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { windowWorkspace } from '@/workspace/window';
import { openCanvasPage, savedNodes, type CanvasPage } from '../../testing/canvas-page';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider, fakeProvider } from '../../testing/fake-provider';

const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [], texts: [], edges: [], layouts: [] };

let machine: FakeMachine;
let canvas: CanvasPage;

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer(
        'provider.list',
        () => ({ providers: [claudeProvider(), fakeProvider('codex', 'Codex', { capabilities: { chat: true, terminal: false } } as never)] }) as never
    );
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    canvas = await openCanvasPage(machine, [MAIN], () => liveCanvas('main') !== null);
    await act(async () => liveCanvas('main')!.setViewport({ w: 1280, h: 800 }));
    await until(() => ghost('Chat') !== null && button('Codex') !== null);
});

afterEach(() => canvas.close());

function ghost(title: string): HTMLElement | null {
    return canvas.page.host.querySelector<HTMLElement>(`[data-ghost] > button[aria-label="${title}"]`);
}

function button(label: string): HTMLElement | null {
    return canvas.page.host.querySelector<HTMLElement>(`[data-ghost] button[aria-label="${label}"]`);
}

async function savedNode(): Promise<ProjectNode | undefined> {
    await until(() => Object.keys(liveCanvas('main')!.nodes).length === 1);
    await act(async () => windowWorkspace()!.connection.projects.flush());
    await until(() => machine.requests('project.save').length > 0);
    return savedNodes(machine)[0];
}

describe('an empty canvas', () => {
    test('shows a ghost of a chat, a terminal, a browser and a note, each with the key that adds it', async () => {
        const titles = [...canvas.page.host.querySelectorAll('[data-ghost]')].map((each) => each.querySelector('.font-medium')?.textContent);
        const keys = [...canvas.page.host.querySelectorAll('[data-ghost] kbd')].map((key) => key.textContent);

        expect(titles).toEqual(['Chat', 'Terminal', 'Browser', 'Note']);
        expect(keys).toHaveLength(4);
        // Codex chats but does not run in a terminal.
        expect(button('Codex')).not.toBeNull();
        expect(button('Claude Code in a terminal')).not.toBeNull();
        expect(button('Codex in a terminal')).toBeNull();
    });

    test('names the agent and its model while a person points at it', async () => {
        await act(async () => {
            button('Codex')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
            button('Codex')!.focus();
        });

        expect(canvas.page.host.textContent).toContain('Codex Model');
        expect(canvas.page.host.textContent).not.toContain('Pick an agent to start');
    });

    test('adds a chat with the agent a person picks, ready to be typed in, and the ghosts go', async () => {
        await clickOn(button('Codex'));

        expect(await savedNode()).toMatchObject({ kind: 'chat', provider: 'codex' });
        await until(() => canvas.page.host.querySelector('[data-node-active]') !== null);
        await until(() => document.activeElement?.closest('[data-node-active] .composer-input') != null);
        await until(() => canvas.page.host.querySelector('[data-ghost]') === null);
    });

    test("adds the terminal agent a person picks from the terminal's ghost", async () => {
        await clickOn(button('Claude Code in a terminal'));

        expect(await savedNode()).toMatchObject({ kind: 'terminal', provider: 'claude' });
    });

    test('adds a browser from its ghost', async () => {
        await clickOn(ghost('Browser'));

        expect((await savedNode())?.kind).toBe('browser');
    });
});
