import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import type { ArtifactGetResult, ArtifactSummary, ArtifactVersion, ChatItem, ProjectNode, RemoteLink } from '@ruimte/contracts';
import { act } from 'react';
import { linksChanged } from '@/output/linked-machines';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { useFiles } from '@/state/files';
import { openArtifact } from '@/state/open-artifact';
import { useProject } from '@/state/project';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { openContextMenu } from '../../testing/canvas-page';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, filterBy, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { button, everything, menuItemNamed, menuLabels } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const REMOTE = 'machine-b';
const NOW = new Date(2026, 9, 25, 12, 0).getTime();
const LINK: RemoteLink = { machineId: REMOTE, remoteProjectId: 'remote-atlas', label: 'MacBook Pro', rootCommit: 'root' };

const VERSION: ArtifactVersion = {
    versionId: 'ver-remote',
    number: 1,
    createdAt: NOW,
    files: [{ name: 'notes.bin', mime: 'application/octet-stream', size: 10, sha256: 'hash' }],
    bytes: 10,
    provenance: { maker: 'agent', machineId: REMOTE },
    copiedTo: []
};
const ARTIFACT = { artifactId: 'art-remote', projectId: 'remote-atlas', projectName: 'Atlas', title: 'Release notes', kind: 'build', createdAt: NOW };
const SUMMARY: ArtifactSummary = { ...ARTIFACT, latest: VERSION, versionCount: 1, totalBytes: 10 };
const REMOTE_RESULT: ArtifactGetResult = { artifact: ARTIFACT, versions: [VERSION], chatPresent: false };

let here: FakeMachine;
let there: FakeMachine;
let links: RemoteLink[];
let workspace: FakeWorkspace;
let page: Mounted;
let disconnectThere: () => void;

async function openMore(): Promise<void> {
    await until(() => button('Versions') !== null);
    await clickOn(button('More'));
    await until(() => document.querySelector('[role="menu"]') !== null);
}

async function openAllProjects(): Promise<void> {
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'output' }));
    await until(() => everything().includes('Nothing saved yet'));
    expect(everything()).not.toContain('Release notes');
    await filterBy('Project', 'All projects');
}

beforeEach(async () => {
    setSystemTime(NOW);
    localStorage.clear();
    links = [LINK];
    here = new FakeMachine();
    here.answer('artifact.list', () => ({ artifacts: [] }));
    here.answer('remote.list', () => ({ links }));
    here.answer('artifact.importFrom', () => ({ artifactId: 'art-copy', versionId: 'ver-copy' }));
    here.answer('artifact.get', () => ({
        artifact: { ...ARTIFACT, artifactId: 'art-copy', projectId: 'project-atlas' },
        versions: [
            {
                ...VERSION,
                versionId: 'ver-copy',
                origin: { machineId: REMOTE, artifactId: 'art-remote', versionId: 'ver-remote', provenance: VERSION.provenance, hashes: ['hash'] }
            }
        ],
        chatPresent: false
    }));
    there = new FakeMachine();
    there.answer('artifact.list', ({ projectId }) => ({ artifacts: projectId === 'remote-atlas' ? [SUMMARY] : [] }));
    there.answer('artifact.get', ({ artifactId }) => {
        if (artifactId !== 'art-remote') {
            throw new TransportError('not-found', 'No such artifact');
        }
        return REMOTE_RESULT;
    });
    useEndpoints.getState().add(remoteEndpoint(REMOTE, 'MacBook Pro'));
    disconnectThere = connectFakeMachine(there, REMOTE);
    workspace = await openFakeWorkspace(here, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'files' }));
    await page.unmount();
    workspace.close();
    disconnectThere();
    useFiles.setState({ tabs: [] });
    useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
    useEndpoints.getState().remove(REMOTE);
    setSystemTime();
});

