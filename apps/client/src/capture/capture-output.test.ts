import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { fakeFiles } from '../../testing/fake-capture-files';
import {
    CAPTURE_PIECE_BYTES,
    CaptureWriteAbandoned,
    captureOutput,
    forgetWritten,
    keepScreenshot,
    ScreenshotNotKept,
    type ScreenshotDeps,
    rememberWritten,
    writeCaptureFile
} from './capture-output';

function bytesOf(length: number): Uint8Array {
    return Uint8Array.from({ length }, (_, index) => index % 251);
}

describe('writeCaptureFile', () => {
    test('writes in pieces of at most 1 MiB and returns the published path', async () => {
        const files = fakeFiles();
        const bytes = bytesOf(CAPTURE_PIECE_BYTES * 2 + 10);
        const path = await writeCaptureFile(files, 'Clip.mp4', 'video/mp4', bytes);

        expect(path).toBe('/Users/person/Downloads/Clip.mp4');
        expect(files.begun).toEqual([{ name: 'Clip.mp4', mime: 'video/mp4' }]);
        expect(files.pieces).toEqual([CAPTURE_PIECE_BYTES, CAPTURE_PIECE_BYTES, 10]);
        expect(files.written()).toEqual(bytes);
        expect(files.aborted).toEqual([]);
        expect(files.viewPieces).toBe(0);
    });

    test('aborts the write when a piece fails, so nothing is left under the name', async () => {
        const files = fakeFiles({ failWrite: 1 });
        await expect(writeCaptureFile(files, 'Clip.mp4', 'video/mp4', bytesOf(CAPTURE_PIECE_BYTES * 3))).rejects.toThrow('Disk full');
        expect(files.aborted).toEqual(['write-1']);
        expect(files.ended).toEqual([]);
    });

    test('gives up between pieces once the capture is no longer wanted', async () => {
        const files = fakeFiles();
        let wanted = true;

        const writing = writeCaptureFile(files, 'Clip.mp4', 'video/mp4', bytesOf(CAPTURE_PIECE_BYTES * 3), () => {
            const answer = wanted;
            wanted = false;

            return answer;
        });

        await expect(writing).rejects.toBeInstanceOf(CaptureWriteAbandoned);
        expect(files.pieces).toHaveLength(2);
        expect(files.aborted).toEqual(['write-1']);
    });
});

describe('keepScreenshot', () => {
    const at = new Date(2026, 11, 17, 14, 3, 22);
    let warn: ReturnType<typeof spyOn>;

    beforeEach(() => {
        warn = spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
    });

    function deps(bridge: Partial<DesktopBridge> | null, copy: 'works' | 'fails' | 'none' = 'works') {
        const copied: Blob[] = [];
        const saved: string[] = [];

        const value: ScreenshotDeps = {
            bridge: () => bridge as DesktopBridge | null,
            copyImage:
                copy === 'none'
                    ? null
                    : async (png) => {
                          const blob = await png;

                          if (copy === 'fails') {
                              throw new Error('Document is not focused');
                          }

                          copied.push(blob);
                      },
            saveBlob: async (_blob, name) => {
                saved.push(name);
            }
        };

        return { value, copied, saved };
    }

    test('copies the screenshot as an image and writes it into Downloads', async () => {
        const files = fakeFiles();
        const { value, copied } = deps({ captureFiles: files });
        const kept = await keepScreenshot(Promise.resolve(bytesOf(100)), 'Canvas', at, value);

        expect(kept).toEqual({ path: '/Users/person/Downloads/Canvas 2026-12-17 at 14.03.22.png', copied: true, saveFailed: false });
        expect(files.begun).toEqual([{ name: 'Canvas 2026-12-17 at 14.03.22.png', mime: 'image/png' }]);
        expect(copied[0]?.type).toBe('image/png');
        expect(copied[0]?.size).toBe(100);
    });

    test('says copied only when the clipboard took it', async () => {
        const { value } = deps({ captureFiles: fakeFiles() }, 'fails');
        expect(await keepScreenshot(Promise.resolve(bytesOf(10)), 'Canvas', at, value)).toMatchObject({ copied: false, saveFailed: false });
    });

    test('on an older desktop only copies and saves the old way', async () => {
        const { value, saved } = deps({});
        const kept = await keepScreenshot(Promise.resolve(bytesOf(10)), 'Canvas', at, value);
        expect(kept).toEqual({ path: null, copied: true, saveFailed: false });
        expect(saved).toEqual(['Canvas 2026-12-17 at 14.03.22.png']);
    });

    test('keeps the copy when Downloads cannot be written', async () => {
        const { value } = deps({ captureFiles: fakeFiles({ failBegin: true }) });
        expect(await keepScreenshot(Promise.resolve(bytesOf(10)), 'Canvas', at, value)).toEqual({ path: null, copied: true, saveFailed: true });
    });

    test('fails without a screenshot, and copies and saves nothing', async () => {
        const files = fakeFiles();
        const { value, copied } = deps({ captureFiles: files });
        await expect(keepScreenshot(Promise.resolve(null), 'Canvas', at, value)).rejects.toThrow('No screenshot was taken');
        expect(copied).toEqual([]);
        expect(files.begun).toEqual([]);
    });
});

