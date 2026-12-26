import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readDraft } from '@adecore/agents-react/chat';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { forkDialog } from '@/chat/dialog-state';
import { CHAT_HOST } from '@/chat/host';
import { remoteNodeDialog } from '@/machine-ui/dialogs';
import { useDocument } from '@/state/document';
import { nodesOfView } from '@/state/view-nodes';
import { openContextMenu } from '../../testing/canvas-page';
import { clickOn, openSubmenu, until } from '../../testing/dom';
import { dialog, dialogButton, menuItem } from '../../testing/dom-helpers';
import { openForkPage, OTHER_MACHINE, pickOtherMachine, type ForkPage } from '../../testing/fork-page';

const LEAD: ProjectNode = { id: 'chat-lead', kind: 'chat', title: 'Lexer', machine: OTHER_MACHINE, x: 0, y: 0, w: 560, h: 640, provider: 'claude' };
// 40 px to the right of the lead, at the same height.
const BESIDE_LEAD = { x: 600, y: 0 };

let fork: ForkPage;

beforeEach(async () => {
    fork = await openForkPage(LEAD);
    fork.here.answer('chat.handoff', () => {
        fork.order.push('chat.handoff here');
        return { text: 'WRONG MACHINE', turns: 1, all: true };
    });
    await openContextMenu(fork.page.host.querySelector(`[data-node-id="${LEAD.id}"]`)!);
    await openSubmenu('Conversation');
    await clickOn(menuItem('Fork'));
    await until(() => dialog()?.textContent?.includes('Fork') === true);
});

afterEach(async () => {
    await fork.close();
});

describe('forking a chat that runs on another machine', () => {
    test('the fork button in its thread names that machine too', async () => {
        await act(async () => forkDialog.set(null));
        await act(async () => CHAT_HOST.fork!(LEAD.id, 'turn-1'));

        expect(forkDialog.get()).toEqual({ chatId: LEAD.id, turnId: 'turn-1', machine: OTHER_MACHINE });
    });

    test('Fork here asks that machine for the transcript and seeds a chat node on this machine with it', async () => {
        await until(() => dialogButton('Fork')?.hasAttribute('disabled') === false);
        expect(forkDialog.get()).toEqual({ chatId: LEAD.id, turnId: 'turn-1', machine: OTHER_MACHINE });
        expect(dialog()?.textContent).toContain('A new chat node here starts from a transcript of this one');
        expect(dialog()?.textContent).not.toContain('git worktree');
        expect(fork.here.requests('chat.forkInfo')).toEqual([]);
        await clickOn(dialogButton('Fork'));
        await until(() => dialog() === null);

        expect(fork.order).toEqual(['chat.handoff']);
        expect(fork.there.requests('chat.handoff')).toEqual([{ chatId: LEAD.id, turnId: 'turn-1', remote: { machine: 'MacBook Pro', cwd: '/work/atlas' } }]);
        expect(fork.here.requests('chat.fork')).toEqual([]);
        expect(fork.there.requests('chat.fork')).toEqual([]);
        const made = useDocument
            .getState()
            .views.flatMap((view) => nodesOfView(view))
            .find((node) => node.kind === 'chat' && node.id !== LEAD.id)!;
        expect(made).toMatchObject({ title: 'Lexer (fork)', provider: 'claude' });
        expect(made.machine).toBeUndefined();
        expect(made).toMatchObject(BESIDE_LEAD);
        expect(readDraft(made.id).text).toBe('HANDOFF TEXT');
    });

    test('onto its own machine, the checkout dialog asks that machine for the transcript', async () => {
        await pickOtherMachine();
        await clickOn(dialogButton('Choose a checkout…'));
        await until(() => dialog()?.textContent?.includes('/Users/b/ruimte') === true);
        expect(remoteNodeDialog.get()?.handoff).toMatchObject({ chatId: LEAD.id, source: OTHER_MACHINE });
        await until(() => dialogButton('Create')?.hasAttribute('disabled') === false);
        await clickOn(dialogButton('Create'));

        await until(() => fork.order.includes('peer.placeNodes'));
        expect(fork.order.filter((step) => step.startsWith('chat.handoff'))).toEqual(['chat.handoff']);
        expect(fork.there.requests('chat.handoff')[0]).toEqual({
            chatId: LEAD.id,
            turnId: 'turn-1',
            remote: { machine: 'MacBook Pro', cwd: '/Users/b/ruimte' }
        });
        const saved = fork.here.requests('project.save').at(-1)!.content.views[0] as ProjectCanvasView;
        const made = saved.nodes.find((node) => node.machine === OTHER_MACHINE && node.id !== LEAD.id)!;
        expect(made).toMatchObject(BESIDE_LEAD);
        expect(readDraft(made.id).text).toBe('HANDOFF TEXT');
    });
});
