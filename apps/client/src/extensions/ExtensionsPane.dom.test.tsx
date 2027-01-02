import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import i18next from 'i18next';
import { act } from 'react';
import { BUILT_INS_DISABLED_KEY, defineBuiltIn } from '@/extensions/built-ins';
import { ExtensionsPane } from '@/extensions/ExtensionsPane';
import { useInstalledExtensions } from '@/extensions/loader';
import { contribute } from '@/state/extension-registry';
import { useToasts } from '@/state/toasts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';

function installed(id: string, name: string, dev: boolean): InstalledClientExtension {
    return { manifest: { id, name, version: '1.0.0', api: '1.0', publisher: 'Acme' }, base: `/__extensions/${id}/x/`, enabled: true, hasClient: false, dev };
}

const INSTALLED = [installed('acme.store', 'From the store', false), installed('acme.dev', 'Being built', true), installed('poc.probe', 'Probe', true)];
// As the machine tells it: the manifest of `acme.dev` could say anything and stays a dev link.
const PROVENANCE = { 'acme.store': 'installed', 'acme.dev': 'dev-link', 'poc.probe': 'development' } as const;

function buttonNamed(root: ParentNode, name: string): HTMLButtonElement | undefined {
    return [...root.querySelectorAll('button')].find((button) => button.textContent === name);
}

/* Opens the pack in "Install from disk" and returns the packs that reached the desktop's install. */
async function previewPack(manifest: Record<string, unknown>): Promise<Uint8Array[]> {
    const installs: Uint8Array[] = [];

    windowWithBridge.ruimteDesktop = {
        extensions: {
            list: async () => INSTALLED,
            install: async (bytes: Uint8Array) => void installs.push(bytes)
        }
    };
    await chooseFile(manifest);
    await until(() => mounted.host.textContent?.includes(String(manifest.version)) ?? false);

    return installs;
}

let mounted: Mounted;
const windowWithBridge = window as unknown as { ruimteDesktop?: unknown };
const before = windowWithBridge.ruimteDesktop;

beforeEach(() => {
    mounted = mount();
    windowWithBridge.ruimteDesktop = { extensions: { list: async () => INSTALLED } };
    useInstalledExtensions.setState({ installed: INSTALLED, failures: {}, provenance: PROVENANCE });
});
afterEach(async () => {
    await mounted.unmount();
    windowWithBridge.ruimteDesktop = before;
    useInstalledExtensions.setState({ installed: [], failures: {}, provenance: {}, machineBuiltIns: [] });
});