describe('Output on a linked machine', () => {
    test('All projects shows it, and Copy to this machine copies the version into this project', async () => {
        await openAllProjects();
        await until(() => everything().includes('On MacBook Pro') && everything().includes('Release notes'));
        expect(there.requests('artifact.list')).toContainEqual({ projectId: 'remote-atlas' });

        await clickOn(([...document.querySelectorAll('button')] as HTMLElement[]).find((button) => button.textContent?.includes('Release notes')) ?? null);
        await openMore();
        // What the window cannot write into on the other machine is not offered there.
        expect(menuLabels()).toEqual(['Copy to this machine', 'Download']);
        await clickOn(menuItemNamed('Copy to this machine'));
        await until(() => everything().includes('Copied to this machine'));
        expect(here.requests('artifact.importFrom')).toEqual([
            { machineId: REMOTE, artifactId: 'art-remote', versionId: 'ver-remote', projectId: useProject.getState().current!.projectId }
        ]);
        await until(() => button('Origin') !== null && everything().includes('Copied to this machine'));
        await clickOn(button('Origin'));
        await until(() => everything().includes('Copied from'));
    });

    test('a right click on its row offers only what reads it there', async () => {
        await openAllProjects();
        await until(() => everything().includes('Release notes'));
        const row = ([...document.querySelectorAll('section button')] as HTMLElement[]).find((button) => button.textContent?.startsWith('Release notes'))!;
        await openContextMenu(row, { x: 10, y: 10 });
        const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')] as HTMLElement[];
        expect(items.map((item) => item.textContent?.trim())).toEqual(['Open', 'Copy to this machine', 'Download']);
    });

    test('a link made while the panel is open is read, and the links are read again when this machine comes back', async () => {
        links = [];
        await openAllProjects();
        expect(everything()).not.toContain('On MacBook Pro');

        links = [LINK];
        await act(async () => linksChanged());
        await until(() => everything().includes('On MacBook Pro'));

        links = [];
        await act(async () => here.drop());
        await act(async () => here.reopen());
        await until(() => !everything().includes('On MacBook Pro'));
    });

    test('a refusal says what went wrong in plain words', async () => {
        here.answer('artifact.importFrom', () => {
            throw new TransportError('machine-unreachable', 'The other machine did not answer');
        });
        await act(async () => openArtifact('art-remote', 'Release notes', null, REMOTE));
        await openMore();
        await clickOn(menuItemNamed('Copy to this machine'));
        await until(() => everything().includes('MacBook Pro is not reachable.'));
        expect(everything()).toContain('Not copied');
    });

    test('is not offered for a project this one is not linked to there', async () => {
        links = [];
        await act(async () => openArtifact('art-remote', 'Release notes', null, REMOTE));
        await until(() => button('Versions') !== null);
        await openMore();
        expect(menuLabels()).toEqual(['Download']);
        expect(here.requests('artifact.importFrom')).toHaveLength(0);
    });
});

describe('a chat node that runs on a linked machine', () => {
    const CHAT: ProjectNode = { id: 'remote-chat', kind: 'chat', title: 'Chat there', x: 0, y: 0, w: 560, h: 480, machine: REMOTE, provider: 'claude' };
    const MESSAGE = { id: 'hello', kind: 'message', role: 'user', text: 'Write the notes', createdAt: 1, turnId: null } as unknown as ChatItem;
    let restoreLayout: () => void;

    beforeEach(async () => {
        await page.unmount();
        workspace.close();
        restoreLayout = layOutChat();
        there.answer('provider.list', () => ({ providers: [claudeProvider({ chat: true })] }));
        there.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [MESSAGE], seq: 1 }) as never);
        there.answer('artifact.list', ({ chatId }) => ({
            artifacts: chatId === CHAT.id ? [{ ...SUMMARY, latest: { ...VERSION, provenance: { ...VERSION.provenance, chatId } } }] : []
        }));
        workspace = await openFakeWorkspace(here, { views: [{ ...MAIN, nodes: [CHAT] }] }, { activeViewId: MAIN.id, views: {} });
        page = mount();
        await page.renderApp();
    });

    afterEach(() => restoreLayout());

    test('opens what it saved from that machine, and its row is not dragged into this project', async () => {
        const row = (): HTMLElement | null => button('Release notes, Saved to Output');
        await until(() => row() !== null);
        expect(row()!.getAttribute('draggable')).toBe('false');

        await clickOn(row());
        await until(() => button('Versions') !== null);
        expect(there.requests('artifact.get')).toEqual([{ artifactId: 'art-remote' }]);
        expect(here.requests('artifact.get')).toEqual([]);
    });
});
