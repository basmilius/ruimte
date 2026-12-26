import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { assertShortcut, matchesExtensionShortcut } from '@/extensions/action-shortcuts';
import { wantsLoading } from '@/extensions/activation';
import type { LoadedExtension } from '@/extensions/host/client-api';
import { useInstalledExtensions } from '@/extensions/loader';
import { useContributions } from '@/state/extension-registry';
import { useToasts } from '@/state/toasts';
import { loadPoc } from '../../testing/poc';

let extension: LoadedExtension;

beforeAll(async () => {
    extension = await loadPoc('chat');
});
afterAll(() => extension.disposers.forEach((dispose) => dispose()));

describe('a shortcut', () => {
    test('needs a modifier, as every shortcut in Ruimte', () => {
        expect(() => assertShortcut('k')).toThrow('no modifier');
        expect(() => assertShortcut('shift+k')).toThrow('no modifier');
        expect(() => assertShortcut('mod+k')).not.toThrow();
    });

    test('matches only its own keys', () => {
        const press = { key: 'k', code: 'KeyK', metaKey: true, ctrlKey: false, shiftKey: false, altKey: true };

        expect(matchesExtensionShortcut('mod+alt+k', press, true)).toBe(true);
        expect(matchesExtensionShortcut('mod+k', press, true)).toBe(false);
        expect(matchesExtensionShortcut('mod+alt+k', press, false)).toBe(false);
        expect(matchesExtensionShortcut('mod+k', { ...press, altKey: false, ctrlKey: true }, true)).toBe(false);
    });

    test('goes by the key where Option or Shift changes what it types, and takes a named key in any case', () => {
        const held = { metaKey: true, ctrlKey: false, shiftKey: false, altKey: false };

        expect(matchesExtensionShortcut('mod+alt+k', { ...held, altKey: true, key: '˚', code: 'KeyK' }, true)).toBe(true);
        expect(matchesExtensionShortcut('mod+alt+u', { ...held, altKey: true, key: 'Dead', code: 'KeyU' }, true)).toBe(true);
        expect(matchesExtensionShortcut('mod+shift+1', { ...held, shiftKey: true, key: '!', code: 'Digit1' }, true)).toBe(true);
        expect(matchesExtensionShortcut('mod+enter', { ...held, key: 'Enter', code: 'Enter' }, true)).toBe(true);
        expect(matchesExtensionShortcut('mod+enter', { ...held, key: 'e', code: 'KeyE' }, true)).toBe(false);
    });
});

describe('activation', () => {
    test('loads with the app unless it names when', () => {
        expect(wantsLoading('acme.chat', undefined)).toBe(true);
        expect(wantsLoading('acme.chat', ['start'])).toBe(true);
        expect(wantsLoading('acme.chat', ['node:never-on-this-canvas'])).toBe(false);
    });
});

describe('settings in groups', () => {
    test('draws a titled card per group, and every key still reads by itself', async () => {
        const { SchemaSettings } = await import('@/extensions/SchemaSettings');
        const { mount } = await import('../../testing/dom');
        const page = mount();

        await page.render(<SchemaSettings id="poc.chat" />);

        const text = page.host.textContent ?? '';

        expect(text.indexOf('Greeting')).toBeLessThan(text.indexOf('Loud'));
        expect(text.indexOf('Loud')).toBeLessThan(text.indexOf('Style'));
        expect(text.indexOf('Style')).toBeLessThan(text.indexOf('Tone'));
        expect(useContributions.getState().extensionSchemas[0]?.groups.map((group) => group.title)).toEqual(['Greeting', 'Style']);
        await page.unmount();
    });

    test('says when the browser refused a setting, and keeps the switch where it was', async () => {
        const { SchemaSettings } = await import('@/extensions/SchemaSettings');
        const { clickOn, mount } = await import('../../testing/dom');
        const page = mount();
        const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
        // A browser whose storage is full, or turned off for the page.
        const full: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
            getItem: () => null,
            setItem: () => {
                throw new DOMException('The quota has been exceeded', 'QuotaExceededError');
            },
            removeItem: () => undefined
        };

        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: full });
        useInstalledExtensions.setState({ installed: [{ manifest: extension.manifest, base: '/', enabled: true, hasClient: true, dev: false }] });

        try {
            await page.render(<SchemaSettings id="poc.chat" />);
            await clickOn(page.host.querySelector('[role="switch"]'));

            expect(page.host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
            expect(useToasts.getState().toasts.map((toast) => [toast.title, toast.description])).toContainEqual(['POC chat could not save its data', 'Loud']);
        } finally {
            await page.unmount();

            if (before !== undefined) {
                Object.defineProperty(globalThis, 'localStorage', before);
            }
        }
    });
});