describe('captureOutput', () => {
    const at = new Date(2026, 11, 17, 14, 3, 22);
    const png = new Uint8Array([137, 80, 78, 71]);
    let warn: ReturnType<typeof spyOn>;

    beforeEach(() => {
        warn = spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
        forgetWritten();
    });

    function output(bridge: Partial<DesktopBridge>, copy: 'works' | 'fails' = 'works') {
        const copies: Blob[] = [];
        const saveFiles: { name: string; bytes: Uint8Array; mime: string }[] = [];

        const full = {
            ...bridge,
            saveFile: async (name: string, bytes: Uint8Array, mime: string) => {
                saveFiles.push({ name, bytes, mime });

                return `/Users/person/Desktop/${name}`;
            }
        } as DesktopBridge;

        const value = captureOutput(
            {
                bridge: () => full,
                copyImage: async (blob) => {
                    if (copy === 'fails') {
                        throw new Error('No clipboard');
                    }

                    copies.push(await blob);
                },
                saveBlob: async () => undefined
            },
            () => at
        );

        return { value, copies, saveFiles };
    }

    test('saves into Downloads, copies only when asked, and says copied only once the clipboard took it', async () => {
        const files = fakeFiles();
        const run = output({ captureFiles: files });
        expect(await run.value.saveScreenshot(png, 'Plan', true)).toEqual({ path: '/Users/person/Downloads/Plan 2026-12-17 at 14.03.22.png', copied: true });
        expect(run.copies).toHaveLength(1);

        expect(await run.value.saveScreenshot(png, 'Plan', false)).toMatchObject({ copied: false });
        expect(run.copies).toHaveLength(1);
    });

    test('says a screenshot is only on the clipboard when the file could not be saved, and Save as still has it', async () => {
        const run = output({ captureFiles: fakeFiles({ failBegin: true }) });
        const saved = await run.value.saveScreenshot(png, 'Plan', true);
        expect(saved).toMatchObject({ copied: true, saveFailed: true });

        await run.value.saveAs!(saved);
        expect(run.saveFiles).toHaveLength(1);
    });

    test('Save as has a screenshot a desktop without captureFiles saved the old way', async () => {
        const run = output({});
        const saved = await run.value.saveScreenshot(png, 'Plan', false);
        await run.value.saveAs!(saved);
        expect(run.saveFiles).toEqual([{ name: 'Plan 2026-12-17 at 14.03.22.png', bytes: png, mime: 'image/png' }]);
    });

    test('fails a screenshot that was neither saved nor copied', async () => {
        const run = output({ captureFiles: fakeFiles({ failBegin: true }) }, 'fails');
        await expect(run.value.saveScreenshot(png, 'Plan', true)).rejects.toBeInstanceOf(ScreenshotNotKept);
    });

    test('Save as writes the last capture again through the save dialog, and only that one', async () => {
        const run = output({ captureFiles: fakeFiles() });
        const saved = await run.value.saveScreenshot(png, 'Plan', false);
        await run.value.saveAs!(saved);
        expect(run.saveFiles).toEqual([{ name: 'Plan 2026-12-17 at 14.03.22.png', bytes: png, mime: 'image/png' }]);

        rememberWritten('/Users/person/Downloads/Clip.mp4', new Uint8Array([1]), 'video/mp4');
        await expect(run.value.saveAs!(saved)).rejects.toThrow('capture-not-held');
    });
});