describe('the list of extensions', () => {
    test('lists a built-in of the machine once under Built-in, with its server part on that machine', async () => {
        const manifest = { id: 'ruimte.fixture', name: 'Fixture', version: '1.0.0', api: '1.0', publisher: 'Ruimte' };

        useInstalledExtensions.setState({
            machineBuiltIns: [
                { manifest, enabled: true },
                { manifest: { ...manifest, id: 'ruimte.pets', name: 'Pets' }, enabled: true }
            ]
        });
        await mounted.render(<ExtensionsPane />);
        await until(() => mounted.host.textContent?.includes('Fixture') ?? false);

        const nav = mounted.host.querySelector('nav')?.textContent ?? '';

        expect(nav.indexOf('Fixture')).toBeGreaterThan(nav.indexOf('Built-in'));
        // The client's own Pets and the machine's are one row.
        expect(nav.split('Pets')).toHaveLength(2);

        await clickOn(buttonNamed(mounted.host, 'Fixture') ?? null);
        await until(() => mounted.host.querySelector('[role="switch"][aria-label="On"]') !== null);

        expect(mounted.host.querySelector('header')?.textContent).toContain('Built-in');
    });

    test('lists the test extensions by name, whatever order the machine linked them in', async () => {
        const tests = [installed('dev.trackline', 'Trackline', true), installed('dev.beacon', 'Beacon', true), installed('dev.lintel', 'Lintel', true)];

        windowWithBridge.ruimteDesktop = { extensions: { list: async () => tests } };
        useInstalledExtensions.setState({
            installed: tests,
            provenance: { 'dev.trackline': 'development', 'dev.beacon': 'development', 'dev.lintel': 'development' }
        });
        await mounted.render(<ExtensionsPane />);
        await until(() => mounted.host.textContent?.includes('Trackline') ?? false);

        const nav = mounted.host.querySelector('nav')?.textContent ?? '';
        const places = ['Beacon', 'Lintel', 'Trackline'].map((word) => nav.indexOf(word));

        expect(places).toEqual([...places].sort((left, right) => left - right));
    });

    test('shows the settings of an extension above its permissions', async () => {
        const remove = contribute('extensionSettings', { id: 'acme.dev', component: () => <p>Its own settings</p>, keywords: [] });

        try {
            await mounted.render(<ExtensionsPane />);
            await clickOn(buttonNamed(mounted.host, 'Being built') ?? null);
            await until(() => mounted.host.textContent?.includes('Its own settings') ?? false);

            const page = mounted.host.textContent ?? '';

            expect(page.indexOf('Its own settings')).toBeLessThan(page.indexOf('Asks for nothing extra.'));
        } finally {
            remove();
        }
    });

    test('has no group of test extensions on a machine that names none', async () => {
        useInstalledExtensions.setState({ provenance: { 'acme.dev': 'dev-link', 'poc.probe': 'dev-link' } });
        await mounted.render(<ExtensionsPane />);
        await until(() => mounted.host.textContent?.includes('Being built') ?? false);

        expect(mounted.host.querySelector('nav')?.textContent).not.toContain('Test extensions');
        expect(mounted.host.querySelector('nav')?.textContent).toContain('Probe');
    });

    test('lets a person turn a test extension on and off, and leaves a dev link to its run', async () => {
        const turned: [string, boolean][] = [];
        const enabledSwitch = () => mounted.host.querySelector<HTMLElement>('[role="switch"][aria-label="On"]');

        windowWithBridge.ruimteDesktop = {
            extensions: { list: async () => INSTALLED, setEnabled: async (id: string, enabled: boolean) => void turned.push([id, enabled]) }
        };
        await mounted.render(<ExtensionsPane />);
        await clickOn(buttonNamed(mounted.host, 'Being built') ?? null);
        await until(() => enabledSwitch() !== null);

        expect(enabledSwitch()?.hasAttribute('data-disabled')).toBe(true);

        await clickOn(buttonNamed(mounted.host, 'Probe') ?? null);
        await until(() => mounted.host.textContent?.includes('Test extension') ?? false);
        await until(() => enabledSwitch()?.hasAttribute('data-disabled') === false);
        await clickOn(enabledSwitch());
        await until(() => turned.length === 1);

        expect(turned).toEqual([['poc.probe', false]]);
    });
});

test('shows for each built-in whether that one is on, also right after another', async () => {
    const takeOuts = ['Dawn', 'Dusk'].map((name) => defineBuiltIn({ manifest: { id: `acme.${name.toLowerCase()}`, name, version: '1.0.0', api: '1.0' } }));
    const toggle = () => mounted.host.querySelector('[role="switch"]');

    try {
        await mounted.render(<ExtensionsPane />);
        await clickOn(buttonNamed(mounted.host, 'Dawn') ?? null);
        await clickOn(toggle());

        expect(toggle()?.getAttribute('aria-checked')).toBe('false');

        await clickOn(buttonNamed(mounted.host, 'Dusk') ?? null);

        expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    } finally {
        takeOuts.forEach((takeOut) => takeOut());
        localStorage.removeItem(BUILT_INS_DISABLED_KEY);
    }
});

function manifestOf(permissions: Record<string, string>) {
    return { id: 'acme.local', name: 'Local pack', version: '0.2.0', api: '1.0', permissions };
}

async function chooseFile(manifest: object, locales: Record<string, object> = {}): Promise<void> {
    const packed = (content: object): string => Buffer.from(JSON.stringify(content)).toString('base64');
    const words = Object.entries(locales).map(([language, said]) => [`locales/${language}.json`, packed(said)]);
    const pack = { files: { 'manifest.json': packed(manifest), ...Object.fromEntries(words) } };

    await mounted.render(<ExtensionsPane />);
    await clickOn(buttonNamed(mounted.host, i18next.t('settings:extensions.fromDisk')) ?? null);
    await until(() => mounted.host.querySelector('input[type="file"]') !== null);

    const input = mounted.host.querySelector<HTMLInputElement>('input[type="file"]');
    const file = new File([Bun.gzipSync(JSON.stringify(pack))], 'local.rex');

    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
        input?.dispatchEvent(new Event('change', { bubbles: true }));
    });
}

