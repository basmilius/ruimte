import { useChats } from '@adecore/agents-react/state';
import type { ProjectCanvasView, ProjectNode, RemoteLink } from '@ruimte/contracts';
import { act } from 'react';
import { forkDialog } from '@/chat/dialog-state';
import { remoteNodeDialog } from '@/machine-ui/dialogs';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { clickOn, mount, until, type Mounted } from './dom';
import { dialog } from './dom-helpers';
import { remoteEndpoint } from './fake-link';
import { connectFakeMachine, FakeMachine } from './fake-machine';
import { claudeProvider } from './fake-provider';
import { openFakeWorkspace } from './fake-workspace';
import { gitIdentity, idleChatInfo, projectSummary } from './project-fixtures';

export const OTHER_MACHINE = 'machine-b';

/* Claude Code as a machine offers it that takes part in work between two machines. */
export const CLAUDE = claudeProvider({
    chat: true,
    terminal: true,
    hooks: true,
    attachments: true,
    mentions: true,
    denyReason: true,
    allowAlways: true,
    slashCommands: true
});

const CODEX = { ...CLAUDE, kind: 'codex', name: 'Codex' } as typeof CLAUDE;

export interface ForkPage {
    here: FakeMachine;
    there: FakeMachine;
    page: Mounted;
    /* What a fork to another checkout asked of either machine, in the order it did. */
    order: string[];
    close(): Promise<void>;
}

/*
 * A window with `lead` on the canvas `main` and a chat of one turn, `turn-1`, in it, beside a second machine that has the
 * same repository checked out. The machine `lead` runs on answers for the chat.
 */
export async function openForkPage(lead: ProjectNode): Promise<ForkPage> {
    const main: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [lead], texts: [], edges: [], layouts: [] };
    const order: string[] = [];
    let links: RemoteLink[] = [];
    const here = new FakeMachine();
    const there = new FakeMachine();
    const holder = lead.machine === undefined ? here : there;

    holder.answer(
        'chat.attach',
        () =>
            ({
                info: idleChatInfo(lead.id),
                items: [
                    { id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'done', endedAt: 2, costUsd: 0 },
                    { id: 'user-1', kind: 'user', createdAt: 1, turnId: 'turn-1', text: 'Write the lexer' }
                ],
                seq: 1
            }) as never
    );
    holder.answer('chat.handoff', () => {
        order.push('chat.handoff');
        return { text: 'HANDOFF TEXT', turns: 1, all: true };
    });

    here.answer('provider.list', () => ({ providers: [CLAUDE, CODEX] }));
    here.answer('git.identity', () => ({ identities: [gitIdentity('/work/atlas', ['root-a'])] }));
    here.answer('project.save', ({ baseRev }) => {
        order.push('project.save');
        return { rev: baseRev + 1 } as never;
    });
    here.answer('remote.list', () => ({ links }));
    here.answer('remote.link', (payload) => {
        const { projectId: _projectId, ...link } = payload;
        links = [link];
        return link;
    });

    there.answer('provider.list', () => ({ providers: [CLAUDE] }));
    there.answer('project.list', () => ({ projects: [projectSummary('ruimte', 'ruimte', '/Users/b/ruimte')] }));
    there.answer('git.identity', ({ paths }) => ({ identities: paths.map((path) => gitIdentity(path, ['root-a'])) }));
    there.answer('peer.bind', (payload) => ({ ...payload, projectName: 'ruimte', ceiling: 'supervised' as const, createdAt: 1 }));
    there.answer('peer.placeNodes', () => {
        order.push('peer.placeNodes');
        return {};
    });

    useEndpoints.getState().add(remoteEndpoint(OTHER_MACHINE, 'MacBook Pro'));
    const disconnectThere = connectFakeMachine(there, OTHER_MACHINE);
    const workspace = await openFakeWorkspace(here, { views: [main] }, { activeViewId: main.id, views: {} });
    const page = mount();
    await page.renderApp();
    await until(() => Object.values(useChats.getState().byKey).some((row) => row.structure?.['turn-1'] !== undefined));

    const close = async (): Promise<void> => {
        await act(async () => {
            forkDialog.set(null);
            remoteNodeDialog.set(null);
        });
        await page.unmount();
        workspace.close();
        disconnectThere();
        useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
        useEndpoints.getState().remove(OTHER_MACHINE);
    };

    return { here, there, page, order, close };
}

/* Picks the other machine in the fork dialog. */
export async function pickOtherMachine(): Promise<void> {
    await clickOn(dialog()?.querySelector('[aria-label="Machine"]') ?? null);
    await until(() => document.querySelector('[role="option"]') !== null);
    await clickOn([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent?.includes('MacBook Pro')) ?? null);
}
