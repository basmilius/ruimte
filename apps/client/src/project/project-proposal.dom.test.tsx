import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatMoveInfoResult, ProjectProposal, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { moveChatDialog } from '@/project/dialogs';
import { useProposals } from '@/proposals/proposals';
import { useProject } from '@/state/project';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { dialog } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openChatsWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { projectSummary } from '../../testing/project-fixtures';

const ENDPOINT_ID = 'fake-machine';

const CHAT: ProjectView = { kind: 'chat', id: 'written', name: 'Vinyl notes', node: { provider: 'claude' } };

const VINYL = projectSummary('project-vinyl', 'Vinyl shelf', '/work/vinyl-shelf');

const INFO: ChatMoveInfoResult = {
    folders: [{ path: '/work/vinyl-shelf', project: null, branch: 'main', files: 7 }],
    ownFiles: { folder: '/home/.ruimte/scratch/written', count: 0, names: [] },
    conflicts: [],
    references: 0,
    newFolderParent: '/work',
    refusal: null
};

const PROPOSAL: ProjectProposal = {
    proposalId: 'proposal-1',
    chatId: CHAT.id,
    name: 'Vinyl shelf',
    folder: '/work/vinyl-shelf',
    reason: 'The notes became a codebase',
    createdAt: 1,
    expiresAt: 2
};

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true });

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

/* The page holds one card, so its buttons are the page's. */
function card(): HTMLElement | null {
    return page.host.textContent?.includes('This chat suggests a project') ? page.host : null;
}

function buttonIn(root: ParentNode | null, label: string): HTMLButtonElement | null {
    return ([...(root?.querySelectorAll('button') ?? [])] as HTMLButtonElement[]).find((entry) => entry.textContent?.trim() === label) ?? null;
}

beforeEach(async () => {
    moveChatDialog.set(null);
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer(
        'chat.attach',
        ({ chatId }) => ({ info: chatInfoOf(chatId, { cwd: '/home/.ruimte/scratch/written', status: 'needs-you' }), items: [], seq: 0 }) as never
    );
    machine.answer('chat.moveInfo', () => INFO);
    machine.answer('chat.move', (payload) => ({ summary: VINYL, viewId: payload.chatId, ownFilesLeftAt: null }));
    machine.answer('chat.proposalDecline', () => ({ accepted: true }));
    workspace = await openChatsWorkspace(machine, CHAT, VINYL);
    page = mount();
    await page.renderApp();
    await act(async () => useProposals.getState().setProposals(ENDPOINT_ID, [PROPOSAL]));
    await until(() => card() !== null);
});

afterEach(async () => {
    await act(async () => {
        moveChatDialog.set(null);
        useProposals.getState().forget(ENDPOINT_ID);
    });
    await page.unmount();
    workspace.close();
});

describe('a chat in Chats that suggests a project', () => {
    test('Review opens the dialog filled in, and Make project sends one chat.move for the suggested folder', async () => {
        await clickOn(buttonIn(card(), 'Review…'));
        await until(() => dialog() !== null);
        await until(() => dialog()!.textContent!.includes('Where this chat worked'));
        expect(dialog()!.querySelector<HTMLInputElement>('#move-chat-name')!.value).toBe('Vinyl shelf');
        expect(machine.requests('chat.move')).toHaveLength(0);
        await until(() => !buttonIn(dialog(), 'Make project')!.disabled);
        await clickOn(buttonIn(dialog(), 'Make project'));
        await until(() => useProject.getState().current?.projectId === VINYL.projectId);
        expect(machine.requests('chat.move')).toEqual([
            { chatId: CHAT.id, to: { folder: '/work/vinyl-shelf', name: 'Vinyl shelf', createFolder: false, initGit: false }, ownFiles: 'leave' }
        ]);
    });

    test('Decline tells the machine and makes nothing', async () => {
        await clickOn(buttonIn(card(), 'Decline'));
        await until(() => machine.requests('chat.proposalDecline').length === 1);
        expect(machine.requests('chat.proposalDecline')).toEqual([{ proposalId: PROPOSAL.proposalId }]);
        expect(machine.requests('chat.move')).toHaveLength(0);
        expect(dialog()).toBeNull();
    });
});