test('says why an extension could not be turned off or removed, and keeps it on screen', async () => {
    const reasons = () =>
        useToasts
            .getState()
            .toasts.filter((toast) => toast.title.startsWith('From the store could not be'))
            .map((toast) => [toast.title, toast.description]);
    const refuse = async () => {
        throw new Error('index.json could not be written');
    };

    windowWithBridge.ruimteDesktop = { extensions: { list: async () => INSTALLED, setEnabled: refuse, remove: refuse } };
    await mounted.render(<ExtensionsPane />);
    await clickOn(buttonNamed(mounted.host, 'From the store') ?? null);
    await clickOn(mounted.host.querySelector('[role="switch"]'));
    await clickOn(buttonNamed(mounted.host, 'Remove') ?? null);
    await until(() => reasons().length === 2);

    expect(reasons().toSorted()).toEqual([
        ['From the store could not be changed', 'index.json could not be written'],
        ['From the store could not be removed', 'index.json could not be written']
    ]);
    expect(buttonNamed(mounted.host, 'Remove')).toBeDefined();
});

describe('installing from a file', () => {
    test('shows what the pack is and asks for before it installs it', async () => {
        const installs = await previewPack({
            id: 'acme.local',
            name: 'Local pack',
            version: '0.2.0',
            api: '1.0',
            permissions: { 'files.read': 'Reads your notes' }
        });

        expect(mounted.host.textContent).toContain('Local pack');
        expect(mounted.host.textContent).toContain('Reads your notes');
        expect(mounted.host.textContent).not.toContain('Updates');
        expect(installs).toHaveLength(0);

        await clickOn(buttonNamed(mounted.host, 'Install') ?? null);
        await until(() => installs.length === 1);
    });

    test('says what the pack does and why it asks in the language of the person, and no reason for what the pack does not ask', async () => {
        await act(() => i18next.changeLanguage('nl'));

        try {
            await chooseFile(
                { ...manifestOf({ 'files.read': 'Reads your notes' }), description: 'Lists your notes.' },
                {
                    nl: {
                        manifest: {
                            description: 'Toont je notities.',
                            permissions: { files: { read: 'Leest je notities' }, chats: { read: 'Leest je chats' } }
                        }
                    }
                }
            );
            await until(() => mounted.host.textContent?.includes('0.2.0') ?? false);

            expect(mounted.host.textContent).toContain('Toont je notities.');
            expect(mounted.host.textContent).toContain('Leest je notities');
            expect(mounted.host.textContent).not.toContain('Reads your notes');
            expect(mounted.host.textContent).not.toContain('Leest je chats');
        } finally {
            await act(() => i18next.changeLanguage('en'));
        }
    });

    test('says which installed extension a pack with its id updates, and installs it on one click from the same publisher', async () => {
        const installs = await previewPack({ id: 'acme.store', name: 'Store pack', version: '2.0.0', api: '1.0', publisher: 'Acme' });

        expect(mounted.host.textContent).toContain('acme.store');
        expect(mounted.host.textContent).toContain('Updates From the store to version 2.0.0 and gives it the data and secrets From the store stored.');

        await clickOn(buttonNamed(mounted.host, 'Install') ?? null);
        await until(() => installs.length === 1);
    });

    test('asks again before a pack from another publisher takes over an installed extension', async () => {
        const installs = await previewPack({ id: 'acme.store', name: 'Look-alike', version: '2.0.0', api: '1.0', publisher: 'Mallory' });

        await clickOn(buttonNamed(mounted.host, 'Install') ?? null);
        await until(() => document.body.textContent?.includes('comes from Acme, this one from Mallory') ?? false);

        expect(installs).toHaveLength(0);

        await clickOn(buttonNamed(document.body, 'Replace') ?? null);
        await until(() => installs.length === 1);
    });

    test('refuses a pack that asks for a permission Ruimte does not know, as the machine would', async () => {
        const refused = () => useToasts.getState().toasts.some((toast) => toast.description?.includes('ui.canvasOverlay is not a permission'));

        await chooseFile(manifestOf({ 'files.read': 'Reads your notes', 'ui.canvasOverlay': 'Walks over the canvas' }));
        // The install of the test before can still toast after this one began, so the toast is found by what it says.
        await until(refused);

        expect(mounted.host.textContent).not.toContain('Local pack');
    });

    test('refuses a pack that asks for a permission under its earlier name, and names the one to ask for', async () => {
        const refused = () => useToasts.getState().toasts.some((toast) => toast.description?.includes('agents.tools is called tools.provide now'));

        await chooseFile(manifestOf({ 'files.read': 'Reads your notes', 'agents.tools': 'Looks up an issue' }));
        await until(refused);

        expect(mounted.host.textContent).not.toContain('Local pack');
    });
});
