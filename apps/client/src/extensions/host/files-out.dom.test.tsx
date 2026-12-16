import { afterEach, describe, expect, test } from 'bun:test';
import type { DesktopBridge } from '@/desktop/bridge';
import { copy, saveFile } from '@/extensions/host/files-out';

afterEach(() => {
    delete window.ruimteDesktop;
});

describe('a save of an extension', () => {
    test('answers the name the person chose in the app as a finished save, whichever slash its computer uses', async () => {
        const saved: unknown[] = [];

        window.ruimteDesktop = {
            saveFile: async (name: string, bytes: Uint8Array, mime: string) => {
                saved.push({ name, text: new TextDecoder().decode(bytes), mime });

                return 'C:\\Users\\me\\plan final.pdf';
            }
        } as unknown as DesktopBridge;

        expect(await saveFile({ name: 'report.pdf', data: 'PDF', mime: 'application/pdf' })).toEqual({ name: 'plan final.pdf', finished: true });
        expect(saved).toEqual([{ name: 'report.pdf', text: 'PDF', mime: 'application/pdf' }]);
    });

    test('refuses data that is no string or bytes as a mistake', async () => {
        await expect(saveFile({ name: 'report.pdf', data: [1, 2] as unknown as Uint8Array, mime: 'application/pdf' })).rejects.toThrow(TypeError);
    });
});

describe('a copy of an extension', () => {
    test('refuses an object with none of text, html and png as a mistake', async () => {
        await expect(copy({})).rejects.toThrow(TypeError);
        await expect(copy({ png: 'not bytes' as unknown as Uint8Array })).rejects.toThrow(TypeError);
    });
});
