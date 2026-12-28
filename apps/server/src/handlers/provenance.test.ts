import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@adecore/agents/host';
import type { ServerFrame } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { Dispatcher } from '../dispatcher.ts';
import { ProvenanceService } from '../provenance/provenance-service.ts';
import { provenanceArea } from './provenance.ts';
import { askOnce } from './test-helpers.ts';

/* The register behind `provenance.commits` has integration tests of its own, over real repositories. */
const NO_ORIGINS = { subscribe: () => () => undefined, read: async () => [] };

let root: string;
let home: string;
let project: string;
let dispatcher: Dispatcher;
let service: ProvenanceService;

/* A turn of a chat that wrote `score.ts` with one Write, in a folder without git so no checkpoint is in the way. */
async function recordWrite(path: string, text: string): Promise<void> {
    await writeFile(path, text);
    service.consume({
        event: 'chat.event',
        payload: {
            chatId: 'chat-a',
            event: {
                type: 'item',
                item: {
                    id: 'tool-1',
                    createdAt: 1,
                    turnId: 'turn-1',
                    kind: 'tool',
                    toolUseId: 'tool-1',
                    name: 'Write',
                    input: { file_path: path, content: text },
                    output: null,
                    state: 'done',
                    parentToolUseId: null
                }
            }
        }
    } as AgentEvent);
    await service.idle();
}

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-provenance-handlers-')));
    home = join(root, 'ruimte-home');
    project = join(root, 'project');
    await mkdir(home, { recursive: true });
    await mkdir(project);
    service = new ProvenanceService({
        home,
        locate: () => ({ projectId: 'p1', folder: project }),
        folderOf: (projectId) => (projectId === 'p1' ? project : null),
        projectIds: () => ['p1'],
        holders: () => [],
        // The project is in no repository, which the service's own integration tests ask git about.
        repositoryOf: async () => null,
        chat: () => ({
            provider: 'claude',
            cwd: project,
            checkpointOf: () => undefined,
            headsOf: () => undefined,
            turnNumberOf: () => 4,
            promptOf: () => 'Add rankCandidates'
        })
    });
    dispatcher = new Dispatcher();
    provenanceArea({ provenance: service, origins: NO_ORIGINS, machineHome: new MachineHome(home) }).handlers?.(dispatcher);
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

function request(type: string, payload: unknown): Promise<ServerFrame> {
    return askOnce(dispatcher, { id: 'client' }, type, payload);
}

describe('provenance.read', () => {
    test('answers the runs of a file with the version they are mapped onto', async () => {
        const path = join(project, 'score.ts');
        await recordWrite(path, 'one\ntwo\nthree\n');

        const reply = await request('provenance.read', { projectId: 'p1', path });
        expect(reply).toMatchObject({ ok: true, result: { lines: 3 } });
        const { runs } = (reply as { result: { runs: Array<Record<string, unknown>> } }).result;
        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({ chatId: 'chat-a', turnId: 'turn-1', turn: 4, provider: 'claude', start: 1, end: 3, review: 'pending', via: 'tool' });
    });

    test('refuses a path outside the project and a project the machine does not hold', async () => {
        const outside = join(root, 'outside.ts');
        await writeFile(outside, 'a\n');
        expect(await request('provenance.read', { projectId: 'p1', path: outside })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(await request('provenance.read', { projectId: 'other', path: join(project, 'score.ts') })).toMatchObject({
            ok: false,
            error: { code: 'forbidden' }
        });
    });

    test('refuses what belongs to the state of the machine, even from a project that holds the home', async () => {
        service = new ProvenanceService({
            home,
            locate: () => null,
            folderOf: () => root,
            projectIds: () => ['p1'],
            holders: () => [],
            chat: () => null,
            repositoryOf: async () => null
        });
        dispatcher = new Dispatcher();
        provenanceArea({ provenance: service, origins: NO_ORIGINS, machineHome: new MachineHome(home) }).handlers?.(dispatcher);
        await writeFile(join(home, 'local.key'), 'secret');
        expect(await request('provenance.read', { projectId: 'p1', path: join(home, 'local.key') })).toMatchObject({
            ok: false,
            error: { code: 'machine-state' }
        });
    });
});

describe('provenance.files', () => {
    test('names the chat of each file it still has lines in and leaves out the rest', async () => {
        const written = join(project, 'score.ts');
        const untouched = join(project, 'readme.md');
        await writeFile(untouched, 'by hand\n');
        await recordWrite(written, 'one\ntwo\n');

        expect(await request('provenance.files', { projectId: 'p1', paths: [written, untouched, join(project, 'gone.ts')] })).toMatchObject({
            ok: true,
            result: {
                files: [{ path: written, chats: [{ chatId: 'chat-a', turnId: 'turn-1', turn: 4, provider: 'claude', changes: 1, pending: 1, via: 'tool' }] }]
            }
        });

        // A person who replaced every line leaves the chat nothing in the file.
        await writeFile(written, 'by hand\n');
        expect(await request('provenance.files', { projectId: 'p1', paths: [written] })).toMatchObject({ ok: true, result: { files: [] } });
    });

    test('refuses the whole question over one path outside the project', async () => {
        expect(await request('provenance.files', { projectId: 'p1', paths: [join(project, 'score.ts'), join(root, 'outside.ts')] })).toMatchObject({
            ok: false,
            error: { code: 'forbidden' }
        });
    });
});

describe('provenance.review', () => {
    test('sets the state of the runs, counts what changed and shows in the next read', async () => {
        const path = join(project, 'score.ts');
        await recordWrite(path, 'one\ntwo\n');
        const read = (await request('provenance.read', { projectId: 'p1', path })) as { result: { runs: Array<{ id: string }> } };
        const runId = read.result.runs[0]!.id;

        expect(await request('provenance.review', { projectId: 'p1', path, runIds: [runId], state: 'kept' })).toMatchObject({
            ok: true,
            result: { updated: 1 }
        });
        expect(await request('provenance.review', { projectId: 'p1', path, runIds: [runId], state: 'kept' })).toMatchObject({
            ok: true,
            result: { updated: 0 }
        });
        const after = (await request('provenance.read', { projectId: 'p1', path })) as { result: { runs: Array<{ review: string }> } };
        expect(after.result.runs.map((run) => run.review)).toEqual(['kept']);
    });

    test('a run that does not exist changes nothing', async () => {
        const path = join(project, 'score.ts');
        await recordWrite(path, 'one\n');
        expect(await request('provenance.review', { projectId: 'p1', path, runIds: ['nope'], state: 'undone' })).toMatchObject({
            ok: true,
            result: { updated: 0 }
        });
    });

    test('refuses a path outside the project', async () => {
        const outside = join(root, 'outside.ts');
        expect(await request('provenance.review', { projectId: 'p1', path: outside, runIds: ['r1'], state: 'kept' })).toMatchObject({
            ok: false,
            error: { code: 'forbidden' }
        });
    });
});
