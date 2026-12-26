import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { defineBuiltIn } from '@/extensions/built-ins';
import {
    activeExtensionTheme,
    applyStoredExtensionTheme,
    chooseExtensionTheme,
    EXTENSION_THEME_STORAGE_KEY,
    listExtensionThemes,
    refreshExtensionTheme,
    type ThemeChoice
} from '@/extensions/themes';
import { AppearancePane } from '@/settings/panes/AppearancePane';
import { startSharedStorage } from '@/shared-storage';
import { useContributions } from '@/state/extension-registry';
import { useSettings } from '@/state/settings';
import { mount } from '../../testing/dom';

const CHOICE: ThemeChoice = {
    key: 'acme.midnight/themes/midnight.json',
    extensionId: 'acme.midnight',
    path: 'themes/midnight.json',
    name: 'Midnight',
    theme: { name: 'Midnight', side: 'dark', thumbnail: 'themes/midnight.png', tokens: { '--surface': '#000' } },
    cssUrl: null,
    thumbnailUrl: '/themes/midnight.png'
};

function themeText(): string | null {
    return document.getElementById('ruimte-extension-theme')?.textContent ?? null;
}

describe('an extension theme', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => chooseExtensionTheme(null));

    test('writes its tokens under its side, and comes back on the next start', () => {
        chooseExtensionTheme(CHOICE);

        expect(themeText()).toContain(`[data-theme='dark'][data-theme] { --surface: #000; }`);

        document.getElementById('ruimte-extension-theme')?.remove();
        applyStoredExtensionTheme();

        expect(themeText()).toContain('--surface: #000');
    });

    test('follows a theme another window chose or took off, without writing it back', () => {
        const listeners = new Set<(event: StorageEvent) => void>();
        const otherWindows = {
            addEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.add(listener),
            removeEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.delete(listener)
        };
        const announce = () => listeners.forEach((listener) => listener({ key: EXTENSION_THEME_STORAGE_KEY } as StorageEvent));
        const stop = startSharedStorage(otherWindows as unknown as Window);

        try {
            const stored = JSON.stringify({ key: CHOICE.key, tokens: `[data-theme='dark'][data-theme] { --surface: #000; }`, cssUrl: null });
            localStorage.setItem(EXTENSION_THEME_STORAGE_KEY, stored);
            announce();

            expect(themeText()).toContain('--surface: #000');
            expect(activeExtensionTheme()).toBe(CHOICE.key);
            expect(localStorage.getItem(EXTENSION_THEME_STORAGE_KEY)).toBe(stored);

            localStorage.removeItem(EXTENSION_THEME_STORAGE_KEY);
            announce();

            expect(themeText()).toBeNull();
            expect(localStorage.getItem(EXTENSION_THEME_STORAGE_KEY)).toBeNull();
        } finally {
            stop();
        }
    });

    test('stays ahead of the palette, so a person keeps their accent', () => {
        const palette = document.createElement('style');

        palette.id = 'ruimte-palette';
        document.head.append(palette);
        chooseExtensionTheme(CHOICE);

        const theme = document.getElementById('ruimte-extension-theme') as HTMLElement;

        expect(theme.compareDocumentPosition(palette) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        palette.remove();
    });

    test('keeps the palette at its default while it is on, and gives back the chosen one after', async () => {
        useSettings.getState().update({ palette: 'stone' });
        const palette = () => document.getElementById('ruimte-palette')?.textContent ?? '';
        const withStone = palette();

        chooseExtensionTheme(CHOICE);

        expect(palette()).not.toBe(withStone);

        const page = mount();

        await page.render(<AppearancePane />);

        expect(page.host.textContent).toContain('Accent');
        expect(page.host.textContent).not.toContain('Palette');
        await page.unmount();

        chooseExtensionTheme(null);

        expect(palette()).toBe(withStone);
        useSettings.getState().update({ palette: 'default' });
    });

    test('stops painting while its extension is off, and stays chosen', async () => {
        const installed = {
            manifest: { id: 'acme.midnight', name: 'Midnight', version: '0.1.0', api: 1 },
            base: '/',
            enabled: false,
            hasClient: false,
            dev: false
        };

        chooseExtensionTheme(CHOICE);

        await refreshExtensionTheme([installed]);

        expect(themeText()).toBeNull();
        expect(activeExtensionTheme()).toBe(CHOICE.key);
    });

    for (const chosenIn of ['this window', 'another window'] as const) {
        test(`a refresh that waited on the theme files never undoes a theme chosen meanwhile in ${chosenIn}`, async () => {
            const installed = {
                manifest: { id: 'acme.midnight', name: 'Midnight', version: '0.1.0', api: 1, themes: ['themes/midnight.json'] },
                base: '/__extensions/acme.midnight/x/',
                enabled: true,
                hasClient: false,
                dev: false
            };
            const previousFetch = globalThis.fetch;
            let answer: (response: Response) => void = () => undefined;
            globalThis.fetch = (() => new Promise<Response>((resolve) => (answer = resolve))) as unknown as typeof fetch;

            try {
                chooseExtensionTheme(CHOICE);
                const refreshing = refreshExtensionTheme([installed]);

                if (chosenIn === 'this window') {
                    chooseExtensionTheme(null);
                } else {
                    localStorage.removeItem(EXTENSION_THEME_STORAGE_KEY);
                    applyStoredExtensionTheme();
                }

                answer(new Response(JSON.stringify({ ...CHOICE.theme, tokens: { '--surface': '#111' } })));
                await refreshing;

                expect(activeExtensionTheme()).toBeNull();
                expect(themeText()).toBeNull();
            } finally {
                globalThis.fetch = previousFetch;
            }
        });
    }

    test('goes away with its extension', async () => {
        chooseExtensionTheme(CHOICE);

        await refreshExtensionTheme([]);

        expect(themeText()).toBeNull();
        expect(activeExtensionTheme()).toBeNull();
    });
});

