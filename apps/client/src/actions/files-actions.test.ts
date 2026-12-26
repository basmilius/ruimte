import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FileLocation, FsEntry, RequestMap, RequestType } from '@ruimte/contracts';
import { PERSON_ACTION_CALL, VOICE_ACTION_CALL } from '@/action-port/perform';
import { useDocument } from '@/state/document';
import { TransportError } from '@/transport-api/transport';
import { completed } from './action-support';
import { createClientActionRegistry } from './client-actions';
import type { FilesMachine } from './files-actions';

type Answers = { [Type in RequestType]?: (payload: RequestMap[Type]['payload']) => RequestMap[Type]['result'] };

function entry(name: string): FsEntry {
    return { name, path: `/repo/${name}`, kind: 'file', size: 1, mtime: 0, hidden: false, ignored: false };
}

/* A machine with a project in /repo: what it was asked, what the preview has open and what was copied. */
function fakes(answers: Answers = {}, overrides: Partial<FilesMachine> = {}) {
    const asked: { type: string; payload: unknown }[] = [];
    const open = new Map<string, FileLocation>();
    const copied: string[] = [];
    const revealed: string[] = [];
    const forgotten: string[] = [];
    const moved: Array<[string, string]> = [];
    const machine: Partial<FilesMachine> = {
        transport: () =>
            ({
                request: async (type: RequestType, payload: unknown) => {
                    asked.push({ type, payload });
                    const answer = answers[type] as ((payload: unknown) => unknown) | undefined;
                    if (!answer) {
                        throw new Error(`No answer for ${type}`);
                    }
                    return answer(payload);
                }
            }) as never,
        folder: () => '/repo',
        writeText: async (text) => void copied.push(text),
        isOpen: (path) => open.has(path),
        open: (location) => void open.set(location.path, location),
        endpointId: () => 'local',
        close: (path) => void open.delete(path),
        forget: (path) => void forgotten.push(path),
        move: async (from, to) => void moved.push([from, to]),
        reveal: (path) => void revealed.push(path),
        ...overrides
    };
    return { asked, open, copied, revealed, forgotten, moved, registry: createClientActionRegistry(useDocument, { files: machine }) };
}

beforeEach(() => {
    useDocument.getState().load({ version: 3, rev: 1, name: 'Atlas', color: '#000', views: [] }, null);
});

afterEach(() => {
    useDocument.getState().load(null, null);
});

