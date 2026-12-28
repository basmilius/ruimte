import { describe, expect, test } from 'bun:test';
import type { FsReadText } from '@ruimte/contracts';
import { CodeFile } from '@/files/CodeFile';
import { HtmlFile } from '@/files/HtmlFile';
import { ImageFile } from '@/files/ImageFile';
import { MarkdownFile } from '@/files/MarkdownFile';
import { PatchFileSlot } from '@/files/patch-file-lazy';
import { renderFile } from '@/files/renderers';
import { SvgFile } from '@/files/SvgFile';

const READ = { kind: 'text', text: '', size: 0, mtime: 0, encoding: 'utf-8', language: 'diff' } as unknown as FsReadText;

function drawnBy(name: string): unknown {
    return renderFile({ path: `/p/${name}`, name, read: READ }).type;
}

describe('which view draws a text file', () => {
    test('a .patch or .diff file mounts the patch mode', () => {
        expect(drawnBy('fix.patch')).toBe(PatchFileSlot);
        expect(drawnBy('FIX.DIFF')).toBe(PatchFileSlot);
    });

    test('other files keep the view they had', () => {
        expect(drawnBy('notes.md')).toBe(MarkdownFile);
        expect(drawnBy('index.html')).toBe(HtmlFile);
        expect(drawnBy('main.ts')).toBe(CodeFile);
        expect(drawnBy('patch')).toBe(CodeFile);
        expect(drawnBy('a.patch.bak')).toBe(CodeFile);
    });
});

describe('which view draws an image', () => {
    const drawnAs = (mime: string): unknown => renderFile({ path: '/p/logo', name: 'logo', read: { kind: 'binary', mime, size: 1, mtime: 0 } }).type;

    test('an SVG gets the view with its source beside the picture, any other image the picture alone', () => {
        expect(drawnAs('image/svg+xml')).toBe(SvgFile);
        expect(drawnAs('image/png')).toBe(ImageFile);
    });
});
