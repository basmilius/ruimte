import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClaude, ManualClock, type FakeCli } from '@adecore/agents/testing';
import { artifactReferenceId } from '@ruimte/contracts';
import { leadIdle } from '../chat/lead-chat-test-helpers.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, invokeTool, itemsOf, type TestDaemon } from '../testing/test-daemon.ts';

let root: string;
let store: ProjectStore;
let daemon: TestDaemon;
let folder: string;
let own: string;
let other: string;
let prompts: string[];

async function openProject(name: string, chatId: string): Promise<string> {
    const at = join(root, name);
    await mkdir(at);
    const opened = await store.openProject({ folder: at });
    const { projectId } = opened.summary;
    await store.save(projectId, opened.document.rev, {
        name,
        color: '#123456',
        views: [{ kind: 'chat', id: chatId, name: 'Lead', node: { provider: 'claude' } }]
    });

    return projectId;
}

/* Every prompt the CLI got, the note in front of it included. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            prompts.push(line);
            program.onLine(line);
        }
    };
};

async function keep(projectId: string, requestId: string, text: string): Promise<{ artifactId: string; versionId: string }> {
    const { result } = await daemon.bundles.artifacts.artifacts.publishFor(projectId, {
        title: 'Weekly',
        key: 'weekly',
        requestId,
        files: [{ name: 'weekly.md', bytes: new TextEncoder().encode(text) }]
    });

    return result;
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-artifact-reference-'));
    const home = join(root, 'home');
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    own = await openProject('own', 'chat-lead');
    folder = join(root, 'own');
    other = await openProject('other', 'chat-other');
    prompts = [];
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), installed: ['claude'], claudeCli });
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

test('a message names the version it points at, says which are gone and gives nothing of another project', async () => {
    await leadIdle(daemon, folder);
    const first = await keep(own, 'r1', 'First week');
    const second = await keep(own, 'r2', 'Second week');
    const foreign = await keep(other, 'r3', 'Not yours');
    await daemon.bundles.artifacts.artifacts.remove({ artifactId: first.artifactId, versionIds: [first.versionId] });
    const removed = artifactReferenceId(first.artifactId, first.versionId);
    const kept = artifactReferenceId(second.artifactId, second.versionId);

    await daemon.request('chat.send', {
        chatId: 'chat-lead',
        text: 'Compare #Weekly',
        references: [kept, removed, artifactReferenceId(foreign.artifactId, foreign.versionId)]
    });
    await daemon.until(() => prompts.some((line) => line.includes('Compare #Weekly')));
    const prompt = prompts.find((line) => line.includes('Compare #Weekly'))!;

    expect(prompt).toContain(`artifact ${second.artifactId}, version 2): \`artifact_read artifact_id ${second.artifactId} version ${second.versionId}\``);
    expect(prompt).toContain(`version ${first.versionId} was removed. Tell the person.`);
    expect(prompt).toContain(`(artifact ${foreign.artifactId}) that is no longer in this project`);
    expect(itemsOf(daemon, 'chat-lead').findLast((item) => item.kind === 'user')).toMatchObject({
        references: [kept, removed],
        referenceNames: { [kept]: 'Weekly' }
    });

    const read = await invokeTool(daemon, 'chat-lead', 'artifact_read', { artifact_id: second.artifactId, version: second.versionId });
    expect(read).toContain('Second week');
    // The message opened no door: another project's Output stays closed to the agent.
    expect(await invokeTool(daemon, 'chat-lead', 'artifact_read', { artifact_id: foreign.artifactId }).catch((error: Error) => [error.message])).toEqual([
        expect.stringContaining('No such artifact in this project')
    ]);
});