describe('file actions', () => {
    test('Voice stays inside the project folder; a person names any file a node can show', async () => {
        const { registry, asked } = fakes({ 'fs.read': () => ({ kind: 'text', text: 'secret', encoding: 'utf-8', size: 6, mtime: 0 }) });
        for (const path of ['/etc/hosts', '../elsewhere/a.ts', '/repo/../etc/hosts', '/repo-old/a.ts']) {
            expect(await registry.execute('file.read', { path, fromLine: null, lines: null }, VOICE_ACTION_CALL)).toMatchObject({
                status: 'failed',
                error: { code: 'outside-project' }
            });
        }
        expect(asked).toEqual([]);
        completed(await registry.execute('file.read', { path: '/etc/hosts', fromLine: null, lines: null }, PERSON_ACTION_CALL));
        expect(asked).toEqual([{ type: 'fs.read', payload: { path: '/etc/hosts' } }]);
    });

    test('a read hands over the lines asked for and says what is left', async () => {
        const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n');
        const { registry } = fakes({ 'fs.read': () => ({ kind: 'text', text, encoding: 'utf-8', size: text.length, mtime: 0 }) });
        const read = completed(await registry.execute('file.read', { path: 'src/a.ts', fromLine: 3, lines: 2 }, VOICE_ACTION_CALL));
        expect(read.output).toMatchObject({ path: '/repo/src/a.ts', text: 'line 3\nline 4', fromLine: 3, toLine: 4, totalLines: 10, truncated: true });
        const binary = fakes({ 'fs.read': () => ({ kind: 'binary', mime: 'image/png', size: 9, mtime: 0 }) });
        expect(
            completed(await binary.registry.execute('file.read', { path: 'logo.png', fromLine: null, lines: null }, VOICE_ACTION_CALL)).output
        ).toMatchObject({
            kind: 'binary',
            text: null
        });
    });

    test('a read over the character limit ends on a whole line, unless its first line is over it alone', async () => {
        const reading = (text: string) => fakes({ 'fs.read': () => ({ kind: 'text', text, encoding: 'utf-8', size: text.length, mtime: 0 }) }).registry;
        const input = { path: 'src/a.ts', fromLine: null, lines: null };
        const lines = Array.from({ length: 400 }, () => 'x'.repeat(150));
        const read = completed(await reading(lines.join('\n')).execute('file.read', input, VOICE_ACTION_CALL)).output;
        expect(read).toMatchObject({ toLine: 264, totalLines: 400, truncated: true });
        expect(read.text).toBe(lines.slice(0, 264).join('\n'));
        const long = completed(await reading(`${'x'.repeat(50_000)}\nend`).execute('file.read', input, VOICE_ACTION_CALL)).output;
        expect(long).toMatchObject({ toLine: 1, totalLines: 2, truncated: true });
        expect(long.text).toHaveLength(40_000);
    });

    test('searches run in the project folder, with a small default for Voice and the panel’s own limit for a person', async () => {
        const { registry, asked } = fakes({
            'fs.search': () => ({ files: ['src/a.ts'], truncated: false }),
            'fs.grep': () => ({ matches: [], files: 0, truncated: false })
        });
        completed(await registry.execute('file.search', { query: 'a.ts', limit: null }, VOICE_ACTION_CALL));
        completed(await registry.execute('file.search', { query: '', limit: 200 }, PERSON_ACTION_CALL));
        completed(await registry.execute('file.grep', { query: 'TODO', regex: false, caseSensitive: true, wholeWord: false, limit: null }, VOICE_ACTION_CALL));
        expect(asked.map((ask) => ask.payload)).toEqual([
            { cwd: '/repo', query: 'a.ts', limit: 50 },
            { cwd: '/repo', query: '', limit: 200 },
            { cwd: '/repo', query: 'TODO', regex: false, caseSensitive: true, wholeWord: false, limit: 50 }
        ]);
        expect(await registry.execute('file.search', { query: 'a', limit: 10 }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'forbidden-field' } });
    });

    test('a folder lists whole for a person and cut short for Voice', async () => {
        const entries = Array.from({ length: 250 }, (_, i) => entry(`f${i}`));
        const { registry } = fakes({ 'fs.list': ({ path }) => ({ path, entries, truncated: false }) });
        expect(completed(await registry.execute('file.list', { path: null, hidden: true }, PERSON_ACTION_CALL)).output.entries).toHaveLength(250);
        const cut = completed(await registry.execute('file.list', { path: null, hidden: false }, VOICE_ACTION_CALL)).output;
        expect(cut).toMatchObject({ path: '/repo', truncated: true });
        expect(cut.entries).toHaveLength(200);
    });

    test('a preview opens at a line, and undo closes only a tab it opened', async () => {
        const { registry, open } = fakes();
        const opened = completed(await registry.execute('file.preview', { path: 'src/a.ts', line: 12 }, VOICE_ACTION_CALL));
        expect(opened.output).toEqual({ path: '/repo/src/a.ts', file: 'a.ts', opened: true });
        expect(open.get('/repo/src/a.ts')).toMatchObject({ path: '/repo/src/a.ts', line: 12 });
        const again = completed(await registry.execute('file.preview', { path: 'src/a.ts', line: null }, VOICE_ACTION_CALL));
        expect(again.undoToken).toBeUndefined();
        await registry.undo(opened.undoToken!, VOICE_ACTION_CALL);
        expect(open.size).toBe(0);
    });

    test('preview validates ranges and refuses another machine before opening the same path', async () => {
        const { registry, open } = fakes();
        const input = { path: '/repo/a file.ts', line: 12, column: 4, endLine: 16, endpointId: 'local' };
        completed(await registry.execute('file.preview', input, PERSON_ACTION_CALL));
        expect(open.get(input.path)).toEqual({ path: input.path, line: 12, column: 4, endLine: 16 });
        open.clear();
        expect(await registry.execute('file.preview', { ...input, endpointId: 'remote' }, PERSON_ACTION_CALL)).toMatchObject({
            error: { code: 'wrong-machine' }
        });
        expect((await registry.execute('file.preview', { ...input, endLine: 3 }, PERSON_ACTION_CALL)).status).toBe('failed');
        expect((await registry.execute('file.preview', { ...input, line: null }, PERSON_ACTION_CALL)).status).toBe('failed');
        expect(open.size).toBe(0);
    });

    test('preview undo cannot close the same path on a different machine', async () => {
        let owner = 'local';
        const { registry, open } = fakes({}, { endpointId: () => owner });
        const result = completed(await registry.execute('file.preview', { path: '/repo/a.ts', line: 1, endpointId: owner }, PERSON_ACTION_CALL));
        owner = 'remote';
        await registry.undo(result.undoToken!, PERSON_ACTION_CALL);
        expect(open.has('/repo/a.ts')).toBe(true);
    });

    test('the files panel only reveals what it lists; a path is copied whole or relative', async () => {
        const { registry, revealed, copied } = fakes();
        completed(await registry.execute('file.reveal', { path: 'src' }, VOICE_ACTION_CALL));
        expect(await registry.execute('file.reveal', { path: '/tmp/x' }, PERSON_ACTION_CALL)).toMatchObject({ error: { code: 'outside-folder' } });
        expect(revealed).toEqual(['/repo/src']);
        completed(await registry.execute('file.copyPath', { path: '/repo/src/a.ts', relative: true }, VOICE_ACTION_CALL));
        completed(await registry.execute('file.copyPath', { path: 'src/a.ts', relative: false }, PERSON_ACTION_CALL));
        expect(copied).toEqual(['src/a.ts', '/repo/src/a.ts']);
    });

    test('files are copied once each, a folder standing for what is selected inside it', async () => {
        const copiedFiles: string[][] = [];
        const { registry } = fakes({}, { copyFiles: async (paths) => void copiedFiles.push(paths) });
        const copied = completed(await registry.execute('file.copy', { paths: ['src/a.ts', 'src', '/repo/src', 'docs/b.md'] }, PERSON_ACTION_CALL));
        expect(copied.output).toEqual({ paths: ['/repo/src', '/repo/docs/b.md'] });
        expect(copiedFiles).toEqual([['/repo/src', '/repo/docs/b.md']]);
        expect(await registry.execute('file.copy', { paths: ['/etc/hosts'] }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'outside-project' } });
    });

    test('only a person deletes, by asking the machine and then forgetting the tabs of what is gone', async () => {
        const { registry, asked, forgotten } = fakes({ 'fs.delete': () => ({}) });
        expect(await registry.execute('file.delete', { paths: ['src/a.ts'] }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'forbidden-action' } });
        expect(asked).toEqual([]);
        completed(await registry.execute('file.delete', { paths: ['src/a.ts', 'src', 'src', 'docs/b.md'] }, PERSON_ACTION_CALL));
        expect(asked).toEqual([
            { type: 'fs.delete', payload: { path: '/repo/src' } },
            { type: 'fs.delete', payload: { path: '/repo/docs/b.md' } }
        ]);
        expect(forgotten).toEqual(['/repo/src', '/repo/docs/b.md']);
    });

    test('only a person renames or moves, by the absolute paths, and a refusal of the machine comes back as one', async () => {
        const { registry, moved } = fakes();
        expect(await registry.execute('file.rename', { path: 'src/a.ts', to: 'src/b.ts' }, VOICE_ACTION_CALL)).toMatchObject({
            error: { code: 'forbidden-action' }
        });
        expect(moved).toEqual([]);
        completed(await registry.execute('file.rename', { path: 'src/a.ts', to: 'lib/a.ts' }, PERSON_ACTION_CALL));
        expect(moved).toEqual([['/repo/src/a.ts', '/repo/lib/a.ts']]);
        const refusing = fakes(
            {},
            {
                move: async () => {
                    throw new TransportError('exists', 'That name is taken');
                }
            }
        );
        expect(await refusing.registry.execute('file.rename', { path: 'a', to: 'b' }, PERSON_ACTION_CALL)).toMatchObject({ error: { code: 'exists' } });
    });

    test('only a person creates, by asking the machine for the absolute path', async () => {
        const { registry, asked } = fakes({ 'fs.create': () => ({ size: 0, mtime: 1 }) });
        const input = { path: 'src/new/a.ts', kind: 'file', text: null } as const;
        expect(await registry.execute('file.create', input, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'forbidden-action' } });
        expect(asked).toEqual([]);
        const created = completed(await registry.execute('file.create', input, PERSON_ACTION_CALL));
        completed(await registry.execute('file.create', { path: 'docs', kind: 'directory', text: null }, PERSON_ACTION_CALL));
        expect(created.output).toEqual({ path: '/repo/src/new/a.ts', kind: 'file' });
        expect(asked).toEqual([
            { type: 'fs.create', payload: { path: '/repo/src/new/a.ts', kind: 'file' } },
            { type: 'fs.create', payload: { path: '/repo/docs', kind: 'directory' } }
        ]);
    });

    test('a machine that is not connected is said so', async () => {
        const { registry } = fakes({}, { transport: () => null });
        expect(await registry.execute('file.search', { query: 'a', limit: null }, VOICE_ACTION_CALL)).toMatchObject({ error: { code: 'no-machine' } });
    });
});
