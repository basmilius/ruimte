import { EditorView } from '@codemirror/view';
import type { EndpointInfo, ProjectDocument, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useServers } from '@/state/server';
import { startServerInfo } from '@/workspace/server-info';
import { chatInfoOf } from './chat-info';
import { mount, until, type Mounted } from './dom';
import { FakeMachine } from './fake-machine';
import { claudeProvider } from './fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from './fake-workspace';

export interface ChatPage {
    page: Mounted;
    close(): Promise<void>;
}

/* A chat with its composer up, on a machine the client knows the `endpoint.info` of. */
export interface ComposerPage extends ChatPage {
    composer(): EditorView | null;
    type(words: string): Promise<void>;
}

const MACHINE: EndpointInfo = { id: 'fake-machine', label: 'Fake machine', platform: 'darwin', version: '1', reachability: 'lan', authenticated: true };
const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true });

/* The first of `views` open in the window, which is a chat; `thisMachine` puts it on the machine the app runs. */
export async function openChatPage(machine: FakeMachine, views: ProjectView[], options: { thisMachine?: boolean } = {}): Promise<ChatPage> {
    return draw(await openFakeWorkspace(machine, { views }, { activeViewId: views[0]!.id, views: {} }, {}, options));
}

async function draw(workspace: FakeWorkspace): Promise<ChatPage> {
    const page = mount();
    await page.renderApp();

    return {
        page,
        async close() {
            await page.unmount();
            workspace.close();
        }
    };
}

/* A machine that says what it is, runs Claude Code, and answers for an empty chat that takes a message. */
export function composerMachine(info: Partial<EndpointInfo> = {}): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('endpoint.info', () => ({ ...MACHINE, ...info }));
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }));
    machine.answer('chat.send', () => ({ queued: false, turnId: 'turn-1' }));

    return machine;
}

/* `openChatPage` on such a machine, with `project` in the project file and the composer ready to type in. */
export async function openComposerPage(machine: FakeMachine, views: ProjectView[], project: Pick<ProjectDocument, 'accounts'> = {}): Promise<ComposerPage> {
    const viewId = views[0]!.id;
    const workspace = await openFakeWorkspace(machine, { ...project, views }, { activeViewId: viewId, views: {} });
    const stopInfo = startServerInfo();
    const { page, close } = await draw(workspace);
    await until(() => composerOf(viewId) !== null && useServers.getState().byEndpoint[MACHINE.id] !== undefined);

    return {
        page,
        composer: () => composerOf(viewId),
        type: (words) => typeInComposer(viewId, words),
        async close() {
            stopInfo();
            await close();
        }
    };
}

export function composerOf(viewId: string): EditorView | null {
    const content = document.querySelector<HTMLElement>(`[data-split-cell][data-view-id="${viewId}"] .cm-content`);

    return content === null ? null : EditorView.findFromDOM(content);
}

/* What the editor gets when a person types, without the layout a browser would measure first. */
export async function typeInComposer(viewId: string, words: string): Promise<void> {
    await act(async () => {
        const view = composerOf(viewId)!;
        view.dispatch(view.state.replaceSelection(words), { userEvent: 'input.type' });
    });
}