describe("a built-in's theme", () => {
    const DUSK_KEY = 'acme.dusk/themes/dusk.json';
    let takeBuiltInOut = (): void => {};

    async function dusk(): Promise<ThemeChoice> {
        const choice = (await listExtensionThemes([])).find((each) => each.key === DUSK_KEY);

        if (choice === undefined) {
            throw new Error('Dusk is not offered');
        }

        return choice;
    }

    function turnDusk(enabled: boolean): void {
        useContributions
            .getState()
            .builtIns.find((entry) => entry.id === 'acme.dusk')
            ?.setEnabled(enabled);
    }

    beforeEach(() => {
        localStorage.clear();
        takeBuiltInOut = defineBuiltIn({
            manifest: { id: 'acme.dusk', name: 'Dusk', version: '1.0.0', api: 1, themes: ['themes/dusk.json'] },
            themes: [
                {
                    path: 'themes/dusk.json',
                    theme: { name: 'Dusk', side: 'dark', thumbnail: 'themes/dusk.svg', tokens: { '--surface': '#010101' } },
                    thumbnailUrl: 'data:,'
                }
            ]
        });
    });

    afterEach(() => {
        chooseExtensionTheme(null);
        takeBuiltInOut();
    });

    test('is offered with no extension installed, and stays chosen through a refresh', async () => {
        chooseExtensionTheme(await dusk());
        await refreshExtensionTheme([]);

        expect(themeText()).toContain('--surface: #010101');
        expect(activeExtensionTheme()).toBe(DUSK_KEY);
    });

    test('leaves the page while its built-in is off, and comes back with it', async () => {
        chooseExtensionTheme(await dusk());
        turnDusk(false);

        expect(themeText()).toBeNull();
        expect(activeExtensionTheme()).toBe(DUSK_KEY);

        turnDusk(true);

        expect(themeText()).toContain('--surface: #010101');
    });
});

describe('Umbra', () => {
    afterEach(() => chooseExtensionTheme(null));

    test('stays chosen from before its theme became a file of its pack', async () => {
        localStorage.setItem(EXTENSION_THEME_STORAGE_KEY, JSON.stringify({ key: 'ruimte.umbra/umbra', tokens: '', cssUrl: null }));
        await refreshExtensionTheme([]);

        expect(activeExtensionTheme()).toBe('ruimte.umbra/themes/umbra.json');
        expect(themeText()).toContain('--surface: #08080a');
    });
});
