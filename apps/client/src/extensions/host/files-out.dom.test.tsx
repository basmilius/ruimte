import { afterEach, describe, expect, jest, spyOn, test } from 'bun:test';
import type { DesktopBridge } from '@/desktop/bridge';
import { copy, pickFile, saveFile } from '@/extensions/host/files-out';

afterEach(() => {
    delete window.ruimteDesktop;
    jest.useRealTimers();
    jest.restoreAllMocks();
});

/* The input the picker opens from, caught as it is made, since a page in a test opens no picker. */
function catchPicker(): { input: () => HTMLInputElement } {
    const create = document.createElement.bind(document);
    const clicks = spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    let made: HTMLInputElement | null = null;

    spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const element = create(tag);

        if (element instanceof HTMLInputElement) {
            made = element;
        }

        return element;
    }) as typeof document.createElement);

    return {
        input: () => {
            if (made === null || clicks.mock.calls.length === 0) {
                throw new Error('No picker opened');
            }

            return made;
        }
    };
}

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

describe('a pick of an extension', () => {
    test('answers null once the window has its focus back and no file came', async () => {
        jest.useFakeTimers();
        catchPicker();

        const picked = pickFile();

        window.dispatchEvent(new Event('focus'));
        jest.advanceTimersByTime(1000);

        expect(await picked).toBeNull();
    });

    test('answers the file a person chose after the window had its focus back', async () => {
        jest.useFakeTimers();

        const picker = catchPicker();
        const picked = pickFile();
        const input = picker.input();

        window.dispatchEvent(new Event('focus'));
        Object.defineProperty(input, 'files', { value: [new File(['Hi'], 'notes.txt')] });
        input.dispatchEvent(new Event('change'));
        jest.advanceTimersByTime(1000);

        expect(await picked).toEqual({ name: 'notes.txt', bytes: new TextEncoder().encode('Hi') });
    });

    test('refuses at once where no click or key press came just before, as no picker opens then', async () => {
        const picker = catchPicker();
        const own = Object.getOwnPropertyDescriptor(navigator, 'userActivation');

        Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: false, hasBeenActive: true } });

        try {
            await expect(pickFile()).rejects.toMatchObject({ code: 'refused' });
            expect(picker.input).toThrow('No picker opened');
        } finally {
            if (own === undefined) {
                delete (navigator as { userActivation?: unknown }).userActivation;
            } else {
                Object.defineProperty(navigator, 'userActivation', own);
            }
        }
    });
});

describe('a copy of an extension', () => {
    test('refuses an object with none of text, html and png as a mistake', async () => {
        await expect(copy({})).rejects.toThrow(TypeError);
        await expect(copy({ png: 'not bytes' as unknown as Uint8Array })).rejects.toThrow(TypeError);
    });
});
