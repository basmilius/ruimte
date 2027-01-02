import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ArtifactListPayload, ArtifactListResult, ArtifactSummary, ArtifactVersion, ChatItem } from '@ruimte/contracts';
import { act } from 'react';
import { WORKSPACE_CHAT_HOST } from '@/chat/workspace-host';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { useArtifactSelection } from '@/state/open-artifact';
import { useProject } from '@/state/project';
import { chatInfoOf } from '../../testing/chat-info';
import { openChatPage } from '../../testing/chat-page';
import { clickOn, drag, layOutChat, mount, openToolCall, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf, chatView } from '../../testing/project-fixtures';

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true });

const SHOT = '/work/atlas/screens/settings.png';

// A chat view per test, named apart from the last test's, so no row of one test is in the next.
let views = 0;
let chatId: string;
let saved: ArtifactSummary[];
let machine: FakeMachine;
let page: Mounted;
let close: () => Promise<void>;
let restoreLayout: () => void;

function readShot(): ChatItem {
    return {
        id: 'read-shot',
        kind: 'tool',
        createdAt: 1,
        turnId: null,
        toolUseId: 'read-shot',
        name: 'Read',
        input: { file_path: SHOT },
        output: '',
        state: 'done',
        parentToolUseId: null
    } as ChatItem;
}

function artifact(artifactId: string, title: string, kind: string): ArtifactSummary {
    const latest = {
        versionId: `${artifactId}-v1`,
        number: 1,
        createdAt: 1_761_400_000_000,
        files: [{ name: 'settings.png', mime: 'image/png', size: 4096, sha256: 'aa' }],
        bytes: 4096,
        provenance: { maker: 'person' as const, machineId: 'mac', chatId },
        copiedTo: []
    };
    return {
        artifactId,
        projectId: 'project-atlas',
        projectName: 'Atlas',
        title,
        kind,
        createdAt: latest.createdAt,
        latest,
        versionCount: 1,
        totalBytes: 4096,
        chatIds: [chatId]
    };
}

/* The list as a machine answers it: of the project, or of the chats that made something. */
function listed({ projectId, chatId: asked }: ArtifactListPayload): ArtifactListResult {
    return asked === undefined
        ? { artifacts: saved.filter((summary) => summary.projectId === projectId), elsewhere: saved.filter((summary) => summary.projectId !== projectId) }
        : { artifacts: saved.filter((summary) => summary.chatIds?.includes(asked)) };
}

/* As a machine from before the list said which chats made an item. */
function listedBefore(payload: ArtifactListPayload): ArtifactListResult {
    return { artifacts: listed(payload).artifacts.map(({ chatIds: _chatIds, ...summary }) => summary) };
}

const changed = (artifactId: string) => act(async () => machine.emit('artifact.changed', { artifactId, projectId: 'project-atlas' }));

function cards(): HTMLElement[] {
    return [...page.host.querySelectorAll('button[aria-label^="settings.png, "]')] as HTMLElement[];
}

function version(number: number, createdAt: number): ArtifactVersion {
    return {
        versionId: `shot-v${number}`,
        number,
        createdAt,
        files: [{ name: 'settings.png', mime: 'image/png', size: 4096 * number, sha256: `sha${number}` }],
        bytes: 4096 * number,
        provenance: { maker: 'person', machineId: 'mac', chatId },
        copiedTo: []
    };
}

beforeEach(async () => {
    restoreLayout = layOutChat();
    views += 1;
    chatId = `chat-output${views}`;
    useArtifactSelection.setState({ versions: {} });
    saved = [];
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId: attached }) => ({ info: chatInfoOf(attached), items: [readShot()], seq: 1 }) as never);
    machine.answer('fs.read', () => ({ kind: 'binary' as const, mime: 'image/png', size: 4096, mtime: 1 }));
    machine.answer('artifact.list', listed);
    machine.answer('artifact.get', () => ({ artifact: saved[0]!, versions: [saved[0]!.latest], chatPresent: true }));
    machine.answer('artifact.save', () => {
        saved = [artifact('shot', 'settings.png', 'image')];
        return { artifactId: 'shot', versionId: 'shot-v1' };
    });
    ({ page, close } = await openChatPage(machine, [chatView(chatId)]));
    await openToolCall(page.host, 'read-shot');
});

afterEach(async () => {
    await close();
    useFiles.setState({ tabs: [] });
    restoreLayout();
});

