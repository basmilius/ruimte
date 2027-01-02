import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readDraft } from '@adecore/agents-react/chat';
import type { GitStatus, ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { forkDialog } from '@/chat/dialog-state';
import { remoteNodeDialog } from '@/machine-ui/dialogs';
import { TransportError } from '@/transport-api/transport';
import { clickOn, until } from '../../testing/dom';
import { dialog, dialogButton } from '../../testing/dom-helpers';
import { openForkPage, OTHER_MACHINE, pickOtherMachine, type ForkPage } from '../../testing/fork-page';
import { gitIdentity, gitStatus, idleChatInfo } from '../../testing/project-fixtures';

const LEAD: ProjectNode = { id: 'chat-lead', kind: 'chat', title: 'Lexer', x: 0, y: 0, w: 560, h: 640, provider: 'claude' };

const PROJECT = '/work/atlas';
const WORKTREE = '/worktrees/lexer';

let fork: ForkPage;

/* Has the chat work in `cwd` on this machine, where `statuses` says what git answers per folder; a folder it leaves out is gone. */
async function workIn(cwd: string, statuses: Record<string, Partial<GitStatus>>): Promise<void> {
    fork.here.answer('git.status', ({ cwd: asked }) => {
        const status = statuses[asked];

        if (status === undefined) {
            throw new TransportError('git-failed', `${asked} is gone`);
        }

        return gitStatus(status);
    });
    fork.here.answer('git.identity', ({ paths }) => ({
        identities: paths.map((path) => gitIdentity(path, [path.startsWith('/elsewhere') ? 'root-z' : 'root-a']))
    }));
    fork.here.answer('git.bundle', () => ({ bundleId: 'bundle-one', size: 5, sha256: 'a'.repeat(64), commit: 'c1', base: null }));
    fork.here.answer('bytes.read', ({ offset }) => ({ mime: 'application/x-git-bundle', size: 5, version: 'v1', offset, data: btoa('hello') }));
    fork.there.answer('git.bundlePut', ({ offset }) => ({ received: offset + 5 }));
    fork.there.answer('git.fetchBundle', () => ({ path: '/Users/b/worktrees/lexer', branch: 'ruimte/lexer', commit: 'c1' }));
    await act(async () => fork.here.emit('chat.event', { chatId: LEAD.id, seq: 2, event: { type: 'info', info: { ...idleChatInfo(LEAD.id), cwd } } } as never));
}

async function openCheckoutDialog(): Promise<void> {
    await openDialog();
    await pickOtherMachine();
    await until(() => dialogButton('Choose a checkout…') !== null);
    await clickOn(dialogButton('Choose a checkout…'));
    await until(() => dialogButton('Create')?.hasAttribute('disabled') === false);
}

function madeThere(): ProjectNode {
    const saved = fork.here.requests('project.save').at(-1)!.content.views[0] as ProjectCanvasView;

    return saved.nodes.find((node) => node.machine === OTHER_MACHINE)!;
}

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

    test('a chat without a conversation at its own CLI starts on another one that can take it', async () => {
        await act(async () => {
            fork.here.emit('chat.event', {
                chatId: LEAD.id,
                seq: 2,
                event: { type: 'info', info: { ...idleChatInfo(LEAD.id), agentSessionId: null } }
            } as never);
        });
        await openDialog();
        await until(() => dialogButton('Fork')?.hasAttribute('disabled') === false);
        await clickOn(dialogButton('Fork'));
        await until(() => dialog() === null);
        expect(fork.here.requests('chat.fork')[0]).toMatchObject({ chatId: LEAD.id, provider: 'codex' });
    });

    test('a folder without a repository says so and offers no worktree', async () => {
        fork.here.answer('chat.forkInfo', () => ({ repository: false, branches: [], branch: null, filesAfterTurn: false }));
        await openDialog();
        await until(() => dialog()?.textContent?.includes('Not a git repository') === true);
        expect(dialog()?.textContent).not.toContain('Work in a git worktree');
    });

    test('a folder the machine could not look at says why, is not called one without a repository, and still forks', async () => {
        fork.here.answer('chat.forkInfo', () => {
            throw new TransportError('timeout', 'The machine did not answer');
        });
        await openDialog();
        await until(() => dialog()?.textContent?.includes('Could not read the folder') === true);
        expect(dialog()?.textContent).toContain('The machine did not answer');
        expect(dialog()?.textContent).not.toContain('Not a git repository');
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

    test('a chat in a worktree takes that worktree along with what is not committed, and the dialog names it', async () => {
        await workIn(WORKTREE, {
            [WORKTREE]: { root: WORKTREE, branch: 'ruimte/lexer', upstream: null, files: [{ path: 'a.ts' }] as never },
            [PROJECT]: { root: PROJECT }
        });
        await openCheckoutDialog();
        expect(dialog()?.textContent).toContain('Your files here (ruimte/lexer, 1 changed)');
        expect(dialog()?.textContent).toContain(`Sends ${WORKTREE}.`);
        await clickOn(dialogButton('Create'));

        await until(() => fork.order.includes('peer.placeNodes'));
        expect(fork.here.requests('git.bundle')).toMatchObject([{ path: WORKTREE, from: 'files' }]);
        expect(fork.there.requests('git.fetchBundle')).toMatchObject([{ branch: 'ruimte/lexer', into: 'worktree' }]);
        expect(madeThere().cwd).toBe('/Users/b/worktrees/lexer');
    });

    test('a worktree with everything committed still goes along', async () => {
        await workIn(WORKTREE, { [WORKTREE]: { root: WORKTREE, branch: 'ruimte/lexer', upstream: null }, [PROJECT]: { root: PROJECT } });
        await openCheckoutDialog();
        await clickOn(dialogButton('Create'));

        await until(() => fork.order.includes('peer.placeNodes'));
        expect(fork.here.requests('git.bundle')).toMatchObject([{ path: WORKTREE, from: 'head' }]);
    });

    test('a chat in a folder of its worktree goes on in that same folder there', async () => {
        const folder = `${WORKTREE}/apps/web`;
        await workIn(folder, {
            [folder]: { root: WORKTREE, branch: 'ruimte/lexer', files: [{ path: 'a.ts' }] as never },
            [PROJECT]: { root: PROJECT }
        });
        await openCheckoutDialog();
        expect(dialog()?.textContent).toContain(`Sends ${WORKTREE}.`);
        await clickOn(dialogButton('Create'));
        await until(() => fork.order.includes('peer.placeNodes'));
        expect(madeThere().cwd).toBe('/Users/b/worktrees/lexer/apps/web');
        expect(fork.here.requests('chat.handoff')[0]).toMatchObject({ remote: { cwd: '/Users/b/worktrees/lexer/apps/web' } });
    });

    test.each([
        ['is gone', '/worktrees/gone', {}],
        ['holds several repositories', '/worktrees/set', { '/worktrees/set': { repo: false } }],
        ['is a checkout of another repository', '/elsewhere/api', { '/elsewhere/api': { root: '/elsewhere/api' } }]
    ])('a folder that %s sends nothing in its place, and the dialog says so', async (_case, cwd, statuses) => {
        await workIn(cwd, { [PROJECT]: { root: PROJECT, files: [{ path: 'other.ts' }] as never }, ...statuses });
        await openCheckoutDialog();
        await until(() => dialog()?.textContent?.includes(`The files in ${cwd} cannot come along.`) === true);
        expect(dialog()?.textContent).not.toContain('Your files here');
        await clickOn(dialogButton('Create'));

        await until(() => fork.order.includes('peer.placeNodes'));
        expect(fork.here.requests('git.bundle')).toEqual([]);
        expect(madeThere().cwd).toBe('/Users/b/ruimte');
    });
});
