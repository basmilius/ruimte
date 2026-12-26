import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readDraft } from '@adecore/agents-react/chat';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { forkDialog } from '@/chat/dialog-state';
import { remoteNodeDialog } from '@/machine-ui/dialogs';
import { TransportError } from '@/transport-api/transport';
import { clickOn, until } from '../../testing/dom';
import { dialog, dialogButton } from '../../testing/dom-helpers';
import { openForkPage, OTHER_MACHINE, pickOtherMachine, type ForkPage } from '../../testing/fork-page';
import { idleChatInfo } from '../../testing/project-fixtures';

const LEAD: ProjectNode = { id: 'chat-lead', kind: 'chat', title: 'Lexer', x: 0, y: 0, w: 560, h: 640, provider: 'claude' };

let fork: ForkPage;

async function openDialog(): Promise<void> {
    await act(async () => forkDialog.set({ chatId: LEAD.id, turnId: 'turn-1' }));
    await until(() => dialog()?.textContent?.includes('Fork') === true);
}

beforeEach(async () => {
    fork = await openForkPage(LEAD);
    fork.here.answer('chat.forkInfo', () => ({ repository: true, branches: ['main'], branch: 'alternative', filesAfterTurn: false }));
    fork.here.answer('chat.fork', () => ({
        info: { ...idleChatInfo(LEAD.id), chatId: 'forked' },
        nodeId: 'forked',
        viewId: 'main',
        edgeId: null,
        worktree: { path: '/work/alternative', branch: 'alternative' }
    }));
});

afterEach(async () => {
    await fork.close();
});

describe('forking a chat', () => {
    test('a local worktree waits for Fork, and Cancel sends no fork request', async () => {
        await openDialog();
        await until(() => dialogButton('Fork')?.hasAttribute('disabled') === false);
        expect(dialog()?.textContent).toContain('git worktree');
        expect((dialog()?.querySelector('#fork-branch') as HTMLInputElement | null)?.value).toBe('alternative');
        expect(fork.here.requests('chat.fork')).toEqual([]);
        await clickOn(dialogButton('Cancel'));
        await until(() => dialog() === null);
        expect(fork.here.requests('chat.fork')).toEqual([]);

        await openDialog();
        await until(() => dialogButton('Fork')?.hasAttribute('disabled') === false);
        expect(fork.here.requests('chat.fork')).toEqual([]);
        await clickOn(dialogButton('Fork'));
        await until(() => dialog() === null);
        expect(fork.here.requests('chat.fork')).toEqual([{ chatId: LEAD.id, turnId: 'turn-1', title: 'Lexer (fork)', worktree: { branch: 'alternative' } }]);
    });

    test('a folder without a repository says so and offers no worktree', async () => {
        fork.here.answer('chat.forkInfo', () => ({ repository: false, branches: [], branch: null, filesAfterTurn: false }));
        await openDialog();
        await until(() => dialog()?.textContent?.includes('This folder is not a git repository') === true);
        expect(dialog()?.textContent).not.toContain('Work in a git worktree');
    });

    test('a folder the machine could not look at says why, is not called one without a repository, and still forks', async () => {
        fork.here.answer('chat.forkInfo', () => {
            throw new TransportError('timeout', 'The machine did not answer');
        });
        await openDialog();
        await until(() => dialog()?.textContent?.includes('Could not look at the folder') === true);
        expect(dialog()?.textContent).toContain('The machine did not answer');
        expect(dialog()?.textContent).not.toContain('not a git repository');
        expect(dialog()?.textContent).not.toContain('Work in a git worktree');

        await clickOn(dialogButton('Fork'));
        await until(() => dialog() === null);
        expect(fork.here.requests('chat.fork')).toEqual([{ chatId: LEAD.id, turnId: 'turn-1', title: 'Lexer (fork)' }]);
    });
});

describe('forking a chat to another machine', () => {
    test('Create asks this machine for the handoff before the node is saved, and seeds it as the first message', async () => {
        await openDialog();
        await pickOtherMachine();
        await until(() => dialogButton('Choose a checkout…') !== null);
        expect(dialog()?.textContent).not.toContain('git worktree');
        await clickOn(dialogButton('Choose a checkout…'));
        await until(() => dialog()?.textContent?.includes('/Users/b/ruimte') === true);
        expect(remoteNodeDialog.get()?.handoff).toMatchObject({ chatId: LEAD.id, turnId: 'turn-1', title: 'Lexer (fork)' });
        await until(() => dialogButton('Create')?.hasAttribute('disabled') === false);
        await clickOn(dialogButton('Create'));

        await until(() => fork.order.includes('peer.placeNodes'));
        expect(fork.order).toEqual(['chat.handoff', 'project.save', 'peer.placeNodes']);
        expect(fork.here.requests('chat.handoff')[0]).toEqual({
            chatId: LEAD.id,
            turnId: 'turn-1',
            remote: { machine: 'Fake machine', cwd: '/Users/b/ruimte' }
        });
        const saved = fork.here.requests('project.save').at(-1)!.content.views[0] as ProjectCanvasView;
        const made = saved.nodes.find((node) => node.machine === OTHER_MACHINE)!;
        expect(made).toMatchObject({ kind: 'chat', title: 'Lexer (fork)' });
        expect(readDraft(made.id).text).toBe('HANDOFF TEXT');
        expect(fork.here.requests('chat.fork')).toEqual([]);
    });
});
