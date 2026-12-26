import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectContent } from '@ruimte/contracts';
import type { AgentHost } from './host.ts';
import { checkDevicePath, startCwdGuard, storedCwd } from './project-paths.ts';
import { sourceCheckout } from './remote-agent.ts';

describe('checkDevicePath', () => {
    let root: string;
    let project: string;
    let outside: string;
    const noWorktrees = (): Promise<string[]> => Promise.resolve([]);

    beforeAll(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-device-path-')));
        project = join(root, 'project');
        outside = join(root, 'outside');
        await mkdir(join(project, 'Good.app', 'Frameworks'), { recursive: true });
        await mkdir(join(project, 'Leaky.app'), { recursive: true });
        await mkdir(outside);
        await writeFile(join(project, 'clip.mp4'), 'video');
        await writeFile(join(project, 'Good.app', 'Info.plist'), 'plist');
        await writeFile(join(outside, 'secret'), 'secret');
        await symlink('../Info.plist', join(project, 'Good.app', 'Frameworks', 'link'));
        await symlink(join(outside, 'secret'), join(project, 'Leaky.app', 'secret'));
        await symlink(join(project, 'clip.mp4'), join(project, 'alias.mp4'));
    });

    afterAll(async () => {
        await rm(root, { recursive: true, force: true });
    });

    test('answers the real path, so a link swapped in later leads nowhere new', async () => {
        expect(await checkDevicePath(project, 'alias.mp4', noWorktrees)).toBe(join(project, 'clip.mp4'));
    });

    test('takes a bundle whose links stay inside and refuses one with a link out of the project', async () => {
        expect(await checkDevicePath(project, 'Good.app', noWorktrees)).toBe(join(project, 'Good.app'));
        await expect(checkDevicePath(project, 'Leaky.app', noWorktrees)).rejects.toMatchObject({ code: 'device-path-refused' });
    });
});

describe('the folder a caller works in', () => {
    const place = { x: 0, y: 0, w: 480, h: 480 };
    const later = (id: string, cwd: string) => ({ id, name: id, node: { provider: 'claude' as const, cwd } });
    const content = (cwd: string): ProjectContent => ({
        name: 'repo',
        color: '#123456',
        views: [
            {
                kind: 'canvas',
                id: 'main',
                name: 'Canvas',
                nodes: [
                    { id: 'on-canvas', kind: 'chat', title: 'Chat', ...place, cwd },
                    { id: 'design-node', kind: 'design', title: 'Design', ...place, path: 'designs/node', chats: [later('later-in-node', cwd)] }
                ],
                texts: [],
                edges: [],
                layouts: []
            },
            { kind: 'chat', id: 'chat-view', name: 'Chat', node: { provider: 'claude', cwd } },
            { kind: 'terminal', id: 'terminal-view', name: 'Terminal', node: { cwd } },
            { kind: 'design', id: 'design-view', name: 'Design', node: { provider: 'claude' }, path: 'designs/view', chats: [later('later-in-view', cwd)] }
        ]
    });
    const hiddenAgents = (cwd: string) => ({
        get: (id: string) =>
            id === 'hidden' ? { projectId: 'project-1', openedBy: 'on-canvas', node: { id, kind: 'chat' as const, title: 'Hidden', ...place, cwd } } : undefined
    });
    const callers = ['on-canvas', 'later-in-node', 'chat-view', 'terminal-view', 'later-in-view', 'hidden'];

    test('is found wherever it stands, and is the project folder without one of its own', () => {
        expect(callers.map((caller) => storedCwd(content('/w'), caller, hiddenAgents('/w')))).toEqual(callers.map(() => '/w'));
        expect(['design-node', 'design-view', 'nobody'].map((caller) => storedCwd(content('/w'), caller, hiddenAgents('/w')))).toEqual([
            undefined,
            undefined,
            undefined
        ]);
    });

    test('is the checkout another machine makes its worktree from', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-source-checkout-')));
        const [folder, worktree] = [join(root, 'project'), join(root, 'worktree')];
        await mkdir(folder);
        await mkdir(worktree);
        const host = {
            projects: { read: async () => content(worktree) },
            checkouts: { paths: async () => [worktree] },
            hiddenAgents: hiddenAgents(worktree)
        } as unknown as AgentHost;

        try {
            const sources = await Promise.all([...callers, 'nobody'].map((caller) => sourceCheckout(host, { folder, projectId: 'project-1' }, caller)));
            expect(sources).toEqual([...callers.map(() => worktree), folder]);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});

describe('startCwdGuard', () => {
    let root: string;
    let project: string;

    const guard = startCwdGuard({ madeByAgent: (nodeId) => nodeId !== 'person', folderOf: () => project, worktreePaths: async () => [] });

    beforeAll(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-start-cwd-')));
        project = join(root, 'project');
        await mkdir(join(project, 'src'), { recursive: true });
        await mkdir(join(root, 'outside'));
    });

    afterAll(async () => {
        await rm(root, { recursive: true, force: true });
    });

    test('says a folder that is gone is gone, apart from one outside the project', async () => {
        await expect(guard('agent', 'src')).resolves.toBeUndefined();
        await expect(guard('agent', 'removed-worktree')).rejects.toMatchObject({
            code: 'bad-cwd',
            message: `The folder ${join(project, 'removed-worktree')} is gone, so nothing can start in it until it is back or the chat moves to another folder`
        });
        await expect(guard('agent', join(root, 'outside'))).rejects.toMatchObject({ code: 'cwd-outside-project' });
        await expect(guard('person', 'removed-worktree')).resolves.toBeUndefined();
    });
});
