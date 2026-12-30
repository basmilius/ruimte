import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatMoveInfoResult, ChatMovePayload, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { moveChatDialog } from '@/project/dialogs';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { TransportError } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { dialog, installDesktop, removeDesktop, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openChatsWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { projectSummary } from '../../testing/project-fixtures';

const CHAT: ProjectView = { kind: 'chat', id: 'written', name: 'Vinyl notes', node: {} };

const VINYL = projectSummary('project-vinyl', 'vinyl-shelf', '/work/vinyl-shelf');

const INFO: ChatMoveInfoResult = {
    folders: [
        { path: '/work/vinyl-shelf', project: null, branch: 'main', files: 7 },
        { path: '/work/atlas', project: { projectId: 'project-atlas', name: 'Atlas' }, branch: null, files: 2 }
    ],
    ownFiles: { folder: '/home/.ruimte/scratch/written', count: 2, names: ['notes.md', 'sketch.png'] },
    conflicts: [],
    references: 0,
    newFolderParent: '/work',
    refusal: null
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

async function open(answer: (payload: { to?: unknown }) => ChatMoveInfoResult = () => INFO): Promise<void> {
    machine = new FakeMachine();
    machine.answer('chat.moveInfo', answer);
    machine.answer('chat.move', (payload) => ({ summary: VINYL, viewId: payload.chatId, ownFilesLeftAt: null }));
    workspace = await openChatsWorkspace(machine, CHAT, VINYL);
    page = mount();
    await page.renderApp();
}

async function ask(mode: 'make' | 'pick', projectId: string | null = null): Promise<void> {
    await act(async () => moveChatDialog.set({ chatId: CHAT.id, mode, projectId }));
    await until(() => dialog() !== null);
}

function buttons(): HTMLButtonElement[] {
    return [...(dialog()?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];
}

function footerButtons(): string[] {
    const labels = buttons().map((entry) => entry.textContent?.trim() ?? '');
    return labels.filter((label) => !['Move into project', 'Leave in Chats'].includes(label));
}

function button(label: string): HTMLButtonElement | undefined {
    return buttons().find((entry) => entry.textContent?.trim() === label);
}

function nameField(): HTMLInputElement {
    return dialog()!.querySelector<HTMLInputElement>('#move-chat-name')!;
}

async function dismiss(): Promise<void> {
    await act(async () => moveChatDialog.set(null));
}

beforeEach(() => {
    moveChatDialog.set(null);
});

afterEach(async () => {
    await dismiss();
    await page.unmount();
    removeDesktop();
    workspace.close();
});

describe('making a project of a chat, or moving it into one', () => {
    test('asks the machine where the chat worked and lists the folders, the files and the way to a new one', async () => {
        await open();
        await ask('make');
        await until(() => dialog()!.textContent!.includes('/work/vinyl-shelf'));
        const text = dialog()!.textContent!;
        expect(text).toContain('Make project');
        expect(text).toContain('Where this chat worked · 7 files');
        expect(text).toContain('Where this chat worked · project Atlas');
        expect(text).toContain('New folder');
        expect(text).toContain('Choose a folder…');
        expect(text).toContain('2 files: notes.md, sketch.png');
        expect(nameField().value).toBe('Vinyl notes');
        expect(machine.requests('chat.moveInfo')[0]).toEqual({ chatId: CHAT.id });
    });

    test('Escape in the name field closes it', async () => {
        await open();
        await ask('make');
        await pressKey(nameField(), 'Escape');
        await until(() => moveChatDialog.get() === null);
    });

    test('says why a chat cannot move, turns the fields off and keeps the window in Chats', async () => {
        await open(() => ({ ...INFO, refusal: { reason: 'agents' } }));
        await ask('make');
        await until(() => dialog()!.textContent!.includes('A chat that an agent started cannot move'));
        expect(nameField().disabled).toBe(true);
        expect(footerButtons()).toEqual(['Close']);
        await clickOn(button('Close') ?? null);
        await until(() => dialog() === null);
        expect(machine.requests('chat.move')).toHaveLength(0);
        expect(useProject.getState().current?.name).toBe('Chats');
    });

    test('asks again when an agent of the chat is done', async () => {
        let working = true;
        await open(() => ({ ...INFO, refusal: working ? { reason: 'tasks' } : null }));
        await ask('make');
        await until(() => dialog()!.textContent!.includes('Agents of this chat are still working'));

        working = false;
        await act(async () =>
            machine.emit('task.changed', {
                task: {
                    id: 'task-1',
                    projectId: 'chats',
                    parentId: CHAT.id,
                    childId: 'chat-agent',
                    title: 'Count',
                    prompt: 'count sleeves',
                    status: 'done',
                    result: null,
                    createdAt: 1,
                    settledAt: 2,
                    wake: 'sent'
                }
            })
        );
        await until(() => footerButtons().includes('Make project'));
        expect(nameField().disabled).toBe(false);
    });

    test('unlocks once an agent of the chat is done with a message a person sent it', async () => {
        let working = true;
        await open(() => ({ ...INFO, refusal: working ? { reason: 'tasks' } : null }));
        await ask('make');
        await until(() => dialog()!.textContent!.includes('Agents of this chat are still working'));

        working = false;
        await act(async () => machine.emit('chat.status', { chatId: 'chat-agent', info: chatInfoOf('chat-agent') }));
        await until(() => footerButtons().includes('Make project'));
    });

    test('follows the chat while the dialog is open: a chat that finishes its turn makes the dialog usable again', async () => {
        let working = true;
        await open(() => ({ ...INFO, refusal: working ? { reason: 'working' } : null }));
        await ask('make');
        await until(() => dialog()!.textContent!.includes('This chat is still working'));
        expect(nameField().disabled).toBe(true);
        expect(footerButtons()).toEqual(['Close']);

        working = false;
        await act(async () => machine.emit('chat.status', { chatId: CHAT.id, info: chatInfoOf(CHAT.id) }));
        await until(() => !dialog()!.textContent!.includes('This chat is still working'));
        expect(nameField().disabled).toBe(false);
        expect(footerButtons()).toEqual(['Cancel', 'Make project']);
        expect(button('Make project')?.disabled).toBe(false);
    });

    test('a status of another chat does not ask again', async () => {
        await open();
        await ask('make');
        await until(() => dialog()!.textContent!.includes('/work/vinyl-shelf'));
        const asked = machine.requests('chat.moveInfo').length;
        await act(async () => machine.emit('chat.status', { chatId: 'another', info: chatInfoOf('another') }));
        expect(machine.requests('chat.moveInfo')).toHaveLength(asked);
    });

    test('confirming sends one chat.move and the window shows the project with the chat', async () => {
        await open();
        await ask('make');
        await until(() => dialog()!.textContent!.includes('/work/vinyl-shelf'));
        await typeInto(nameField(), 'Vinyl shelf');
        await until(() => dialog()!.textContent!.includes('/work/vinyl-shelf'));
        await clickOn(button('Make project') ?? null);
        await until(() => useProject.getState().current?.projectId === VINYL.projectId);
        expect(machine.requests('chat.move')).toEqual([
            {
                chatId: CHAT.id,
                to: { folder: '/work/vinyl-shelf', name: 'Vinyl shelf', createFolder: true, initGit: true },
                ownFiles: 'move'
            } satisfies ChatMovePayload
        ]);
        expect(useDocument.getState().activeViewId).toBe(CHAT.id);
        await until(() => dialog() === null);
    });

    test('moving the only chat follows it instead of starting a new one in the empty Chats', async () => {
        await open();
        const answered = Promise.withResolvers<void>();
        machine.answer('chat.move', async (payload) => {
            await answered.promise;
            return { summary: VINYL, viewId: payload.chatId, ownFilesLeftAt: null };
        });
        await ask('make');
        await until(() => button('Make project')?.disabled === false);
        await clickOn(button('Make project') ?? null);
        await act(async () =>
            machine.emit('project.changed', {
                projectId: 'project-chats',
                document: { version: 3, rev: 2, name: 'Chats', color: '#000', views: [], shared: [] }
            })
        );
        await until(() => useDocument.getState().layout === null);
        await act(async () => answered.resolve());
        await until(() => useProject.getState().current?.projectId === VINYL.projectId);
        await until(() => dialog() === null);
        expect(machine.requests('project.newChat')).toEqual([]);
    });

    test('a folder where the chat worked that is a project moves the chat into it, by id', async () => {
        await open();
        await ask('make');
        await until(() => dialog()!.textContent!.includes('project Atlas'));
        const cards = [...dialog()!.querySelectorAll<HTMLElement>('[role="radio"]')];
        await clickOn(cards.find((card) => card.textContent!.includes('/work/atlas')) ?? null);
        await until(() => dialog()!.textContent!.includes('Move to Atlas'));
        expect(dialog()!.querySelector('#move-chat-name')).toBeNull();
        await clickOn(button('Move') ?? null);
        await until(() => machine.requests('chat.move').length === 1);
        expect(machine.requests('chat.move')[0]).toEqual({ chatId: CHAT.id, to: { projectId: 'project-atlas' }, ownFiles: 'leave' });
    });

    test('a project held by another window comes to the front with the chat, and this window stays in Chats', async () => {
        const heard: Array<[string, string | undefined]> = [];
        installDesktop({
            claimWindow: async () => false,
            openWindow: (key: string, viewId?: string) => void heard.push([key, viewId])
        });
        await open();
        await ask('pick', VINYL.projectId);
        await until(() => machine.requests('chat.moveInfo').length > 0);
        await until(() => button('Move') !== undefined && !button('Move')!.disabled);
        await clickOn(button('Move') ?? null);
        await until(() => heard.length === 1);
        expect(heard[0]![1]).toBe(CHAT.id);
        expect(heard[0]![0]).toContain(VINYL.projectId);
        expect(useProject.getState().current?.name).toBe('Chats');
    });

    test('a name the target already holds leaves the files in Chats and keeps the move open', async () => {
        await open((payload) => (payload.to === undefined ? INFO : { ...INFO, conflicts: ['notes.md'] }));
        await ask('pick', VINYL.projectId);
        await until(() => dialog()!.textContent!.includes('notes.md is already in'));
        const radios = [...dialog()!.querySelectorAll<HTMLElement>('[role="radio"]')].filter((radio) =>
            ['Move into project', 'Leave in Chats'].includes(radio.textContent!.trim())
        );
        const move = radios.find((radio) => radio.textContent!.trim() === 'Move into project')!;
        const leave = radios.find((radio) => radio.textContent!.trim() === 'Leave in Chats')!;
        expect(move.hasAttribute('disabled')).toBe(true);
        expect(leave.getAttribute('aria-checked')).toBe('true');
        expect(button('Move')!.disabled).toBe(false);
    });

    test('a target the machine could not check says so, though an earlier one was answered', async () => {
        await open((payload) => {
            if (payload.to !== undefined) {
                throw new TransportError('timeout', 'The machine did not answer in time');
            }

            return INFO;
        });
        await ask('make');
        await until(() => dialog()!.textContent!.includes('/work/vinyl-shelf'));
        await until(() => dialog()!.textContent!.includes('The machine did not answer in time'));
    });

    test('shows the line about @ references only when a chat would lose one', async () => {
        await open();
        await ask('make');
        await until(() => dialog()!.textContent!.includes('Files this chat made'));
        expect(dialog()!.textContent).not.toContain('to this one with @');
        await dismiss();
        await until(() => dialog() === null);
        machine.answer('chat.moveInfo', () => ({ ...INFO, references: 2 }));
        await ask('make');
        await until(() => dialog()!.textContent!.includes('2 chats in Chats refer to this one with @'));
    });

    test('a move the machine refuses after confirming asks again and shows its reason', async () => {
        let refused = false;
        await open(() => (refused ? { ...INFO, refusal: { reason: 'messages' } } : INFO));
        machine.answer('chat.move', () => {
            refused = true;
            throw new TransportError('move-refused', 'Messages from other chats are waiting for this chat');
        });
        await ask('pick', VINYL.projectId);
        await until(() => button('Move') !== undefined && !button('Move')!.disabled);
        const before = machine.requests('chat.moveInfo').length;
        await clickOn(button('Move') ?? null);
        await until(() => dialog()!.textContent!.includes('Messages from other chats wait'));
        expect(machine.requests('chat.moveInfo').length).toBeGreaterThan(before);
        expect(footerButtons()).toEqual(['Close']);
        expect(useProject.getState().current?.name).toBe('Chats');
    });

    test("a move refused after confirming that the question no longer finds a reason for shows the machine's sentence", async () => {
        await open();
        machine.answer('chat.move', () => {
            throw new TransportError('move-refused', 'This chat is still working. Stop it or wait for it to finish, then try again');
        });
        await ask('pick', VINYL.projectId);
        await until(() => button('Move') !== undefined && !button('Move')!.disabled);
        await clickOn(button('Move') ?? null);
        await until(() => dialog()!.textContent!.includes('This chat is still working. Stop it or wait'));
        expect(button('Move')).toBeDefined();
    });

    test('a failed question shows its message and leaves the new folder usable', async () => {
        await open(() => {
            throw new TransportError('internal', 'The machine is busy');
        });
        await ask('make');
        await until(() => dialog()!.textContent!.includes('The machine is busy'));
        expect(dialog()!.textContent).not.toContain('Where this chat worked');
        expect(dialog()!.textContent).toContain('New folder');
        expect(nameField().disabled).toBe(false);
    });
});