describe('what a chat saved to Output', () => {
    test('a cleared thread loses its saved cards, including after a new message and reopening', async () => {
        saved = [artifact('shot', 'settings.png', 'image')];
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 1);
        await act(async () => machine.emit('chat.event', { chatId, event: { type: 'reset', info: chatInfoOf(chatId), items: [] }, seq: 2 }));
        expect(page.host.querySelector('[data-find-item="read-shot"]')).toBeNull();
        expect(cards()).toHaveLength(0);

        const next = { ...readShot(), id: 'next-shot', createdAt: saved[0]!.latest.createdAt + 1 };
        await act(async () => machine.emit('chat.event', { chatId, event: { type: 'item', item: next }, seq: 3 }));
        expect(cards()).toHaveLength(0);

        machine.answer('chat.attach', () => ({ info: chatInfoOf(chatId), items: [next], seq: 3 }) as never);
        await close();
        ({ page, close } = await openChatPage(machine, [chatView(chatId)]));
        await openToolCall(page.host, 'next-shot');
        expect(cards()).toHaveLength(0);
        expect(saved).toHaveLength(1);

        saved = [{ ...saved[0]!, latest: version(2, next.createdAt + 1), versionCount: 2 }];
        const renewed = saved[0]!;
        machine.answer('artifact.get', () => ({ artifact: renewed, versions: [renewed.latest, version(1, renewed.createdAt)], chatPresent: true }));
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 1);
        expect(cards()[0]!.textContent).toContain('version 2');
    });

    test('a screenshot a tool read saves to Output and then stands as a card in the thread', async () => {
        await until(() => buttonWithText('Save to Output', page.host) !== null);
        await clickOn(buttonWithText('Save to Output', page.host));
        await until(() => machine.requests('artifact.save').length === 1);
        const request = machine.requests('artifact.save')[0]!;
        expect(request.projectId).toBe('project-atlas');
        expect(request.source).toEqual({ kind: 'image', chatId, path: SHOT });
        expect(request.requestId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);

        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 1);
        expect(cards()[0]!.textContent).toContain('Saved to Output');
        // A card is the client's own row: the thread on the wire gained nothing.
        expect(machine.requests('artifact.get')).toHaveLength(0);

        await clickOn(cards()[0]!);
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === 'artifact:shot'));
        expect(useArtifactSelection.getState().versions['artifact:shot']).toBeUndefined();
    });

    test('a second version stands under the first as a card of its own, and a card opens its version', async () => {
        saved = [{ ...artifact('shot', 'settings.png', 'image'), latest: version(2, 1_761_400_100_000), versionCount: 2 }];
        machine.answer('artifact.get', () => ({
            artifact: {
                artifactId: 'shot',
                projectId: 'project-atlas',
                projectName: 'Atlas',
                title: 'settings.png',
                kind: 'image',
                createdAt: 1_761_400_000_000
            },
            versions: [version(2, 1_761_400_100_000), version(1, 1_761_400_000_000)],
            chatPresent: true
        }));
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 2);
        expect(cards().map((card) => card.getAttribute('aria-label'))).toEqual(['settings.png, Saved to Output', 'settings.png, Saved to Output, version 2']);
        expect(cards()[1]!.textContent).not.toContain('KB');

        await clickOn(cards()[0]!);
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === 'artifact:shot'));
        expect(useArtifactSelection.getState().versions['artifact:shot']).toBe('shot-v1');
    });

    test('a version removed from Output leaves the thread, also when one version is left', async () => {
        const first = version(1, 1_761_400_000_000);
        const second = version(2, 1_761_400_100_000);
        saved = [{ ...artifact('shot', 'settings.png', 'image'), latest: second, versionCount: 2 }];
        machine.answer('artifact.get', () => ({ artifact: saved[0]!, versions: [second, first], chatPresent: true }));
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 2);

        saved = [{ ...saved[0]!, latest: first, versionCount: 1 }];
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 1);
        expect(cards()[0]!.textContent).not.toContain('version 2');
    });

    test('reads the project once for every chat on the canvas, and once more for an item that is saved', async () => {
        await close();
        const others = Array.from({ length: 5 }, (_, i) => `${chatId}-node${i}`);
        const canvas = canvasOf(
            'canvas-atlas',
            [chatId, ...others].map((id, i) => ({ id, kind: 'chat', title: id, provider: 'claude', x: i * 40, y: 0, w: 480, h: 520 }))
        );
        const workspace = await openFakeWorkspace(machine, { views: [canvas] }, { activeViewId: canvas.id, views: {} });
        page = mount();
        close = async () => {
            await page.unmount();
            workspace.close();
        };
        const before = machine.requests('artifact.list').length;
        await page.renderApp();
        await until(() => new Set(machine.requests('chat.attach').map((asked) => asked.chatId)).size === 6);
        await until(() => machine.requests('artifact.list').length > before);
        expect(machine.requests('artifact.list').slice(before)).toEqual([{ projectId: 'project-atlas' }]);

        saved = [artifact('shot', 'settings.png', 'image')];
        await changed('shot');
        await until(() => cards().length === 1);
        expect(machine.requests('artifact.list').slice(before)).toEqual([{ projectId: 'project-atlas' }, { projectId: 'project-atlas' }]);
    });

    test('a chat still shows what it saved before it moved into the project', async () => {
        saved = [{ ...artifact('shot', 'settings.png', 'image'), projectId: 'chats' }];
        await changed('shot');
        await until(() => cards().length === 1);
    });

    test('an older machine is asked about the chat alone', async () => {
        machine.answer('artifact.list', listedBefore);
        saved = [artifact('shot', 'settings.png', 'image')];
        await changed('shot');
        await until(() => cards().length === 1);
        expect(machine.requests('artifact.list')).toContainEqual({ chatId });
    });

    test('a new version of one item reads no versions of another', async () => {
        const twice = (artifactId: string) => ({ ...artifact(artifactId, `${artifactId}.png`, 'image'), versionCount: 2 });
        saved = ['one', 'two', 'three'].map(twice);
        machine.answer('artifact.get', ({ artifactId }) => {
            const summary = saved.find((entry) => entry.artifactId === artifactId)!;

            return { artifact: summary, versions: [summary.latest], chatPresent: true };
        });
        await changed('one');
        await until(() => machine.requests('artifact.get').length === 3);

        saved = saved.map((summary) =>
            summary.artifactId === 'two' ? { ...summary, versionCount: 3, latest: { ...summary.latest, versionId: 'two-v3', number: 3 } } : summary
        );
        await changed('two');
        await until(() => machine.requests('artifact.get').length > 3);
        await until(() => page.host.textContent!.includes('version 3'));
        expect(machine.requests('artifact.get').slice(3)).toEqual([{ artifactId: 'two' }]);
    });

    test('a row dragged onto the sidebar becomes a view of the project', async () => {
        saved = [artifact('shot', 'settings.png', 'image')];
        machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
        await act(async () => machine.emit('artifact.changed', { artifactId: 'shot', projectId: 'project-atlas' }));
        await until(() => cards().length === 1);

        await drag(cards()[0]!, page.host.querySelector(`[data-sidebar-row="view:${chatId}"]`)!);
        await until(() => useDocument.getState().views.some((view) => view.kind === 'artifact'));
        expect(useDocument.getState().views.find((view) => view.kind === 'artifact')).toMatchObject({
            name: 'settings.png',
            node: { artifact: { id: 'shot' } }
        });
    });

    test('a report an agent published shows its text under its row, so the reply need not repeat it', async () => {
        const body = '# Morning summary\n\n| Check | State |\n| --- | --- |\n| Build | green |\n';
        const report = artifact('morning', 'Morning summary', 'report');
        saved = [
            {
                ...report,
                latest: {
                    ...report.latest,
                    files: [{ name: 'morning.md', mime: 'text/markdown', size: body.length, sha256: 'bb' }],
                    provenance: { maker: 'agent', machineId: 'mac', chatId }
                }
            }
        ];
        machine.answer('bytes.read', ({ offset }) => ({ mime: 'text/markdown', size: body.length, version: 'v', offset, data: btoa(body.slice(offset)) }));
        await act(async () => machine.emit('artifact.changed', { artifactId: 'morning', projectId: 'project-atlas' }));

        await until(() => page.host.querySelector('[role="group"][aria-label="Morning summary"]')?.textContent?.includes('green') === true);
        expect(machine.requests('bytes.read')[0]!.resource).toEqual({ kind: 'artifact', artifactId: 'morning', versionId: 'morning-v1', file: 0 });
        const head = page.host.querySelector<HTMLElement>('button[aria-label="Morning summary, Saved to Output"]');
        expect(head).not.toBeNull();

        await clickOn(buttonWithText('Open', page.host));
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === 'artifact:morning'));

        await clickOn(head);
        expect(page.host.querySelector('[role="group"][aria-label="Morning summary"]')).toBeNull();
    });

    test('a visual and a generated image offer Save to Output, which names them by id', async () => {
        const visualActions = WORKSPACE_CHAT_HOST.visuals!.actions!(workspaceEndpoint(), chatId, {
            id: 'visual-1',
            title: 'Suite timings',
            at: 1,
            maxHeight: 600,
            size: 10
        });
        expect(visualActions.map((action) => action.label)).toEqual(['Save to Output']);
        await act(async () => visualActions[0]!.run());
        await until(() => machine.requests('artifact.save').length === 1);
        expect(machine.requests('artifact.save')[0]).toMatchObject({ title: 'Suite timings', source: { kind: 'visual', chatId, visualId: 'visual-1' } });

        const image = { id: 'image-1', name: 'chart.png', mime: 'image/png', size: 10, path: '/x/chart.png' };
        const imageActions = WORKSPACE_CHAT_HOST.attachments!.actions!(workspaceEndpoint(), chatId, image);
        await act(async () => imageActions[0]!.run());
        await until(() => machine.requests('artifact.save').length === 2);
        expect(machine.requests('artifact.save')[1]!.source).toEqual({ kind: 'attachment', chatId, attachmentId: 'image-1' });
        expect(WORKSPACE_CHAT_HOST.attachments!.actions!(workspaceEndpoint(), chatId, { ...image, mime: 'application/pdf' })).toEqual([]);
    });
});

function workspaceEndpoint(): string {
    return useProject.getState().currentEndpointId ?? '';
}
