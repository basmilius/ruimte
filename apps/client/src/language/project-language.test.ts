import { describe, expect, test } from 'bun:test';
import { settle } from '@adecore/editor-react/testing';
import { FakeEditorEngine } from '@adecore/editor/fake';
import { FakeLanguageTransport, readOnlyFiles } from './fake-daemon';
import { acquireProject, RuimteProject } from './ruimte-project';

const folder = '/work/app';
const uri = 'file:///work/app/src/a.ts';

describe('one editor', () => {
    test('opens its document with its text and sends each edit as a range against the version it leaves', async () => {
        const transport = new FakeLanguageTransport();
        const language = new RuimteProject(transport, 'p1', folder, readOnlyFiles()).language;
        const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: 'let a = 1;\nlet b = 2;', theme: 'light' });
        const handle = language.acquire(uri, 'typescript', editor);
        await handle.ready;
        editor.type('let a = 1;\nlet b = 22;');
        editor.type('let a = 1;\nlet b = 223;');
        await settle();
        expect(transport.callsOf('language.document.open')).toHaveLength(1);
        expect(transport.callsOf('language.document.change').map((call) => (call.payload as { baseVersion: number }).baseVersion)).toEqual([1, 2]);
        expect(transport.documents.get('src/a.ts')).toMatchObject({ text: 'let a = 1;\nlet b = 223;', version: 3 });
        expect(transport.callsOf('language.document.change')[0]!.payload).toMatchObject({
            changes: [{ range: { start: { line: 1, character: 9 }, end: { line: 1, character: 9 } }, text: '2' }]
        });
    });
});

describe('acquireProject', () => {
    test('is one per project on a machine and ends with its last release', async () => {
        const transport = new FakeLanguageTransport();
        const first = acquireProject(transport, 'p1', folder, readOnlyFiles());
        const second = acquireProject(transport, 'p1', folder, readOnlyFiles());
        expect(second.project).toBe(first.project);
        const partitions = [
            acquireProject(new FakeLanguageTransport(), 'p1', folder, readOnlyFiles()),
            acquireProject(transport, 'p2', folder, readOnlyFiles()),
            acquireProject(transport, 'p1', '/work/other', readOnlyFiles())
        ];
        expect(new Set([first.project, ...partitions.map((entry) => entry.project)]).size).toBe(4);
        first.release();
        const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: 'still held', theme: 'light' });
        const document = second.project.language.acquire(uri, 'typescript', editor);
        await document.ready;
        editor.type('still usable');
        await settle();
        expect(transport.documents.get('src/a.ts')?.text).toBe('still usable');
        document.release();
        second.release();
        const replacement = acquireProject(transport, 'p1', folder, readOnlyFiles());
        expect(replacement.project).not.toBe(first.project);
        replacement.release();
        for (const entry of partitions) {
            entry.release();
        }
    });
});
