import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import { writeAtomic } from '@adecore/utils/fs';
import {
    PROJECT_VERSION,
    mergeFiles,
    migrateSharedFile,
    type ProjectChatView,
    type ProjectDocument,
    type ProjectPrivateFile,
    type ViewImageVariant
} from '@ruimte/contracts';
import type { ScratchChatOptions } from '../chat/scratch-project.ts';
import { DiagramStore } from './diagram-store.ts';
import { DrawingStore } from './drawing-store.ts';
import { HiddenAgentStore } from './hidden-agents.ts';
import { projectOverlays } from './overlays.ts';
import { documentPathInFolder, parsePrivateFile, privatePathOf } from './project-files.ts';
import { ProjectIndex } from './project-index.ts';
import { ProjectStore, type ProjectLinks } from './project-store.ts';
import type { ProjectWriteIO } from './project-write.ts';
import { viewIconFileOf, viewIconsDirOf, type ViewIconSide } from './view-icons.ts';

/* A home the test made in the temp folder, which no checkout holds, without asking git. */
export const OUTSIDE_CHECKOUT: ScratchChatOptions = { insideCheckout: async () => false };

/*
 * Project writes in the same order, without a single fsync. Every write flushes several files, which the
 * Windows runner makes slow enough to time out a test that writes many times; durability has tests of its own.
 */
export const UNSYNCED_WRITE_IO: ProjectWriteIO = {
    write: (path, content, mode) => writeAtomic(path, content, mode),
    remove: (path) => rm(path, { force: true })
};

/* An index of no project, with no hidden agent; nothing reads the home, which only names where they would be kept. */
export function emptyIndex(): ProjectIndex {
    return new ProjectIndex(new HiddenAgentStore('/no-home'));
}

export function viewIconPathOf(documentPath: string, side: ViewIconSide, variant: ViewImageVariant): string {
    return join(viewIconsDirOf(documentPath, side), viewIconFileOf(variant));
}

export async function chatViewsOf(store: ProjectStore, projectId: string): Promise<ProjectChatView[]> {
    return (await store.read(projectId)).views.filter((view): view is ProjectChatView => view.kind === 'chat');
}

/*
 * What a project holds on disk, which is both its files put back together. A test asking what was
 * written means the document, not whichever of the two halves a field happened to land in.
 */
export async function documentOnDisk(folder: string, fallback = { name: 'repo', color: '#7c74ff' }): Promise<ProjectDocument> {
    const path = documentPathInFolder(folder);
    const read = migrateSharedFile(JSON.parse(await readFile(path, 'utf8')));
    if (!read) {
        throw new Error(`${path} does not parse as a project`);
    }
    const privateFile = await privateFileOnDisk(folder);
    const merged = mergeFiles(read.file, privateFile, fallback);
    return { version: PROJECT_VERSION, rev: privateFile.rev, ...merged.content, shared: merged.shared };
}

/* The views of the private file exactly as the bytes hold them, which is what a test about an entry
   of an unknown kind has to look at: the parsed shape wraps such an entry, the file never does. */
export async function rawPrivateViews(folder: string): Promise<Record<string, unknown>[]> {
    const file = JSON.parse(await readFile(privatePathOf(documentPathInFolder(folder)), 'utf8')) as { views: Record<string, unknown>[] };
    return file.views;
}

/* Puts a list of views in the private file, which is where a project that shared nothing keeps them. */
export async function setPrivateViews(folder: string, views: readonly unknown[]): Promise<void> {
    const path = privatePathOf(documentPathInFolder(folder));
    const file = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    const order = (views as { id: string }[]).map((view) => view.id);
    await writeFile(path, `${JSON.stringify({ ...file, views, order }, null, 2)}\n`);
}

export async function privateFileOnDisk(folder: string): Promise<ProjectPrivateFile> {
    const parsed = parsePrivateFile(await readFile(privatePathOf(documentPathInFolder(folder)), 'utf8'));
    if (parsed.kind !== 'ok') {
        throw new Error(`the private file of ${folder} does not parse`);
    }
    return parsed.document;
}

/*
 * The links of a store whose test reaches none of the services beside it: nothing is tracked, and no
 * session, launch, language server, record or view file follows the store. A test names what it reaches.
 */
export function projectLinks(links: Partial<ProjectLinks> = {}): ProjectLinks {
    return {
        tracked: async () => false,
        endSession: async () => undefined,
        personSaved: async () => undefined,
        launches: { opened: () => undefined, holdsChanged: () => undefined, running: () => 0, end: async () => 0 },
        language: { end: async () => undefined },
        provenance: { forget: async () => undefined },
        databases: { closeProject: () => undefined, forgetProject: async () => undefined },
        templates: { closeProject: () => undefined },
        bindings: { machineId: 'machine-a', started: async () => false },
        viewFiles: () => [],
        // A still clock, so a test never hears of a slow save it did not ask about.
        now: () => 0,
        ...links
    };
}

/* A project store with the drawings and diagrams of its views, all on one fake watch. */
export function viewFileStores(
    home: string,
    writeIO?: ProjectWriteIO
): { watch: FakeWatch; projects: ProjectStore; drawings: DrawingStore; diagrams: DiagramStore } {
    const watch = new FakeWatch();
    const projects = new ProjectStore(home, projectLinks({ viewFiles: () => [drawings, diagrams] }), projectOverlays(home), watch, writeIO);
    const drawings = new DrawingStore(projects, watch);
    const diagrams = new DiagramStore(projects, watch);

    return { watch, projects, drawings, diagrams };
}
